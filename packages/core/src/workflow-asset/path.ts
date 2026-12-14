export * as WorkflowAssetPath from "./path"

import { Effect, Schema } from "effect"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "../location-mutation"
import { WORKFLOWS_DIR } from "../constants"
import { AssetPath } from "../asset-path"

export { WORKFLOWS_DIR }
export { PATH_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MIN_BYTES } from "../asset-path"

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("WorkflowAsset.PathValidation", {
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

export function nameToRelativePath(name: string): string {
  return AssetPath.nameToRelativePath(name, WORKFLOWS_DIR, ".yaml", makeError)
}

export function resolveOwnerRoot(locationDirectory: string): string {
  return path.resolve(locationDirectory, WORKFLOWS_DIR)
}

export function resolveSafeTarget(
  relativePath: string,
  mutation: LocationMutation.Interface,
  fs?: FSUtil.Interface,
): Effect.Effect<LocationMutation.Target, PathValidationError | LocationMutation.PathError | FSUtil.Error> {
  return AssetPath.resolveSafeTarget({
    relativePath,
    dir: WORKFLOWS_DIR,
    extension: ".yaml",
    escapeReason: "Canonical path escapes workflow asset root",
    mutation,
    fs,
    makeError,
  })
}
