import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { PresetHandler } from "./preset-handler"

export const AssistantPresetHandler = HttpApiBuilder.group(Api, "assistant-preset", (handlers) =>
  Effect.gen(function* () {
    const preset = yield* PresetHandler.make({
      locationName: "Assistant preset",
      service: AssistantPresetService.Service,
      errors: AssistantPresetService,
      preferenceErrorMode: "placement",
    })

    return handlers
      .handle("assistant-preset.list", ({ query }) => preset.list(query))
      .handle("assistant-preset.content", ({ query }) => preset.content(query))
      .handle("assistant-preset.apply", ({ payload }) => preset.apply(payload))
      .handle("assistant-preset.remove", ({ payload }) => preset.remove(payload))
      .handle("assistant-preset.preferences", ({ payload }) => preset.preferences(payload))
  }),
)
