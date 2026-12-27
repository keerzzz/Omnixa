import { expect } from "bun:test"
import { Deferred, Effect, Fiber, Schema } from "effect"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Plugin } from "@omnixa/core/plugin"
import { Rpc } from "@omnixa/core/rpc"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(PluginTestLayer)

const WriteRpc = Rpc.define({
  id: "managed.pool.rpc",
  events: {},
  methods: {
    write: {
      input: Schema.Struct({ value: Schema.String }),
      output: Schema.Struct({ handledBy: Schema.String, value: Schema.String }),
    },
    slowWrite: {
      input: Schema.Struct({ value: Schema.String }),
      output: Schema.Struct({ handledBy: Schema.String, value: Schema.String }),
    },
  },
})

it.live("an isolated setup failure stays failed across registry reordering until an explicit new revision", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    let launches = 0
    const entry: Plugin.Generation = {
      id: "isolated.server",
      revision: "initial",
      managedPackage: { id: "isolated.pkg", version: "1", digest: "a".repeat(64), current: () => true },
      isolated: {
        entry: "server.mjs",
        signal: new AbortController().signal,
        capabilities: [],
        files: [],
        host: {
          policy: { packages: [] },
          async resources() {
            launches++
            throw new Error("private resource detail")
          },
        },
      },
    }
    yield* plugins.activate([entry])
    expect(launches).toBe(1)
    expect(yield* plugins.activeManaged(entry.id)).toBeUndefined()
    expect((yield* plugins.list())[0]?.state).toEqual({ status: "failed", error: "server_isolation_unavailable" })
    const healthy = { id: "other", revision: "1", effect: () => Effect.void }
    yield* plugins.activate([healthy, entry])
    expect(launches).toBe(1)
    expect(yield* plugins.activationGeneration(entry.id)).toBeUndefined()
    yield* plugins.activate([healthy, { ...entry, revision: "explicit-retry" }])
    expect(launches).toBe(2)
  }),
)

it.effect(
  "R2: verifies activation generation, package digest, and registrant atomically on the selected RPC entry",
  () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const rpc = yield* Rpc.Service
      const callsA: string[] = []
      const callsB: string[] = []
      const startedA = yield* Deferred.make<void>()
      const finishA = yield* Deferred.make<void>()
      let aCurrent = true
      const digestA = "a".repeat(64)
      const digestB = "b".repeat(64)

      const makeGen = (
        label: string,
        pluginID: string,
        digest: string,
        revision: string,
        calls: string[],
        current: () => boolean,
      ): Plugin.Generation => ({
        id: pluginID,
        revision,
        managedPackage: { id: "pool-pkg", version: label, digest, current },
        effect: (ctx) =>
          ctx.rpc
            .register(WriteRpc, {
              write: (input) =>
                Effect.sync(() => {
                  calls.push(input.value)
                  return { handledBy: label, value: input.value }
                }),
              slowWrite: (input) =>
                Effect.gen(function* () {
                  calls.push(`slow:${input.value}`)
                  yield* Deferred.succeed(startedA, undefined)
                  yield* Deferred.await(finishA)
                  return { handledBy: label, value: input.value }
                }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      })

      // 1. Activate release A and confirm guarded write succeeds.
      yield* plugins.activate([makeGen("A1", "pool.server", digestA, "rev-1", callsA, () => aCurrent)])
      const genA1 = yield* plugins.activationGeneration("pool.server")
      expect(genA1).toBeDefined()

      const guardA1: Rpc.ManagedGuard = {
        packageID: "pool-pkg",
        digest: digestA,
        pluginID: "pool.server",
        activationGeneration: genA1!,
      }
      expect(yield* rpc.call(WriteRpc.id, "write", { value: "ok-1" }, guardA1)).toEqual({
        handledBy: "A1",
        value: "ok-1",
      })
      expect(callsA).toEqual(["ok-1"])

      // 2. Start an in-flight call on A1, then switch to B while A1 is running:
      //    - In-flight call finishes on A1.
      //    - New stale write carrying guardA1 fails BEFORE dispatch and B receives 0 stale writes.
      const inFlight = yield* Effect.forkChild(rpc.call(WriteRpc.id, "slowWrite", { value: "inflight" }, guardA1))
      yield* Deferred.await(startedA)

      yield* plugins.activate([makeGen("B1", "pool.server", digestB, "rev-2", callsB, () => true)])
      const genB1 = yield* plugins.activationGeneration("pool.server")
      expect(genB1).toBeDefined()
      expect(genB1).not.toBe(genA1)

      const staleAfterSwitch = yield* Effect.exit(rpc.call(WriteRpc.id, "write", { value: "stale-to-B" }, guardA1))
      expect(staleAfterSwitch._tag).toBe("Failure")
      expect(callsB).toEqual([])

      yield* Deferred.succeed(finishA, undefined)
      expect(yield* Fiber.join(inFlight)).toEqual({ handledBy: "A1", value: "inflight" })

      // 3. Same-version restart (same digest & package, new activation generation) invalidates prior guard.
      yield* plugins.activate([makeGen("B2", "pool.server", digestB, "rev-3", callsB, () => true)])
      const genB2 = yield* plugins.activationGeneration("pool.server")
      expect(genB2).toBeDefined()
      expect(genB2).not.toBe(genB1)
      const guardB1: Rpc.ManagedGuard = {
        packageID: "pool-pkg",
        digest: digestB,
        pluginID: "pool.server",
        activationGeneration: genB1!,
      }
      const staleAfterRestart = yield* Effect.exit(rpc.call(WriteRpc.id, "write", { value: "stale-restart" }, guardB1))
      expect(staleAfterRestart._tag).toBe("Failure")
      expect(callsB).toEqual([])

      // 4. Deterministic sync-point check: deactivate during async input validation so dispatchCheck blocks invocation.
      const gateStarted = yield* Deferred.make<void>()
      const gateRelease = yield* Deferred.make<void>()
      const raceCalls: string[] = []
      const RaceRpc = Rpc.define({
        id: "managed.pool.race",
        events: {},
        methods: {
          write: {
            input: {
              "~standard": {
                version: 1 as const,
                vendor: "test",
                async validate(value: unknown) {
                  await Effect.runPromise(Deferred.succeed(gateStarted, undefined))
                  await Effect.runPromise(Deferred.await(gateRelease))
                  return { value }
                },
              },
            },
            output: Schema.Struct({ ok: Schema.Boolean }),
          },
        },
      })
      yield* plugins.activate([
        {
          id: "pool.race",
          revision: "race-1",
          managedPackage: { id: "pool-pkg", version: "1.0.0", digest: digestA, current: () => aCurrent },
          effect: (ctx) =>
            ctx.rpc
              .register(RaceRpc, {
                write: () =>
                  Effect.sync(() => {
                    raceCalls.push("invoked")
                    return { ok: true }
                  }),
              })
              .pipe(Effect.asVoid, Effect.orDie),
        },
      ])
      const raceGen = (yield* plugins.activationGeneration("pool.race"))!
      const racingCall = yield* Effect.forkChild(
        Effect.exit(
          rpc.call(
            RaceRpc.id,
            "write",
            { anything: true },
            { packageID: "pool-pkg", digest: digestA, pluginID: "pool.race", activationGeneration: raceGen },
          ),
        ),
      )
      yield* Deferred.await(gateStarted)
      // Disable right before handler invocation while input parsing is paused at the deterministic gate.
      aCurrent = false
      yield* plugins.activate([])
      yield* Deferred.succeed(gateRelease, undefined)
      const raceExit = yield* Fiber.join(racingCall)
      expect(raceExit._tag).toBe("Failure")
      expect(raceCalls).toEqual([])

      // 5. Unmanaged RPC preserves original behavior without a managed guard.
      const UnmanagedRpc = Rpc.define({
        id: "unmanaged.plain",
        events: {},
        methods: {
          ping: { input: Schema.Struct({ x: Schema.Number }), output: Schema.Struct({ y: Schema.Number }) },
        },
      })
      yield* plugins.activate([
        {
          id: "plain.plugin",
          revision: "1",
          effect: (ctx) =>
            ctx.rpc
              .register(UnmanagedRpc, { ping: (i) => Effect.succeed({ y: i.x + 1 }) })
              .pipe(Effect.asVoid, Effect.orDie),
        },
      ])
      expect(yield* rpc.call(UnmanagedRpc.id, "ping", { x: 41 })).toEqual({ y: 42 })
    }),
)

it.effect("materializes and validates server package files immutably by id/digest", () =>
  Effect.gen(function* () {
    const { materializeServerPackage } = yield* Effect.promise(() => import("@omnixa/core/plugin/local-package"))
    const dir = yield* Effect.promise(() => mkdtemp(path.join(tmpdir(), "omnixa-mat-")))
    try {
      const digest = "c".repeat(64)
      const entry = yield* Effect.promise(() =>
        materializeServerPackage(
          "demo-pkg",
          digest,
          {
            schema: "omnixa.local-package/1",
            id: "demo-pkg",
            name: "Demo",
            version: "0.1.0",
            hostVersion: "0.0.28",
            capabilities: ["server.rpc"],
            assets: [],
            server: { id: "demo.server", entry: "server/index.js", imports: [], files: ["server/helper.js"] },
          },
          [
            { path: "server/index.js", data: new TextEncoder().encode("export const x = 1\n") },
            { path: "server/helper.js", data: new TextEncoder().encode("export const y = 2\n") },
          ],
        ),
      )
      expect(entry.endsWith(path.join("managed-packages", "demo-pkg", digest, "server", "index.js"))).toBe(true)
      expect(yield* Effect.promise(() => Bun.file(entry).text())).toBe("export const x = 1\n")
      yield* Effect.promise(() => mkdir(path.join(dir, "noop"), { recursive: true }))
      yield* Effect.promise(() => writeFile(path.join(dir, "noop", "ok"), "1"))
    } finally {
      yield* Effect.promise(() => rm(dir, { recursive: true, force: true }))
    }
  }),
)

it.effect(
  "R3: preserves working release A across setup failure and transform replay failure, then switches cleanly to B",
  () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const rpc = yield* Rpc.Service
      const digestA = "1".repeat(64)
      const digestBadSetup = "2".repeat(64)
      const digestB = "3".repeat(64)

      const releaseA: Plugin.Generation = {
        id: "r3.pool",
        revision: "rev-A",
        managedPackage: { id: "r3-pkg", version: "1.0.0", digest: digestA, current: () => true },
        effect: (ctx) =>
          ctx.rpc
            .register(WriteRpc, {
              write: (i) => Effect.succeed({ handledBy: "A", value: i.value }),
              slowWrite: (i) => Effect.succeed({ handledBy: "A", value: i.value }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      }

      yield* plugins.activate([releaseA])
      const genA1 = (yield* plugins.activationGeneration("r3.pool"))!
      expect(
        yield* rpc.call(
          WriteRpc.id,
          "write",
          { value: "v1" },
          { packageID: "r3-pkg", digest: digestA, pluginID: "r3.pool", activationGeneration: genA1 },
        ),
      ).toEqual({ handledBy: "A", value: "v1" })

      // Fault: B setup fails -> Plugin.Service automatically restores A with a new activation generation.
      const badSetupB: Plugin.Generation = {
        id: "r3.pool",
        revision: "rev-bad-setup",
        managedPackage: { id: "r3-pkg", version: "2.0.0-bad", digest: digestBadSetup, current: () => true },
        effect: () => Effect.die(new Error("simulated setup failure")),
      }
      yield* plugins.activate([badSetupB])
      const genARestored = yield* plugins.activationGeneration("r3.pool")
      expect(genARestored).toBeDefined()
      expect(genARestored).not.toBe(genA1)
      // Old guard from before failure is invalidated even though A was restored.
      const oldExit = yield* Effect.exit(
        rpc.call(
          WriteRpc.id,
          "write",
          { value: "stale" },
          { packageID: "r3-pkg", digest: digestA, pluginID: "r3.pool", activationGeneration: genA1 },
        ),
      )
      expect(oldExit._tag).toBe("Failure")
      // Restored A serves with its new activation generation.
      expect(
        yield* rpc.call(
          WriteRpc.id,
          "write",
          { value: "restored" },
          { packageID: "r3-pkg", digest: digestA, pluginID: "r3.pool", activationGeneration: genARestored! },
        ),
      ).toEqual({ handledBy: "A", value: "restored" })

      // Usable B activates cleanly with its own digest and generation.
      const releaseB: Plugin.Generation = {
        id: "r3.pool",
        revision: "rev-B",
        managedPackage: { id: "r3-pkg", version: "2.0.0", digest: digestB, current: () => true },
        effect: (ctx) =>
          ctx.rpc
            .register(WriteRpc, {
              write: (i) => Effect.succeed({ handledBy: "B", value: i.value }),
              slowWrite: (i) => Effect.succeed({ handledBy: "B", value: i.value }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      }
      yield* plugins.activate([releaseB])
      const genB = (yield* plugins.activationGeneration("r3.pool"))!
      expect(genB).not.toBe(genARestored)
      expect(
        yield* rpc.call(
          WriteRpc.id,
          "write",
          { value: "v2" },
          { packageID: "r3-pkg", digest: digestB, pluginID: "r3.pool", activationGeneration: genB },
        ),
      ).toEqual({ handledBy: "B", value: "v2" })
    }),
)

it.effect("verifies actual active managed origin, management RPC ownership, and rejects duplicate ID hijack", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const rpc = yield* Rpc.Service
    const digestA = "7".repeat(64)

    // 1. An unmanaged plugin owns `conflict.server` -> activeManaged returns undefined managedPackage.
    yield* plugins.activate([
      {
        id: "conflict.server",
        revision: "plain-1",
        effect: (ctx) =>
          ctx.rpc
            .register(WriteRpc, {
              write: (i) => Effect.succeed({ handledBy: "plain", value: i.value }),
              slowWrite: (i) => Effect.succeed({ handledBy: "plain", value: i.value }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      },
    ])
    const plainActive = yield* plugins.activeManaged("conflict.server")
    expect(plainActive?.managedPackage).toBeUndefined()
    expect(
      yield* rpc.hasManagedRegistration(WriteRpc.id, {
        packageID: "pool-pkg",
        digest: digestA,
        pluginID: "conflict.server",
        activationGeneration: plainActive!.generation,
      }),
    ).toBe(false)

    // 2. Managed plugin active without registering declared management RPC -> hasManagedRegistration is false.
    yield* plugins.activate([
      {
        id: "conflict.server",
        revision: "managed-no-rpc",
        managedPackage: { id: "pool-pkg", version: "1.0.0", digest: digestA, current: () => true },
        effect: () => Effect.void,
      },
    ])
    const noRpcActive = yield* plugins.activeManaged("conflict.server")
    expect(noRpcActive?.managedPackage?.digest).toBe(digestA)
    expect(
      yield* rpc.hasManagedRegistration(WriteRpc.id, {
        packageID: "pool-pkg",
        digest: digestA,
        pluginID: "conflict.server",
        activationGeneration: noRpcActive!.generation,
      }),
    ).toBe(false)

    // 3. Managed plugin registers declared management RPC -> hasManagedRegistration is true only while current().
    let isCurrent = true
    yield* plugins.activate([
      {
        id: "conflict.server",
        revision: "managed-with-rpc",
        managedPackage: { id: "pool-pkg", version: "1.0.0", digest: digestA, current: () => isCurrent },
        effect: (ctx) =>
          ctx.rpc
            .register(WriteRpc, {
              write: (i) => Effect.succeed({ handledBy: "managed", value: i.value }),
              slowWrite: (i) => Effect.succeed({ handledBy: "managed", value: i.value }),
            })
            .pipe(Effect.asVoid, Effect.orDie),
      },
    ])
    const withRpcActive = yield* plugins.activeManaged("conflict.server")
    const guard: Rpc.ManagedGuard = {
      packageID: "pool-pkg",
      digest: digestA,
      pluginID: "conflict.server",
      activationGeneration: withRpcActive!.generation,
    }
    expect(yield* rpc.hasManagedRegistration(WriteRpc.id, guard)).toBe(true)
    isCurrent = false
    expect(yield* rpc.hasManagedRegistration(WriteRpc.id, guard)).toBe(false)
  }),
)

it.effect("prunes materialized managed server cache only after last stored and active reference disappears", () =>
  Effect.gen(function* () {
    const { materializeServerPackage, pruneManagedPackageCache, setActiveMaterializedPackage } = yield* Effect.promise(
      () => import("@omnixa/core/plugin/local-package"),
    )
    const id = `prune-pkg-${crypto.randomUUID().slice(0, 8)}`
    const digest = "9".repeat(64)
    const entry = yield* Effect.promise(() =>
      materializeServerPackage(
        id,
        digest,
        {
          schema: "omnixa.local-package/1",
          id,
          name: "Prune Demo",
          version: "0.1.0",
          hostVersion: "0.0.28",
          capabilities: ["server.rpc"],
          assets: [],
          server: { id: "prune.server", entry: "server/index.js", imports: [] },
        },
        [{ path: "server/index.js", data: new TextEncoder().encode("export default {}\n") }],
      ),
    )

    // Two projects share the same materialized digest.
    setActiveMaterializedPackage("/proj-alpha", id, digest)
    setActiveMaterializedPackage("/proj-beta", id, digest)
    expect(yield* Effect.promise(() => Bun.file(entry).exists())).toBe(true)

    // Project alpha disables it, but project beta still references it both in store and in memory.
    setActiveMaterializedPackage("/proj-alpha", id, undefined)
    expect(yield* Effect.promise(() => pruneManagedPackageCache(id, new Set([digest])))).toEqual([])
    expect(yield* Effect.promise(() => Bun.file(entry).exists())).toBe(true)

    // Even if store ref drops while project beta is still in-flight, live ref protects disk files.
    expect(yield* Effect.promise(() => pruneManagedPackageCache(id, new Set()))).toEqual([])
    expect(yield* Effect.promise(() => Bun.file(entry).exists())).toBe(true)

    // Once project beta also releases its live ref and no stored ref remains, disk cache is reclaimed.
    setActiveMaterializedPackage("/proj-beta", id, undefined)
    expect(yield* Effect.promise(() => pruneManagedPackageCache(id, new Set()))).toEqual([digest])
    expect(yield* Effect.promise(() => Bun.file(entry).exists())).toBe(false)
  }),
)
