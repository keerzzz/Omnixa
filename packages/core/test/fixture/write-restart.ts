// Invoked only by session-write-restart.test.ts. Exiting a separate process skips Effect finalizers.
import fs from "node:fs/promises"
import path from "node:path"
import { LLMClient } from "@omnixa/ai/route"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Environment } from "@omnixa/core/environment/index"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionRestart } from "@omnixa/core/session/execution/restart"
import { SessionStore } from "@omnixa/core/session/store"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Layer, Stream } from "effect"
import { transformEnvironmentFiles } from "./environment"
import { offlineModels, useOfflineCatalog } from "./models"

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
    SessionStore.node,
    Bus.node,
    LocationServiceMap.node,
    llm,
  ]),
  [
    Database.node.replace(Database.configured({ path: path.join(root, "recovery.db") })),
    Bus.node.replace(Bus.configured({ persist: true })),
    LayerNodePlatform.llmClient.replace(
      makeGlobalNode({ service: LLMClient.Service, layer: Layer.effect(LLMClient.Service, TestLLM.Test), deps: [llm] }),
    ),
    offlineModels,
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
      return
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
    yield* Effect.die(
      `Did not reach crash boundary ${phase}: ${JSON.stringify(yield* store.context(sessionID)).slice(-2500)}`,
    )
  }).pipe(Effect.scoped, Effect.provide(graph)),
)
