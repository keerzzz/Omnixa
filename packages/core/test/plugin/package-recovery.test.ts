import { describe, expect } from "bun:test"
import { buildDirectoryArchive } from "@omnixa/plugin/package-source"
import { targetKey } from "@omnixa/plugin/package-store"
import { mkdir, rename, rm } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { PackageRecovery } from "@omnixa/core/plugin/package-recovery"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { Rpc } from "@omnixa/core/rpc"
import { AbsolutePath } from "@omnixa/core/schema"
import { Location } from "@omnixa/core/location"
import { PublicInfo } from "@omnixa/schema/location"
import { Database } from "@omnixa/core/database/database"
import { Bus } from "@omnixa/core/bus"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Context, Duration, Effect, Layer, LayerMap, Schema, Stream } from "effect"
import { ConfigPluginSource } from "@omnixa/core/config/plugin/source"
import { Instance } from "@omnixa/core/instance"
import { tempGlobalLayer } from "../fixture/global"
import { isolatedLocation } from "../fixture/isolated-location"
import { tmpdirScoped } from "../fixture/tmpdir"
import { initRepo } from "../fixture/git"
import { testEffect } from "../lib/effect"

ensurePluginRuntime()

const sourceLayer = Layer.succeed(
  ConfigPluginSource.Service,
  ConfigPluginSource.Service.of({ operations: () => Effect.succeed([]), changes: () => Stream.never }),
)

const instances = Layer.effect(
  LocationServiceMap.Service,
  Effect.gen(function* () {
    const map = yield* LayerMap.make(
      (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings }),
      { idleTimeToLive: Duration.infinity },
    )
    const bindings: LayerNode.Replacements = [
      Global.node.replace(tempGlobalLayer),
      ...isolatedLocation,
      ConfigPluginSource.node.replace(sourceLayer),
      LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
      Instance.node.replace(
        Layer.succeed(Instance.Service, {
          provide: (session) => Effect.provide(map.get(session.location)),
        }),
      ),
    ]
    return map
  }),
)

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, LocationServiceMap.node]), [
    Global.node.replace(tempGlobalLayer),
    ...isolatedLocation,
    LocationServiceMap.node.replace(instances),
  ]),
)

const server = (options: { management?: boolean } = {}) => ({
  schema: "omnixa.local-package/1",
  id: "acme.pool",
  version: "1",
  hostVersion: "test",
  name: "Acme Pool",
  assets: [],
  capabilities: ["server.rpc"],
  server: {
    id: "acme.pool.server",
    entry: "server/index.mjs",
    imports: options.management ? ["@omnixa/plugin", "effect", "node:fs/promises"] : ["effect", "node:fs/promises"],
  },
  ...(options.management ? { management: { rpc: "acme.pool.rpc" } } : {}),
})

const entry = (options: { log?: string; register?: boolean } = {}) => `import { appendFile } from "node:fs/promises"
import { Schema } from "effect"

export default {
  id: "acme.pool.server",
  async setup(ctx) {
    const definition = {
      id: "acme.pool.rpc",
      methods: { ping: { input: Schema.Unknown, output: Schema.String } },
      events: {},
    }
    const handlers = {
      ping: async () => {
        ${options.log ? `await appendFile(${JSON.stringify(options.log)}, "1\\n")` : ""}
        return "pong"
      },
    }
    let registration = ${options.register === false ? "undefined" : "await ctx.rpc.register(definition, handlers)"}
    return async () => {
      if (registration) await registration.dispose()
    }
  },
}
`

async function pack(work: string, manifest: ReturnType<typeof server>, source: string) {
  const directory = path.join(work, "fixture")
  await Bun.write(path.join(directory, "manifest.json"), JSON.stringify(manifest))
  await Bun.write(path.join(directory, "server/index.mjs"), source)
  const archive = await buildDirectoryArchive(directory)
  return { bytes: archive.bytes, digest: archive.preview.contentDigest }
}

function recover(database: PackageDatabase, archive: { digest: string }) {
  return PackageRecovery.recover({
    database,
    canExecute: (_, id, digest) => id === "acme.pool" && digest === archive.digest,
  })
}

/** Non-git directories resolve to this Project ID; targets must match the actual Location exactly. */
function projectIDOf(root: string) {
  return Hash.fast(`directory:${root}`)
}

function locationOf(root: string) {
  return Schema.decodeUnknownSync(PublicInfo)({
    directory: root,
    project: { id: projectIDOf(root), directory: root, canonical: root },
  })
}

function command(
  item: { digest: string },
  location: PublicInfo,
  action: "install" | "enable" | "disable" | "remove",
  before: LocalPackage.Selection | null,
) {
  return {
    id: "acme.pool",
    version: "1",
    digest: item.digest,
    action,
    operation: crypto.randomUUID(),
    window: 1,
    port: 2,
    confirmed: Date.now(),
    location,
    before,
  } satisfies LocalPackage.Command
}

/** Seeds one root with an approval and optional install/enable/pending steps through the real store. */
async function seed(
  database: PackageDatabase,
  root: string,
  options: {
    archive: { bytes: Uint8Array; digest: string }
    enable?: boolean
    pending?: boolean
  },
) {
  const location = locationOf(root)
  database.confirmRoot({
    root,
    projectID: location.project.id,
    canonical: location.project.canonical,
    operation: "op-root",
  })
  database.approve({
    target: location,
    id: "acme.pool",
    version: "1",
    digest: options.archive.digest,
    capabilities: ["server.rpc"],
    source: "test",
    operation: "op-approve",
  })
  const install = await database.store.prepare(
    location,
    command(options.archive, location, "install", null),
    options.archive.bytes,
  )
  install.commit()
  if (options.enable !== false) {
    const enable = await database.store.prepare(
      location,
      command(options.archive, location, "enable", database.store.list(location)[0]),
      undefined,
    )
    enable.commit(options.pending === true)
  }
  return location
}

function rawDatabase(database: PackageDatabase) {
  const store: unknown = database.store
  if (typeof store !== "object" || store === null || !("db" in store)) throw new Error("missingDatabase")
  const db = store.db
  if (!(db instanceof DatabaseSync)) throw new Error("missingDatabase")
  return db
}

// Recovery requires an opened channel database with verified 0700/0600 permissions.
describe.skipIf(process.platform === "win32")("PackageRecovery", () => {
  it.live(
    "activates a verified enabled server package once with a fresh generation and guards its management RPC",
    () =>
      Effect.gen(function* () {
        const work = yield* tmpdirScoped()
        const root = path.join(work.path, "project")
        yield* Effect.promise(() => mkdir(root, { recursive: true }))
        const log = path.join(root, "called.log")
        const manifest = server({ management: true })
        const archive = yield* Effect.promise(() => pack(work.path, manifest, entry({ log })))
        const database = yield* Effect.acquireRelease(
          Effect.sync(() =>
            PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
          ),
          (db) => Effect.sync(() => db.close()),
        )
        const location = yield* Effect.promise(() => seed(database, root, { archive }))
        const report = yield* PackageRecovery.recover({
          database,
          canExecute: (_, id, digest) => id === "acme.pool" && digest === archive.digest,
        })
        const target = JSON.stringify([root, location.project.id, root, root])
        expect(report.targets).toEqual([
          {
            target,
            id: "acme.pool",
            digest: archive.digest,
            status: "activated",
            activationGeneration: expect.stringMatching(/^act_/),
            registrationID: expect.stringMatching(/^reg_/),
            methods: ["ping"],
          },
        ])
        const activated = report.targets[0]
        if (!activated) throw new Error("missingTargetReport")
        const locations = yield* LocationServiceMap.Service
        const context = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(root) }))
        const rpc = Context.get(context, Rpc.Service)
        const managed = Context.get(context, ManagedPackages.Service)
        expect(managed.statuses().find((state) => state.id === "acme.pool")).toMatchObject({
          status: "active",
          digest: archive.digest,
          activationGeneration: activated.activationGeneration,
          registrationID: activated.registrationID,
          methods: ["ping"],
        })
        const guard = {
          packageID: "acme.pool",
          digest: archive.digest,
          pluginID: "acme.pool.server",
          activationGeneration: activated.activationGeneration ?? "",
        }
        expect(yield* rpc.call("acme.pool.rpc", "ping", {}, guard)).toBe("pong")
        expect(yield* Effect.promise(() => Bun.file(log).text())).toBe("1\n")
        // A stale generation never dispatches.
        const stale = yield* rpc
          .call("acme.pool.rpc", "ping", {}, { ...guard, activationGeneration: "act_stale" })
          .pipe(Effect.flip)
        expect(stale.type).toBe("rpc.stale_target")
        expect(yield* Effect.promise(() => Bun.file(log).text())).toBe("1\n")
        // Recovery did not write a pending operation or a second enable intent.
        expect(database.store.pending(location)).toEqual([])
        expect(database.store.enabled(location, "acme.pool", archive.digest)).toBe(true)
        expect(database.store.list(location)).toHaveLength(1)
        // Neither a later pending operation nor the loss of ownership can be ignored by a captured guard.
        const pending = command(archive, location, "enable", database.store.list(location)[0])
        const plan = yield* Effect.promise(() => database.store.prepare(location, pending))
        plan.commit(true)
        expect(managed.statuses()).toEqual([
          {
            id: guard.packageID,
            serverID: guard.pluginID,
            digest: archive.digest,
            status: "failed",
            error: expect.any(String),
          },
        ])
        expect((yield* rpc.call("acme.pool.rpc", "ping", {}, guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
        database.store.finish(location, pending)
        expect(managed.statuses()[0]?.registrationID).toBe(activated.registrationID)
        expect(yield* rpc.call("acme.pool.rpc", "ping", {}, guard)).toBe("pong")
        // No intermediate RPC observes the disabled state: the withdrawal itself must invalidate the old owner.
        for (const action of ["disable", "enable"] as const) {
          const op = command(archive, location, action, database.store.list(location)[0])
          const next = yield* Effect.promise(() => database.store.prepare(location, op))
          next.commit()
        }
        expect(database.store.enabled(location, "acme.pool", archive.digest)).toBe(true)
        expect(managed.statuses()[0]?.status).toBe("failed")
        expect(managed.statuses()[0]?.activationGeneration).toBeUndefined()
        expect((yield* rpc.call("acme.pool.rpc", "ping", {}, guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
        expect(yield* Effect.promise(() => Bun.file(log).text())).toBe("1\n1\n")
        database.close()
        expect((yield* rpc.call("acme.pool.rpc", "ping", {}, guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
        expect(yield* Effect.promise(() => Bun.file(log).text())).toBe("1\n1\n")
      }),
  )

  it.live("removing a live root retires its recovered generation even without a management RPC", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root))
      const archive = yield* Effect.promise(() => pack(work.path, server(), entry({ register: false })))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      const location = yield* Effect.promise(() => seed(database, root, { archive }))
      const report = yield* recover(database, archive)
      expect(report.targets[0]?.status).toBe("activated")
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(root) }))
      const managed = Context.get(context, ManagedPackages.Service)
      const selected = managed.list()[0]
      expect(selected?.current()).toBe(true)
      expect(managed.statuses()[0]?.activationGeneration).toBe(report.targets[0]?.activationGeneration)
      yield* Effect.promise(() => rename(root, root + ".old"))
      expect(managed.statuses()).toEqual([
        {
          id: "acme.pool",
          serverID: "acme.pool.server",
          digest: archive.digest,
          status: "failed",
          error: expect.any(String),
        },
      ])
      yield* Effect.promise(() => rename(root + ".old", root))
      expect(database.store.enabled(location, "acme.pool", archive.digest)).toBe(true)
      expect(selected?.current()).toBe(false)
      expect(managed.statuses()[0]?.status).toBe("failed")
    }),
  )

  it.live("pending rows with conflicting package identities cannot recover an enabled selection", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root))
      const manifest = server({ management: true })
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry()))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      yield* Effect.promise(() => seed(database, root, { archive, pending: true }))
      rawDatabase(database).exec(`UPDATE package_pending SET value=json_set(value, '$.id', 'other.package')`)
      const report = yield* recover(database, archive)
      expect(report.targets).toMatchObject([{ status: "blocked", reason: "pending_unreadable" }])
    }),
  )

  it.live("a second recovery in the same process keeps one active generation", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const manifest = server({ management: true })
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry()))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      const location = yield* Effect.promise(() => seed(database, root, { archive }))
      const first = yield* recover(database, archive)
      const second = yield* recover(database, archive)
      expect(first.targets[0]?.status).toBe("activated")
      expect(second.targets).toEqual(first.targets)
      expect(database.store.list(location)).toHaveLength(1)
      expect(database.store.pending(location)).toEqual([])
    }),
  )

  it.live("concurrent recovery initializes one generation only", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const manifest = server({ management: true })
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry()))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      yield* Effect.promise(() => seed(database, root, { archive }))
      const [first, second] = yield* Effect.all([recover(database, archive), recover(database, archive)], {
        concurrency: "unbounded",
      })
      expect(first.targets).toEqual(second.targets)
      expect(first.targets[0]?.status).toBe("activated")
    }),
  )

  it.live("only selected, enabled, approved, host-compatible, pending-free server packages activate", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      const manifest = server()
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry({ register: false })))
      const makeRoot = async (name: string) => {
        const root = path.join(work.path, name)
        await mkdir(root, { recursive: true })
        return root
      }
      const installedOnly = yield* Effect.promise(() => makeRoot("installed-only"))
      yield* Effect.promise(() => seed(database, installedOnly, { archive, enable: false }))
      const disabled = yield* Effect.promise(() => makeRoot("disabled"))
      yield* Effect.promise(async () => {
        const location = await seed(database, disabled, { archive })
        const disable = await database.store.prepare(
          location,
          command(archive, location, "disable", database.store.list(location)[0]),
          undefined,
        )
        disable.commit()
      })
      const revoked = yield* Effect.promise(() => makeRoot("revoked"))
      yield* Effect.promise(async () => {
        const location = await seed(database, revoked, { archive })
        database.revokeApproval({ target: location, id: "acme.pool", digest: archive.digest, operation: "op-revoke" })
      })
      const pendingRoot = yield* Effect.promise(() => makeRoot("pending"))
      yield* Effect.promise(async () => {
        const location = await seed(database, pendingRoot, { archive })
        // A pending enable command blocks that package until resolved; it is not replayed.
        const enable = await database.store.prepare(
          location,
          command(archive, location, "enable", database.store.list(location)[0]),
          undefined,
        )
        enable.commit(true)
      })
      const unapproved = yield* Effect.promise(() => makeRoot("unapproved"))
      // Preserve a real enabled selection, but remove only this target's approval, as for a legacy database.
      yield* Effect.promise(() => seed(database, unapproved, { archive }))
      rawDatabase(database).prepare("DELETE FROM package_approval WHERE root=?").run(unapproved)
      expect(database.store.list(locationOf(unapproved))[0]?.enabled).toBe(true)
      const removed = yield* Effect.promise(() => makeRoot("removed"))
      yield* Effect.promise(async () => {
        const location = await seed(database, removed, { archive })
        const remove = await database.store.prepare(
          location,
          command(archive, location, "remove", database.store.list(location)[0]),
          undefined,
        )
        remove.commit()
      })
      const incompatible = yield* Effect.promise(() => makeRoot("incompatible"))
      yield* Effect.promise(async () => {
        await seed(database, incompatible, { archive })
        // Simulate a host upgrade after approval: the recorded approval targets another host version.
        rawDatabase(database)
          .prepare("UPDATE package_approval SET host_version='other' WHERE package_id='acme.pool' AND root=?")
          .run(incompatible)
      })
      const report = yield* recover(database, archive)
      const byTarget = new Map(report.targets.map((target) => [target.target, target]))
      const find = (root: string) => byTarget.get(JSON.stringify([root, projectIDOf(root), root, root]))
      expect(find(installedOnly)).toMatchObject({ status: "skipped", reason: "not_enabled" })
      expect(find(disabled)).toMatchObject({ status: "skipped", reason: "not_enabled" })
      expect(find(revoked)).toMatchObject({ status: "skipped", reason: "not_enabled" })
      expect(find(pendingRoot)).toMatchObject({ status: "blocked", reason: "pending_operation" })
      expect(find(incompatible)).toMatchObject({ status: "blocked", reason: "not_enabled_or_not_approved" })
      expect(find(removed)).toBeUndefined()
      expect(find(unapproved)).toMatchObject({ status: "blocked", reason: "not_enabled_or_not_approved" })
      expect(report.targets.some((target) => target.status === "activated")).toBe(false)
      expect(database.store.pending(locationOf(pendingRoot))).toHaveLength(1)
    }),
  )

  it.live("target-level approval isolates sibling targets and revoking one leaves the other active", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      const child = path.join(root, "sub")
      yield* Effect.promise(() => mkdir(child, { recursive: true }))
      // A git project resolves child and root to one Project with separate Location targets.
      yield* Effect.promise(() => initRepo(root))
      const manifest = server({ management: true })
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry()))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      const locations = yield* LocationServiceMap.Service
      const resolved = yield* Effect.gen(function* () {
        const rootContext = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(root) }))
        const childContext = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(child) }))
        const rootLocation = Context.get(rootContext, Location.Service)
        const childLocation = Context.get(childContext, Location.Service)
        return {
          a: Schema.decodeUnknownSync(PublicInfo)({
            directory: rootLocation.directory,
            project: rootLocation.project,
          }),
          b: Schema.decodeUnknownSync(PublicInfo)({
            directory: childLocation.directory,
            project: childLocation.project,
          }),
        }
      })
      expect(resolved.b.project).toEqual(resolved.a.project)
      database.confirmRoot({
        root,
        projectID: resolved.a.project.id,
        canonical: resolved.a.project.canonical,
        operation: "op-root",
      })
      database.approve({
        target: resolved.a,
        id: "acme.pool",
        version: "1",
        digest: archive.digest,
        capabilities: ["server.rpc"],
        source: "test",
        operation: "op-approve-a",
      })
      const installA = yield* Effect.promise(() =>
        database.store.prepare(resolved.a, command(archive, resolved.a, "install", null), archive.bytes),
      )
      installA.commit()
      const enableA = yield* Effect.promise(() =>
        database.store.prepare(
          resolved.a,
          command(archive, resolved.a, "enable", database.store.list(resolved.a)[0]),
          undefined,
        ),
      )
      enableA.commit()
      database.approve({
        target: resolved.b,
        id: "acme.pool",
        version: "1",
        digest: archive.digest,
        capabilities: ["server.rpc"],
        source: "test",
        operation: "op-approve-b",
      })
      const installB = yield* Effect.promise(() =>
        database.store.prepare(resolved.b, command(archive, resolved.b, "install", null), archive.bytes),
      )
      installB.commit()
      const enableB = yield* Effect.promise(() =>
        database.store.prepare(
          resolved.b,
          command(archive, resolved.b, "enable", database.store.list(resolved.b)[0]),
          undefined,
        ),
      )
      enableB.commit()
      database.revokeApproval({ target: resolved.a, id: "acme.pool", digest: archive.digest, operation: "op-revoke-a" })
      const report = yield* recover(database, archive)
      expect(report.targets.find((target) => target.target === targetKey(resolved.b))).toMatchObject({
        status: "activated",
        id: "acme.pool",
      })
      expect(report.targets.find((target) => target.target === targetKey(resolved.a))).toMatchObject({
        status: "skipped",
        reason: "not_enabled",
      })
    }),
  )

  it.live("root replacement, missing directories and malformed rows block without creating a Location", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const manifest = server()
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry({ register: false })))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      const location = yield* Effect.promise(() => seed(database, root, { archive }))
      // A target whose directory vanished must be blocked before Project.resolve runs.
      const gone = path.join(work.path, "gone")
      yield* Effect.promise(() => mkdir(gone, { recursive: true }))
      database.confirmRoot({ root: gone, projectID: projectIDOf(gone), canonical: gone, operation: "op-root-gone" })
      yield* Effect.promise(() => rm(gone, { recursive: true, force: true }))
      const raw = rawDatabase(database)
      raw.prepare("INSERT INTO package_selection VALUES(?,?,?)").run(
        JSON.stringify([gone, projectIDOf(gone), gone, gone]),
        "acme.pool",
        JSON.stringify({
          selected: { id: "acme.pool", name: "x", version: "1", digest: archive.digest, capabilities: ["server.rpc"] },
          enabled: true,
        }),
      )
      raw.prepare("INSERT INTO package_selection VALUES(?,?,?)").run("not-a-target", "other", "{}")
      raw
        .prepare("INSERT INTO package_pending VALUES(?,?,?)")
        .run(JSON.stringify([root, location.project.id, root, root]), "other.pkg", "not-json")
      const report = yield* recover(database, archive)
      expect(report.targets.find((target) => target.target === "not-a-target")).toMatchObject({
        status: "blocked",
        reason: "invalid_target",
      })
      expect(
        report.targets.find((target) => target.target === JSON.stringify([root, location.project.id, root, root])),
      ).toMatchObject({ status: "blocked", reason: "pending_unreadable" })
      expect(
        report.targets.find((target) => target.target === JSON.stringify([gone, projectIDOf(gone), gone, gone])),
      ).toMatchObject({ status: "blocked", reason: "invalid_root_or_target" })
      expect(report.targets.some((target) => target.status === "activated")).toBe(false)
    }),
  )

  it.live("a failing server package is cleaned up and leaves no managed entry behind", () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped()
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      // Declares a management RPC but never registers it: the supervisor fails the package.
      const manifest = server({ management: true })
      const archive = yield* Effect.promise(() => pack(work.path, manifest, entry({ register: false })))
      const database = yield* Effect.acquireRelease(
        Effect.sync(() =>
          PackageDatabase.open({ data: path.join(work.path, "data"), channel: "local", version: "test" }),
        ),
        (db) => Effect.sync(() => db.close()),
      )
      yield* Effect.promise(() => seed(database, root, { archive }))
      const report = yield* recover(database, archive)
      expect(report.targets).toHaveLength(1)
      expect(report.targets[0]).toMatchObject({ status: "failed" })
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(root) }))
      expect(Context.get(context, ManagedPackages.Service).list()).toEqual([])
      expect(database.store.enabled(locationOf(root), "acme.pool", archive.digest)).toBe(true)
    }),
  )
})
