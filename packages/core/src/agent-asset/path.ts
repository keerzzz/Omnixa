export * as AgentAssetPath from "./path"

import { Effect, Schema } from "effect"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "../location-mutation"
import { AGENTS_DIR } from "../constants"
import { AssetPath } from "../asset-path"

export { AGENTS_DIR }
export { PATH_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MIN_BYTES } from "../asset-path"

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("AgentAsset.PathValidation", {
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
  return AssetPath.validateRelativePath(relativePath, ".md", makeError)
}

export function nameToRelativePath(name: string): string {
  return AssetPath.nameToRelativePath(name, AGENTS_DIR, ".md", makeError)
}

export function resolveSafeTarget(
  relativePath: string,
  mutation: LocationMutation.Interface,
  fs?: FSUtil.Interface,
): Effect.Effect<LocationMutation.Target, PathValidationError | LocationMutation.PathError | FSUtil.Error> {
  return AssetPath.resolveSafeTarget({
    relativePath,
    dir: AGENTS_DIR,
    extension: ".md",
    escapeReason: "Canonical path escapes agent asset root",
    mutation,
    fs,
    makeError,
  })
}
