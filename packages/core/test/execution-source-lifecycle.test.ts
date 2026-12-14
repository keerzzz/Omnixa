import { describe, expect } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope, Stream } from "effect"
import { Location } from "@omnixa/schema/location"
import { SessionID } from "@omnixa/schema/session-id"
import { ID as SessionMessageID } from "@omnixa/schema/session-message-id"
import { ExecutionSourceBuiltins } from "@omnixa/core/execution-source/builtins"
import { ExecutionSourceHandoff } from "@omnixa/core/execution-source/handoff"
import { ExecutionSourcePreferences } from "@omnixa/core/execution-source/preferences"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { ExecutionSourceStore } from "@omnixa/core/execution-source/store"
import { ExecutionSourceEvent } from "@omnixa/schema/execution-source"
import type { ExecutionSourceContribution } from "@omnixa/core/execution-source/types"
import { Plugin } from "@omnixa/core/plugin/service"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Global } from "@omnixa/util/global"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Database } from "@omnixa/core/database/database"
import { Bus } from "@omnixa/core/bus"
import { KV } from "@omnixa/core/kv"
import { Location as LocationService } from "@omnixa/core/location"
import { AbsolutePath } from "@omnixa/core/schema"
import { Project } from "@omnixa/schema/project"
import type { CodexAppServer } from "@omnixa/core/tool/codex-app-server"
import type { ClaudeSdk } from "@omnixa/core/tool/claude-code-sdk"
import { awaitWithTimeout, testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Global.node, Database.node, Bus.node]), [
    Bus.node.replace(Bus.configured({ persist: false })),
  ]),
)

function makeIsolatedRegistryLayer(directory: string, store = new Map<string, Schema.Json>()) {
  const kvLayer = Layer.succeed(
    KV.Service,
    KV.Service.of({
      get: (key) => Effect.sync(() => store.get(key)),
      set: (key, value) => Effect.sync(() => void store.set(key, value)),
      remove: (key) => Effect.sync(() => void store.delete(key)),
      scan: () => Effect.succeed({ entries: [] }),
    }),
  )
  const dir = AbsolutePath.make(directory)
  const locationLayer = Layer.succeed(
    LocationService.Service,
    LocationService.Service.of({
      directory: dir,
      workspaceID: undefined,
      project: { id: Project.ID.make("proj_test"), directory: dir, canonical: dir },
    }),
  )
  return Layer.provide(ExecutionSourceRegistry.layer, Layer.mergeAll(kvLayer, locationLayer))
}

function makeFakeContribution(overrides?: Partial<ExecutionSourceContribution>): ExecutionSourceContribution {
  return {
    localID: "fake",
    id: "fake-agent",
    name: "Fake Agent",
    description: "Deterministic test agent",
    kind: "external",
    capabilities: ExecutionSourceBuiltins.claudeCodeContribution().capabilities,
    inspect: () =>
      Effect.succeed({
        availability: { status: "ready" as const },
        instances: [
          {
            id: "default",
            label: "Default",
            connection: { mode: "native_default" as const, instanceID: "default" },
            available: true,
          },
        ],
        models: [{ id: "m1", name: "M1", isDefault: true }],
      }),
    startRun: () =>
      Effect.succeed({
        status: "completed" as const,
        phase: "settled" as const,
        text: "ok",
        nativeID: "nat-1",
      }),
    ...overrides,
  }
}

describe("ExecutionSourceRegistry pluggable lifecycle (A21-A24, A28, A02)", () => {
  it.effect("reads old settings and isolates durable discovery by producer, connection, config and Location", () =>
    Effect.gen(function* () {
      const store = new Map<string, Schema.Json>([
        [
          "execution_source:settings:v1",
          {
            disabled: { "fake-agent": true },
            instances: {
              "fake-agent": [
                {
                  id: "work",
                  label: "Work",
                  available: true,
                  connection: { mode: "native_default", instanceID: "work", configProfile: "one" },
                },
              ],
            },
          },
        ],
      ])
      const observed: string[] = []
      let fail = false
      const open = (directory: string, revision = "r1", registryStore = store) =>
        Effect.gen(function* () {
          const registry = yield* ExecutionSourceRegistry.Service
          yield* registry.register({
            pluginID: "plugin.a",
            producer: new Plugin.Producer({ id: "plugin.a", revision }),
            contribution: makeFakeContribution({
              discover: ({ cwd, instance }) => {
                observed.push(`${cwd}/${instance.id}`)
                return fail
                  ? Effect.fail("read_failed" as const)
                  : Effect.succeed({
                      cliVersion: "1.0",
                      models: [{ id: `m${observed.length}`, name: "Live" }],
                    })
              },
            }),
          })
          return registry
        }).pipe(Effect.provide(makeIsolatedRegistryLayer(directory, registryStore)))
      const a = yield* open("/project/a")
      const legacy = yield* open("/project/legacy", "r1", new Map())
      expect((yield* legacy.get("fake-agent"))?.enabled).toBe(true)
      const initial = (yield* a.list())[0]
      expect(initial?.enabled).toBe(false)
      expect(initial?.snapshots?.map((snapshot) => snapshot.status)).toEqual(["not_checked", "not_checked"])
      expect(observed).toEqual([])
      const first = yield* a.discover("fake-agent", "work")
      expect(first).toMatchObject({ status: "ready", models: [{ id: "m1" }] })
      expect(observed).toEqual(["/project/a/work"])
      const restarted = yield* open("/project/a")
      expect((yield* restarted.get("fake-agent"))?.snapshots?.[1]).toEqual(first)
      expect((yield* restarted.get("fake-agent"))?.enabled).toBe(false)
      expect((yield* restarted.get("fake-agent"))?.snapshots?.[0].models).toEqual([])
      const other = yield* open("/project/b")
      const upgraded = yield* open("/project/a", "r2")
      expect((yield* other.list())[0]?.snapshots?.[1].status).toBe("not_checked")
      expect((yield* upgraded.list())[0]?.snapshots?.[1].status).toBe("not_checked")
      fail = true
      expect(yield* restarted.discover("fake-agent", "work")).toMatchObject({
        status: "stale",
        error: "read_failed",
        succeededAt: first.succeededAt,
        models: first.models,
      })
      expect(yield* other.discover("fake-agent", "work")).toMatchObject({ status: "failed", models: [] })
      fail = false
      expect((yield* restarted.discover("fake-agent", "work")).models).toEqual([{ id: "m4", name: "Live" }])
      yield* restarted.upsertInstance("fake-agent", {
        id: "work",
        label: "Work",
        available: true,
        connection: { mode: "native_default", instanceID: "work", configProfile: "two" },
      })
      expect((yield* restarted.get("fake-agent"))?.snapshots?.[1].status).toBe("not_checked")
      expect(Exit.isFailure(yield* restarted.discover("fake-agent", "missing").pipe(Effect.exit))).toBe(true)
      expect(observed).toHaveLength(4)
    }).pipe(Effect.scoped),
  )

  it.effect("same-ID plugin replacement discards late discovery without overwriting the new catalog", () =>
    Effect.gen(function* () {
      const registry = yield* ExecutionSourceRegistry.Service
      const started = yield* Deferred.make<void>()
      const finish = yield* Deferred.make<void>()
      const plugin = { pluginID: "plugin.a", producer: new Plugin.Producer({ id: "plugin.a", revision: "r1" }) }
      const original = yield* registry.register({
        ...plugin,
        contribution: makeFakeContribution({
          discover: () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(finish)),
              Effect.as({ cliVersion: "1.0.0", models: [{ id: "old", name: "Old" }] }),
            ),
        }),
      })
      const pending = yield* registry.discover("fake-agent", "default").pipe(Effect.result, Effect.forkChild)
      yield* awaitWithTimeout(Deferred.await(started), "Discovery did not start")
      yield* registry.register({
        ...plugin,
        contribution: makeFakeContribution({
          replaces: original,
          discover: () => Effect.succeed({ cliVersion: "2.0.0", models: [{ id: "new", name: "New" }] }),
        }),
      })
      const current = yield* registry.discover("fake-agent", "default")
      yield* Deferred.succeed(finish, undefined)
      expect(yield* Fiber.join(pending)).toMatchObject({ failure: { code: "revoked" } })
      expect((yield* registry.get(original))?.snapshots).toEqual([current])
    }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect("unloading a contribution during inspection prevents starting its CLI", () =>
    Effect.gen(function* () {
      const registry = yield* ExecutionSourceRegistry.Service
      const activation = yield* Scope.make()
      const contribution = makeFakeContribution()
      let started = false
      yield* registry
        .register({
          pluginID: "plugin.a",
          producer: new Plugin.Producer({ id: "plugin.a", revision: "r1" }),
          contribution: {
            ...contribution,
            inspect: () => Scope.close(activation, Exit.void).pipe(Effect.andThen(contribution.inspect())),
            discover: () => {
              started = true
              return Effect.succeed({ cliVersion: "1.0.0", models: [] })
            },
          },
        })
        .pipe(Effect.provideService(Scope.Scope, activation))
      expect(yield* registry.discover("fake-agent", "default").pipe(Effect.result)).toMatchObject({
        failure: { code: "revoked" },
      })
      expect(started).toBe(false)
      expect(yield* registry.list()).toEqual([])
    }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect("A21 isolates two Locations and rejects duplicate contribution/source IDs without last-write-wins", () =>
    Effect.gen(function* () {
      const locA = makeIsolatedRegistryLayer("/workspace/loc-a")
      const locB = makeIsolatedRegistryLayer("/workspace/loc-b")

      const resultA = yield* Effect.scoped(
        Effect.gen(function* () {
          const reg = yield* ExecutionSourceRegistry.Service
          const cid = yield* reg.register({
            pluginID: "plugin.a",
            contribution: makeFakeContribution({ localID: "alpha", id: "shared-id", name: "Alpha A" }),
            producer: new Plugin.Producer({ id: "plugin.a", revision: "rev-a" }),
          })
          expect(cid).toBe("plugin.a:alpha")

          // Duplicate logical ID without explicit `replaces` must fail with ConflictError.
          const conflict = yield* reg
            .register({
              pluginID: "plugin.b",
              contribution: makeFakeContribution({ localID: "beta", id: "shared-id", name: "Beta Hijack" }),
              producer: new Plugin.Producer({ id: "plugin.b", revision: "rev-b" }),
            })
            .pipe(Effect.exit)
          expect(Exit.isFailure(conflict)).toBe(true)
          if (Exit.isFailure(conflict)) {
            expect(Cause.squash(conflict.cause)).toMatchObject({ _tag: "ExecutionSource.ConflictError" })
          }

          // Original contribution remains intact (no last-write-wins).
          const entry = yield* reg.get("shared-id")
          expect(entry?.contributionID).toBe("plugin.a:alpha")
          expect(entry?.producer).toEqual({ id: "plugin.a", revision: "rev-a" })
          return entry
        }),
      ).pipe(Effect.provide(locA))

      const resultB = yield* Effect.scoped(
        Effect.gen(function* () {
          const reg = yield* ExecutionSourceRegistry.Service
          // Loc B is completely isolated from Loc A.
          expect(yield* reg.get("shared-id")).toBeUndefined()
          yield* reg.register({
            pluginID: "plugin.b",
            contribution: makeFakeContribution({ localID: "beta", id: "shared-id", name: "Beta B" }),
            producer: new Plugin.Producer({ id: "plugin.b", revision: "rev-b" }),
          })
          const entry = yield* reg.get("shared-id")
          expect(entry?.contributionID).toBe("plugin.b:beta")
          return entry
        }),
      ).pipe(Effect.provide(locB))

      expect(resultA?.name).toBe("Alpha A")
      expect(resultB?.name).toBe("Beta B")
    }),
  )

  it.effect(
    "A22 blocks new acquires after revocation while in-flight/approval runs survive and dispose exactly once",
    () =>
      Effect.gen(function* () {
        const reg = yield* ExecutionSourceRegistry.Service
        const runStarted = yield* Deferred.make<void>()
        const releaseApproval = yield* Deferred.make<void>()
        let runScopeFinalized = 0

        const pluginScope = yield* Scope.make()
        const contributionID = yield* reg
          .register({
            pluginID: "plugin.live",
            contribution: makeFakeContribution({
              localID: "runner",
              id: "live-agent",
              startRun: (input) =>
                Effect.gen(function* () {
                  yield* Effect.addFinalizer(() => Effect.sync(() => void (runScopeFinalized += 1)))
                  yield* Deferred.succeed(runStarted, undefined)
                  // Simulate waiting for user approval across plugin unload.
                  const decision = input.onPermission
                    ? yield* input.onPermission({ kind: "command", toolName: "bash", command: "echo ok" })
                    : "allow"
                  return {
                    status: "completed" as const,
                    phase: "settled" as const,
                    text: `settled:${decision}`,
                    nativeID: "nat-live-1",
                  }
                }),
            }),
            producer: new Plugin.Producer({ id: "plugin.live", revision: "v1" }),
          })
          .pipe(Effect.provideService(Scope.Scope, pluginScope))

        // Acquire run BEFORE pluginScope closes.
        const acquired = yield* reg.acquireRun({ sourceID: "live-agent" })
        expect(yield* reg.activeRunCount(contributionID)).toBe(1)

        const runFiber = yield* acquired
          .execute({
            sessionID: SessionID.make("ses_live"),
            executionID: "exec-1",
            bindingID: "bind-1",
            generation: 1,
            inputID: SessionMessageID.make("msg_1"),
            cwd: "/workspace/loc-a",
            location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
            selection: { source: "live-agent" },
            connectionKey: "native:default:default",
            prompt: "hello",
            readOnly: false,
            onPermission: () => Deferred.await(releaseApproval).pipe(Effect.as("allow" as const)),
          })
          .pipe(Effect.ensuring(acquired.release()), Effect.forkChild)

        yield* awaitWithTimeout(Deferred.await(runStarted), "Run did not enter startRun")

        // Unload / revoke the plugin while the run is waiting on approval.
        yield* Scope.close(pluginScope, Exit.void)

        // Post-revocation acquire MUST fail deterministically.
        const blockedAcquire = yield* reg.acquireRun({ sourceID: "live-agent" }).pipe(Effect.exit)
        expect(Exit.isFailure(blockedAcquire)).toBe(true)
        // Run scope is still alive while approval is pending.
        expect(runScopeFinalized).toBe(0)
        expect(yield* reg.disposalCount(contributionID)).toBe(0)

        // Resolve approval after unload; the in-flight run completes cleanly and disposes once.
        yield* Deferred.succeed(releaseApproval, undefined)
        const outcome = yield* Fiber.join(runFiber)
        expect(outcome.status).toBe("completed")
        expect(outcome.text).toBe("settled:allow")
        expect(runScopeFinalized).toBe(1)
        expect(yield* reg.disposalCount(contributionID)).toBe(1)

        // Calling release() again is idempotent (still disposed exactly once).
        yield* acquired.release()
        expect(runScopeFinalized).toBe(1)
        expect(yield* reg.disposalCount(contributionID)).toBe(1)
      }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect("A23 handles explicit replacement and preserves healthy previous version on failed replacement", () =>
    Effect.gen(function* () {
      const reg = yield* ExecutionSourceRegistry.Service
      const scopeV1 = yield* Scope.make()
      const v1ID = yield* reg
        .register({
          pluginID: "plugin.ext",
          contribution: makeFakeContribution({ localID: "v1", id: "my-agent", name: "V1" }),
          producer: new Plugin.Producer({ id: "plugin.ext", revision: "1.0.0" }),
        })
        .pipe(Effect.provideService(Scope.Scope, scopeV1))

      // Failed replacement attempt (missing replaces) preserves V1 cleanly.
      const failed = yield* Effect.scoped(
        reg.register({
          pluginID: "plugin.ext",
          contribution: makeFakeContribution({ localID: "bad", id: "my-agent", name: "Bad" }),
          producer: new Plugin.Producer({ id: "plugin.ext", revision: "bad" }),
        }),
      ).pipe(Effect.exit)
      expect(Exit.isFailure(failed)).toBe(true)
      expect((yield* reg.get("my-agent"))?.contributionID).toBe(v1ID)

      // Explicit replacement succeeds and retires V1 without reviving it.
      const scopeV2 = yield* Scope.make()
      const v2ID = yield* reg
        .register({
          pluginID: "plugin.ext",
          contribution: makeFakeContribution({
            localID: "v2",
            id: "my-agent",
            replaces: v1ID,
            name: "V2",
          }),
          producer: new Plugin.Producer({ id: "plugin.ext", revision: "2.0.0" }),
        })
        .pipe(Effect.provideService(Scope.Scope, scopeV2))
      expect((yield* reg.get("my-agent"))?.contributionID).toBe(v2ID)
      expect((yield* reg.get("my-agent"))?.producer?.revision).toBe("2.0.0")

      // Closing V2 does NOT revive the retired V1.
      yield* Scope.close(scopeV2, Exit.void)
      expect(yield* reg.get("my-agent")).toBeUndefined()
      yield* Scope.close(scopeV1, Exit.void)
    }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect(
    "A24 marks unverified programmatic contributions and rejects binding reuse across different producers",
    () =>
      Effect.gen(function* () {
        const reg = yield* ExecutionSourceRegistry.Service
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* reg.register({
              pluginID: "sdk.inline",
              contribution: makeFakeContribution({ localID: "prog", id: "unverified-agent" }),
              // No host producer provided.
            })
            const entry = yield* reg.get("unverified-agent")
            expect(entry?.verifiedProducer).toBe(false)
            expect(entry?.availability.status).toBe("unverified_producer")

            const acquired = yield* reg
              .acquireRun({ sourceID: "unverified-agent", requireVerifiedProducer: true })
              .pipe(Effect.exit)
            expect(Exit.isFailure(acquired)).toBe(true)
          }),
        )

        // Same logical source ID with a new producer must NOT inherit old native binding.
        const compat = ExecutionSourceHandoff.checkBindingCompatibility({
          binding: {
            bindingID: "bind-old",
            sessionID: SessionID.make("ses_1"),
            generation: 1,
            sourceID: "claude-code",
            contributionID: "builtin:claude-code",
            producer: { id: "builtin:claude-code", revision: "sdk-0.3.220" },
            location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
            connectionKey: "native:default:default",
            nativeID: "claude-native-1",
            protocolIdentity: { transport: "claude-sdk", sdkVersion: "0.3.220" },
            status: "active",
            createdAt: 1,
            updatedAt: 1,
          },
          location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
          sourceID: "claude-code",
          contributionID: "builtin:claude-code",
          producer: { id: "builtin:claude-code", revision: "sdk-0.4.0" },
          connectionKey: "native:default:default",
        })
        expect(compat.compatible).toBe(false)
        expect(compat.reason).toContain("Producer changed")
      }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect(
    "A28 & A02 assemble Built-in, Claude Code, and Codex through one contribution contract with distinct connection instances",
    () =>
      Effect.gen(function* () {
        const reg = yield* ExecutionSourceRegistry.Service

        const fakeClaudeSdk: ClaudeSdk = {
          query: () =>
            (async function* () {
              yield { type: "system", subtype: "init", session_id: "claude-a28", model: "claude-sonnet-4-6" }
              yield {
                type: "result",
                is_error: false,
                session_id: "claude-a28",
                uuid: "u-a28",
                result: "hello from claude",
              }
            })(),
        }
        const fakeCodexFactory: CodexAppServer.CodexAppServerConnectionFactory = () => {
          const listeners = new Set<(n: CodexAppServer.CodexAppServerServerNotification) => void>()
          return Effect.succeed({
            request: <T>(method: string, _params?: unknown, schema?: Schema.Decoder<T>) =>
              Effect.gen(function* () {
                const payload =
                  method === "initialize"
                    ? { userAgent: "codex/0.162.1" }
                    : method === "turn/start"
                      ? { turn: { id: "turn-a28", items: [], status: "inProgress", error: null } }
                      : {
                          approvalPolicy: "never",
                          approvalsReviewer: "user",
                          cwd: "/workspace/loc-a",
                          model: "gpt-5.3-codex",
                          modelProvider: "openai",
                          sandbox: { type: "workspaceWrite", networkAccess: false },
                          thread: {
                            id: "codex-a28",
                            cliVersion: "0.162.1",
                            createdAt: 1,
                            cwd: "/workspace/loc-a",
                            ephemeral: false,
                            modelProvider: "openai",
                            preview: "",
                            projectId: null,
                            sessionId: "codex-a28",
                            source: "app-server",
                            status: { type: "idle" },
                            turns: [],
                            updatedAt: 1,
                          },
                        }
                const res = yield* Schema.decodeUnknownEffect(schema!)(payload).pipe(
                  Effect.mapError((e) => new Error(String(e))),
                )
                if (method === "turn/start") {
                  listeners.forEach((l) =>
                    l({
                      method: "turn/completed",
                      params: {
                        threadId: "codex-a28",
                        turn: {
                          id: "turn-a28",
                          status: "completed",
                          error: null,
                          itemsView: "full",
                          items: [{ type: "agentMessage", id: "m1", text: "hello from codex" }],
                        },
                      },
                    }),
                  )
                }
                return res
              }),
            onNotification: (cb) => {
              listeners.add(cb)
              return () => listeners.delete(cb)
            },
            onRequest: () => () => {},
            respond: () => Effect.void,
            notify: () => Effect.void,
            close: () => Effect.void,
          })
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* reg.register({
              pluginID: "builtin",
              contribution: ExecutionSourceBuiltins.builtinOmnixaContribution(),
              producer: new Plugin.Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.omnixa),
            })
            yield* reg.register({
              pluginID: "builtin",
              contribution: ExecutionSourceBuiltins.claudeCodeContribution({ sdk: fakeClaudeSdk }),
              producer: new Plugin.Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.claudeCode),
            })
            yield* reg.register({
              pluginID: "builtin",
              contribution: ExecutionSourceBuiltins.codexContribution({ connectionFactory: fakeCodexFactory }),
              producer: new Plugin.Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.codex),
            })

            // A02: Register a second distinct connection instance on Claude Code.
            yield* reg.upsertInstance("claude-code", {
              id: "work-account",
              label: "Claude Work Account",
              connection: { mode: "native_default", instanceID: "work-account", configProfile: "work" },
              available: true,
            })

            const catalog = yield* reg.list()
            expect(catalog.map((c) => c.id)).toEqual(["builtin", "claude-code", "codex"])
            expect(catalog.find((c) => c.id === "claude-code")?.instances.map((i) => i.id)).toEqual([
              "native-default",
              "work-account",
            ])

            const keyA = ExecutionSourceStore.connectionKeyOf({
              source: "claude-code",
              connection: { mode: "native_default", instanceID: "native-default" },
            })
            const keyB = ExecutionSourceStore.connectionKeyOf({
              source: "claude-code",
              connection: { mode: "native_default", instanceID: "work-account", configProfile: "work" },
            })
            expect(keyA).not.toBe(keyB)

            // Execute both Claude and Codex through the exact same acquireRun contract.
            const claudeRun = yield* reg.acquireRun({ sourceID: "claude-code" })
            const claudeOut = yield* claudeRun
              .execute({
                sessionID: SessionID.make("ses_a28"),
                executionID: "ex-c",
                bindingID: "b-c",
                generation: 1,
                inputID: SessionMessageID.make("msg_c"),
                cwd: "/workspace/loc-a",
                location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
                selection: { source: "claude-code" },
                connectionKey: keyA,
                prompt: "hi",
                readOnly: false,
              })
              .pipe(Effect.ensuring(claudeRun.release()))
            expect(claudeOut.text).toBe("hello from claude")
            expect(claudeOut.nativeID).toBe("claude-a28")

            const codexRun = yield* reg.acquireRun({ sourceID: "codex" })
            const codexOut = yield* codexRun
              .execute({
                sessionID: SessionID.make("ses_a28"),
                executionID: "ex-x",
                bindingID: "b-x",
                generation: 2,
                inputID: SessionMessageID.make("msg_x"),
                cwd: "/workspace/loc-a",
                location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
                selection: { source: "codex" },
                connectionKey: "native:default:default",
                prompt: "hi",
                readOnly: false,
              })
              .pipe(Effect.ensuring(codexRun.release()))
            expect(codexOut.text).toBe("hello from codex")
            expect(codexOut.nativeID).toBe("codex-a28")
          }),
        )
      }).pipe(Effect.provide(makeIsolatedRegistryLayer("/workspace/loc-a"))),
  )

  it.effect(
    "isolates ExecutionSourcePreferences in its own KV key, never blocks acquireRun, emits global settings.changed only after write, and keeps codex inspect honest",
    () =>
      Effect.gen(function* () {
        const kvStore = new Map<string, Schema.Json>()
        let failNextSet = false
        const kv = KV.Service.of({
          get: (key) => Effect.sync(() => kvStore.get(key)),
          set: (key, value) =>
            failNextSet
              ? Effect.die(new Error("kv write failed"))
              : Effect.sync(() => {
                  kvStore.set(key, value)
                }),
          remove: (key) => Effect.sync(() => void kvStore.delete(key)),
          scan: () => Effect.succeed({ entries: [] }),
        })
        const bus = yield* Bus.Service
        const received: Array<string> = []
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* bus.subscribe(ExecutionSourceEvent.SettingsChanged).pipe(
              Stream.runForEach((event) =>
                Effect.sync(() => {
                  received.push(event.data.scope)
                }),
              ),
              Effect.forkScoped({ startImmediately: true }),
            )

            // 1) Default preference is { showInComposer: true } without touching execution_source:settings:v1
            expect(yield* ExecutionSourcePreferences.get(kv)).toEqual({ showInComposer: true })
            expect(kvStore.has("execution_source:settings:v1")).toBe(false)

            // 2) Failed write must NOT publish settings.changed
            failNextSet = true
            const failed = yield* ExecutionSourcePreferences.set(kv, bus, { showInComposer: false }).pipe(Effect.exit)
            expect(Exit.isFailure(failed)).toBe(true)
            yield* Effect.yieldNow
            expect(received).toEqual([])

            // 3) Successful write stores under dedicated key and publishes global settings.changed { scope: "preferences" }
            failNextSet = false
            const updated = yield* ExecutionSourcePreferences.set(kv, bus, { showInComposer: false })
            expect(updated).toEqual({ showInComposer: false })
            expect(kvStore.get(ExecutionSourcePreferences.KV_KEY)).toEqual({ showInComposer: false })
            expect(kvStore.has("execution_source:settings:v1")).toBe(false)
            yield* Effect.yieldNow
            expect(received).toEqual(["preferences"])

            // 4) Codex inspect never fabricates an un-handshaken cliVersion; effort parsing drops unverified values
            const capturedEfforts: Array<string | undefined> = []
            const fakeCodexFactory: CodexAppServer.CodexAppServerConnectionFactory = () => {
              const listeners = new Set<(n: CodexAppServer.CodexAppServerServerNotification) => void>()
              return Effect.succeed({
                request: <T>(method: string, params?: unknown, schema?: Schema.Decoder<T>) =>
                  Effect.gen(function* () {
                    const effort =
                      typeof params === "object" &&
                      params !== null &&
                      "effort" in params &&
                      typeof params.effort === "string"
                        ? params.effort
                        : undefined
                    const payload =
                      method === "initialize"
                        ? { userAgent: "codex-cli/0.162.1" }
                        : method === "turn/start"
                          ? (() => {
                              capturedEfforts.push(effort)
                              return { turn: { id: "turn-eff", items: [], status: "inProgress", error: null } }
                            })()
                          : {
                              approvalPolicy: "never",
                              approvalsReviewer: "user",
                              cwd: "/workspace/loc-a",
                              model: "gpt-5.3-codex",
                              modelProvider: "openai",
                              sandbox: { type: "readOnly", networkAccess: false },
                              thread: {
                                id: "thr-eff",
                                cliVersion: "0.162.1",
                                createdAt: 1,
                                cwd: "/workspace/loc-a",
                                ephemeral: false,
                                modelProvider: "openai",
                                preview: "",
                                projectId: null,
                                sessionId: "thr-eff",
                                source: "app-server",
                                status: { type: "idle" },
                                turns: [],
                                updatedAt: 1,
                              },
                            }
                    if (!schema) return yield* Effect.fail(new Error(`Missing schema for ${method}`))
                    const res = yield* Schema.decodeUnknownEffect(schema)(payload).pipe(
                      Effect.mapError((e) => new Error(String(e))),
                    )
                    if (method === "turn/start") {
                      queueMicrotask(() => {
                        for (const l of listeners) {
                          l({
                            method: "thread/tokenUsage/updated",
                            params: {
                              threadId: "thr-eff",
                              turnId: "turn-eff",
                              tokenUsage: {
                                total: { inputTokens: 900 },
                                last: {
                                  inputTokens: 120,
                                  outputTokens: 45,
                                  cachedInputTokens: 20,
                                  reasoningOutputTokens: 10,
                                },
                              },
                            },
                          })
                          l({
                            method: "turn/completed",
                            params: {
                              threadId: "thr-eff",
                              turn: {
                                id: "turn-eff",
                                status: "completed",
                                error: null,
                                itemsView: "full",
                                items: [{ type: "agentMessage", id: "m1", text: "ok" }],
                              },
                            },
                          })
                        }
                      })
                    }
                    return res
                  }),
                onNotification: (cb) => {
                  listeners.add(cb)
                  return () => listeners.delete(cb)
                },
                onRequest: () => () => {},
                respond: () => Effect.void,
                notify: () => Effect.void,
                close: () => Effect.void,
              })
            }

            const codex = ExecutionSourceBuiltins.codexContribution({ connectionFactory: fakeCodexFactory })
            const inspected = yield* codex.inspect()
            expect(inspected.cliVersion).toBeUndefined()
            expect(inspected.models.every((m) => !(m.supportedEfforts ?? []).includes("ultra"))).toBe(true)

            const result = yield* codex.startRun!({
              sessionID: SessionID.make("ses_codex_eff_1"),
              executionID: "ex-1",
              bindingID: "b-1",
              generation: 1,
              inputID: SessionMessageID.make("msg_1"),
              cwd: "/workspace/loc-a",
              location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
              selection: { source: "codex", model: "gpt-5.3-codex", options: { effort: "high" } },
              connectionKey: "native:default:default",
              prompt: "hi",
              readOnly: true,
            })
            expect(result.tokens).toEqual({ input: 100, output: 35, reasoning: 10, cache: { read: 20, write: 0 } })
            yield* codex.startRun!({
              sessionID: SessionID.make("ses_codex_eff_2"),
              executionID: "ex-2",
              bindingID: "b-2",
              generation: 1,
              inputID: SessionMessageID.make("msg_2"),
              cwd: "/workspace/loc-a",
              location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
              selection: { source: "codex", model: "gpt-6.1-sol", options: { effort: "ultra" } },
              connectionKey: "native:default:default",
              prompt: "hi",
              readOnly: true,
            })
            yield* codex.startRun!({
              sessionID: SessionID.make("ses_codex_eff_3"),
              executionID: "ex-3",
              bindingID: "b-3",
              generation: 1,
              inputID: SessionMessageID.make("msg_3"),
              cwd: "/workspace/loc-a",
              location: Location.Ref.make({ directory: AbsolutePath.make("/workspace/loc-a") }),
              selection: { source: "codex", model: "gpt-5.3-codex", options: { effort: "   " } },
              connectionKey: "native:default:default",
              prompt: "hi",
              readOnly: true,
            })
            expect(capturedEfforts).toEqual(["high", "ultra", undefined])
          }),
        )
      }),
  )
})
