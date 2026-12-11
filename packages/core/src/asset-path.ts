export * as AssetPath from "./asset-path"

import path from "path"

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

export function validateRelativePath(
  relativePath: string,
  extension: string,
  makeError: (fields: PathErrorFields) => Error,
): string {
  const trimmed = relativePath.trim()
  if (trimmed === "") throw makeError({ reason: "Path must not be empty", path: relativePath })
  if (path.isAbsolute(trimmed)) throw makeError({ reason: "Path must not be absolute", path: relativePath })

  const normalized = trimmed.replace(/\\/g, "/")
  const segments = normalized.split("/")
  for (const segment of segments) {
    if (!isValidSegment(segment)) {
      throw makeError({ reason: `Invalid path segment: ${segment}`, path: relativePath })
    }
  }
  if (!normalized.endsWith(extension)) {
    throw makeError({ reason: `Path must end with ${extension}`, path: relativePath })
  }
  const bytes = utf8Bytes(normalized)
  if (bytes > PATH_MAX_BYTES) {
    throw makeError({ reason: `Path exceeds ${PATH_MAX_BYTES} UTF-8 bytes`, path: relativePath })
  }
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
