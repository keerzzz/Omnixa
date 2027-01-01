import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect, Exit, Layer, Schema } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Global } from "@omnixa/util/global"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Location } from "@omnixa/schema/location"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionInbox } from "@omnixa/core/session/inbox"
import { SessionInputResult } from "@omnixa/core/session/input-result"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionNativeBindingTable, SessionTable } from "@omnixa/core/session/sql"
import { ExecutionSourceAdoption } from "@omnixa/core/execution-source/adoption"
import { ExecutionSourceBuiltins } from "@omnixa/core/execution-source/builtins"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { ExecutionSourceStore } from "@omnixa/core/execution-source/store"
import { SessionExternalRunner } from "@omnixa/core/execution-source/external-runner"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Credential } from "@omnixa/core/credential"
import { Database } from "@omnixa/core/database/database"
import { DatabaseMigration } from "@omnixa/core/database/migration"
import { migrations } from "@omnixa/core/database/migration.gen"
import { Location as LocationService } from "@omnixa/core/location"
import { Permission } from "@omnixa/core/permission"
import { Plugin } from "@omnixa/core/plugin/service"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionStore } from "@omnixa/core/session/store"
import { SessionTask } from "@omnixa/core/session/task"
import { AbsolutePath } from "@omnixa/core/schema"
import { Project } from "@omnixa/schema/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { Composition } from "@omnixa/schema/composition"
import { Model } from "@omnixa/schema/model"
import { ModelGroup } from "@omnixa/schema/model-group"
import { Provider } from "@omnixa/schema/provider"
import { KV } from "@omnixa/core/kv"
import { Session } from "@omnixa/schema/session"
import type { CodexAppServer } from "@omnixa/core/tool/codex-app-server"
import type { ClaudeSdk } from "@omnixa/core/tool/claude-code-sdk"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Global.node,
      Database.node,
      Bus.node,
      KV.node,
      Credential.node,
      Agent.node,
      SessionInbox.node,
      SessionProjector.node,
      SessionStore.node,
      SessionComposition.node,
      SessionTask.node,
    ]),
    [Bus.node.replace(Bus.configured({ persist: true }))],
  ),
)

const InjectItemsParams = Schema.Struct({ items: Schema.Array(Schema.Unknown) })
const ResumeThreadParams = Schema.Struct({ threadId: Schema.String })

function makeLocationRuntime(directory: string) {
  const dir = AbsolutePath.make(directory)
  const locationLayer = Layer.succeed(
    LocationService.Service,
    LocationService.Service.of({
      directory: dir,
      workspaceID: undefined,
      project: { id: Project.ID.make("proj_main"), directory: dir, canonical: dir },
    }),
  )
  const permissionLayer = Layer.succeed(
    Permission.Service,
    Permission.Service.of({
      close: Effect.void,
      ask: (req: Permission.AssertInput) =>
        Effect.succeed({ id: req.id ?? Permission.ID.create(), effect: "allow" as const }),
      effectiveRules: () => Effect.succeed([]),
      assert: () => Effect.void,
      reply: () => Effect.void,
      get: () => Effect.succeed(undefined),
      forSession: () => Effect.succeed([]),
      list: () => Effect.succeed([]),
    }),
  )
  return Layer.mergeAll(locationLayer, permissionLayer, Layer.provide(ExecutionSourceRegistry.layer, locationLayer))
}

describe("Main Session execution source persistence, handoff, admission, adoption & migration (A03-A15, A18, A25-A26)", () => {
  it.effect(
    "A04 & A05 & A11 & A25: Codex -> Claude -> Codex handoff via inject_items, first-admission-wins, disable parks inbox until explicit resume",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const store = yield* SessionStore.Service
          const inbox = yield* SessionInbox.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const permission = yield* Permission.Service
          const credentials = yield* Credential.Service
          const compositions = yield* SessionComposition.Service
          const location = yield* LocationService.Service

          yield* db
            .insert(ProjectTable)
            .values({
              id: Project.ID.make("proj_main"),
              worktree: AbsolutePath.make("/project/main"),
              sandboxes: [],
              time_created: 1,
              time_updated: 1,
            })
            .onConflictDoNothing()
            .run()
            .pipe(Effect.orDie)

          const sessionID = Session.ID.make(SessionMessage.ID.create().replace(/^msg_/, "ses_"))
          yield* bus.publish(SessionEvent.Created, {
            sessionID,
            projectID: Project.ID.make("proj_main"),
            location: Location.Ref.make({ directory: AbsolutePath.make("/project/main") }),
            slug: "test-session",
            version: "2.0.0",
          })

          const agents = yield* Agent.Service
          const runtime = { db, bus, store, location, registry, permission, credentials, compositions, agents }
          const codexInjectedBatches: unknown[][] = []
          const codexThreadsUsed: string[] = []
          const claudePrompts: string[] = []

          const fakeCodexFactory: CodexAppServer.CodexAppServerConnectionFactory = () => {
            const listeners = new Set<(n: CodexAppServer.CodexAppServerServerNotification) => void>()
            let currentThread = "codex-thread-persistent"
            return Effect.succeed({
              request: <T>(method: string, params?: unknown, schema?: Schema.Decoder<T>) =>
                Effect.gen(function* () {
                  if (method === "thread/inject_items") {
                    const p = Schema.decodeUnknownSync(InjectItemsParams)(params)
                    codexInjectedBatches.push([...p.items])
                  }
                  if (method === "thread/resume") {
                    currentThread = Schema.decodeUnknownSync(ResumeThreadParams)(params).threadId
                  }
                  if (method === "thread/start" || method === "thread/resume") {
                    codexThreadsUsed.push(`${method}:${currentThread}`)
                  }
                  const payload =
                    method === "initialize"
                      ? { userAgent: "codex/0.162.1" }
                      : method === "thread/inject_items"
                        ? {}
                        : method === "turn/start"
                          ? {
                              turn: {
                                id: `turn-${codexThreadsUsed.length}`,
                                items: [],
                                status: "inProgress",
                                error: null,
                              },
                            }
                          : {
                              approvalPolicy: "on-request",
                              approvalsReviewer: "user",
                              cwd: "/project/main",
                              model: "gpt-5.3-codex-resolved",
                              modelProvider: "openai",
                              sandbox: { type: "workspaceWrite", networkAccess: false },
                              thread: {
                                id: currentThread,
                                cliVersion: "0.162.1",
                                createdAt: 1,
                                cwd: "/project/main",
                                ephemeral: false,
                                modelProvider: "openai",
                                preview: "",
                                projectId: null,
                                sessionId: currentThread,
                                source: "app-server",
                                status: { type: "idle" },
                                turns: [],
                                updatedAt: 1,
                              },
                            }
                  const decoded = yield* Schema.decodeUnknownEffect(schema!)(payload).pipe(
                    Effect.mapError((e) => new Error(String(e))),
                  )
                  if (method === "turn/start") {
                    const turnID = `turn-${codexThreadsUsed.length}`
                    listeners.forEach((l) =>
                      l({
                        method: "turn/completed",
                        params: {
                          threadId: currentThread,
                          turn: {
                            id: turnID,
                            status: "completed",
                            error: null,
                            itemsView: "full",
                            items: [
                              {
                                type: "agentMessage",
                                id: `am-${turnID}`,
                                text: `Codex reply #${codexThreadsUsed.length}`,
                              },
                            ],
                          },
                        },
                      }),
                    )
                  }
                  return decoded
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

          const fakeClaudeSdk: ClaudeSdk = {
            query: (input) => {
              claudePrompts.push(typeof input.prompt === "string" ? input.prompt : "[iterable]")
              return (async function* () {
                yield {
                  type: "system",
                  subtype: "init",
                  session_id: "claude-sess-1",
                  model: "claude-sonnet-4-6-resolved",
                }
                yield {
                  type: "result",
                  is_error: false,
                  session_id: "claude-sess-1",
                  uuid: "claude-msg-1",
                  result: "CLAUDE_FACT_42",
                }
              })()
            },
          }

          yield* registry.register({
            pluginID: "builtin",
            contribution: {
              ...ExecutionSourceBuiltins.codexContribution({ connectionFactory: fakeCodexFactory }),
              readCliVersion: () => Effect.succeed("0.162.1"),
            },
            producer: new Plugin.Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.codex),
          })
          yield* registry.register({
            pluginID: "builtin",
            contribution: ExecutionSourceBuiltins.claudeCodeContribution({ sdk: fakeClaudeSdk }),
            producer: new Plugin.Producer(ExecutionSourceBuiltins.BUILTIN_PRODUCERS.claudeCode),
          })

          // Turn 1 on Codex
          const m1 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m1,
            sessionID,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Private Codex input\nSecond line",
                executionSource: { source: "codex", model: "gpt-5.3-codex" },
              },
            },
          })

          // A11: Retry with same ID + different source retains FIRST admission (codex).
          const retryPending = yield* inbox.admit({
            id: m1,
            sessionID,
            item: {
              type: "user",
              delivery: "queue",
              payload: {
                text: "Mutated text",
                executionSource: { source: "claude-code" },
              },
            },
          })
          expect(retryPending.type === "user" && retryPending.payload.executionSource?.source).toBe("codex")
          expect(retryPending.delivery).toBe("steer")

          const out1 = yield* SessionExternalRunner.tryDrainExternal({
            ...runtime,
            session: (yield* store.get(sessionID))!,
            pending: (yield* SessionInbox.list(db, sessionID))[0],
            promotable: "input",
          })
          expect(out1).toMatchObject({ handled: true, outcome: "completed" })
          expect((yield* store.get(sessionID))?.title).toBeUndefined()

          // A11: Retry AFTER consumption reconciles from projected User message and preserves codex.
          const retryConsumed = yield* inbox.reconcile({
            id: m1,
            sessionID,
            type: "user",
            delivery: "queue",
          })
          expect(retryConsumed?.type === "user" && retryConsumed.payload.executionSource?.source).toBe("codex")

          // Enabling the title Agent after delivery must not expose the previous source's prompt.
          yield* agents.transform((editor) =>
            editor.update(Agent.ID.make("title"), (agent) => {
              agent.hidden = true
            }),
          )

          // Turn 2 on Claude (receives Codex Turn 1 via inline handoff)
          const m2 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m2,
            sessionID,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Switch to Claude",
                executionSource: { source: "claude-code", model: "claude-sonnet-4-6" },
              },
            },
          })
          const out2 = yield* SessionExternalRunner.tryDrainExternal({
            ...runtime,
            session: (yield* store.get(sessionID))!,
            pending: (yield* SessionInbox.list(db, sessionID))[0],
            promotable: "input",
          })
          expect(out2).toMatchObject({ handled: true, outcome: "completed" })
          expect((yield* store.get(sessionID))?.title).toMatch(
            /^Claude Code · \d{2}:\d{2}:\d{2} UTC · \d{4}-\d{2}-\d{2}$/,
          )
          expect(claudePrompts[0]).toContain("Codex reply #1")

          yield* bus.publish(SessionEvent.Renamed, { sessionID, title: "Manual title" })

          // Turn 3 back on Codex (A -> B -> A) + A25 disable/park/re-enable/explicit-resume
          const m3 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m3,
            sessionID,
            item: {
              type: "user",
              delivery: "queue",
              payload: {
                text: "Back to Codex",
                executionSource: { source: "codex" },
              },
            },
          })
          yield* inbox.steer({ id: m3, sessionID })
          expect((yield* SessionInbox.list(db, sessionID))[0]?.delivery).toBe("steer")

          yield* registry.setEnabled("codex", false)
          const parked = yield* SessionExternalRunner.tryDrainExternal({
            ...runtime,
            session: (yield* store.get(sessionID))!,
            pending: (yield* SessionInbox.list(db, sessionID))[0],
            promotable: "input",
          })
          expect(parked).toMatchObject({ handled: true, outcome: "parked_unavailable" })
          const remaining = yield* SessionInbox.list(db, sessionID)
          expect(remaining).toHaveLength(1)
          expect(remaining[0]?.id).toBe(m3)

          yield* registry.setEnabled("codex", true)
          const out3 = yield* SessionExternalRunner.tryDrainExternal({
            ...runtime,
            session: (yield* store.get(sessionID))!,
            pending: (yield* SessionInbox.list(db, sessionID))[0],
            promotable: "input",
          })
          expect(out3).toMatchObject({ handled: true, outcome: "completed" })
          expect((yield* store.get(sessionID))?.title).toBe("Manual title")
          expect(codexThreadsUsed).toEqual([
            "thread/start:codex-thread-persistent",
            "thread/resume:codex-thread-persistent",
          ])
          expect(codexInjectedBatches).toHaveLength(1)
          expect(JSON.stringify(codexInjectedBatches[0])).toContain("CLAUDE_FACT_42")

          // A03: requested vs resolvedRuntime readable on projected Assistant messages
          const messages = yield* store.messages({ sessionID, order: "asc" })
          const assistants = messages.filter((m) => m.type === "assistant")
          expect(assistants).toHaveLength(3)
          expect(assistants[0]?.executionMeta?.resolvedRuntime?.model).toBe("gpt-5.3-codex-resolved")
          expect(assistants[1]?.executionMeta?.resolvedRuntime?.model).toBe("claude-sonnet-4-6-resolved")
          expect(assistants[2]?.executionMeta?.handoffStrategy).toBe("native_inject")

          // A15a/c: Hard unique index prevents a second active Session from sharing the same writable native ID
          const sessionID2 = Session.ID.make(SessionMessage.ID.create().replace(/^msg_/, "ses_"))
          yield* bus.publish(SessionEvent.Created, {
            sessionID: sessionID2,
            projectID: Project.ID.make("proj_main"),
            location: Location.Ref.make({ directory: AbsolutePath.make("/project/main") }),
            slug: "fork-session",
            version: "2.0.0",
          })
          const duplicateNativeExit = yield* db
            .insert(SessionNativeBindingTable)
            .values({
              binding_id: "bind-illegal-share",
              session_id: sessionID2,
              generation: 1,
              source_id: "codex",
              contribution_id: "builtin:codex",
              location_directory: AbsolutePath.make("/project/main"),
              connection_key: "native:default:default",
              native_id: "codex-thread-persistent",
              protocol_identity: { transport: "codex-app-server" },
              status: "active",
              time_created: 1,
              time_updated: 1,
            })
            .run()
            .pipe(Effect.exit)
          expect(Exit.isFailure(duplicateNativeExit)).toBe(true)

          // A15c: Late binding event for deleted Session does not resurrect it
          yield* db.delete(SessionTable).where(eq(SessionTable.id, sessionID2)).run().pipe(Effect.orDie)
          yield* bus.publish(SessionEvent.NativeBindingRecorded, {
            sessionID: sessionID2,
            binding: {
              bindingID: "bind-late-ghost",
              sessionID: sessionID2,
              generation: 1,
              sourceID: "codex",
              contributionID: "builtin:codex",
              location: Location.Ref.make({ directory: AbsolutePath.make("/project/main") }),
              connectionKey: "native:default:default",
              nativeID: "ghost-native",
              protocolIdentity: { transport: "codex-app-server" },
              status: "active",
              createdAt: 1,
              updatedAt: 1,
            },
          })
          expect(yield* ExecutionSourceStore.listBindings(db, sessionID2)).toHaveLength(0)

          // Later runs and source switches must leave each input linked to its own durable completion.
          const inputIDs = [m1, m2, m3]
          const receipts = yield* Effect.forEach(inputIDs, (inputID) =>
            SessionInputResult.read(db, { sessionID, inputID }),
          )
          expect(receipts).toMatchObject(
            assistants.map((assistant, index) => ({
              status: "completed",
              sharedInputs: [inputIDs[index]],
              resultEventID: assistant.completion?.id,
              assistant: { id: assistant.id },
            })),
          )
        }).pipe(Effect.provide(makeLocationRuntime("/project/main"))),
      ),
  )

  it.effect(
    "A26 enforces current executionDigest, Location, and producer drift checks on managed/adopted root source overrides",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const compositions = yield* SessionComposition.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const store = yield* SessionStore.Service

          yield* db
            .insert(ProjectTable)
            .values({
              id: Project.ID.make("proj_main"),
              worktree: AbsolutePath.make("/project/main"),
              sandboxes: [],
              time_created: 1,
              time_updated: 1,
            })
            .onConflictDoNothing()
            .run()
            .pipe(Effect.orDie)

          const sessionID = Session.ID.make(SessionMessage.ID.create().replace(/^msg_/, "ses_"))
          yield* bus.publish(SessionEvent.Created, {
            sessionID,
            projectID: Project.ID.make("proj_main"),
            location: Location.Ref.make({ directory: AbsolutePath.make("/project/main") }),
            mode: "custom",
            slug: "custom-root",
            version: "2.0.0",
          })

          const beforeSnapshot = (yield* store.get(sessionID))!
          expect(beforeSnapshot.requiresAdoptionConfirmation).toBe(false)

          const snapshot = new Composition.SnapshotV2({
            version: 2,
            digest: Composition.Digest.make("a".repeat(64)),
            sessionID,
            createdAt: Date.now(),
            data: new Composition.SnapshotDataV2({
              agents: [],
              instructions: [],
              prompts: [],
              skills: [],
              tools: new Composition.SnapshotToolInfo({
                fingerprints: [],
                catalogDigest: Composition.Digest.make("b".repeat(64)),
                catalog: [],
              }),
            }),
          })
          yield* SessionComposition.insertSnapshot(db, sessionID, snapshot)

          yield* registry.register({
            pluginID: "builtin",
            contribution: ExecutionSourceBuiltins.claudeCodeContribution({
              sdk: { query: () => (async function* () {})() },
            }),
            producer: new Plugin.Producer({ id: "builtin:claude-code", revision: "rev-1" }),
          })

          const session = (yield* store.get(sessionID))!
          expect(session.requiresAdoptionConfirmation).toBe(true)
          const selection = { source: "claude-code", model: "claude-sonnet-4-6" }

          const noConfirm = yield* ExecutionSourceAdoption.verifyAndCommit({
            db,
            session,
            selection,
            compositions,
            registry,
          }).pipe(Effect.exit)
          expect(Exit.isFailure(noConfirm)).toBe(true)

          const preview = yield* ExecutionSourceAdoption.preview({
            session,
            selection,
            compositions,
            registry,
          })
          expect(preview.requiresConfirmation).toBe(true)
          expect(preview.compatible).toBe(true)
          expect(preview.confirmation).toBeDefined()

          // Location drift rejected
          const movedSession = {
            ...session,
            location: Location.Ref.make({ directory: AbsolutePath.make("/project/other") }),
          }
          const locDrift = yield* ExecutionSourceAdoption.verifyAndCommit({
            db,
            session: movedSession,
            selection: { ...selection, adoption: preview.confirmation },
            compositions,
            registry,
          }).pipe(Effect.exit)
          expect(Exit.isFailure(locDrift)).toBe(true)

          // Group behavior drift changes executionDigest while plan digest stays identical -> rejected
          yield* compositions.updateGroupBehavior(
            sessionID,
            new ModelGroup.BehaviorSnapshot({
              groupID: Model.GroupID.make("grp-1"),
              strategy: "order",
              affinity: "turn",
              behaviorDigest: "behavior-v2",
              members: [
                {
                  id: Model.ID.make("m1"),
                  providerID: Provider.ID.make("p1"),
                  variant: Model.VariantID.make("default"),
                },
              ],
            }),
          )
          const digestDrift = yield* ExecutionSourceAdoption.verifyAndCommit({
            db,
            session,
            selection: { ...selection, adoption: preview.confirmation },
            compositions,
            registry,
          }).pipe(Effect.exit)
          expect(Exit.isFailure(digestDrift)).toBe(true)

          // Re-preview after drift succeeds
          const preview2 = yield* ExecutionSourceAdoption.preview({
            session,
            selection,
            compositions,
            registry,
          })
          expect(preview2.executionDigest).not.toBe(preview.executionDigest)

          // Changing options.effort changes selectionKeyOf and invalidates adoption confirmation
          const effortDrift = yield* ExecutionSourceAdoption.verifyAndCommit({
            db,
            session,
            selection: { ...selection, options: { effort: "high" }, adoption: preview2.confirmation },
            compositions,
            registry,
          }).pipe(Effect.exit)
          expect(Exit.isFailure(effortDrift)).toBe(true)

          const committed = yield* ExecutionSourceAdoption.verifyAndCommit({
            db,
            session,
            selection: { ...selection, adoption: preview2.confirmation },
            compositions,
            registry,
          })
          expect(committed?.executionDigest).toBe(preview2.executionDigest)

          // Legacy SQLite adoption rows with baseline JSON.stringify options encoding (empty {} and key order) remain valid
          const legacyEmptyOptionsSelection = {
            source: "claude-code",
            connection: { mode: "native_default" as const, instanceID: "legacy-empty" },
            model: "claude-sonnet-4-6",
            options: {},
          }
          const legacyMultiKeySelection = {
            source: "claude-code",
            connection: { mode: "native_default" as const, instanceID: "legacy-multi" },
            model: "claude-sonnet-4-6",
            options: { z: true, effort: "high" },
          }
          for (const legacySelection of [legacyEmptyOptionsSelection, legacyMultiKeySelection]) {
            const legacyPreview = yield* ExecutionSourceAdoption.preview({
              session,
              selection: legacySelection,
              compositions,
              registry,
            })
            const expectedLegacyKey = JSON.stringify({
              source: legacySelection.source,
              contributionID: null,
              connectionKey: ExecutionSourceStore.connectionKeyOf(legacySelection),
              model: legacySelection.model,
              modelProvider: null,
              options: legacySelection.options,
            })
            expect(legacyPreview.selectionKey).toBe(expectedLegacyKey)
            yield* ExecutionSourceAdoption.verifyAndCommit({
              db,
              session,
              selection: { ...legacySelection, adoption: legacyPreview.confirmation },
              compositions,
              registry,
            })
            // Re-verifying the exact same persisted selection without a fresh confirmation succeeds (no confirmation_required)
            const reused = yield* ExecutionSourceAdoption.verifyAndCommit({
              db,
              session,
              selection: legacySelection,
              compositions,
              registry,
            })
            expect(reused?.selectionKey).toBe(expectedLegacyKey)
          }
        }).pipe(Effect.provide(makeLocationRuntime("/project/main"))),
      ),
  )

  it.effect("selectionKeyOf preserves legacy options encoding while distinguishing effort changes", () =>
    Effect.sync(() => {
      const base = ExecutionSourceStore.selectionKeyOf({ source: "codex", model: "gpt-5.3-codex" })
      const emptyOptions = ExecutionSourceStore.selectionKeyOf({
        source: "codex",
        model: "gpt-5.3-codex",
        options: {},
      })
      const high = ExecutionSourceStore.selectionKeyOf({
        source: "codex",
        model: "gpt-5.3-codex",
        options: { effort: "high" },
      })
      const low = ExecutionSourceStore.selectionKeyOf({
        source: "codex",
        model: "gpt-5.3-codex",
        options: { effort: "low" },
      })
      expect(base).not.toBe(high)
      expect(high).not.toBe(low)
      expect(emptyOptions).toContain('"options":{}')
    }),
  )

  it.effect("A18 keeps execution-source bindings at m72 and applies migrations idempotently", () =>
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      expect(migrations[72]?.id).toBe("20261208030533_execution-source-bindings")
      yield* DatabaseMigration.applyOnly(db, migrations)
      const rows = yield* db.select().from(SessionNativeBindingTable).all().pipe(Effect.orDie)
      expect(Array.isArray(rows)).toBe(true)
    }),
  )
})
