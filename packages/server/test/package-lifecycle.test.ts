import { expect } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, rename } from "node:fs/promises"
import path from "node:path"
import { Context, Deferred, Effect, Fiber, Option, RcMap, Schema } from "effect"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import {
  decodeLifecycleFrame,
  type LifecycleFrame,
  lifecycleProof,
  storagePartBytes,
  type StorageSubject,
} from "@omnixa/plugin/package-lifecycle"
import {
  managementExecutionToken,
  managementInputDigest,
  managementReadProof,
  managementWriteToken,
} from "@omnixa/plugin/package-grant"
import { Location } from "@omnixa/core/location"
import { Database } from "@omnixa/core/database/database"
import { IsolatedStorage } from "@omnixa/core/plugin/isolated-storage"
import { LocalPackageRuntime } from "@omnixa/core/plugin/local-package"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Rpc } from "@omnixa/core/rpc"
import { Skill } from "@omnixa/core/skill"
import { LocalPackage } from "@omnixa/schema/local-package"
import { AbsolutePath } from "@omnixa/schema/schema"
import { createPackageControl } from "../src/package-control"
import { grantLeasePackages } from "../src/package-grant"
import { grantLeaseManagementRead } from "../src/management-read"
import { grantManagementExecution } from "../src/management-execution"
import { it } from "../../core/test/lib/effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { AssetHttpFixture } from "./fixture/asset-http"

const setup = Effect.fnUntraced(function* (server = false) {
  const work = yield* tmpdirScoped("omnixa-lifecycle-authority-")
  const database = PackageDatabase.open({ data: path.join(work.path, "data"), channel: "test", version: "test" })
  yield* Effect.addFinalizer(() => Effect.sync(() => database.close()))
  const state = {
    active: true,
    lease: {
      instance: randomUUID(),
      leaseID: randomUUID(),
      lifecycleKey: "lifecycle-key",
      readKey: "read-key",
      executionKey: "execution-key",
      directories: [] as readonly string[],
      expiresAt: Date.now() + 60_000,
    },
  }
  const grant = grantLeasePackages({ snapshot: () => state, database, instance: state.lease.instance })
  const management = grantLeaseManagementRead({ snapshot: () => state, database, store: database.store })
  const test = yield* AssetHttpFixture.setup({
    prefix: "omnixa-lifecycle-http-",
    assetDirectory: ".omnixa/skills",
    files: [],
    model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test") }),
    packages: () => grant,
    management: () => management,
  })
  const actual = Context.get(test.local, Location.Service)
  const target = { directory: actual.directory, project: actual.project }
  database.confirmTarget({
    target,
    identities: database.targetIdentities(target),
    operation: randomUUID(),
    confirmed: Date.now(),
    instance: state.lease.instance,
    assertCurrent: () => undefined,
  })
  state.lease.directories = [target.directory]
  const manifest = {
    schema: "omnixa.local-package/1",
    id: server ? "acme.lifecycle" : "notes",
    name: "Lifecycle",
    version: "1",
    hostVersion: "test",
    assets: server ? [] : [{ kind: "skill", path: "skills/notes/SKILL.md" }],
    capabilities: server ? ["server.rpc"] : ["asset.skill"],
    ...(server
      ? { server: { id: "acme.lifecycle.server", entry: "server/index.js", imports: ["@omnixa/plugin"] } }
      : {}),
  }
  const pack = (version: string) =>
    Effect.promise(async () => {
      const writer = new ZipWriter(new Uint8ArrayWriter())
      await writer.add("manifest.json", new TextReader(JSON.stringify({ ...manifest, version })))
      await writer.add(
        server ? "server/index.js" : "skills/notes/SKILL.md",
        new TextReader(
          server
            ? 'throw new Error("unadmitted server bytes executed")'
            : `---
name: notes
description: Read notes
---
Read supplied notes only.`,
        ),
      )
      return Buffer.from(await writer.close())
    })
  const bytes = yield* pack(manifest.version)
  const digest = createHash("sha256").update(bytes).digest("hex")
  const base = { instance: state.lease.instance, directory: target.directory }
  const command = (action: LocalPackage.Verb): LocalPackage.Command => ({
    id: manifest.id,
    version: manifest.version,
    digest,
    action,
    location: target,
    before: database.store.list(target)[0] ?? null,
    operation: randomUUID(),
    confirmed: Date.now(),
    window: 1,
    port: 2,
  })
  const request = (
    body: LocalPackage.Request,
    capabilities = body.command?.action === "install" ? manifest.capabilities : undefined,
    proof = lifecycleProof(state.lease.lifecycleKey, state.lease.leaseID, body, capabilities),
  ) =>
    Effect.promise(() =>
      test.handler(
        new Request("http://omnixa.local/api/local-package", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Basic " + btoa("omnixa:secret"),
            "x-omnixa-package-proof": proof,
          },
          body: JSON.stringify(body),
        }),
      ),
    )
  const apply = (action: LocalPackage.Verb) =>
    request({
      ...base,
      command: command(action),
      ...(action === "install" ? { source: bytes.toString("base64") } : {}),
    })
  const control = createPackageControl({
    database,
    storage: test.database,
    grant: grant.lifecycle,
    locations: test.locations,
    instance: state.lease.instance,
  })
  const actions = { retired: 0 }
  const send = (command: Parameters<typeof control>[0]) =>
    Effect.tryPromise(() =>
      control(
        command,
        () => {
          if (!state.active) throw new Error("not active")
        },
        () => {
          actions.retired++
        },
      ),
    )
  return {
    database,
    grant,
    management,
    state,
    test,
    target,
    manifest,
    bytes,
    pack,
    digest,
    base,
    command,
    request,
    apply,
    send,
    actions,
  }
})

const storageSetup = Effect.fnUntraced(function* () {
  const f = yield* setup(true)
  const id = f.manifest.id
  const serverID = "acme.lifecycle.storage"
  const install = Effect.fnUntraced(function* (version: string, service: string = serverID) {
    const capabilities = ["server.storage"]
    const manifest = {
      ...f.manifest,
      version,
      capabilities,
      server: { id: service, protocol: "omnixa.plugin-host/1", entry: "server/index.js", imports: [] },
    }
    const source = yield* Effect.promise(async () => {
      const writer = new ZipWriter(new Uint8ArrayWriter())
      await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
      await writer.add(manifest.server.entry, new TextReader('throw new Error("must not activate")'))
      return Buffer.from(await writer.close())
    })
    const digest = createHash("sha256").update(source).digest("hex")
    const apply = () =>
      f.request(
        {
          ...f.base,
          command: { ...f.command("install"), version, digest },
          source: source.toString("base64"),
        },
        capabilities,
      )
    expect((yield* apply()).status).toBe(200)
    return { version, digest, apply }
  })
  const a = yield* install("1")
  const b = yield* install("2")
  const open = (digest: string, directory = f.target.directory) =>
    IsolatedStorage.create({
      identity: { packageID: id, serverID, location: { directory }, digest },
      current: () => true,
    }).pipe(Effect.provideService(Database.Service, f.test.database))
  const source = yield* open(a.digest)
  const destination = yield* open(b.digest)
  const other = yield* open(a.digest, AbsolutePath.make(f.test.other))
  const context = {
    inflight: "storage",
    origin: {},
    permissions: ["server.storage"],
    deadline: Date.now() + 60_000,
    signal: new AbortController().signal,
  }
  const set = (store: typeof source, value: string) =>
    store.handle(
      {
        service: "storage",
        method: "set",
        input: { key: "private-account", value },
      },
      context,
    )
  const get = (store: typeof source) =>
    store.handle(
      {
        service: "storage",
        method: "get",
        input: { key: "private-account" },
      },
      context,
    )
  yield* set(source, "fixture-secret")
  yield* set(other, "other-folder")
  const caller = { window: 17, port: 23 }
  const list = { action: "storageList" as const, target: f.target, offset: 0 }
  const purge = { kind: "purge" as const, id, digest: a.digest }
  const migrate = { kind: "migrate" as const, id, digest: a.digest, toDigest: b.digest }
  const preview = Effect.fnUntraced(function* (subject: Exclude<StorageSubject, { kind: "import" }>) {
    const result = yield* f.send({ action: "storagePreview", target: f.target, subject, ...caller })
    if (result.action !== "storagePreview") throw new Error("missing preview")
    const frame: LifecycleFrame = { v: 2, id: randomUUID(), leaseID: f.state.lease.leaseID, type: "result", result }
    expect(decodeLifecycleFrame(JSON.stringify(frame))).toEqual(frame)
    expect(JSON.stringify(frame)).not.toContain("private-account")
    expect(JSON.stringify(frame)).not.toContain("fixture-secret")
    return result
  })
  const approve = (ticket: string) => ({
    action: "storageCommit" as const,
    operation: randomUUID(),
    confirmed: Date.now(),
    ticket,
    ...caller,
  })
  return { ...f, a, b, source, destination, other, get, set, install, list, purge, migrate, preview, approve, serverID }
})

// The real channel database requires private POSIX directory and file modes.
const posix = process.platform === "win32" ? it.live.skip : it.live

posix("native storage copies only within the same service and folder and can clear retained data after removal", () =>
  Effect.gen(function* () {
    const f = yield* storageSetup()
    const { id, digest } = f.purge
    expect(yield* f.send(f.list)).toEqual({
      action: "storageList",
      more: false,
      items: [{ id, version: "1", digest, destinations: [{ version: "2", digest: f.b.digest }] }],
    })
    const result = yield* f.preview(f.migrate)
    expect(result.preview).toMatchObject({
      id,
      digest,
      serverID: f.serverID,
      target: f.target,
      keyCount: 1,
      totalBytes: 31,
      destination: { version: "2", digest: f.b.digest },
    })
    expect(yield* f.get(f.destination)).toEqual({ found: false })
    const copy = f.approve(result.ticket)
    expect(yield* f.send(copy)).toMatchObject({ outcome: "committed" })
    expect(f.database.operation(copy.operation)).toMatchObject({
      action: "storage_migrate",
      result: "committed",
      digest,
    })
    expect((yield* Effect.exit(f.send(f.approve(result.ticket))))._tag).toBe("Failure")
    expect(yield* f.get(f.destination)).toEqual({ found: true, value: "fixture-secret" })
    expect(yield* f.get(f.source)).toEqual({ found: true, value: "fixture-secret" })
    const exported = f.database.store.export(f.target, f.b.digest)
    expect(createHash("sha256").update(exported).digest("hex")).toBe(f.b.digest)
    expect(Context.get(f.test.local, ManagedPackages.Service).list()).toEqual([])
    const remove = { ...f.command("remove"), version: f.a.version, digest }
    expect((yield* f.request({ ...f.base, command: remove })).status).toBe(200)
    expect(f.database.store.list(f.target)).toEqual([])
    const retained = yield* f.send(f.list)
    if (retained.action !== "storageList") throw new Error("missing retained versions")
    expect(retained.items).toHaveLength(2)
    expect(retained.items.every((row) => row.destinations.length === 0)).toBe(true)
    const clear = f.approve((yield* f.preview(f.purge)).ticket)
    expect(yield* f.send(clear)).toMatchObject({ outcome: "committed" })
    expect(f.database.operation(clear.operation)).toMatchObject({
      action: "storage_purge",
      result: "committed",
      digest,
    })
    expect(yield* f.get(f.source)).toEqual({ found: false })
    expect(yield* f.get(f.other)).toEqual({ found: true, value: "other-folder" })
    expect(yield* f.get(f.destination)).toEqual({ found: true, value: "fixture-secret" })
  }),
)

posix("native import binds every part to one reviewed record and never replaces existing data", () =>
  Effect.gen(function* () {
    const f = yield* storageSetup()
    const value = "账".repeat(4096)
    const data = Buffer.from(JSON.stringify(value))
    const key = "private-account"
    const caller = { window: 17, port: 23 }
    const request = {
      ...caller,
      action: "storageImport" as const,
      id: f.purge.id,
      serverID: f.serverID,
      digest: f.a.digest,
      target: f.target,
      key,
      bytes: data.length,
      snapshotDigest: createHash("sha256")
        .update(JSON.stringify([key, value]) + "\n")
        .digest("hex"),
    }
    expect((yield* Effect.exit(f.send(request)))._tag).toBe("Failure")
    yield* f.send(f.approve((yield* f.preview(f.purge)).ticket))
    for (const change of [{ bytes: 65537 }, { serverID: "other" }, { digest: f.b.digest }])
      expect((yield* Effect.exit(f.send({ ...request, ...change })))._tag).toBe("Failure")
    const upload = Effect.fnUntraced(function* (snapshotDigest: string) {
      const result = yield* f.send({ ...request, snapshotDigest })
      expect(result.action).toBe(request.action)
      if (result.action !== request.action) throw new Error("missing import preview")
      const reply: LifecycleFrame = { v: 2, id: randomUUID(), leaseID: f.state.lease.leaseID, type: "result", result }
      expect(decodeLifecycleFrame(JSON.stringify(reply))).toEqual(reply)
      expect(result.preview).toMatchObject({ importing: true, keyCount: 1, totalBytes: data.length + key.length })
      expect(JSON.stringify(result)).not.toContain(key)
      const ticket = result.ticket
      for (let offset = 0; offset < data.length; offset += storagePartBytes) {
        const bytes = data.subarray(offset, offset + storagePartBytes)
        const command = { action: "storagePart" as const, ...caller, ticket, offset, data: bytes.toString("base64") }
        const frame: LifecycleFrame = {
          v: 2,
          id: randomUUID(),
          leaseID: f.state.lease.leaseID,
          type: "control",
          command,
        }
        expect(Buffer.byteLength(JSON.stringify(frame)) + 1).toBeLessThanOrEqual(8192)
        expect(decodeLifecycleFrame(JSON.stringify(frame))).toEqual(frame)
        expect((yield* Effect.exit(f.send({ ...command, port: 24 })))._tag).toBe("Failure")
        expect(yield* f.send(command)).toEqual({ action: "storagePart", offset: offset + bytes.length })
        expect((yield* Effect.exit(f.send(command)))._tag).toBe("Failure")
      }
      return f.approve(ticket)
    })
    expect(yield* f.send(yield* upload("0".repeat(64)))).toMatchObject({ outcome: "content_changed" })
    expect(yield* f.get(f.source)).toEqual({ found: false })
    const changed = yield* upload(request.snapshotDigest)
    yield* f.set(f.source, "new data")
    expect(yield* f.send(changed)).toMatchObject({ outcome: "content_changed" })
    expect(yield* f.get(f.source)).toEqual({ found: true, value: "new data" })
    yield* f.send(f.approve((yield* f.preview(f.purge)).ticket))
    const accepted = yield* upload(request.snapshotDigest)
    expect(yield* f.send(accepted)).toMatchObject({ outcome: "committed" })
    expect(f.database.operation(accepted.operation)).toMatchObject({ action: "storage_import", result: "committed" })
    expect((yield* Effect.exit(f.send(accepted)))._tag).toBe("Failure")
    expect(yield* f.get(f.source)).toEqual({ found: true, value })
    expect(yield* f.get(f.destination)).toEqual({ found: false })
    expect(yield* f.get(f.other)).toEqual({ found: true, value: "other-folder" })
  }),
)

posix("a private storage approval is one-use and bound to the window, lease, content and destination approval", () =>
  Effect.gen(function* () {
    const f = yield* storageSetup()
    const ticket = (yield* f.preview(f.purge)).ticket
    for (const mismatch of [{ port: 55 }, { window: 22 }, { ticket: randomUUID() }])
      expect((yield* Effect.exit(f.send({ ...f.approve(ticket), ...mismatch })))._tag).toBe("Failure")
    f.state.lease.leaseID = randomUUID()
    expect((yield* Effect.exit(f.send(f.approve(ticket))))._tag).toBe("Failure")
    const outdatedCopy = f.approve((yield* f.preview(f.migrate)).ticket)
    yield* f.set(f.source, "changed-secret")
    expect(yield* f.send(outdatedCopy)).toMatchObject({ outcome: "content_changed" })
    expect(yield* f.get(f.destination)).toEqual({ found: false })
    const stale = f.approve((yield* f.preview(f.purge)).ticket)
    yield* f.set(f.source, "updated-secret")
    expect(yield* f.send(stale)).toMatchObject({ outcome: "content_changed" })
    expect(f.database.operation(stale.operation)).toMatchObject({ result: "failed", reason: "content_changed" })
    expect((yield* Effect.exit(f.send(stale)))._tag).toBe("Failure")
    expect(yield* f.get(f.source)).toEqual({ found: true, value: "updated-secret" })
    const changed = f.approve((yield* f.preview(f.migrate)).ticket)
    yield* f.send({
      action: "revoke",
      target: f.target,
      id: f.purge.id,
      digest: f.b.digest,
      before: f.database.store.list(f.target)[0],
      window: 17,
      port: 23,
      confirmed: Date.now(),
      operation: randomUUID(),
    })
    const revoked = { action: "storagePreview" as const, window: 18, port: 24, target: f.target, subject: f.migrate }
    expect((yield* Effect.exit(f.send(revoked)))._tag).toBe("Failure")
    expect((yield* f.b.apply()).status).toBe(200)
    expect(yield* f.send(changed)).toMatchObject({ outcome: "content_changed" })
    expect(yield* f.get(f.destination)).toEqual({ found: false })
    const different = yield* f.install("3", "acme.different")
    expect((yield* Effect.exit(f.preview({ ...f.migrate, toDigest: different.digest })))._tag).toBe("Failure")
    expect(
      (yield* Effect.exit(f.send({ ...f.list, target: { ...f.target, directory: AbsolutePath.make(f.test.other) } })))
        ._tag,
    ).toBe("Failure")
  }),
)

posix("a rejected storage audit rolls back both overwrite and purge and records only version metadata", () =>
  Effect.gen(function* () {
    const f = yield* storageSetup()
    yield* f.set(f.destination, "original-value")
    // Install the fault on the existing exclusively owned fixture connection only.
    const db = f.database["db"]
    db.exec(`CREATE TEMP TRIGGER reject_storage_audit BEFORE INSERT ON package_audit
      WHEN NEW.action IN ('storage_migrate','storage_purge') AND NEW.result='committed'
      BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END`)
    for (const subject of [f.migrate, f.purge]) {
      const command = f.approve((yield* f.preview(subject)).ticket)
      expect(yield* f.send(command)).toMatchObject({ outcome: "failed" })
      expect(yield* f.get(f.source)).toEqual({ found: true, value: "fixture-secret" })
      expect(yield* f.get(f.destination)).toEqual({ found: true, value: "original-value" })
      const rows = db.prepare("SELECT * FROM package_audit WHERE operation=? ORDER BY audit_id").all(command.operation)
      const digests = subject.kind === "migrate" ? [f.b.digest, f.a.digest] : [f.a.digest]
      expect(rows.map((row) => [row.digest, row.result, row.reason])).toEqual([
        ...digests.map((digest) => [digest, "admitted", null]),
        ...digests.map((digest) => [digest, "failed", "failed"]),
      ])
      for (const value of [
        "private-account",
        "fixture-secret",
        "original-value",
        command.ticket,
        "fixture audit failure",
      ])
        expect(JSON.stringify(rows)).not.toContain(value)
    }
  }),
)

posix("ordinary lifecycle writes bind native capabilities, reserve before async validation, and reject replay", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const install = { ...f.base, command: f.command("install"), source: f.bytes.toString("base64") }
    const forged = lifecycleProof(f.state.lease.readKey, f.state.lease.leaseID, install, f.manifest.capabilities)
    expect((yield* f.request(install, f.manifest.capabilities, forged)).status).toBe(401)
    const damaged = { ...install, command: f.command("install"), source: "YQ==" }
    expect((yield* f.request(damaged)).status).toBe(400)
    expect((yield* f.request({ ...damaged, source: install.source })).status).toBe(401)
    expect(f.database.store.list(f.target)).toEqual([])
    expect((yield* f.request(install, ["server.rpc"])).status).toBe(400)
    expect(f.database.operation(install.command.operation)).toBeUndefined()
    const fresh = { ...install, command: f.command("install") }
    expect((yield* f.request(fresh)).status).toBe(200)
    expect(f.database.operation(fresh.command.operation)).toMatchObject({ action: "install", result: "committed" })
    expect((yield* f.request(fresh)).status).toBe(401)
    expect((yield* f.apply("enable")).status).toBe(200)
    expect(f.database.store.list(f.target)).toMatchObject([{ enabled: true }])
  }),
)

posix("a lifecycle approval never admits server execution or materializes unadmitted bytes", () =>
  Effect.gen(function* () {
    const f = yield* setup(true)
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(400)
    expect(f.database.store.list(f.target)).toMatchObject([{ enabled: false }])
    expect(Context.get(f.test.local, ManagedPackages.Service).list()).toEqual([])
    expect(existsSync(path.join(LocalPackageRuntime.managedPackageCacheRoot(f.manifest.id), f.digest))).toBe(false)
  }),
)

posix("the runtime generation survives a confirming lease and is permanently fenced before withdrawal", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    const release = f.database.store.list(f.target)[0].selected
    const old = f.grant.lifecycle.current(f.target, release, false)
    expect(old()).toBe(true)
    f.state.active = false
    expect(old()).toBe(true)
    expect((yield* f.request(f.base)).status).toBe(401)
    f.state.active = true
    f.state.lease.leaseID = randomUUID()
    f.grant.fence(f.target, release.id)
    expect(old()).toBe(false)
    expect(f.grant.lifecycle.current(f.target, release, false)()).toBe(true)
    const disable = { ...f.base, command: f.command("disable") }
    // A stale before fails persistence, while the already-issued runtime generation remains fenced.
    const active = f.grant.lifecycle.current(f.target, release, false)
    expect((yield* f.request({ ...disable, command: { ...disable.command, before: null } })).status).toBe(400)
    expect(active()).toBe(false)
    expect(f.database.store.list(f.target)).toMatchObject([{ enabled: true }])
    expect((yield* f.apply("disable")).status).toBe(200)
  }),
)

posix("a rejected switch preserves the live generation until the replacement commits", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    const original = f.database.store.list(f.target)[0].selected
    const current = f.grant.lifecycle.current(f.target, original, false)
    const bytes = yield* f.pack("2")
    const candidate = { version: "2", digest: createHash("sha256").update(bytes).digest("hex") }
    const install = { ...f.base, command: { ...f.command("install"), ...candidate }, source: bytes.toString("base64") }
    expect((yield* f.request(install)).status).toBe(200)
    const change = () => f.request({ ...f.base, command: { ...f.command("switch"), ...candidate } })
    expect(current()).toBe(true)
    const db = f.database["db"]
    db.exec(`CREATE TEMP TRIGGER reject_switch BEFORE INSERT ON package_audit
      WHEN NEW.action='switch' BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END`)
    expect((yield* change()).status).toBe(400)
    expect(f.database.store.list(f.target)[0].selected).toEqual(original)
    expect(current()).toBe(true)
    db.exec("DROP TRIGGER reject_switch")
    expect((yield* change()).status).toBe(200)
    expect(current()).toBe(false)
    expect(f.database.store.list(f.target)[0].selected).toMatchObject(candidate)
    expect((yield* f.apply("restore")).status).toBe(200)
    expect(f.grant.lifecycle.current(f.target, original, false)()).toBe(true)
    expect(current()).toBe(false)
  }),
)

posix("withdrawal of a missing stored target never creates a Location graph", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    const ref = Location.Ref.make({ directory: f.target.directory })
    yield* f.test.locations.invalidate(ref)
    yield* Effect.promise(() => rename(f.target.directory, f.target.directory + "-moved"))
    const before = Array.from(yield* RcMap.keys(f.test.locations.rcMap))
    expect((yield* f.apply("disable")).status).toBe(200)
    expect(f.database.store.list(f.target)).toMatchObject([{ enabled: false }])
    expect((yield* f.apply("remove")).status).toBe(200)
    expect(f.database.store.list(f.target)).toEqual([])
    expect(Array.from(yield* RcMap.keys(f.test.locations.rcMap))).toEqual(before)
    expect(Option.isNone(yield* f.test.locations.contextEffectOption(ref))).toBe(true)
  }),
)

posix("ordinary management reads require an exact registered target and physical identity", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const child = path.join(f.target.directory, "child")
    yield* Effect.promise(() => mkdir(child))
    const read = (directory: string) => {
      const body = { instance: f.base.instance, directory }
      return Effect.promise(() =>
        f.test.handler(
          new Request("http://omnixa.local/api/local-package-binding", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Basic " + btoa("omnixa:secret"),
              "x-omnixa-management-proof": managementReadProof(f.state.lease.readKey, body),
            },
            body: JSON.stringify(body),
          }),
        ),
      )
    }
    expect((yield* read(f.target.directory)).status).toBe(200)
    const before = Array.from(yield* RcMap.keys(f.test.locations.rcMap))
    expect((yield* read(child)).status).toBe(400)
    expect(Array.from(yield* RcMap.keys(f.test.locations.rcMap))).toEqual(before)
    yield* Effect.promise(async () => {
      await rename(f.target.directory, f.target.directory + "-old")
      await mkdir(f.target.directory)
    })
    expect((yield* read(f.target.directory)).status).toBe(400)
    const changed = { ...f.target, project: { ...f.target.project, canonical: AbsolutePath.make(child) } }
    expect(f.management.target?.valid(changed)).toBe(false)
  }),
)

posix("a confirmed preference cannot cross a release, activation, disable or a replacement registration", () =>
  Effect.gen(function* () {
    const f = yield* setup(true)
    const rpc = Context.get(f.test.local, Rpc.Service)
    const domain = Rpc.define({
      id: "acme.lifecycle.preferences",
      events: {},
      methods: { save: { input: Schema.Struct({ enabled: Schema.Boolean }), output: Schema.Boolean } },
    })
    const service = "acme.lifecycle.server"
    const archive = yield* Effect.promise(async () => {
      const writer = new ZipWriter(new Uint8ArrayWriter())
      const manifest = { ...f.manifest, management: { rpc: domain.id } }
      await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
      await writer.add("server/index.js", new TextReader("export default {}"))
      return Buffer.from(await writer.close())
    })
    const digest = createHash("sha256").update(archive).digest("hex")
    const id = f.manifest.id
    f.database.approve({
      target: f.target,
      id,
      version: f.manifest.version,
      digest,
      capabilities: f.manifest.capabilities,
      source: "test",
      operation: randomUUID(),
    })
    const select = Effect.fnUntraced(function* (action: "install" | "enable" | "disable") {
      const plan = yield* Effect.promise(() =>
        f.database.store.prepare(
          f.target,
          { ...f.command(action), digest },
          action === "install" ? archive : undefined,
        ),
      )
      plan.commit()
    })
    yield* select("install")
    yield* select("enable")
    const authority = grantManagementExecution({
      source: () => f.state,
      database: f.database,
      policy: [{ packageID: id, digest, rpcID: domain.id, methods: [], writes: ["save"] }],
    })
    const calls: string[] = []
    const install = Effect.fnUntraced(function* (release: string, activationGeneration: string, label: string) {
      const guard = { packageID: id, digest: release, pluginID: service, activationGeneration }
      const registration = yield* rpc
        .registerOwned(
          domain,
          {
            save: (input) =>
              Effect.sync(() => {
                calls.push(label)
                return input.enabled
              }),
          },
          {
            ...guard,
            managedPackage: { id, digest: release, managementRpc: domain.id, current: () => true },
            active: () => true,
          },
        )
        .pipe(Effect.orDie)
      return { guard, registration }
    })
    const input = { enabled: true }
    const inputDigest = managementInputDigest(input)
    if (!inputDigest) throw new Error("missing input digest")
    const confirm = Effect.fnUntraced(function* (guard: Rpc.ManagedGuard) {
      const binding = yield* rpc.recordManagedRegistration(domain.id, guard)
      if (binding === "missing" || binding === "changed") throw new Error("missing current binding")
      const lease = f.state.lease
      const token = managementWriteToken(lease.executionKey, {
        v: 2,
        instance: lease.instance,
        leaseID: lease.leaseID,
        windowID: 1,
        mountID: "mount-1",
        epoch: 1,
        serverAttempt: 1,
        ...guard,
        pluginID: service,
        registrationID: binding.registrationID,
        directory: f.target.directory,
        rpcID: domain.id,
        method: "save",
        nonce: randomUUID(),
        expiresAt: Date.now() + 5000,
        confirmedAt: Date.now(),
        extensionID: "acme.preferences.panel",
        contentDigest: "a".repeat(64),
        revision: 1,
        project: f.target.project,
        inputDigest,
      })
      return { token, input, guard, rpc, location: f.target, rpcID: domain.id, method: "save" }
    })
    for (const change of ["switch", "restart", "disable", "registrant"]) {
      const generation = randomUUID()
      const a = yield* install(digest, generation, "A")
      const request = yield* confirm(a.guard)
      const grant = yield* authority.entry(request)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const before = Effect.gen(function* () {
        yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
        yield* authority.beforeDispatch(grant)
      })
      const pending = yield* rpc.call(domain.id, "save", input, a.guard, before).pipe(Effect.flip, Effect.forkChild)
      yield* Deferred.await(started)
      yield* a.registration.dispose
      if (change === "disable") yield* select("disable")
      const next =
        change === "disable"
          ? undefined
          : yield* install(
              change === "switch" ? "b".repeat(64) : digest,
              change === "registrant" ? generation : randomUUID(),
              change,
            )
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(pending)).type).toBe("rpc.management_unauthorized")
      expect((yield* authority.entry(request).pipe(Effect.flip)).type).toBe("rpc.management_unauthorized")
      expect((yield* rpc.call(domain.id, "save", input, a.guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
      expect(calls).toEqual([])
      if (next) yield* next.registration.dispose
      if (change === "disable") yield* select("enable")
    }
    const current = yield* install(digest, randomUUID(), "fresh")
    const fresh = yield* confirm(current.guard)
    const grant = yield* authority.entry(fresh)
    expect(yield* rpc.call(domain.id, "save", input, current.guard, authority.beforeDispatch(grant))).toBe(true)
    yield* authority.finish(grant, true)
    expect((yield* authority.entry(fresh).pipe(Effect.flip)).type).toBe("rpc.management_unauthorized")
    expect(calls).toEqual(["fresh"])
  }),
)

posix("management execution rechecks the complete registered target before the selected handler dispatches", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const rpc = Context.get(f.test.local, Rpc.Service)
    const calls: string[] = []
    const domain = Rpc.define({
      id: "acme.lifecycle.rpc",
      events: {},
      methods: {
        read: { input: Schema.Struct({}), output: Schema.Int },
      },
    })
    const guard = {
      packageID: f.manifest.id,
      digest: f.digest,
      pluginID: "acme.lifecycle.server",
      activationGeneration: "activation-1",
    }
    yield* rpc
      .registerOwned(
        domain,
        {
          read: () =>
            Effect.sync(() => {
              calls.push("read")
              return 1
            }),
        },
        {
          ...guard,
          managedPackage: { id: guard.packageID, digest: guard.digest, managementRpc: domain.id, current: () => true },
          active: () => true,
        },
      )
      .pipe(Effect.orDie)
    const registration = yield* rpc.recordManagedRegistration(domain.id, guard)
    if (registration === "missing" || registration === "changed") throw new Error("registration missing")
    const authority = grantManagementExecution({
      source: () => f.state,
      database: f.database,
      policy: [{ packageID: guard.packageID, digest: guard.digest, rpcID: domain.id, methods: ["read"] }],
    })
    const claims = {
      v: 1 as const,
      instance: f.state.lease.instance,
      leaseID: f.state.lease.leaseID,
      windowID: 1,
      mountID: "mount-1",
      epoch: 1,
      serverAttempt: 1,
      directory: f.target.directory,
      ...guard,
      registrationID: registration.registrationID,
      rpcID: domain.id,
      method: "read",
      nonce: randomUUID(),
      expiresAt: Date.now() + 10_000,
    }
    const entry = (location: typeof f.target, nonce = randomUUID()) =>
      authority.entry({
        token: managementExecutionToken(f.state.lease.executionKey, { ...claims, nonce }),
        rpcID: domain.id,
        method: "read",
        guard,
        location,
        rpc,
      })
    const wrongProject = { ...f.target, project: { ...f.target.project, id: "project-other" } }
    expect(
      (yield* Effect.exit(
        authority.entry({
          token: managementExecutionToken(f.state.lease.executionKey, claims),
          rpcID: domain.id,
          method: "read",
          guard,
          location: wrongProject,
          rpc,
        }),
      ))._tag,
    ).toBe("Failure")
    const admitted = yield* entry(f.target)
    expect(yield* rpc.call(domain.id, "read", {}, guard, authority.beforeDispatch(admitted))).toBe(1)
    const delayed = yield* entry(f.target)
    yield* Effect.promise(async () => {
      await rename(f.target.directory, f.target.directory + "-replaced")
      await mkdir(f.target.directory)
    })
    expect((yield* Effect.exit(rpc.call(domain.id, "read", {}, guard, authority.beforeDispatch(delayed))))._tag).toBe(
      "Failure",
    )
    expect(calls).toEqual(["read"])
  }),
)

posix("listing, binding and static installation leave a cold target cold", () =>
  Effect.gen(function* () {
    const f = yield* setup(true)
    const ref = Location.Ref.make({ directory: f.target.directory })
    yield* f.test.locations.invalidate(ref)
    expect((yield* f.request(f.base)).status).toBe(200)
    expect((yield* f.apply("install")).status).toBe(200)
    const response = yield* Effect.promise(() =>
      f.test.handler(
        new Request("http://omnixa.local/api/local-package-binding", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: "Basic " + btoa("omnixa:secret"),
            "x-omnixa-management-proof": managementReadProof(f.state.lease.readKey, f.base),
          },
          body: JSON.stringify(f.base),
        }),
      ),
    )
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      packages: [{ enabled: false }],
      active: [],
      serverPackages: [],
    })
    expect(Option.isNone(yield* f.test.locations.contextEffectOption(ref))).toBe(true)
  }),
)

posix(
  "private registration freezes the selected directory and retires each changed scope without building a graph",
  () =>
    Effect.gen(function* () {
      const f = yield* setup()
      const other = yield* tmpdirScoped("omnixa-lifecycle-target-")
      const directory = AbsolutePath.make(path.join(other.path, "project"))
      yield* Effect.promise(() => mkdir(directory))
      const inspect = { action: "inspect" as const, directory }
      const first = yield* f.send(inspect)
      if (first.action !== "inspect") throw new Error("wrong action")
      const confirmation = () => ({ operation: randomUUID(), confirmed: Date.now(), window: 1, port: 2 })
      const register = { ...first, action: "register" as const, ...confirmation() }
      expect(f.database.activeRoots()).not.toContain(directory)
      yield* Effect.promise(async () => {
        await rename(directory, directory + "-old")
        await mkdir(directory)
      })
      expect((yield* Effect.exit(f.send(register)))._tag).toBe("Failure")
      expect(f.database.operation(register.operation)).toBeUndefined()
      const current = yield* f.send(inspect)
      if (current.action !== "inspect") throw new Error("wrong action")
      const fresh = { ...current, action: "register" as const, ...confirmation() }
      expect((yield* Effect.exit(f.send({ ...fresh, operation: register.operation })))._tag).toBe("Failure")
      expect(yield* f.send(fresh)).toEqual({ action: "register", operation: fresh.operation })
      expect(f.actions.retired).toBe(1)
      expect(f.database.activeRoots()).toContain(directory)
      expect(yield* f.send({ action: "operation", operation: fresh.operation })).toEqual({
        action: "operation",
        committed: true,
      })
      yield* Effect.promise(() => rename(directory, directory + "-gone"))
      const withdraw = {
        action: "withdraw" as const,
        target: fresh.target,
        registration: fresh.operation,
        ...confirmation(),
      }
      expect(yield* f.send(withdraw)).toEqual({ action: "withdraw", operation: withdraw.operation })
      expect(f.actions.retired).toBe(2)
      expect(f.database.registeredTargets().some((row) => row.target.directory === directory)).toBe(false)
      expect(Option.isNone(yield* f.test.locations.contextEffectOption(Location.Ref.make({ directory })))).toBe(true)
    }),
)

posix("registration refuses an oversized target list before commit and still allows withdrawal", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    const root = yield* tmpdirScoped("omnixa-target-limit-")
    const register = Effect.fnUntraced(function* (name: string) {
      const directory = AbsolutePath.make(path.join(root.path, name, ...Array(7).fill("a".repeat(192))))
      yield* Effect.promise(() => mkdir(directory, { recursive: true }))
      const current = yield* f.send({ action: "inspect", directory })
      if (current.action !== "inspect") throw new Error("wrong action")
      return {
        ...current,
        action: "register" as const,
        operation: randomUUID(),
        confirmed: Date.now(),
        window: 1,
        port: 2,
      }
    })
    const first = yield* register("one")
    yield* f.send(first)
    const second = yield* register("two")
    expect((yield* Effect.exit(f.send(second)))._tag).toBe("Failure")
    expect(f.database.operation(second.operation)).toBeUndefined()
    expect(f.database.activeRoots()).not.toContain(second.target.directory)
    expect(f.actions.retired).toBe(1)
    yield* f.send({
      action: "withdraw",
      target: first.target,
      registration: first.operation,
      operation: randomUUID(),
      confirmed: Date.now(),
      window: 1,
      port: 2,
    })
    expect(f.database.activeRoots()).toEqual([f.target.directory])
  }),
)

posix("re-registering a replaced directory removes old contributions without reviving their generation", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    const before = f.database.store.list(f.target)[0]
    const running = f.grant.lifecycle.current(f.target, before.selected, false)
    const skills = Context.get(f.test.local, Skill.Service)
    const directory = f.target.directory
    const register = Effect.gen(function* () {
      const current = yield* f.send({ action: "inspect", directory })
      if (current.action !== "inspect") throw new Error("wrong action")
      const operation = randomUUID()
      const command = { ...current, action: "register" as const, operation, confirmed: Date.now(), window: 1, port: 2 }
      expect(yield* f.send(command)).toEqual({ action: "register", operation })
    })
    yield* register
    expect(skills.hasPackage(f.manifest.id)).toBe(true)
    expect(running()).toBe(true)
    yield* Effect.promise(async () => {
      await rename(directory, directory + "-previous")
      await mkdir(directory)
    })
    yield* register
    expect(f.database.store.list(f.target)).toEqual([{ ...before, enabled: false }])
    expect(skills.hasPackage(f.manifest.id)).toBe(false)
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    expect(skills.hasPackage(f.manifest.id)).toBe(true)
    expect(running()).toBe(false)
  }),
)

posix("private approval withdrawal fences a live package and leaves its stored selection disabled", () =>
  Effect.gen(function* () {
    const f = yield* setup()
    expect((yield* f.apply("install")).status).toBe(200)
    expect((yield* f.apply("enable")).status).toBe(200)
    const before = f.database.store.list(f.target)[0]
    const running = f.grant.lifecycle.current(f.target, before.selected, false)
    const revoke = {
      action: "revoke" as const,
      target: f.target,
      before,
      id: before.selected.id,
      digest: before.selected.digest,
      operation: randomUUID(),
      confirmed: Date.now(),
      window: 1,
      port: 2,
    }
    expect(running()).toBe(true)
    expect(Context.get(f.test.local, Skill.Service).hasPackage(f.manifest.id)).toBe(true)
    expect(yield* f.send(revoke)).toEqual({ action: "revoke", operation: revoke.operation })
    expect(running()).toBe(false)
    expect(f.database.store.list(f.target)).toEqual([{ ...before, enabled: false }])
    expect(f.database.policy.approvedDigests(f.target)).toEqual([])
    expect(Context.get(f.test.local, Skill.Service).hasPackage(f.manifest.id)).toBe(false)
    const retry = { ...f.base, command: f.command("enable") }
    expect((yield* f.request(retry)).status).toBe(400)
    expect(f.database.operation(retry.command.operation)).toBeUndefined()
    expect(f.database.store.list(f.target)).toEqual([{ ...before, enabled: false }])
    expect(Context.get(f.test.local, Skill.Service).hasPackage(f.manifest.id)).toBe(false)
    expect(f.database.operation(revoke.operation)).toMatchObject({ action: "revoke_approval", result: "committed" })
    expect(f.actions.retired).toBe(0)
    expect((yield* f.apply("install")).status).toBe(200)
    expect(f.database.store.list(f.target)).toEqual([{ ...before, enabled: false }])
    expect(f.database.policy.approvedDigests(f.target)).toEqual([f.digest])
    expect((yield* f.apply("enable")).status).toBe(200)
    expect(Context.get(f.test.local, Skill.Service).hasPackage(f.manifest.id)).toBe(true)
    expect(running()).toBe(false)
  }),
)
