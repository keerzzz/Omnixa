import { AssetPlacement } from "@omnixa/core/asset-placement"
import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { AssetLocation } from "./asset-location"

export const AssistantPresetHandler = HttpApiBuilder.group(Api, "assistant-preset", (handlers) =>
  Effect.gen(function* () {
    const scope = yield* AssetLocation.make("Assistant preset")

    return handlers
      .handle("assistant-preset.list", ({ query }) =>
        scope.atLocation(
          Effect.gen(function* () {
            const service = yield* AssistantPresetService.Service
            const listed = yield* service.list()
            const search = query.search?.trim().toLowerCase()
            const presets = listed.presets.filter((preset) => {
              if (!search) return true
              return (
                preset.id.toLowerCase().includes(search) ||
                preset.title.toLowerCase().includes(search) ||
                preset.description.toLowerCase().includes(search)
              )
            })
            return { presets, invalid: listed.invalid }
          }).pipe(Effect.mapError(assistantPresetListError)),
        ),
      )
      .handle("assistant-preset.content", ({ query }) =>
        scope.atLocation(
          AssistantPresetService.Service.use((service) =>
            service
              .content({
                id: query.id,
                scope: query.scope,
                relativePath: query.path,
              })
              .pipe(Effect.mapError(assistantPresetReadError)),
          ),
        ),
      )
      .handle("assistant-preset.apply", ({ payload }) =>
        scope.atLocation(
          AssistantPresetService.Service.use((service) =>
            service.apply(payload).pipe(Effect.mapError(assistantPresetWriteError)),
          ),
        ),
      )
      .handle("assistant-preset.remove", ({ payload }) =>
        scope.atLocation(
          AssistantPresetService.Service.use((service) =>
            service.remove(payload).pipe(Effect.mapError(assistantPresetRemoveError)),
          ),
        ),
      )
      .handle("assistant-preset.preferences", ({ payload }) =>
        scope.atLocation(
          AssistantPresetService.Service.use((service) =>
            service.setPreferences(payload).pipe(Effect.mapError(assistantPresetPreferenceError)),
          ),
        ),
      )
  }),
)

function assistantPresetListError(error: AssistantPresetService.ReadError | AssetPlacement.Error) {
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    field: "scope",
    kind: error instanceof AssetPlacement.PathError ? "invalid_target" : "read_failed",
  })
}

function assistantPresetReadError(error: AssistantPresetService.ReadError) {
  if (error instanceof AssistantPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof AssistantPresetService.BrokenOverrideError) {
    return new InvalidRequestError({
      message: error.message,
      field: "id",
      kind: "broken_override",
    })
  }
  return assistantPresetListError(error)
}

function assistantPresetWriteError(error: AssistantPresetService.ApplyError) {
  if (
    error instanceof AssistantPresetService.StaleRevisionError ||
    error instanceof AssistantPresetService.OverwriteRequiredError ||
    error instanceof AssistantPresetService.ConcurrentModificationError ||
    error instanceof AssistantPresetService.ReadbackMismatchError
  ) {
    return new ConflictError({ message: error.message, resource: error.relativePath })
  }
  if (error instanceof AssistantPresetService.InvalidCandidateError) {
    return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
  }
  if (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError) {
    return new InvalidRequestError({ message: error.message, field: "scope", kind: "invalid_target" })
  }
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    kind: "write_failed",
  })
}

function assistantPresetRemoveError(error: AssistantPresetService.RemoveError) {
  if (error instanceof AssistantPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof AssistantPresetService.StaleRevisionError) {
    return new ConflictError({ message: error.message, resource: error.relativePath })
  }
  if (error instanceof AssistantPresetService.InvalidCandidateError) {
    return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
  }
  if (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError) {
    return new InvalidRequestError({ message: error.message, field: "scope", kind: "invalid_target" })
  }
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    kind: "write_failed",
  })
}

function assistantPresetPreferenceError(error: AssistantPresetService.PreferenceError) {
  if (error instanceof AssistantPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof AssistantPresetService.BrokenOverrideError) {
    return new InvalidRequestError({
      message: error.message,
      field: "id",
      kind: "broken_override",
    })
  }
  if (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError) {
    return new InvalidRequestError({ message: error.message, field: "scope", kind: "invalid_target" })
  }
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    kind: "write_failed",
  })
}
