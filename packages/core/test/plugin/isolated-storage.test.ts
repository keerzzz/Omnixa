import { expect } from "bun:test"
import { Database } from "@omnixa/core/database/database"
import { KV } from "@omnixa/core/kv"
import { IsolatedStorage } from "@omnixa/core/plugin/isolated-storage"
import type { IsolatedSession } from "@omnixa/core/plugin/isolated-session"
import { AbsolutePath } from "@omnixa/schema/schema"
import { WorkspaceID } from "@omnixa/schema/workspace-id"
import type { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Deferred, Effect, Fiber } from "effect"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Database.node, KV.node])))
const identity: IsolatedStorage.Identity = {
  packageID: "storage.pkg",
  serverID: "storage.server",
  location: { directory: AbsolutePath.make("/isolated/storage") },
  digest: "a".repeat(64),
}
const digestB = "b".repeat(64)
const digestC = "c".repeat(64)
const context = (): IsolatedSession.Context => ({
  inflight: "host-1",
  origin: {},
  permissions: ["server.storage"],
  deadline: Date.now() + 60_000,
  signal: new AbortController().signal,
})
const request = (method: string, input: PluginHostProtocol.Json): PluginHostProtocol.HostRequest => ({
  service: "storage",
  method,
  input,
})
const open = (value = identity, current = () => true) => IsolatedStorage.create({ identity: value, current })
const native = (overrides: Partial<IsolatedStorage.MaintenanceInput> = {}) =>
  IsolatedStorage.maintenance({
    target: identity,
    valid: () => true,
    authorization: () => "grant-1",
    confirm: async () => true,
    ...overrides,
  })

it.effect("binds every namespace dimension and preserves data for a new generation without reading legacy keys", () =>
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const legacy =
      "plugin:" +
      identity.serverID
        .split("")
        .map((value) => value.charCodeAt(0).toString(16).padStart(4, "0"))
        .join("") +
      ":account"
    yield* kv.set(legacy, { legacy: true })
    const first = yield* open()
    expect(yield* first.handle(request("get", { key: "account" }), context())).toEqual({ found: false })
    yield* first.handle(request("set", { key: "account", value: null }), context())
    expect(yield* first.handle(request("get", { key: "account" }), context())).toEqual({ found: true, value: null })
    const dimensions = [
      { ...identity, packageID: "storage.pkg.other" },
      { ...identity, serverID: "storage.server.other" },
      { ...identity, location: { directory: AbsolutePath.make("/isolated/storage/other") } },
      {
        ...identity,
        location: { directory: identity.location.directory, workspaceID: WorkspaceID.make("wrk_storage") },
      },
      { ...identity, digest: digestB },
    ]
    yield* Effect.forEach(dimensions, (value) =>
      Effect.gen(function* () {
        const other = yield* open(value)
        expect(yield* other.handle(request("get", { key: "account" }), context())).toEqual({ found: false })
        yield* other.handle(request("set", { key: "account", value: "isolated" }), context())
      }),
    )
    const restarted = yield* open()
    expect(yield* restarted.handle(request("get", { key: "account" }), context())).toEqual({ found: true, value: null })
    expect(yield* kv.get(legacy)).toEqual({ legacy: true })
    const retained = yield* IsolatedStorage.retained(identity.location)
    expect(retained).toHaveLength(4)
    expect(retained).toContainEqual({ packageID: identity.packageID, serverID: identity.serverID, digest: digestB })
    expect(yield* IsolatedStorage.retained(dimensions[3].location)).toEqual([
      { packageID: identity.packageID, serverID: identity.serverID, digest: identity.digest },
    ])
    expect(yield* restarted.handle(request("scan", { prefix: "" }), context())).toEqual({
      entries: [{ key: "account", value: null }],
    })
  }),
)

it.effect("keeps delimiter, Unicode and lone-surrogate keys distinct and paginates within one namespace", () =>
  Effect.gen(function* () {
    const store = yield* open()
    yield* Effect.forEach(["alpha", "alpine", "beta", "%_:/雪/", "lone-\ud800", "lone-�"], (key) =>
      store.handle(request("set", { key, value: key }), context()),
    )
    expect(yield* store.handle(request("scan", { prefix: "al", limit: 1 }), context())).toEqual({
      entries: [{ key: "alpha", value: "alpha" }],
      next: "alpha",
    })
    expect(yield* store.handle(request("scan", { prefix: "al", after: "alpha", limit: 1 }), context())).toEqual({
      entries: [{ key: "alpine", value: "alpine" }],
    })
    expect(yield* store.handle(request("scan", { prefix: "%_:/雪/" }), context())).toEqual({
      entries: [{ key: "%_:/雪/", value: "%_:/雪/" }],
    })
    expect(yield* store.handle(request("get", { key: "lone-\ud800" }), context())).toEqual({
      found: true,
      value: "lone-\ud800",
    })
    expect(yield* store.handle(request("get", { key: "lone-�" }), context())).toEqual({ found: true, value: "lone-�" })
    yield* store.handle(request("remove", { key: "alpha" }), context())
    yield* store.handle(request("remove", { key: "alpha" }), context())
    expect(yield* store.handle(request("get", { key: "alpha" }), context())).toEqual({ found: false })
  }),
)

it.effect("rejects identity injection, invalid keys, oversized JSON and unavailable instances before writing", () =>
  Effect.gen(function* () {
    const state = { active: true }
    const store = yield* open(identity, () => state.active)
    const invalid: PluginHostProtocol.Json[] = [
      { key: "", value: 0 },
      { key: "x".repeat(129), value: 0 },
      { key: "k", value: 0, packageID: "other" },
      { key: "k", value: "雪".repeat(22_000) },
      { key: "k", value: Number.NaN },
    ]
    for (const input of invalid)
      expect(yield* Effect.flip(store.handle(request("set", input), context()))).toBeInstanceOf(IsolatedStorage.Failure)
    expect(yield* store.handle(request("scan", { prefix: "" }), context())).toEqual({ entries: [] })
    const controller = new AbortController()
    controller.abort()
    for (const scope of [
      { ...context(), signal: controller.signal },
      { ...context(), deadline: 1 },
      { ...context(), permissions: [] },
    ])
      expect((yield* Effect.flip(store.handle(request("set", { key: "k", value: 1 }), scope))).code).toBe(
        "storage_unavailable",
      )
    state.active = false
    expect(store.allow(request("get", { key: "k" }))).toBe(false)
    expect((yield* Effect.flip(store.handle(request("set", { key: "k", value: 1 }), context()))).code).toBe(
      "storage_unavailable",
    )
    state.active = true
    expect(store.allow({ service: "storage", method: "purge", input: {} }, context())).toBe(false)
    expect(store.allow({ service: "credential", method: "get", input: {} }, context())).toBe(false)
    expect(yield* store.handle(request("scan", { prefix: "" }), context())).toEqual({ entries: [] })
  }),
)

it.effect("enforces digest quota across concurrent instances, charges UTF-8 keys and releases replaced bytes", () =>
  Effect.gen(function* () {
    const first = yield* open()
    const second = yield* open()
    const value = "x".repeat(IsolatedStorage.limits.valueBytes - 2)
    const outcomes = yield* Effect.forEach(
      Array.from({ length: 16 }, (_, index) => index),
      (index) =>
        (index % 2 ? first : second)
          .handle(request("set", { key: String(index).padStart(2, "0"), value }), context())
          .pipe(
            Effect.map(() => "stored"),
            Effect.catch((error) => Effect.succeed(error.code)),
          ),
      { concurrency: "unbounded" },
    )
    expect(outcomes.filter((outcome) => outcome === "stored")).toHaveLength(15)
    expect(outcomes.filter((outcome) => outcome === "digest_quota_exceeded")).toHaveLength(1)
    yield* first.handle(
      request("set", {
        key: String(outcomes.findIndex((outcome) => outcome === "stored")).padStart(2, "0"),
        value: "short",
      }),
      context(),
    )
    yield* first.handle(request("set", { key: "extra", value }), context())
    const maintenance = yield* native()
    const preview = yield* maintenance.previewPurge(identity.digest)
    expect(preview.keyCount).toBe(16)
    expect(preview.totalBytes).toBe(
      15 * IsolatedStorage.limits.valueBytes + 2 * 15 + 5 + JSON.stringify("short").length,
    )
  }),
)

it.effect("rechecks generation after waiting for a real database transaction", () =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const state = { current: true }
    const store = yield* open(identity, () => state.current)
    const held = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const queued = yield* Deferred.make<void>()
    const holder = yield* Effect.forkScoped(
      database.db.transaction(
        () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(held, undefined)
            yield* Deferred.await(release)
          }),
        { behavior: "immediate" },
      ),
    )
    yield* Deferred.await(held)
    const write = yield* Effect.forkScoped(
      Effect.gen(function* () {
        yield* Deferred.succeed(queued, undefined)
        return yield* store.handle(request("set", { key: "late", value: 1 }), context()).pipe(Effect.flip)
      }),
    )
    yield* Deferred.await(queued)
    state.current = false
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(holder)
    expect((yield* Fiber.join(write)).code).toBe("storage_unavailable")
    const restarted = yield* open()
    expect(yield* restarted.handle(request("get", { key: "late" }), context())).toEqual({ found: false })
  }),
)

it.effect("enforces the cross-digest quota while keeping different targets independent", () =>
  Effect.gen(function* () {
    const stores = yield* Effect.forEach([identity.digest, digestB, digestC], (digest) => open({ ...identity, digest }))
    const value = "x".repeat(IsolatedStorage.limits.valueBytes - 2)
    yield* Effect.forEach([11, 11, 9], (count, digest) =>
      Effect.forEach(
        Array.from({ length: count }, (_, index) => index),
        (index) => stores[digest].handle(request("set", { key: String(index), value }), context()),
        { discard: true },
      ),
    )
    expect((yield* Effect.flip(stores[2].handle(request("set", { key: "next", value }), context()))).code).toBe(
      "target_quota_exceeded",
    )
    const maintenance = yield* native()
    const before = yield* maintenance.previewPurge(digestC)
    const migration = yield* maintenance.previewMigration(identity.digest, digestC)
    expect((yield* Effect.flip(maintenance.migrate(migration))).code).toBe("target_quota_exceeded")
    expect(yield* maintenance.previewPurge(digestC)).toEqual(before)
    expect(yield* maintenance.previewMigration(identity.digest, digestC)).toEqual(migration)
    const other = yield* open({ ...identity, serverID: "independent.server" })
    yield* other.handle(request("set", { key: "next", value }), context())
  }),
)

it.effect("limits scan response bytes including its real frame envelope and lets the next page make progress", () =>
  Effect.gen(function* () {
    const store = yield* open()
    yield* Effect.forEach(["a", "b", "c", "d", "e"], (key) =>
      store.handle(request("set", { key, value: "x".repeat(64 * 1024 - 2) }), context()),
    )
    const first = yield* store.handle(request("scan", { prefix: "", limit: 100 }), context())
    if (
      first === null ||
      Array.isArray(first) ||
      typeof first !== "object" ||
      !Array.isArray(first.entries) ||
      typeof first.next !== "string"
    )
      throw new Error("expected paged storage response")
    expect(first.entries).toHaveLength(3)
    expect(first.next).toBe("c")
    const second = yield* store.handle(request("scan", { prefix: "", after: first.next }), context())
    if (second === null || Array.isArray(second) || typeof second !== "object" || !Array.isArray(second.entries))
      throw new Error("expected storage response")
    expect(second.entries).toHaveLength(2)
    expect(second.next).toBeUndefined()
  }),
)

it.effect(
  "requires native confirmation and copies selected keys within one Location while preserving both digests",
  () =>
    Effect.gen(function* () {
      const source = yield* open()
      const target = yield* open({ ...identity, digest: digestB })
      yield* source.handle(request("set", { key: "copy", value: { count: 1 } }), context())
      yield* source.handle(request("set", { key: "retain", value: 2 }), context())
      yield* target.handle(request("set", { key: "existing", value: 3 }), context())
      const prompts: string[] = []
      const maintenance = yield* native({
        confirm: async (value) => {
          prompts.push(value.action)
          return true
        },
      })
      const preview = yield* maintenance.previewMigration(identity.digest, digestB, ["copy"])
      expect(preview).toMatchObject({
        packageID: identity.packageID,
        serverID: identity.serverID,
        location: identity.location,
        fromDigest: identity.digest,
        toDigest: digestB,
        keys: ["copy"],
        keyCount: 1,
        authorizationRevision: "grant-1",
      })
      expect(yield* maintenance.migrate(preview)).toMatchObject({ copiedKeys: 1 })
      expect(prompts).toEqual(["migrate"])
      expect(yield* target.handle(request("get", { key: "copy" }), context())).toEqual({
        found: true,
        value: { count: 1 },
      })
      expect(yield* target.handle(request("get", { key: "retain" }), context())).toEqual({ found: false })
      expect(yield* target.handle(request("get", { key: "existing" }), context())).toEqual({ found: true, value: 3 })
      expect(yield* source.handle(request("get", { key: "copy" }), context())).toEqual({
        found: true,
        value: { count: 1 },
      })
      const crossLocation = yield* native({
        target: { ...identity, location: { directory: AbsolutePath.make("/elsewhere") } },
      })
      expect((yield* Effect.flip(crossLocation.migrate(preview))).code).toBe("invalid_storage_selection")
      expect((yield* Effect.flip(maintenance.previewMigration(identity.digest, identity.digest))).code).toBe(
        "invalid_migration",
      )
      const unavailable = yield* native({ confirm: undefined })
      expect((yield* Effect.flip(unavailable.purge(yield* unavailable.previewPurge(identity.digest)))).code).toBe(
        "confirmation_unavailable",
      )
    }),
)

it.effect(
  "rejects equal-length source changes, new keys, authorization rotation and window loss during confirmation",
  () =>
    Effect.gen(function* () {
      const store = yield* open()
      const run = Effect.runPromiseWith(yield* Effect.context<Database.Service>())
      yield* store.handle(request("set", { key: "a", value: "old" }), context())
      const changed = yield* native({
        confirm: async () => {
          await run(store.handle(request("set", { key: "a", value: "new" }), context()))
          return true
        },
      })
      const before = yield* changed.previewPurge(identity.digest)
      expect((yield* Effect.flip(changed.purge(before))).code).toBe("content_changed")
      const after = yield* changed.previewPurge(identity.digest)
      expect(after.totalBytes).toBe(before.totalBytes)
      expect(after.snapshotDigest).not.toBe(before.snapshotDigest)
      expect(yield* store.handle(request("get", { key: "a" }), context())).toEqual({ found: true, value: "new" })
      const added = yield* native({
        confirm: async () => {
          await run(store.handle(request("set", { key: "b", value: 1 }), context()))
          return true
        },
      })
      expect((yield* Effect.flip(added.purge(yield* added.previewPurge(identity.digest)))).code).toBe("content_changed")
      const state = { revision: "grant-1", valid: true }
      const rotated = yield* native({
        authorization: () => state.revision,
        confirm: async () => {
          state.revision = "grant-2"
          return true
        },
      })
      expect(
        (yield* Effect.flip(rotated.migrate(yield* rotated.previewMigration(identity.digest, digestB)))).code,
      ).toBe("content_changed")
      const lostWindow = yield* native({
        valid: () => state.valid,
        confirm: async () => {
          state.valid = false
          return true
        },
      })
      expect((yield* Effect.flip(lostWindow.purge(yield* lostWindow.previewPurge(identity.digest)))).code).toBe(
        "confirmation_unavailable",
      )
      const target = yield* open({ ...identity, digest: digestB })
      expect(yield* target.handle(request("scan", { prefix: "" }), context())).toEqual({ entries: [] })
    }),
)

it.effect("does not delete or migrate until the host-native prompt settles and rejects a decline", () =>
  Effect.gen(function* () {
    const store = yield* open()
    yield* store.handle(request("set", { key: "a", value: 1 }), context())
    const asked = yield* Deferred.make<void>()
    const answer = Promise.withResolvers<boolean>()
    const run = Effect.runPromiseWith(yield* Effect.context<Database.Service>())
    const maintenance = yield* native({
      confirm: async () => {
        await run(Deferred.succeed(asked, undefined))
        return answer.promise
      },
    })
    const pending = run(maintenance.purge(yield* maintenance.previewPurge(identity.digest)).pipe(Effect.flip))
    yield* Deferred.await(asked)
    expect(yield* store.handle(request("get", { key: "a" }), context())).toEqual({ found: true, value: 1 })
    answer.resolve(false)
    expect((yield* Effect.promise(() => pending)).code).toBe("confirmation_declined")
    expect(yield* store.handle(request("get", { key: "a" }), context())).toEqual({ found: true, value: 1 })
  }),
)

it.effect("rejects an over-quota migration atomically and purges exactly the confirmed digest", () =>
  Effect.gen(function* () {
    const source = yield* open()
    const target = yield* open({ ...identity, digest: digestB })
    const value = "x".repeat(IsolatedStorage.limits.valueBytes - 2)
    yield* source.handle(request("set", { key: "a", value }), context())
    yield* source.handle(request("set", { key: "b", value }), context())
    yield* Effect.forEach(
      Array.from({ length: 15 }, (_, index) => String(index)),
      (key) => target.handle(request("set", { key, value }), context()),
    )
    const maintenance = yield* native()
    const before = yield* maintenance.previewPurge(digestB)
    expect(
      (yield* Effect.flip(maintenance.migrate(yield* maintenance.previewMigration(identity.digest, digestB)))).code,
    ).toBe("digest_quota_exceeded")
    expect(yield* maintenance.previewPurge(digestB)).toEqual(before)
    expect((yield* maintenance.previewPurge(identity.digest)).keyCount).toBe(2)
    expect(yield* maintenance.purge(yield* maintenance.previewPurge(identity.digest))).toMatchObject({ deletedKeys: 2 })
    expect(yield* source.handle(request("scan", { prefix: "" }), context())).toEqual({ entries: [] })
    expect(yield* maintenance.previewPurge(digestB)).toEqual(before)
  }),
)

it.effect("rolls back all copies, overwrites and deletions if the host cannot record the result", () =>
  Effect.gen(function* () {
    const source = yield* open()
    const destination = yield* open({ ...identity, digest: digestB })
    yield* source.handle(request("set", { key: "a", value: "copy" }), context())
    yield* source.handle(request("set", { key: "b", value: "replace" }), context())
    yield* destination.handle(request("set", { key: "b", value: "original" }), context())
    const attempts: string[] = []
    const maintenance = yield* native({
      audit: () => {
        attempts.push("write")
        throw new Error("audit unavailable")
      },
    })
    const before = yield* maintenance.previewPurge(identity.digest)
    const other = yield* maintenance.previewPurge(digestB)
    const migration = yield* maintenance.previewMigration(identity.digest, digestB)
    expect((yield* Effect.flip(maintenance.migrate(migration))).code).toBe("storage_unavailable")
    expect((yield* Effect.flip(maintenance.purge(before))).code).toBe("storage_unavailable")
    expect(attempts).toHaveLength(2)
    expect(yield* maintenance.previewPurge(identity.digest)).toEqual(before)
    expect(yield* maintenance.previewPurge(digestB)).toEqual(other)
  }),
)
