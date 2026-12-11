export * as CustomProfilePath from "./path"

import { Effect, Schema } from "effect"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "../location-mutation"
import { CUSTOM_PROFILES_DIR } from "../constants"
import { AssetPath } from "../asset-path"

export { CUSTOM_PROFILES_DIR }
export { PATH_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MIN_BYTES } from "../asset-path"

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("CustomProfile.PathValidation", {
  reason: Schema.String,
  path: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

const makeError = (fields: { readonly reason: string; readonly path: string }) => new PathValidationError(fields)

export function isValidSegment(segment: string): boolean {
  return AssetPath.isValidSegment(segment)
}

export function validateRelativePath(relativePath: string): string {
  return AssetPath.validateRelativePath(relativePath, ".yaml", makeError)
}

export function normalizeRelativePath(relativePath: string): string {
  let raw = relativePath.replaceAll("\\", "/").trim()
  const prefix = `${CUSTOM_PROFILES_DIR}/`
  if (raw.startsWith(prefix)) raw = raw.slice(prefix.length)
  return validateRelativePath(raw)
}

export function nameToRelativePath(name: string): string {
  return AssetPath.nameToRelativePath(name, CUSTOM_PROFILES_DIR, ".yaml", makeError)
}

export function resolveOwnerRoot(locationDirectory: string): string {
  return path.resolve(locationDirectory, CUSTOM_PROFILES_DIR)
}

export function resolveSafeTarget(
  relativePath: string,
  mutation: LocationMutation.Interface,
): Effect.Effect<LocationMutation.Target, PathValidationError | LocationMutation.PathError | FSUtil.Error> {
  return Effect.gen(function* () {
    const validated = yield* Effect.try({
      try: () => normalizeRelativePath(relativePath),
      catch: (error) =>
        error instanceof PathValidationError
          ? error
          : new PathValidationError({ reason: String(error), path: relativePath }),
    })
    const resource = path.posix.join(CUSTOM_PROFILES_DIR, validated)
    const target = yield* mutation.resolve({ path: resource })
    const canonicalResource = target.resource.replaceAll("\\", "/")
    if (target.externalDirectory || canonicalResource !== resource) {
      return yield* new PathValidationError({
        reason: "Canonical path escapes custom-profiles root",
        path: relativePath,
      })
    }
    return target
  })
}
