export * as SkillAssetPath from "./path"

import { Effect, Schema } from "effect"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "../location-mutation"
import { SKILLS_DIR } from "../constants"
import { AssetPath } from "../asset-path"
import { AssetPlacement } from "../asset-placement"

export { SKILLS_DIR }
export { PATH_MAX_BYTES, SEGMENT_MAX_BYTES, SEGMENT_MIN_BYTES } from "../asset-path"

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("SkillAsset.PathValidation", {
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
  return AssetPath.nameToRelativePath(name, SKILLS_DIR, ".md", makeError)
}

export function resolveOwnerRoot(locationDirectory: string): string {
  return path.resolve(locationDirectory, SKILLS_DIR)
}

export function resolveSafeTarget(
  relativePath: string,
  mutation: LocationMutation.Interface,
  fs?: FSUtil.Interface,
): Effect.Effect<LocationMutation.Target, PathValidationError | LocationMutation.PathError | FSUtil.Error> {
  return AssetPath.resolveSafeTarget({
    relativePath,
    dir: SKILLS_DIR,
    extension: ".md",
    escapeReason: "Canonical path escapes skill asset root",
    mutation,
    fs,
    makeError,
  })
}

export const resolveSelectedTarget = Effect.fn("SkillAssetPath.resolveSelectedTarget")(function* (
  relativePath: string,
  owner: AssetPlacement.Target,
  mutation: LocationMutation.Interface,
  fs: FSUtil.Interface,
) {
  const validated = yield* Effect.try({
    try: () => validateRelativePath(relativePath),
    catch: () => new AssetPlacement.PathError({ path: relativePath, reason: "Invalid skill asset path" }),
  })
  return yield* AssetPlacement.resolveWithin(owner.root, validated, { fs, mutation })
})
