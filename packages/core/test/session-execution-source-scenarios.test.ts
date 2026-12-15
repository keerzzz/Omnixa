import { describe, expect } from "bun:test"
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Agent } from "@omnixa/schema/agent"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Location } from "@omnixa/schema/location"
import { ProductMode } from "@omnixa/schema/product-mode"
import { Project } from "@omnixa/schema/project"
import { SessionAssistantSnapshot } from "@omnixa/core/session/assistant-snapshot"
import { AcpExecutionSource } from "@omnixa/core/execution-source/acp"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionInbox } from "@omnixa/core/session/inbox"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionInputResult } from "@omnixa/core/session/input-result"
import { EventTable } from "@omnixa/core/event/sql"
import { eq } from "drizzle-orm"
import { Bus } from "@omnixa/core/bus"
import { Credential } from "@omnixa/core/credential"
import { Database } from "@omnixa/core/database/database"
import { KV } from "@omnixa/core/kv"
import { Location as LocationService } from "@omnixa/core/location"
import { Permission } from "@omnixa/core/permission"
import { Plugin } from "@omnixa/core/plugin/service"
import { ProjectTable } from "@omnixa/core/project/sql"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionStore } from "@omnixa/core/session/store"
import { SessionTask } from "@omnixa/core/session/task"
import { AbsolutePath } from "@omnixa/core/schema"
import { ExecutionSourceHandoff } from "@omnixa/core/execution-source/handoff"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { ExecutionSourceStore } from "@omnixa/core/execution-source/store"
import { SessionExternalRunner } from "@omnixa/core/execution-source/external-runner"
import type {
  ExecutionSourceContribution,
  ExecutionRunInput,
  ExecutionRunResult,
} from "@omnixa/core/execution-source/types"
import { Session } from "@omnixa/schema/session"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      KV.node,
      Credential.node,
      SessionInbox.node,
      SessionProjector.node,
      SessionStore.node,
      SessionComposition.node,
      SessionTask.node,
    ]),
    [Bus.node.replace(Bus.configured({ persist: true }))],
  ),
)

function makePermissionStub(handler: (req: Permission.AssertInput) => "allow" | "deny"): Permission.Interface {
  return Permission.Service.of({
    close: Effect.void,
    ask: (req: Permission.AssertInput) =>
      Effect.succeed({ id: req.id ?? Permission.ID.create(), effect: handler(req) }),
    effectiveRules: () => Effect.succeed([]),
    assert: () => Effect.void,
    reply: () => Effect.void,
    get: () => Effect.succeed(undefined),
    forSession: () => Effect.succeed([]),
    list: () => Effect.succeed([]),
  })
}

function makeRuntime(
  directory: string,
  permissionHandler: (req: Permission.AssertInput) => "allow" | "deny" = () => "allow",
) {
  const dir = AbsolutePath.make(directory)
  const locationLayer = Layer.succeed(
    LocationService.Service,
    LocationService.Service.of({
      directory: dir,
      workspaceID: undefined,
      project: { id: Project.ID.make("proj_scenarios"), directory: dir, canonical: dir },
    }),
  )
  const permissionLayer = Layer.succeed(Permission.Service, makePermissionStub(permissionHandler))
  return Layer.mergeAll(locationLayer, permissionLayer, Layer.provide(ExecutionSourceRegistry.layer, locationLayer))
}

const fullCapabilities: ExecutionSource.Capabilities = {
  persistentSession: "supported",
  resume: "supported",
  nativeInject: "supported",
  inlineHandoff: "supported",
  historyRead: "supported",
  historyPagination: "supported",
  attachments: {
    inlineBytes: "supported",
    serverPath: "supported",
    remoteUpload: "unsupported",
  },
  permissions: {
    command: "omnixa_intercept",
    fileWrite: "omnixa_intercept",
    permissionsApproval: "omnixa_intercept",
    userInput: "unsupported",
    mcpElicitation: "unsupported",
    dynamicTool: "unsupported",
  },
  cancel: "supported",
  steer: "unsupported",
  readResult: "supported",
  nativeFork: "unsupported",
  nativeDelete: "unsupported",
  usage: "supported",
}

const createProjectAndSession = Effect.fn("test.createProjectAndSession")(function* (
  id: string,
  directory: string,
  agent = "build",
) {
  const { db } = yield* Database.Service
  const bus = yield* Bus.Service
  const store = yield* SessionStore.Service

  yield* db
    .insert(ProjectTable)
    .values({
      id: Project.ID.make("proj_scenarios"),
      worktree: AbsolutePath.make(directory),
      sandboxes: [],
      time_created: Date.now(),
      time_updated: Date.now(),
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)

  const sessionID = Session.ID.make(id)
  yield* bus.publish(SessionEvent.Created, {
    sessionID,
    slug: id,
    version: "2.0.0",
    projectID: Project.ID.make("proj_scenarios"),
    location: Location.Ref.make({ directory: AbsolutePath.make(directory) }),
    title: "Scenario test session",
  })
  if (agent !== "build") {
    yield* bus.publish(SessionEvent.AgentSelected, {
      sessionID,
      agent: Agent.ID.make(agent),
    })
  }
  const session = yield* store.get(sessionID)
  if (!session) throw new Error(`Session ${id} was not projected`)
  return session
})

describe("Execution Source Acceptance Scenarios (A06, A07, A08, A09, A12-A14, A15a)", () => {
  it.effect("streams into one durable assistant owner and settles complete text, identity, and usage", () =>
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
        const session = yield* createProjectAndSession("ses_external_stream", "/repo/stream")
        const started = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const deltas: string[] = []
        const unsubscribe = yield* bus.listen((event) =>
          Effect.sync(() => {
            if (Schema.is(SessionEvent.Text.Delta)(event)) deltas.push(event.data.delta)
          }),
        )
        let owner: SessionMessage.ID | undefined
        yield* registry.register({
          pluginID: "test-plugin",
          producer: new Plugin.Producer({ id: "test-plugin", revision: "r1" }),
          contribution: {
            id: "stream-agent",
            localID: "stream-agent",
            name: "Stream Agent",
            description: "Streams text",
            kind: "external",
            capabilities: fullCapabilities,
            inspect: () => Effect.succeed({ availability: { status: "ready" }, instances: [], models: [] }),
            startRun: (input) =>
              Effect.gen(function* () {
                const placeholder = (yield* store.messages({ sessionID: session.id, type: "assistant" }))[0]
                expect(placeholder).toMatchObject({ type: "assistant", content: [], model: { id: "requested" } })
                owner = placeholder?.id
                expect(placeholder?.time).not.toHaveProperty("completed.epochMilliseconds")
                expect(input.instructionsText).toBe("Prepared initial instructions")
                yield* input.onNativeBinding!({
                  nativeID: "stream-native",
                  protocolIdentity: { transport: "test" },
                  resolvedRuntime: { provider: "actual-provider", model: "actual-model" },
                })
                yield* input.onText!("part")
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(finish)
                yield* input.onText!("ial")
                return {
                  status: "completed",
                  phase: "settled",
                  text: "authoritative complete text",
                  tokens: { input: 7, output: 9, reasoning: 0, cache: { read: 0, write: 0 } },
                }
              }),
          },
        })
        const inputID = SessionMessage.ID.create()
        yield* inbox.admit({
          id: inputID,
          sessionID: session.id,
          item: {
            type: "user",
            delivery: "steer",
            payload: { text: "Go", executionSource: { source: "stream-agent", model: "requested" } },
          },
        })
        const running = yield* SessionExternalRunner.tryDrainExternal({
          db,
          bus,
          store,
          location,
          registry,
          permission,
          credentials,
          compositions,
          session,
          pending: (yield* SessionInbox.list(db, session.id))[0],
          promotable: "input",
          instructionsText: "Prepared initial instructions",
        }).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.await(started)
        expect(deltas).toEqual(["part"])
        expect(yield* store.messages({ sessionID: session.id, type: "assistant" })).toHaveLength(1)
        yield* Deferred.succeed(finish, undefined)
        expect(yield* Fiber.join(running)).toMatchObject({ outcome: "completed" })
        const assistants = yield* store.messages({ sessionID: session.id, type: "assistant" })
        expect(assistants).toHaveLength(1)
        expect(assistants[0]).toMatchObject({
          id: owner,
          model: { providerID: "actual-provider", id: "actual-model" },
          content: [{ type: "text", text: "authoritative complete text" }],
          tokens: { input: 7, output: 9 },
          finish: "stop",
        })
        expect(assistants[0]?.time).toHaveProperty("completed.epochMilliseconds", expect.any(Number))
        expect(yield* SessionInputResult.read(db, { sessionID: session.id, inputID })).toMatchObject({
          status: "completed",
          assistant: { id: owner },
        })
        expect((yield* store.get(session.id))?.tokens.input).toBe(7)
        const records = yield* db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, session.id))
          .all()
          .pipe(Effect.orDie)
        expect(records.filter((event) => event.type === "session.external_message.started.1")).toHaveLength(1)
        expect(records.filter((event) => event.type === "session.external_message.recorded.1")).toHaveLength(1)
        expect(records.some((event) => event.type === "session.text.delta")).toBe(false)
        yield* unsubscribe
      }),
    ).pipe(Effect.provide(makeRuntime("/repo/stream"))),
  )

  for (const shutdown of [false, true]) {
    it.effect(`settles an interrupted external placeholder (${shutdown ? "Server shutdown" : "user cancel"})`, () =>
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
          const session = yield* createProjectAndSession(`ses_external_cancel_${shutdown}`, "/repo/cancel")
          const started = yield* Deferred.make<void>()
          let interrupted = false
          yield* registry.register({
            pluginID: "test-plugin",
            producer: new Plugin.Producer({ id: "test-plugin", revision: "r1" }),
            contribution: {
              id: "cancel-agent",
              localID: "cancel-agent",
              name: "Cancel Agent",
              description: "Waits for cancellation",
              kind: "external",
              capabilities: fullCapabilities,
              inspect: () => Effect.succeed({ availability: { status: "ready" }, instances: [], models: [] }),
              startRun: (input) =>
                Effect.gen(function* () {
                  yield* input.onActiveHandle!({
                    interrupt: () =>
                      Effect.sync(() => {
                        interrupted = true
                      }),
                  })
                  yield* input.onText!("observed partial")
                  yield* Deferred.succeed(started, undefined)
                  return yield* Effect.never
                }),
            },
          })
          const inputID = SessionMessage.ID.create()
          yield* inbox.admit({
            id: inputID,
            sessionID: session.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: { text: "Run", executionSource: { source: "cancel-agent" } },
            },
          })
          const running = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session,
            pending: (yield* SessionInbox.list(db, session.id))[0],
            promotable: "input",
            isClosed: () => shutdown,
          }).pipe(Effect.forkChild({ startImmediately: true }))
          yield* Deferred.await(started)
          yield* Fiber.interrupt(running)
          expect(interrupted).toBe(true)
          const assistants = yield* store.messages({ sessionID: session.id, type: "assistant" })
          expect(assistants).toHaveLength(1)
          expect(assistants[0]).toMatchObject({
            content: [{ type: "text", text: "observed partial" }],
            error: { type: shutdown ? "external.unknown" : "external.interrupted" },
            finish: "error",
          })
          expect(assistants[0]?.time).toHaveProperty("completed.epochMilliseconds", expect.any(Number))
          expect((yield* ExecutionSourceStore.listExecutions(db, session.id))[0]?.phase).toBe(
            shutdown ? "unknown" : "interrupted",
          )
          expect(yield* SessionInputResult.read(db, { sessionID: session.id, inputID })).toMatchObject({
            status: shutdown ? "unverified" : "interrupted",
          })
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/cancel"))),
    )
  }

  it.effect("recovers an abandoned streamed message as unknown without replaying external input", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        const bus = yield* Bus.Service
        const store = yield* SessionStore.Service
        const inbox = yield* SessionInbox.Service
        const session = yield* createProjectAndSession("ses_external_crash_placeholder", "/repo/recover")
        const inputID = SessionMessage.ID.create()
        const messageID = SessionMessage.ID.create()
        const selection = { source: "crashed-agent", model: "requested-model" }
        yield* inbox.admit({
          id: inputID,
          sessionID: session.id,
          item: { type: "user", delivery: "steer", payload: { text: "Do not replay", executionSource: selection } },
        })
        yield* SessionInbox.promoteBoundUser(db, bus, session.id, inputID, "input")
        yield* bus.publish(SessionEvent.ExternalMessageStarted, {
          sessionID: session.id,
          messageID,
          executionID: "crashed-execution",
          agent: Agent.ID.make("build"),
          model: Model.Ref.make({
            id: Model.ID.make("requested-model"),
            providerID: Provider.ID.make("crashed-agent"),
          }),
          executionMeta: {
            sourceID: "crashed-agent",
            contributionID: "test:crashed-agent",
            executionID: "crashed-execution",
            requestedModel: selection.model,
            handoffReceiptID: "receipt-before-crash",
          },
        })
        yield* bus.publish(SessionEvent.Text.Started, {
          sessionID: session.id,
          assistantMessageID: messageID,
          ordinal: 0,
        })
        // Delta is deliberately absent from durable storage after process death.
        yield* bus.publish(SessionEvent.Text.Delta, {
          sessionID: session.id,
          assistantMessageID: messageID,
          ordinal: 0,
          delta: "lost volatile text",
        })
        yield* bus.publish(SessionEvent.ExternalExecutionUpdated, {
          sessionID: session.id,
          execution: {
            executionID: "crashed-execution",
            sessionID: session.id,
            inputID,
            sourceID: "crashed-agent",
            contributionID: "test:crashed-agent",
            requestedSelection: selection,
            assistantMessageID: messageID,
            phase: "running",
            nativeID: "native-before-crash",
            resolvedRuntime: { provider: "actual-provider", model: "actual-model", cliVersion: "1.2.3" },
            createdAt: 1,
            updatedAt: 1,
          },
        })
        expect(yield* SessionExternalRunner.recover({ db, bus, store, sessionID: session.id })).toBe(true)
        const assistants = yield* store.messages({ sessionID: session.id, type: "assistant" })
        expect(assistants).toHaveLength(1)
        expect(assistants[0]).toMatchObject({
          id: messageID,
          error: { type: "external.unknown" },
          finish: "error",
          model: { providerID: "actual-provider", id: "actual-model" },
          executionMeta: {
            requestedModel: "requested-model",
            handoffReceiptID: "receipt-before-crash",
            nativeID: "native-before-crash",
            resolvedRuntime: { provider: "actual-provider", model: "actual-model", cliVersion: "1.2.3" },
          },
        })
        expect(JSON.stringify(assistants[0])).not.toContain("lost volatile text")
        expect(assistants[0]?.time).toHaveProperty("completed.epochMilliseconds", expect.any(Number))
        expect((yield* ExecutionSourceStore.listExecutions(db, session.id))[0]?.phase).toBe("unknown")
        expect(yield* SessionInputResult.read(db, { sessionID: session.id, inputID })).toMatchObject({
          status: "unverified",
        })
        yield* SessionExternalRunner.recover({ db, bus, store, sessionID: session.id })
        const records = yield* db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, session.id))
          .all()
          .pipe(Effect.orDie)
        expect(records.filter((event) => event.type === "session.external_message.recorded.1")).toHaveLength(1)
        expect(yield* SessionInbox.list(db, session.id)).toHaveLength(0)
      }),
    ).pipe(Effect.provide(makeRuntime("/repo/recover"))),
  )

  it.effect("recovers a committed terminal message without changing its outcome or recording it twice", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        const bus = yield* Bus.Service
        const store = yield* SessionStore.Service
        const inbox = yield* SessionInbox.Service
        for (const terminal of [
          { phase: "completed", result: "completed", receipt: "accepted", error: undefined },
          { phase: "failed", result: "failed", receipt: "failed", error: "external.failed" },
          { phase: "interrupted", result: "interrupted", receipt: "failed", error: "external.interrupted" },
          { phase: "unknown", result: "unverified", receipt: "unknown", error: "external.unknown" },
        ] as const) {
          const session = yield* createProjectAndSession(
            `ses_recovery_terminal_${terminal.phase}`,
            "/repo/terminal-recovery",
          )
          const inputID = SessionMessage.ID.create()
          const messageID = SessionMessage.ID.create()
          const executionID = `terminal-${terminal.phase}`
          const model = Model.Ref.make({ id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-source") })
          const executionMeta = { sourceID: "test-source", contributionID: "test-source", executionID }
          yield* inbox.admit({
            id: inputID,
            sessionID: session.id,
            item: { type: "user", delivery: "steer", payload: { text: "Run once" } },
          })
          yield* SessionInbox.promoteBoundUser(db, bus, session.id, inputID, "input")
          yield* bus.publish(SessionEvent.ExternalMessageStarted, {
            sessionID: session.id,
            messageID,
            executionID,
            agent: Agent.ID.make("build"),
            model,
            executionMeta,
          })
          yield* bus.publish(SessionEvent.ExternalExecutionUpdated, {
            sessionID: session.id,
            execution: {
              executionID,
              sessionID: session.id,
              inputID,
              sourceID: "test-source",
              contributionID: "test-source",
              requestedSelection: { source: "test-source" },
              assistantMessageID: messageID,
              phase: "sent",
              createdAt: 1,
              updatedAt: 1,
            },
          })
          yield* bus.publish(SessionEvent.HandoffReceiptRecorded, {
            sessionID: session.id,
            receipt: {
              receiptID: `receipt-${executionID}`,
              sessionID: session.id,
              bindingID: "test-binding",
              generation: 1,
              executionID,
              strategy: "fresh_session",
              status: "sent",
              fromMessageSeq: 0,
              throughMessageSeq: 1,
              instructionEpoch: 0,
              includedMessageIDs: [inputID],
              omissions: [],
              attachments: [],
              createdAt: 1,
            },
          })
          yield* bus.publish(SessionEvent.ExternalMessageRecorded, {
            sessionID: session.id,
            messageID,
            executionID,
            agent: Agent.ID.make("build"),
            model,
            executionMeta,
            content: [{ type: "text", text: "Persisted terminal text" }],
            completed: 2,
            needsContinuation: false,
            inputMembership: { anchorInputID: inputID },
            error: terminal.error ? { type: terminal.error, message: terminal.phase } : undefined,
          })
          expect(yield* SessionExternalRunner.recover({ db, bus, store, sessionID: session.id })).toBe(true)
          expect((yield* ExecutionSourceStore.listExecutions(db, session.id))[0]?.phase).toBe(terminal.phase)
          expect((yield* ExecutionSourceStore.listReceipts(db, session.id))[0]?.status).toBe(terminal.receipt)
          expect(yield* SessionInputResult.read(db, { sessionID: session.id, inputID })).toMatchObject({
            status: terminal.result,
            ...(terminal.result === "completed" ? { assistant: { id: messageID } } : {}),
          })
          expect(yield* store.messages({ sessionID: session.id, type: "assistant" })).toMatchObject([
            { id: messageID, content: [{ type: "text", text: "Persisted terminal text" }] },
          ])
          const records = yield* db
            .select()
            .from(EventTable)
            .where(eq(EventTable.aggregate_id, session.id))
            .all()
            .pipe(Effect.orDie)
          expect(records.filter((event) => event.type === "session.external_message.recorded.1")).toHaveLength(1)
        }
      }),
    ).pipe(Effect.provide(makeRuntime("/repo/terminal-recovery"))),
  )

  it.effect("handoff receipts identify private reasoning, tool summaries, and messages omitted by the budget", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        const bus = yield* Bus.Service
        const inbox = yield* SessionInbox.Service
        const session = yield* createProjectAndSession("ses_handoff_omissions", "/repo/handoff")
        const messageIDs = [SessionMessage.ID.create(), SessionMessage.ID.create(), SessionMessage.ID.create()]
        const content = [
          [
            { type: "reasoning" as const, text: "private-reasoning-secret" },
            {
              type: "tool" as const,
              id: "tool-result",
              name: "Read",
              state: {
                status: "completed" as const,
                input: {},
                content: [{ type: "text" as const, text: `${"r".repeat(1200)}result-hidden-tail` }] as const,
              },
              time: { created: 1, completed: 2 },
            },
            {
              type: "tool" as const,
              id: "tool-error",
              name: "Bash",
              state: {
                status: "error" as const,
                input: {},
                error: { type: "tool.error", message: `${"e".repeat(1200)}error-hidden-tail` },
              },
              time: { created: 1, completed: 2 },
            },
          ],
          [{ type: "reasoning" as const, text: "reasoning-only-secret" }],
          [{ type: "text" as const, text: "budget-overflow".repeat(3000) }],
        ]
        for (const [index, messageID] of messageIDs.entries()) {
          yield* bus.publish(SessionEvent.ExternalMessageRecorded, {
            sessionID: session.id,
            messageID,
            executionID: `history-${index}`,
            agent: Agent.ID.make("build"),
            model: Model.Ref.make({
              id: Model.ID.make("history-model"),
              providerID: Provider.ID.make("history-source"),
            }),
            executionMeta: {
              sourceID: "history-source",
              contributionID: "history-source",
              executionID: `history-${index}`,
            },
            content: content[index],
            completed: 2,
            needsContinuation: false,
          })
        }
        const inputID = SessionMessage.ID.create()
        yield* inbox.admit({
          id: inputID,
          sessionID: session.id,
          item: { type: "user", delivery: "steer", payload: { text: "Continue" } },
        })
        yield* SessionInbox.promoteBoundUser(db, bus, session.id, inputID, "input")
        const plan = yield* ExecutionSourceHandoff.buildHandoffPlan(db, {
          sessionID: session.id,
          currentInputID: inputID,
          location: session.location,
          sourceID: "next-source",
          contributionID: "next-source",
          connectionKey: "native_default",
          capabilities: fullCapabilities,
        })
        if (!("handoffPrompt" in plan)) throw new Error("Expected an inline transcript")
        expect(plan.handoffPrompt).toContain("r".repeat(1200))
        expect(plan.handoffPrompt).toContain("e".repeat(1200))
        expect(plan.handoffPrompt).not.toContain("result-hidden-tail")
        expect(plan.handoffPrompt).not.toContain("error-hidden-tail")
        expect(plan.handoffPrompt).not.toContain("secret")
        expect(plan.handoffPrompt).not.toContain("budget-overflow")
        expect(plan.includedMessageIDs).toEqual([messageIDs[0], inputID])
        expect(plan.omissions).toEqual([
          expect.objectContaining({ kind: "private_reasoning", count: 2, ids: messageIDs.slice(0, 2) }),
          expect.objectContaining({ kind: "tool_history_summarized", count: 1, ids: [messageIDs[0]] }),
          expect.objectContaining({ kind: "history_budget_truncated", count: 1, ids: [messageIDs[2]] }),
        ])
      }),
    ).pipe(Effect.provide(makeRuntime("/repo/handoff"))),
  )

  it.effect(
    "A06 & A07: Handoff classifies attachments (inline_bytes, server_path, omitted) and records instruction epoch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const inbox = yield* SessionInbox.Service
          const session = yield* createProjectAndSession("ses_a06_a07", "/repo/a06")

          const userMsgID = SessionMessage.ID.create()
          yield* inbox.admit({
            id: userMsgID,
            sessionID: session.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Review these attachments",
                files: [
                  {
                    name: "diagram.png",
                    mime: "image/png",
                    data: Buffer.from("png-bytes").toString("base64"),
                    source: { type: "uri", uri: "data:image/png;base64,cG5nLWJ5dGVz" },
                  },
                  {
                    name: "archive.pdf",
                    mime: "application/pdf",
                    data: "",
                    source: { type: "uri", uri: "file:///repo/a06/archive.pdf" },
                  },
                  {
                    name: "binary.bin",
                    mime: "application/octet-stream",
                    data: "",
                    source: { type: "inline" },
                  },
                ],
                executionSource: { source: "mock-ext", contributionID: "plugin-a:mock-ext" },
              },
            },
          })
          const pending = (yield* SessionInbox.list(db, session.id))[0]
          yield* bus.publish(SessionEvent.InboxDelivered, {
            sessionID: session.id,
            inboxID: pending.id,
          })

          const plan = yield* ExecutionSourceHandoff.buildHandoffPlan(db, {
            sessionID: session.id,
            currentInputID: userMsgID,
            location: { directory: AbsolutePath.make("/repo/a06") },
            sourceID: "mock-ext",
            contributionID: "plugin-a:mock-ext",
            producer: { id: "plugin-a", revision: "v1" },
            connectionKey: "native_default",
            capabilities: fullCapabilities,
            expectedProtocol: { cliVersion: "1.0.0" },
          })

          expect(plan.strategy).toBe("fresh_session")
          expect(plan.attachments.map((a) => ({ name: a.name, mode: a.mode }))).toEqual([
            { name: "diagram.png", mode: "inline_bytes" },
            { name: "archive.pdf", mode: "server_path" },
            { name: "binary.bin", mode: "omitted" },
          ])
          expect(plan.omissions.some((o) => o.kind === "attachment_omitted")).toBe(true)
          expect(plan.instructionEpoch).toBe(0)
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/a06"))),
  )

  it.effect(
    "A08 & A09: Writable permissions route through Permission.Service (allow vs deny) and Plan agent enforces strict readOnly",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const store = yield* SessionStore.Service
          const inbox = yield* SessionInbox.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const credentials = yield* Credential.Service
          const compositions = yield* SessionComposition.Service
          const location = yield* LocationService.Service

          let permissionMode: "allow" | "deny" = "allow"
          let askCalls = 0
          const mockPermission = makePermissionStub(() => {
            askCalls += 1
            return permissionMode
          })

          const permissionResults: Array<{ readOnly: boolean; decision: string }> = []

          const contribution: ExecutionSourceContribution = {
            id: "writable-agent",
            localID: "writable-agent",
            name: "Writable Agent",
            description: "Test writable external agent",
            kind: "external",
            capabilities: fullCapabilities,
            inspect: () =>
              Effect.succeed({
                availability: { status: "ready" },
                instances: [{ id: "native", label: "Native", connection: { mode: "native_default" }, available: true }],
                models: [{ id: "m1", name: "M1", isDefault: true }],
              }),
            startRun: (input: ExecutionRunInput) =>
              Effect.gen(function* () {
                const decision = yield* input.onPermission!({
                  kind: "file_write",
                  toolName: "Edit",
                  paths: ["/repo/a08/file.ts"],
                })
                permissionResults.push({ readOnly: input.readOnly, decision })
                const result: ExecutionRunResult = {
                  status: decision === "allow" ? "completed" : "failed",
                  phase: "settled",
                  text: decision === "allow" ? "Wrote file" : "Permission denied",
                  nativeID: `native_${input.sessionID}`,
                  errorMessage: decision === "allow" ? undefined : "Permission denied",
                  resolvedRuntime: { model: "m1", provider: "test" },
                }
                return result
              }),
          }

          yield* registry.register({
            pluginID: "test-plugin",
            contribution,
            producer: new Plugin.Producer({ id: "test-plugin", revision: "r1" }),
          })

          // 1) Build session with allow -> succeeds
          const buildSession = yield* createProjectAndSession("ses_a08_build", "/repo/a08", "build")
          const msg1 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: msg1,
            sessionID: buildSession.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Edit file (allow)",
                executionSource: { source: "writable-agent", contributionID: "test-plugin:writable-agent" },
              },
            },
          })
          const out1 = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission: mockPermission,
            credentials,
            compositions,
            session: (yield* store.get(buildSession.id))!,
            pending: (yield* SessionInbox.list(db, buildSession.id))[0],
            promotable: "input",
          })
          expect(out1.handled).toBe(true)
          expect(out1.outcome).toBe("completed")
          expect(askCalls).toBe(1)
          expect(permissionResults[0]).toEqual({ readOnly: false, decision: "allow" })

          // 2) Build session with deny -> fails and counts refusal
          permissionMode = "deny"
          const msg2 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: msg2,
            sessionID: buildSession.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Edit file (deny)",
                executionSource: { source: "writable-agent", contributionID: "test-plugin:writable-agent" },
              },
            },
          })
          const out2 = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission: mockPermission,
            credentials,
            compositions,
            session: (yield* store.get(buildSession.id))!,
            pending: (yield* SessionInbox.list(db, buildSession.id))[0],
            promotable: "input",
          })
          expect(out2.handled).toBe(true)
          expect(out2.outcome).toBe("failed")
          expect(askCalls).toBe(2)
          expect(permissionResults[1]).toEqual({ readOnly: false, decision: "deny" })

          // 3) Plan session -> hard readOnly enforcement; Permission.Service.ask is NOT even called!
          permissionMode = "allow"
          const planSession = yield* createProjectAndSession("ses_a09_plan", "/repo/a08", "plan")
          const msg3 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: msg3,
            sessionID: planSession.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Try editing in plan mode",
                executionSource: { source: "writable-agent", contributionID: "test-plugin:writable-agent" },
              },
            },
          })
          const out3 = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission: mockPermission,
            credentials,
            compositions,
            session: (yield* store.get(planSession.id))!,
            pending: (yield* SessionInbox.list(db, planSession.id))[0],
            promotable: "input",
          })
          expect(out3.handled).toBe(true)
          expect(out3.outcome).toBe("failed")
          expect(askCalls).toBe(2) // Plan rejected write before asking Permission.Service!
          expect(permissionResults[2]).toEqual({ readOnly: true, decision: "deny" })
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/a08"))),
  )

  it.effect(
    "E04: OpenCode ACP rejects Plan mode and Assistant frozen workspaceWrite=deny before version probe or bridge creation",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const store = yield* SessionStore.Service
          const inbox = yield* SessionInbox.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const credentials = yield* Credential.Service
          const compositions = yield* SessionComposition.Service
          const location = yield* LocationService.Service

          let askCalls = 0
          const mockPermission = makePermissionStub(() => {
            askCalls += 1
            return "allow"
          })
          let bridgeCalls = 0
          const opencodeContribution = AcpExecutionSource.contribution("opencode", {
            // Nonexistent command path proves startRun fails before any subprocess version probe.
            command: "/nonexistent/opencode-e04-must-not-spawn",
            connectionFactory: () => {
              bridgeCalls += 1
              return Effect.fail(new Error("E04 bridge must not be created for read-only sessions"))
            },
          })

          yield* registry.register({
            pluginID: "builtin-opencode-e04",
            contribution: opencodeContribution,
            producer: new Plugin.Producer({ id: "builtin-opencode-e04", revision: "r1" }),
          })
          yield* registry.setEnabled("opencode", true)

          // 1) Plan session -> SessionExternalRunner sets readOnly=true and OpenCode rejects at entry.
          const planSession = yield* createProjectAndSession("ses_e04_plan", "/repo/e04", "plan")
          const planMsg = SessionMessage.ID.create()
          yield* inbox.admit({
            id: planMsg,
            sessionID: planSession.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Summarize the repository in plan mode",
                executionSource: { source: "opencode", contributionID: "builtin-opencode-e04:opencode" },
              },
            },
          })
          const planOut = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission: mockPermission,
            credentials,
            compositions,
            session: (yield* store.get(planSession.id))!,
            pending: (yield* SessionInbox.list(db, planSession.id))[0],
            promotable: "input",
          })
          expect(planOut.handled).toBe(true)
          expect(planOut.outcome).toBe("failed")
          const planExecutions = yield* ExecutionSourceStore.listExecutions(db, planSession.id)
          expect(planExecutions[0]?.errorCode).toBe("unsupported")
          expect(planExecutions[0]?.errorMessage).toContain("cannot enforce Omnixa tool restrictions")

          // 2) Assistant session with frozen capabilities.workspaceWrite="deny" -> also rejected before spawn.
          const assistantID = Session.ID.make("ses_e04_assistant")
          const capabilities = { ...AssistantPreset.defaultCapabilities, workspaceWrite: "deny" as const }
          const snapshotDigest = SessionAssistantSnapshot.computeSnapshotDigest({
            source: "ad-hoc",
            capabilities,
            prompts: [],
            skills: [],
            mcps: [],
          })
          yield* bus.publish(SessionEvent.Created, {
            sessionID: assistantID,
            slug: "ses_e04_assistant",
            version: "2.0.0",
            projectID: Project.ID.make("proj_scenarios"),
            location: Location.Ref.make({ directory: AbsolutePath.make("/repo/e04") }),
            title: "Assistant read-only session",
            mode: ProductMode.ID.make("assistant"),
          })
          yield* SessionAssistantSnapshot.insert(db, assistantID, {
            contract: {
              contractVersion: 1,
              source: "ad-hoc",
              snapshotDigest,
            },
            capabilities,
            prompts: [],
            skills: [],
            mcps: [],
          })
          const assistantMsg = SessionMessage.ID.create()
          yield* inbox.admit({
            id: assistantMsg,
            sessionID: assistantID,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Inspect files with frozen workspaceWrite=deny",
                executionSource: { source: "opencode", contributionID: "builtin-opencode-e04:opencode" },
              },
            },
          })
          const assistantOut = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission: mockPermission,
            credentials,
            compositions,
            session: (yield* store.get(assistantID))!,
            pending: (yield* SessionInbox.list(db, assistantID))[0],
            promotable: "input",
          })
          expect(assistantOut.handled).toBe(true)
          expect(assistantOut.outcome).toBe("failed")
          const assistantExecutions = yield* ExecutionSourceStore.listExecutions(db, assistantID)
          expect(assistantExecutions[0]?.errorCode).toBe("unsupported")
          expect(assistantExecutions[0]?.errorMessage).toContain("cannot enforce Omnixa tool restrictions")
          expect(bridgeCalls).toBe(0)
          expect(askCalls).toBe(0)
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/e04"))),
  )

  it.effect(
    "E05: SessionExternalRunner promotes sent_no_ack to unknown with recoveryReason while keeping not_sent as failed",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const store = yield* SessionStore.Service
          const inbox = yield* SessionInbox.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const credentials = yield* Credential.Service
          const compositions = yield* SessionComposition.Service
          const location = yield* LocationService.Service
          const permission = yield* Permission.Service

          let mode: "sent_no_ack" | "running_failed" | "sent_no_ack_interrupted" | "not_sent" = "sent_no_ack"
          let runCalls = 0
          const phaseAgent: ExecutionSourceContribution = {
            id: "phase-agent",
            localID: "phase-agent",
            name: "Phase Agent",
            description: "Tests sent_no_ack promotion vs not_sent failure",
            kind: "external",
            capabilities: fullCapabilities,
            inspect: () =>
              Effect.succeed({
                availability: { status: "ready" },
                instances: [{ id: "native", label: "Native", connection: { mode: "native_default" }, available: true }],
                models: [{ id: "m1", name: "M1", isDefault: true }],
              }),
            startRun: (input: ExecutionRunInput) =>
              Effect.gen(function* () {
                runCalls += 1
                if (mode === "sent_no_ack") {
                  // Even if a contribution misreports status="failed" with phase="sent_no_ack", runner must settle as unknown.
                  return {
                    status: "failed" as const,
                    phase: "sent_no_ack" as const,
                    text: "",
                    nativeID: `native_${input.sessionID}`,
                    errorMessage: "Transport dropped before acknowledgement",
                  }
                }
                if (mode === "running_failed") {
                  return {
                    status: "failed" as const,
                    phase: "running" as const,
                    text: "",
                    nativeID: `native_${input.sessionID}`,
                    errorMessage: "Stream aborted while running",
                  }
                }
                if (mode === "sent_no_ack_interrupted") {
                  return {
                    status: "interrupted" as const,
                    phase: "sent_no_ack" as const,
                    text: "",
                    errorCode: "interrupted",
                    errorMessage: "Cancelled by user",
                  }
                }
                return {
                  status: "failed" as const,
                  phase: "not_sent" as const,
                  text: "",
                  errorCode: "turn_start_rejected",
                  errorMessage: "Explicitly rejected before execution",
                }
              }),
          }

          yield* registry.register({
            pluginID: "test-e05",
            contribution: phaseAgent,
            producer: new Plugin.Producer({ id: "test-e05", revision: "r1" }),
          })

          // 1) sent_no_ack must settle as unknown (binding=unknown, receipt=unknown, recoveryReason populated, single dispatch).
          const s1 = yield* createProjectAndSession("ses_e05_no_ack", "/repo/e05")
          const m1 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m1,
            sessionID: s1.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Send unacknowledged request",
                executionSource: { source: "phase-agent", contributionID: "test-e05:phase-agent" },
              },
            },
          })
          const out1 = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session: (yield* store.get(s1.id))!,
            pending: (yield* SessionInbox.list(db, s1.id))[0],
            promotable: "input",
          })
          expect(out1.handled).toBe(true)
          expect(out1.outcome).toBe("unknown")
          expect(runCalls).toBe(1)
          const exec1 = (yield* ExecutionSourceStore.listExecutions(db, s1.id))[0]
          expect(exec1?.phase).toBe("unknown")
          expect(exec1?.errorCode).toBe("sent_no_ack")
          expect(exec1?.recoveryReason).toContain("reconcile before retrying")
          const binding1 = (yield* ExecutionSourceStore.listBindings(db, s1.id))[0]
          expect(binding1?.status).toBe("unknown")
          const receipt1 = (yield* ExecutionSourceStore.listReceipts(db, s1.id))[0]
          expect(receipt1?.status).toBe("unknown")
          const result1 = yield* SessionInputResult.read(db, { sessionID: s1.id, inputID: m1 })
          expect(result1?.status).toBe("unverified")

          // 1b) running + status="failed" also promotes to unknown; interrupted is preserved.
          mode = "running_failed"
          const s1b = yield* createProjectAndSession("ses_e05_running_failed", "/repo/e05")
          const m1b = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m1b,
            sessionID: s1b.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Send running failed request",
                executionSource: { source: "phase-agent", contributionID: "test-e05:phase-agent" },
              },
            },
          })
          const out1b = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session: (yield* store.get(s1b.id))!,
            pending: (yield* SessionInbox.list(db, s1b.id))[0],
            promotable: "input",
          })
          expect(out1b.outcome).toBe("unknown")
          expect((yield* SessionInputResult.read(db, { sessionID: s1b.id, inputID: m1b }))?.status).toBe("unverified")

          mode = "sent_no_ack_interrupted"
          const s1c = yield* createProjectAndSession("ses_e05_interrupted", "/repo/e05")
          const m1c = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m1c,
            sessionID: s1c.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Cancel before ack",
                executionSource: { source: "phase-agent", contributionID: "test-e05:phase-agent" },
              },
            },
          })
          const out1c = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session: (yield* store.get(s1c.id))!,
            pending: (yield* SessionInbox.list(db, s1c.id))[0],
            promotable: "input",
          })
          expect(out1c.outcome).toBe("interrupted")
          expect((yield* SessionInputResult.read(db, { sessionID: s1c.id, inputID: m1c }))?.status).toBe("interrupted")

          // 2) not_sent keeps deterministic failed settlement without forcing unknown.
          mode = "not_sent"
          const s2 = yield* createProjectAndSession("ses_e05_not_sent", "/repo/e05")
          const m2 = SessionMessage.ID.create()
          yield* inbox.admit({
            id: m2,
            sessionID: s2.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Send rejected request",
                executionSource: { source: "phase-agent", contributionID: "test-e05:phase-agent" },
              },
            },
          })
          const out2 = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session: (yield* store.get(s2.id))!,
            pending: (yield* SessionInbox.list(db, s2.id))[0],
            promotable: "input",
          })
          expect(out2.handled).toBe(true)
          expect(out2.outcome).toBe("failed")
          expect(runCalls).toBe(4)
          const exec2 = (yield* ExecutionSourceStore.listExecutions(db, s2.id))[0]
          expect(exec2?.phase).toBe("failed")
          expect(exec2?.errorCode).toBe("turn_start_rejected")
          expect(exec2?.recoveryReason).toBeUndefined()
          const receipt2 = (yield* ExecutionSourceStore.listReceipts(db, s2.id))[0]
          expect(receipt2?.status).toBe("failed")
          expect((yield* SessionInputResult.read(db, { sessionID: s2.id, inputID: m2 }))?.status).toBe("failed")
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/e05"))),
  )

  it.effect(
    "A12, A13, A14 & A15a: Crash phases (unknown never blind-resends), late generation isolation, location move incompatibility, and fork binding isolation",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { db } = yield* Database.Service
          const bus = yield* Bus.Service
          const store = yield* SessionStore.Service
          const inbox = yield* SessionInbox.Service
          const registry = yield* ExecutionSourceRegistry.Service
          const credentials = yield* Credential.Service
          const compositions = yield* SessionComposition.Service
          const location = yield* LocationService.Service
          const permission = yield* Permission.Service

          let runCalls = 0
          const crashAgent: ExecutionSourceContribution = {
            id: "crash-agent",
            localID: "crash-agent",
            name: "Crash Agent",
            description: "Simulates sent_no_ack / unknown phase",
            kind: "external",
            capabilities: fullCapabilities,
            inspect: () =>
              Effect.succeed({
                availability: { status: "ready" },
                instances: [{ id: "native", label: "Native", connection: { mode: "native_default" }, available: true }],
                models: [{ id: "m1", name: "M1", isDefault: true }],
              }),
            startRun: () =>
              Effect.sync(() => {
                runCalls += 1
                const result: ExecutionRunResult = {
                  status: "unknown",
                  phase: "sent_no_ack",
                  text: "",
                  nativeID: "native_crash_1",
                  errorMessage: "Transport dropped after send without ACK",
                }
                return result
              }),
          }

          yield* registry.register({
            pluginID: "test-plugin",
            contribution: crashAgent,
            producer: new Plugin.Producer({ id: "test-plugin", revision: "r1" }),
          })

          const session = yield* createProjectAndSession("ses_a12_crash", "/repo/a12")
          const msgID = SessionMessage.ID.create()
          yield* inbox.admit({
            id: msgID,
            sessionID: session.id,
            item: {
              type: "user",
              delivery: "steer",
              payload: {
                text: "Perform side effect",
                executionSource: { source: "crash-agent", contributionID: "test-plugin:crash-agent" },
              },
            },
          })
          const outcome = yield* SessionExternalRunner.tryDrainExternal({
            db,
            bus,
            store,
            location,
            registry,
            permission,
            credentials,
            compositions,
            session: (yield* store.get(session.id))!,
            pending: (yield* SessionInbox.list(db, session.id))[0],
            promotable: "input",
          })

          // A12: unknown outcome is persisted and inbox item is consumed/settled as unknown (never auto-blind-resent)
          expect(outcome.handled).toBe(true)
          expect(outcome.outcome).toBe("unknown")
          expect(runCalls).toBe(1)

          const executions = yield* ExecutionSourceStore.listExecutions(db, session.id)
          expect(executions.some((e) => e.phase === "unknown")).toBe(true)

          // A13: Late event from an older generation does NOT resurrect/overwrite a newer binding
          const b1 = {
            bindingID: "bind_gen_1",
            sessionID: session.id,
            generation: 1,
            sourceID: "crash-agent",
            contributionID: "test-plugin:crash-agent",
            producer: { id: "test-plugin", revision: "r1" },
            location: { directory: AbsolutePath.make("/repo/a12") },
            connectionKey: "native_default",
            nativeID: "nat_gen_1",
            protocolIdentity: { transport: "test", cliVersion: "1.0.0" },
            status: "active" as const,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          }
          const b2 = {
            ...b1,
            bindingID: "bind_gen_2",
            generation: 2,
            nativeID: "nat_gen_2",
          }
          yield* bus.publish(SessionEvent.NativeBindingRecorded, { sessionID: session.id, binding: b1 })
          yield* bus.publish(SessionEvent.NativeBindingRecorded, { sessionID: session.id, binding: b2 })
          // Now publish a stale late event from generation 1
          yield* bus.publish(SessionEvent.NativeBindingRecorded, {
            sessionID: session.id,
            binding: { ...b1, status: "active" as const, updatedAt: Date.now() + 1000 },
          })

          const active = yield* ExecutionSourceStore.activeBindingForSource(db, session.id, "crash-agent")
          expect(active?.bindingID).toBe("bind_gen_2")
          expect(active?.generation).toBe(2)

          // A14: Moving session to a new Location makes old binding incompatible
          const movedCompat = ExecutionSourceHandoff.checkBindingCompatibility({
            binding: active!,
            location: { directory: AbsolutePath.make("/repo/moved-location") },
            sourceID: "crash-agent",
            contributionID: "test-plugin:crash-agent",
            producer: { id: "test-plugin", revision: "r1" },
            connectionKey: "native_default",
            expectedProtocol: { cliVersion: "1.0.0" },
          })
          expect(movedCompat.compatible).toBe(false)
          expect(movedCompat.reason).toContain("moved")

          const upgradedCompat = ExecutionSourceHandoff.checkBindingCompatibility({
            binding: active!,
            location: { directory: AbsolutePath.make("/repo/a12") },
            sourceID: "crash-agent",
            contributionID: "test-plugin:crash-agent",
            producer: { id: "test-plugin", revision: "r1" },
            connectionKey: "native_default",
            expectedProtocol: { cliVersion: "2.0.0" },
          })
          expect(upgradedCompat.compatible).toBe(false)
          expect(upgradedCompat.reason).toContain("CLI version changed")

          // A15a: Forked Session gets ZERO shared native bindings from parent
          const forked = yield* createProjectAndSession("ses_a15a_fork", "/repo/a12")
          const forkedBindings = yield* ExecutionSourceStore.listBindings(db, forked.id)
          expect(forkedBindings).toHaveLength(0)
          // Attempting to bind the same active nativeID on forked session fails the partial unique index
          const duplicateAttempt = yield* bus
            .publish(SessionEvent.NativeBindingRecorded, {
              sessionID: forked.id,
              binding: {
                ...b2,
                bindingID: "bind_fork_collision",
                sessionID: forked.id,
                status: "active",
              },
            })
            .pipe(Effect.exit)
          expect(duplicateAttempt._tag).toBe("Failure")
        }),
      ).pipe(Effect.provide(makeRuntime("/repo/a12"))),
  )
})
