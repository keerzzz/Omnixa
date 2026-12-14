export * as AssetPath from "./asset-path"

import { Effect } from "effect"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { AssetPlacement } from "./asset-placement"
import { LocationMutation } from "./location-mutation"

const DISALLOWED_CHARS = /[<>:"/\\|?*]/
const CONTROL_CHARS = /[\x00-\x1F\x7F]/
const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i

export const SEGMENT_MIN_BYTES = 1
export const SEGMENT_MAX_BYTES = 240
export const PATH_MAX_BYTES = 500

type PathErrorFields = {
  readonly reason: string
  readonly path: string
}

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length
}

export function isValidSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false
  if (CONTROL_CHARS.test(segment)) return false
  if (DISALLOWED_CHARS.test(segment)) return false
  if (WINDOWS_RESERVED.test(segment)) return false
  if (segment.startsWith(" ") || segment.endsWith(" ")) return false
  if (segment.endsWith(".")) return false
  const bytes = utf8Bytes(segment)
  if (bytes < SEGMENT_MIN_BYTES || bytes > SEGMENT_MAX_BYTES) return false
  return true
}

function relativePathIssue(normalized: string, trimmed: string, extension: string): string | undefined {
  if (trimmed === "") return "Path must not be empty"
  if (path.isAbsolute(trimmed)) return "Path must not be absolute"
  const invalid = normalized.split("/").find((segment) => !isValidSegment(segment))
  if (invalid !== undefined) return `Invalid path segment: ${invalid}`
  if (!normalized.endsWith(extension)) return `Path must end with ${extension}`
  if (utf8Bytes(normalized) > PATH_MAX_BYTES) return `Path exceeds ${PATH_MAX_BYTES} UTF-8 bytes`
  return undefined
}

export function validateRelativePath(
  relativePath: string,
  extension: string,
  makeError: (fields: PathErrorFields) => Error,
): string {
  const trimmed = relativePath.trim()
  const normalized = trimmed.replace(/\\/g, "/")
  const reason = relativePathIssue(normalized, trimmed, extension)
  if (reason !== undefined) throw makeError({ reason, path: relativePath })
  return normalized
}

export function nameToRelativePath(
  name: string,
  dir: string,
  extension: string,
  makeError: (fields: PathErrorFields) => Error,
): string {
  const normalized = name.normalize("NFKC").trim()
  if (normalized === "") throw makeError({ reason: "Name must not be empty after normalization", path: name })
  if (!isValidSegment(normalized)) {
    throw makeError({ reason: `Name is not a valid file segment: ${normalized}`, path: name })
  }
  return path.posix.join(dir, `${normalized}${extension}`)
}

export function resolveSafeTarget<E>(input: {
  readonly relativePath: string
  readonly dir: string
  readonly extension: string
  readonly escapeReason: string
  readonly mutation: LocationMutation.Interface
  readonly fs?: FSUtil.Interface
  readonly makeError: (fields: PathErrorFields) => E
}): Effect.Effect<LocationMutation.Target, E | LocationMutation.PathError | FSUtil.Error> {
  return Effect.gen(function* () {
    const trimmed = input.relativePath.trim()
    const validated = trimmed.replace(/\\/g, "/")
    const reason = relativePathIssue(validated, trimmed, input.extension)
    if (reason !== undefined) return yield* Effect.fail(input.makeError({ reason, path: input.relativePath }))
    const resource = path.posix.join(input.dir, validated)
    if (input.fs) {
      const location = yield* input.mutation.resolve({ path: ".", kind: "directory" })
      return yield* AssetPlacement.resolveWithin(location.absolute, resource, {
        fs: input.fs,
        mutation: input.mutation,
      }).pipe(
        Effect.mapError((error) =>
          error instanceof AssetPlacement.PathError
            ? input.makeError({ reason: error.reason, path: input.relativePath })
            : error,
        ),
      )
    }
    const target = yield* input.mutation.resolve({ path: resource })
    const canonicalResource = target.resource.replaceAll("\\", "/")
    if (target.externalDirectory || canonicalResource !== resource) {
      return yield* Effect.fail(input.makeError({ reason: input.escapeReason, path: input.relativePath }))
    }
    return target
  })
}
