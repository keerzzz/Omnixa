export * as PresetHandler from "./preset-handler"

import { AssetPlacement } from "@omnixa/core/asset-placement"
import { PresetServiceCore } from "@omnixa/core/preset/service-core"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { Context, Effect } from "effect"
import { AssetLocation } from "./asset-location"

type ErrorConstructor<T> = abstract new (...args: never[]) => T

interface PresetItem {
  readonly id: string
  readonly title: string
  readonly description: string
}

interface PresetList<Preset extends PresetItem, Invalid> {
  readonly presets: ReadonlyArray<Preset>
  readonly invalid: ReadonlyArray<Invalid>
}

interface PresetService<Preset extends PresetItem, Invalid, Detail, ApplyInput, RemoveInput, PreferenceInput> {
  readonly list: () => Effect.Effect<PresetList<Preset, Invalid>, unknown>
  readonly content: (query: PresetServiceCore.ContentQuery) => Effect.Effect<Detail, unknown>
  readonly apply: (input: ApplyInput) => Effect.Effect<Detail, unknown>
  readonly remove: (input: RemoveInput) => Effect.Effect<void, unknown>
  readonly setPreferences: (input: PreferenceInput) => Effect.Effect<Detail, unknown>
}

interface ErrorConstructors {
  readonly NotFoundError: ErrorConstructor<Error>
  readonly BrokenOverrideError: ErrorConstructor<Error>
  readonly InvalidCandidateError: ErrorConstructor<{ readonly reason: string }>
  readonly StaleRevisionError: ErrorConstructor<{ readonly message: string; readonly relativePath: string }>
  readonly OverwriteRequiredError: ErrorConstructor<{ readonly message: string; readonly relativePath: string }>
  readonly ConcurrentModificationError: ErrorConstructor<{ readonly message: string; readonly relativePath: string }>
  readonly ReadbackMismatchError: ErrorConstructor<{ readonly message: string; readonly relativePath: string }>
}

interface Options<Tag, Preset extends PresetItem, Invalid, Detail, ApplyInput, RemoveInput, PreferenceInput> {
  readonly locationName: string
  readonly service: Context.Service<
    Tag,
    PresetService<Preset, Invalid, Detail, ApplyInput, RemoveInput, PreferenceInput>
  >
  readonly errors: ErrorConstructors
  readonly preferenceErrorMode: "placement" | "invalid_candidate"
}

interface ListQuery {
  readonly search?: string | undefined
}

interface ContentQuery {
  readonly id?: string | undefined
  readonly scope?: AssetPlacement.Scope | undefined
  readonly path?: string | undefined
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function notFoundError(message: string) {
  return new ApiNotFoundError({ name: "NotFoundError", data: { message } })
}

function brokenOverrideError(message: string) {
  return new InvalidRequestError({ message, field: "id", kind: "broken_override" })
}

function invalidTargetError(message: string) {
  return new InvalidRequestError({ message, field: "scope", kind: "invalid_target" })
}

function writeFailedError(error: unknown) {
  return new InvalidRequestError({ message: errorMessage(error), kind: "write_failed" })
}

export const make = <Tag, Preset extends PresetItem, Invalid, Detail, ApplyInput, RemoveInput, PreferenceInput>(
  options: Options<Tag, Preset, Invalid, Detail, ApplyInput, RemoveInput, PreferenceInput>,
) =>
  Effect.gen(function* () {
    const scope = yield* AssetLocation.make(options.locationName)
    const errors = options.errors

    const listError = (error: unknown) =>
      new InvalidRequestError({
        message: errorMessage(error),
        field: "scope",
        kind: error instanceof AssetPlacement.PathError ? "invalid_target" : "read_failed",
      })

    const readError = (error: unknown) => {
      if (error instanceof errors.NotFoundError) return notFoundError(error.message)
      if (error instanceof errors.BrokenOverrideError) return brokenOverrideError(error.message)
      return listError(error)
    }

    const writeError = (error: unknown) => {
      if (
        error instanceof errors.StaleRevisionError ||
        error instanceof errors.OverwriteRequiredError ||
        error instanceof errors.ConcurrentModificationError ||
        error instanceof errors.ReadbackMismatchError
      ) {
        return new ConflictError({ message: error.message, resource: error.relativePath })
      }
      if (error instanceof errors.InvalidCandidateError) {
        return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
      }
      if (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError) {
        return invalidTargetError(error.message)
      }
      return writeFailedError(error)
    }

    const removeError = (error: unknown) => {
      if (error instanceof errors.NotFoundError) return notFoundError(error.message)
      if (error instanceof errors.StaleRevisionError) {
        return new ConflictError({ message: error.message, resource: error.relativePath })
      }
      if (error instanceof errors.InvalidCandidateError) {
        return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
      }
      if (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError) {
        return invalidTargetError(error.message)
      }
      return writeFailedError(error)
    }

    const preferenceError = (error: unknown) => {
      if (error instanceof errors.NotFoundError) return notFoundError(error.message)
      if (error instanceof errors.BrokenOverrideError) return brokenOverrideError(error.message)
      if (
        options.preferenceErrorMode === "placement" &&
        (error instanceof AssetPlacement.PathError || error instanceof AssetPlacement.TargetMismatchError)
      ) {
        return invalidTargetError(error.message)
      }
      if (options.preferenceErrorMode === "invalid_candidate" && error instanceof errors.InvalidCandidateError) {
        return new InvalidRequestError({ message: error.reason, kind: "invalid_candidate" })
      }
      return writeFailedError(error)
    }

    return {
      list: (query: ListQuery, match?: (preset: Preset) => boolean) =>
        scope.atLocation(
          Effect.gen(function* () {
            const service = yield* options.service
            const listed = yield* service.list()
            const search = query.search?.trim().toLowerCase()
            const presets = listed.presets.filter((preset) => {
              if (match && !match(preset)) return false
              if (!search) return true
              return (
                preset.id.toLowerCase().includes(search) ||
                preset.title.toLowerCase().includes(search) ||
                preset.description.toLowerCase().includes(search)
              )
            })
            return { presets, invalid: listed.invalid }
          }).pipe(Effect.mapError(listError)),
        ),
      content: (query: ContentQuery) =>
        scope.atLocation(
          options.service.use((service) =>
            service
              .content({
                id: query.id,
                scope: query.scope,
                relativePath: query.path,
              })
              .pipe(Effect.mapError(readError)),
          ),
        ),
      apply: (payload: ApplyInput) =>
        scope.atLocation(options.service.use((service) => service.apply(payload).pipe(Effect.mapError(writeError)))),
      remove: (payload: RemoveInput) =>
        scope.atLocation(options.service.use((service) => service.remove(payload).pipe(Effect.mapError(removeError)))),
      preferences: (payload: PreferenceInput) =>
        scope.atLocation(
          options.service.use((service) => service.setPreferences(payload).pipe(Effect.mapError(preferenceError))),
        ),
    }
  })
