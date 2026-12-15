import { WorkPresetService } from "@omnixa/core/work-preset-service"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { PresetHandler } from "./preset-handler"

export const WorkPresetHandler = HttpApiBuilder.group(Api, "work-preset", (handlers) =>
  Effect.gen(function* () {
    const preset = yield* PresetHandler.make({
      locationName: "Work preset",
      service: WorkPresetService.Service,
      errors: WorkPresetService,
      preferenceErrorMode: "invalid_candidate",
    })

    return handlers
      .handle("work-preset.list", ({ query }) =>
        preset.list(query, (item) => query.category === undefined || item.category === query.category),
      )
      .handle("work-preset.content", ({ query }) => preset.content(query))
      .handle("work-preset.apply", ({ payload }) => preset.apply(payload))
      .handle("work-preset.remove", ({ payload }) => preset.remove(payload))
      .handle("work-preset.preferences", ({ payload }) => preset.preferences(payload))
  }),
)
