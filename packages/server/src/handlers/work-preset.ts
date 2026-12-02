import { AssetPlacement } from "@omnixa/core/asset-placement"
import { WorkPresetService } from "@omnixa/core/work-preset-service"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { AssetLocation } from "./asset-location"

export const WorkPresetHandler = HttpApiBuilder.group(Api, "work-preset", (handlers) =>
  Effect.gen(function* () {
    const scope = yield* AssetLocation.make("Work preset")

    return handlers
      .handle("work-preset.list", ({ query }) =>
        scope.atLocation(
          Effect.gen(function* () {
            const service = yield* WorkPresetService.Service
            const listed = yield* service.list()
            const search = query.search?.trim().toLowerCase()
            const presets = listed.presets.filter((preset) => {
              if (query.category !== undefined && preset.category !== query.category) return false
              if (!search) return true
              return (
                preset.id.toLowerCase().includes(search) ||
                preset.title.toLowerCase().includes(search) ||
                preset.description.toLowerCase().includes(search)
              )
            })
            return { presets, invalid: listed.invalid }
          }).pipe(Effect.mapError(workPresetListError)),
        ),
      )
      .handle("work-preset.content", ({ query }) =>
        scope.atLocation(
          WorkPresetService.Service.use((service) =>
            service
              .content({
                id: query.id,
                scope: query.scope,
                relativePath: query.path,
              })
              .pipe(Effect.mapError(workPresetReadError)),
          ),
        ),
      )
      .handle("work-preset.apply", ({ payload }) =>
        scope.atLocation(
          WorkPresetService.Service.use((service) =>
            service.apply(payload).pipe(Effect.mapError(workPresetWriteError)),
          ),
        ),
      )
      .handle("work-preset.remove", ({ payload }) =>
        scope.atLocation(
          WorkPresetService.Service.use((service) =>
            service.remove(payload).pipe(Effect.mapError(workPresetRemoveError)),
          ),
        ),
      )
      .handle("work-preset.preferences", ({ payload }) =>
        scope.atLocation(
          WorkPresetService.Service.use((service) =>
            service.setPreferences(payload).pipe(Effect.mapError(workPresetPreferenceError)),
          ),
        ),
      )
  }),
)

function workPresetListError(error: WorkPresetService.ReadError | AssetPlacement.Error) {
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    field: "scope",
    kind: error instanceof AssetPlacement.PathError ? "invalid_target" : "read_failed",
  })
}

function workPresetReadError(error: WorkPresetService.ReadError) {
  if (error instanceof WorkPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof WorkPresetService.BrokenOverrideError) {
    return new InvalidRequestError({
      message: error.message,
      field: "id",
      kind: "broken_override",
    })
  }
  return workPresetListError(error)
}

function workPresetWriteError(error: WorkPresetService.ApplyError) {
  if (
    error instanceof WorkPresetService.StaleRevisionError ||
    error instanceof WorkPresetService.OverwriteRequiredError ||
    error instanceof WorkPresetService.ConcurrentModificationError ||
    error instanceof WorkPresetService.ReadbackMismatchError
  ) {
    return new ConflictError({ message: error.message, resource: error.relativePath })
  }
  if (error instanceof WorkPresetService.InvalidCandidateError) {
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

function workPresetRemoveError(error: WorkPresetService.RemoveError) {
  if (error instanceof WorkPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof WorkPresetService.StaleRevisionError) {
    return new ConflictError({ message: error.message, resource: error.relativePath })
  }
  if (error instanceof WorkPresetService.InvalidCandidateError) {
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

function workPresetPreferenceError(error: WorkPresetService.PreferenceError) {
  if (error instanceof WorkPresetService.NotFoundError) {
    return new ApiNotFoundError({
      name: "NotFoundError",
      data: { message: error.message },
    })
  }
  if (error instanceof WorkPresetService.BrokenOverrideError) {
    return new InvalidRequestError({
      message: error.message,
      field: "id",
      kind: "broken_override",
    })
  }
  if (error instanceof WorkPresetService.InvalidCandidateError) {
    return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
  }
  return new InvalidRequestError({
    message: error instanceof Error ? error.message : String(error),
    kind: "write_failed",
  })
}
