import { expect } from "bun:test"
import type { LanguageModelV3 } from "@ai-sdk/provider"
import { OpenAIChat } from "@omnixa/ai/protocols"
import { Agent } from "@omnixa/core/agent"
import { AISDK } from "@omnixa/core/aisdk"
import { Bus } from "@omnixa/core/bus"
import { Location } from "@omnixa/core/location"
import { Model } from "@omnixa/core/model"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Project } from "@omnixa/core/project"
import { Provider } from "@omnixa/core/provider"
import { SessionCompaction } from "@omnixa/core/session/compaction"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionRunnerModel } from "@omnixa/core/session/runner/model"
import { Tool } from "@omnixa/core/tool"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { DateTime, Effect } from "effect"
import { createLegacySession, useOfflineCatalog } from "../fixture/models"
import { testEffect } from "../lib/effect"
import { makePluginTestLayerWith } from "./fixture"

const it = testEffect(makePluginTestLayerWith(LayerNode.group([Project.node, SessionCompaction.node])))

it.effect("summary compaction resolves its auxiliary AISDK model with the selected tools' hook capture", () =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const aisdk = yield* AISDK.Service
    const hooks = yield* PluginHooks.Service
    const registry = yield* Tool.Service
    const location = yield* Location.Service
    const bus = yield* Bus.Service
    const compaction = yield* SessionCompaction.Service
    const model = Model.Ref.make({ providerID: Provider.ID.make("capture-sdk"), id: Model.ID.make("summary") })
    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          ...Provider.Info.empty(model.providerID),
          activation: "enabled",
          package: Provider.aisdk("capture-sdk"),
        }),
        models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
      },
    ])
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("compaction"), (agent) => {
        agent.model = model
      }),
    )
    const observed: string[] = []
    const register = (label: string) =>
      aisdk.hook.sdk((event) => {
        observed.push(label)
        event.sdk = {
          languageModel: (): LanguageModelV3 => ({
            specificationVersion: "v3",
            provider: label,
            modelId: "summary",
            supportedUrls: {},
            doGenerate: () => Promise.reject(new Error("Unexpected model call")),
            doStream: () => Promise.reject(new Error("Unexpected model call")),
          }),
        }
      })
    const first = yield* register("captured")
    yield* hooks.register("session", "compaction", (event) =>
      Effect.sync(() => {
        event.result = { summary: "Captured summary" }
      }),
    )
    const tools = yield* registry.snapshot()
    yield* first.dispose
    yield* register("replacement")
    const session = yield* createLegacySession({
      location: Location.Ref.make(location),
      agent: Agent.ID.make("build"),
      mode: "coding",
    })
    const inputID = SessionMessage.ID.create()
    yield* bus.publish(SessionEvent.Compaction.Started, {
      sessionID: session.id,
      reason: "manual",
      recent: "",
      inputID,
    })
    const outcome = yield* compaction.compact({
      reason: "manual",
      inputID,
      context: {
        session,
        tools,
        initial: "Capture boundary",
        agent: { id: Agent.ID.make("build"), info: Agent.Info.default(Agent.ID.make("build")) },
        model: SessionRunnerModel.resolved(OpenAIChat.route.model({ id: "primary", provider: "test" }), {
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          cost: [],
          limit: { context: 200000, output: 32000 },
        }),
        messages: [
          SessionMessage.User.make({
            id: SessionMessage.ID.create(),
            type: "user",
            text: "Preserve the selected model implementation",
            time: { created: DateTime.makeUnsafe(0) },
          }),
        ],
      },
    })
    expect(outcome).toEqual({ status: "completed" })
    expect(observed).toEqual(["captured"])
  }),
)
