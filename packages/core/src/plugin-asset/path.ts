export * as PluginAssetPath from "./path"

import { Effect, Schema } from "effect"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "../location-mutation"
import { PLUGINS_DIR } from "../constants"
import { AssetPath } from "../asset-path"

export { PLUGINS_DIR }
export { PATH_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MIN_BYTES } from "../asset-path"

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("PluginAsset.PathValidation", {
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
  return AssetPath.validateRelativePath(relativePath, ".plugin.yaml", makeError)
}

export function nameToRelativePath(name: string): string {
  return AssetPath.nameToRelativePath(name, PLUGINS_DIR, ".plugin.yaml", makeError)
}

export function resolveOwnerRoot(locationDirectory: string): string {
  return path.resolve(locationDirectory, PLUGINS_DIR)
}

export function resolveSafeTarget(
  relativePath: string,
  mutation: LocationMutation.Interface,
  fs?: FSUtil.Interface,
): Effect.Effect<LocationMutation.Target, PathValidationError | LocationMutation.PathError | FSUtil.Error> {
  return AssetPath.resolveSafeTarget({
    relativePath,
    dir: PLUGINS_DIR,
    extension: ".plugin.yaml",
    escapeReason: "Canonical path escapes plugin asset root",
    mutation,
    fs,
    makeError,
  })
}
