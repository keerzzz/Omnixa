import { FileSystem } from "@omnixa/core/filesystem"
import { Bus } from "@omnixa/core/bus"
import { Config } from "@omnixa/core/config"
import { Database } from "@omnixa/core/database/database"
import { LocationServiceMap, buildLocationServiceMap } from "@omnixa/core/location-services"
import { Plugin } from "@omnixa/core/plugin"
import { PluginSupervisor } from "@omnixa/core/plugin/supervisor"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Project } from "@omnixa/core/project"
import { Agent } from "@omnixa/core/agent"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import type { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Layer } from "effect"
import { isolatedLocation } from "./isolated-location"
import { globalProjectNode } from "../lib/project"

// Plain prompts use virtual directories and the caller's event stream and database.
export const makePromptLocationNode = (replacements: LayerNode.Replacements) =>
  makeGlobalNode({
    service: LocationServiceMap.Service,
    layer: Layer.unwrap(
      Effect.gen(function* () {
        const bus = yield* Bus.Service
        const database = yield* Database.Service
        const model = {
          ...Model.Info.default(Provider.ID.make("test"), Model.ID.make("cpu")),
          package: "@omnixa/ai/providers/openai",
          settings: { baseURL: "http://offline.invalid", apiKey: "offline" },
        }
        return buildLocationServiceMap([
          ...isolatedLocation,
          Bus.node.replace(Layer.succeed(Bus.Service, bus)),
          Database.node.replace(Layer.succeed(Database.Service, database)),
          Project.node.replace(globalProjectNode),
          FileSystem.node.replace(Layer.mock(FileSystem.Service, {})),
          Config.node.replace(Config.testLayer()),
          PluginSupervisor.node.replace(Layer.empty),
          Plugin.node.replace(Layer.mock(Plugin.Service, { awaitActivation: Effect.void })),
          Model.node.replace(
            Layer.mock(Model.Service, {
              revision: () => 0,
              selection: () => Effect.succeed(Model.Ref.parse("test/cpu")),
              available: () => Effect.succeed([model]),
              default: () => Effect.succeed(model),
              get: (providerID, modelID) =>
                Effect.succeed(providerID === "test" && modelID === "cpu" ? model : undefined),
            }),
          ),
          Agent.node.replace(
            Layer.mock(Agent.Service, {
              get: (id) => Effect.succeed(virtualAgent(id)),
              resolve: (id, mode) =>
                Effect.succeed(
                  virtualAgent(
                    id === undefined
                      ? mode === "assistant"
                        ? Agent.ID.make("meta")
                        : Agent.defaultID
                      : Agent.ID.make(id),
                  ),
                ),
              select: (id, mode) => {
                const selected =
                  id === undefined
                    ? mode === "assistant"
                      ? Agent.ID.make("meta")
                      : Agent.defaultID
                    : Agent.ID.make(id)
                return Effect.succeed({ id: selected, info: virtualAgent(selected) })
              },
            }),
          ),
          Provider.node.replace(
            Layer.mock(Provider.Service, {
              revision: () => 0,
              get: (id) => Effect.succeed(id === "test" ? Provider.Info.empty(id) : undefined),
            }),
          ),
          ...replacements,
        ])
      }),
    ),
    deps: [Bus.node, Database.node],
  })

export const promptLocationNode = makePromptLocationNode([])

function virtualAgent(id: Agent.ID) {
  if (!["meta", "build", "explore"].includes(id)) return
  return { ...Agent.Info.default(id), mode: id === "meta" ? "primary" : "all" } satisfies Agent.Info
}
