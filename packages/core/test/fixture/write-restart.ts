// Invoked only by session-write-restart.test.ts. Exiting a separate process skips Effect finalizers.
import fs from "node:fs/promises"
import path from "node:path"
import { LLMClient } from "@omnixa/ai/route"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { CompositionResolver } from "@omnixa/core/composition-resolver"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Environment } from "@omnixa/core/environment/index"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { Provider } from "@omnixa/core/provider"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionRestart } from "@omnixa/core/session/execution/restart"
import { SessionInputResult } from "@omnixa/core/session/input-result"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionStore } from "@omnixa/core/session/store"
import { SessionTask } from "@omnixa/core/session/task"
import { Composition } from "@omnixa/schema/composition"
import { OperationChanged } from "@omnixa/schema/session-task-event"
import { Shell } from "@omnixa/schema/shell"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Layer, Schema, Stream } from "effect"
import { transformEnvironmentFiles } from "./environment"
import { isolatedLocation } from "./isolated-location"
import { useOfflineCatalog } from "./models"

const [root, phase] = process.argv.slice(2)
const location = Location.Ref.make({ directory: AbsolutePath.make(path.join(root, "project")) })
const target = path.join(location.directory, "effect.txt")
const sessionID = Session.ID.make("ses_write_restart")
const llm = makeGlobalNode({ service: TestLLM.Test, layer: TestLLM.testLayer(), deps: [] })
const graph = AppNodeBuilder.build(
  LayerNode.group([
    SessionRestart.node,
    SessionExecution.node,
    Session.node,
    SessionComposition.node,
    SessionStore.node,
    SessionTask.node,
    Bus.node,
    Database.node,
    ApprovalPresence.node,
    LocationServiceMap.node,
    llm,
  ]),
  [
    Database.node.replace(Database.configured({ path: path.join(root, "recovery.db") })),
    Bus.node.replace(Bus.configured({ persist: true })),
    LayerNodePlatform.llmClient.replace(
      makeGlobalNode({ service: LLMClient.Service, layer: Layer.effect(LLMClient.Service, TestLLM.Test), deps: [llm] }),
    ),
    ...isolatedLocation,
    Environment.node.replace(
      transformEnvironmentFiles((files) => ({
        write: (file, bytes) =>
          file !== target
            ? files.write(file, bytes)
            : Effect.gen(function* () {
                if (phase === "before-write") process.exit(73)
                yield* files.write(file, bytes)
                yield* Effect.promise(() => fs.appendFile(path.join(root, "writes"), "write\n"))
                if (phase === "after-write") process.exit(73)
              }),
      })),
    ),
  ],
)

await Effect.runPromise(
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const store = yield* SessionStore.Service
    const model = Model.Ref.parse("fixture/local")
    const locations = yield* LocationServiceMap.Service
    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          id: model.providerID,
          name: "Offline fixture",
          activation: "enabled",
          package: "@omnixa/ai/providers/openai/responses",
        }),
        models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
      },
    ]).pipe(Effect.provide(locations.get(location)))
    const scripted = yield* TestLLM.Test
    if (phase === "operation-seed" || phase === "operation-recover") {
      const sourceID = Session.ID.make("ses_operation_restart_source")
      const targetID = Session.ID.make("ses_operation_restart_target")
      const tasks = yield* SessionTask.Service
      const compositions = yield* SessionComposition.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const approvals: Permission.Request[] = []
      if (phase === "operation-seed") {
        const presence = yield* ApprovalPresence.Service
        const permissions = yield* Permission.Service.pipe(Effect.provide(locations.get(location)))
        yield* presence.bindResponder({ location, custom: true })
        yield* bus.subscribe(Permission.Event.Asked).pipe(
          Stream.filter((event) => event.data.sessionID === targetID),
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              approvals.push(event.data)
              yield* permissions.reply({ requestID: event.data.id, reply: "once" })
            }),
          ),
          Effect.forkScoped({ startImmediately: true }),
        )
      }
      const responses: TestLLM.Response[] = []
      yield* scripted.serve((request) => {
        if (phase === "operation-recover")
          return Stream.die(new Error("Settled operations must not call the model after restart"))
        if (request.tools.length === 0 && request.generation?.maxTokens === undefined)
          return TestLLM.text("Acceptance restart", "title")
        if (JSON.stringify(request.system).includes("You are Omnixa Meta Agent."))
          return TestLLM.text("The durable verification is recorded.", "coordinator")
        return responses.shift() ?? Stream.die(new Error("Unexpected acceptance worker request"))
      })
      if (phase === "operation-seed") {
        const plan = yield* CompositionResolver.Service.use((resolver) =>
          resolver.resolve(
            new Composition.TemporaryInput({
              source: "temporary",
              root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
              agents: [],
              bindings: {},
              presentation: "native",
              requestedCapabilities: [],
            }),
          ),
        ).pipe(Effect.provide(locations.get(location)))
        if (!plan.valid) return yield* Effect.die(new Error(JSON.stringify(plan.diagnostics)))
        yield* sessions.createCustom({
          id: targetID,
          location,
          composition: plan.input,
          expectedPlanDigest: plan.digest,
          model,
        })
        yield* sessions.setPermissions({
          sessionID: targetID,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        yield* sessions.create({
          id: sourceID,
          location,
          mode: "work",
          agent: Agent.ID.make("meta"),
          model,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        })
        for (const exit of [0, 7]) {
          yield* Effect.promise(() =>
            Bun.write(path.join(location.directory, "acceptance-input.json"), JSON.stringify({ exit })),
          )
          responses.push(
            TestLLM.tool(`acceptance-${exit}`, "shell", { command: "bun check.mjs", workdir: ".", timeout: 10_000 }),
            TestLLM.text(`The local check returned ${exit}.`, `acceptance-result-${exit}`),
          )
          const operation = yield* sessions.dispatchTask({
            sessionID: sourceID,
            request: new SessionTask.OperationRequest({
              operationID: SessionTask.OperationID.create(),
              inputID: SessionMessage.ID.create(),
              target: new SessionTask.OperationExistingRootTarget({ type: "existing_root", sessionID: targetID }),
              prompt: `Run the local acceptance check for input ${exit}`,
              delivery: "queue",
              resume: true,
              acceptance: [
                { kind: "command", claim: "The exact local check succeeds", command: "bun check.mjs", cwd: "." },
              ],
            }),
          })
          yield* sessions.waitTaskOperation({ sessionID: sourceID, operationID: operation.operationID }).pipe(
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () => Effect.fail(new Error("The real command acceptance did not settle")),
            }),
          )
          yield* sessions.reconcileTaskOperation({ sessionID: sourceID, operationID: operation.operationID })
          yield* sessions.wait(targetID)
          yield* sessions.wait(sourceID)
        }
      }
      const before = yield* tasks.operations({ sessionID: sourceID })
      if (phase === "operation-recover") {
        const restart = yield* SessionRestart.Service
        yield* restart.resumeSuspendedSessions
        yield* sessions.recoverTaskOperations
        yield* Effect.forEach(before, (operation) =>
          sessions.reconcileTaskOperation({ sessionID: sourceID, operationID: operation.operationID }),
        )
        yield* sessions.recoverTaskOperations
        yield* Effect.forEach(before, (operation) =>
          sessions.reconcileTaskOperation({ sessionID: sourceID, operationID: operation.operationID }),
        )
      }
      const operations = yield* tasks.operations({ sessionID: sourceID })
      const receipts = yield* Effect.forEach(operations, (operation) =>
        Effect.gen(function* () {
          const source = operation.result?.verification?.claims[0]?.source
          if (!source) return yield* Effect.die(new Error("The durable acceptance has no real command source"))
          const entries = yield* SessionInputResult.toolEvidence(database.db, {
            sessionID: targetID,
            inputID: operation.inputID,
          })
          const evidence = entries?.find(
            (entry) => entry.source.messageID === source.messageID && entry.source.id === source.id,
          )
          if (!evidence?.tool || evidence.tool.state.status !== "completed")
            return yield* Effect.die(
              new Error(
                `Missing original command receipt: ${JSON.stringify({ inputID: operation.inputID, source, entries })}`,
              ),
            )
          return {
            inputID: operation.inputID,
            source,
            settled: evidence.settled,
            ambiguous: evidence.ambiguous,
            executed: evidence.tool.executed,
            commandResult: yield* Schema.decodeUnknownEffect(Shell.CommandResult)(
              evidence.tool.state.metadata?.commandResult,
            ),
          }
        }),
      )
      const events = yield* bus.log({ aggregateID: sourceID }).pipe(Stream.runCollect)
      const report = {
        pid: process.pid,
        database: yield* database.db.all("PRAGMA database_list").pipe(Effect.orDie),
        snapshotDigest: (yield* compositions.get(targetID)).digest,
        before: before.map((operation) => Schema.encodeSync(SessionTask.OperationInfo)(operation)),
        operations: operations.map((operation) => Schema.encodeSync(SessionTask.OperationInfo)(operation)),
        receipts,
        tasks: (yield* tasks.get(sourceID)).map((task) => Schema.encodeSync(SessionTask.Info)(task)),
        settlementEventIDs: events
          .filter(Schema.is(OperationChanged))
          .filter((event) => event.data.change.result !== undefined)
          .map((event) => event.id),
        requests: (yield* scripted.requests()).length,
        approvalCount: approvals.length,
        executions: yield* Effect.promise(() => Bun.file(path.join(location.directory, "executions.txt")).text()),
      }
      yield* Effect.promise(() => Bun.write(path.join(root, `${phase}.json`), JSON.stringify(report)))
      if (phase === "operation-seed") process.exit(73)
      return undefined
    }
    if (phase === "recover") {
      const receipts = () =>
        store
          .context(sessionID)
          .pipe(
            Effect.map((messages) =>
              messages.flatMap((m) =>
                m.type === "assistant"
                  ? m.content
                      .filter((part) => part.type === "tool")
                      .map((tool) => ({ messageID: m.id, id: tool.id, state: tool.state }))
                  : [],
              ),
            ),
          )
      const before = yield* receipts()
      if (!(yield* store.listSuspended()).includes(sessionID)) yield* Effect.die("Missing crash claim")
      const restart = yield* SessionRestart.Service
      const execution = yield* SessionExecution.Service
      yield* scripted.push(TestLLM.text("Inspected the original receipt", "recovery"))
      yield* restart.resumeSuspendedSessions
      yield* scripted.wait(1)
      yield* execution.awaitIdle(sessionID)
      yield* restart.resumeSuspendedSessions
      const requests = yield* scripted.requests()
      const report = {
        before,
        after: yield* receipts(),
        claimed: yield* store.listSuspended(),
        requests: requests.map((request) => request.messages.filter((message) => message.role === "tool")),
      }
      yield* Effect.promise(() => Bun.write(path.join(root, "report.json"), JSON.stringify(report)))
      return undefined
    }
    if (phase === "after-settlement") {
      const bus = yield* Bus.Service
      yield* bus.subscribe(SessionEvent.Tool.Success).pipe(
        Stream.filter((event) => event.data.sessionID === sessionID && event.data.id === "file-call"),
        Stream.runForEach(() => Effect.sync(() => process.exit(73))),
        Effect.forkScoped({ startImmediately: true }),
      )
    }
    yield* sessions.create({
      id: sessionID,
      mode: "coding",
      agent: Agent.ID.make("build"),
      location,
      model,
      title: "Write recovery fixture",
      permissions: [{ action: "edit", resource: "*", effect: "allow" }],
    })
    yield* scripted.push(TestLLM.tool("file-call", "write", { path: "effect.txt", content: "after\n" }))
    yield* sessions.prompt({ sessionID, text: "Write the fixture file", resume: false })
    yield* sessions.resume(sessionID)
    return yield* Effect.die(
      `Did not reach crash boundary ${phase}: ${JSON.stringify(yield* store.context(sessionID)).slice(-2500)}`,
    )
  }).pipe(Effect.scoped, Effect.provide(graph)),
)
