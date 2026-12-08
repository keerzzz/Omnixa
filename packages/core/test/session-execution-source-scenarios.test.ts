import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Agent } from "@omnixa/schema/agent"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Location } from "@omnixa/schema/location"
import { Project } from "@omnixa/schema/project"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionInbox } from "@omnixa/core/session/inbox"
import { SessionMessage } from "@omnixa/core/session/message"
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
