import { Option, Schema } from "effect"
import { AbsolutePath, optional } from "./schema.js"

export const Scope = Schema.Literals(["project", "global", "location"]).pipe(
  Schema.annotate({ identifier: "AssetPlacement.Scope" }),
)
export type Scope = typeof Scope.Type

export class Target extends Schema.Class<Target>("AssetPlacement.Target")(
  Schema.Struct({
    scope: Scope,
    /** Canonical directory that directly owns this asset family. */
    root: AbsolutePath,
  }).annotate({ identifier: "AssetPlacement.Target" }),
) {}

export const SourceRevision = Schema.String.pipe(
  Schema.check(Schema.isMinLength(64)),
  Schema.check(Schema.isMaxLength(64)),
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.annotate({ identifier: "AssetPlacement.SourceRevision" }),
)
export type SourceRevision = typeof SourceRevision.Type

export const SourceStatus = Schema.Literals(["valid", "invalid"]).pipe(
  Schema.annotate({ identifier: "AssetPlacement.SourceStatus" }),
)
export type SourceStatus = typeof SourceStatus.Type

export class SourceSnapshot extends Schema.Class<SourceSnapshot>("AssetPlacement.SourceSnapshot")(
  Schema.Struct({
    relativePath: Schema.String,
    revision: SourceRevision,
    content: Schema.String,
    status: SourceStatus,
    errorTag: optional(Schema.String),
    target: optional(Target),
  }).annotate({ identifier: "AssetPlacement.SourceSnapshot" }),
) {}

/** Appends a standard asset extension when a proposal without baseRevision omits one on the final segment. */
export function normalizeProposalPath(
  relativePath: string | undefined,
  extension: string,
  hasBaseRevision: boolean,
): string | undefined {
  if (relativePath === undefined) return undefined
  const trimmed = relativePath.trim()
  if (trimmed === "") return undefined
  if (hasBaseRevision) return trimmed
  const normalized = trimmed.replaceAll("\\", "/")
  const last = normalized.split("/").at(-1)
  if (!last || last.includes(".")) return trimmed
  return `${trimmed}${extension}`
}

export const BUILD_SELECTED_ASSETS_METADATA_KEY = "customBuildSelectedAssets"

export const BUILD_PROMPT_PREFIX = "Build or refine a reusable Custom Profile for "

export const BUILD_PROMPT_REQUIREMENTS_MARKER = "\n\nAuthoring requirements for this build request:\n"

export const BUILD_PROMPT_CONTEXT_MARKER = "\n\nSelected location and composition references:\n"

export const BUILD_SELECTED_ASSETS_HEADER =
  "User-selected existing asset references (preserve exact relativePath, revision, and scope):"

const BuildAssetTarget = Schema.Struct({
  scope: Scope,
  root: Schema.String,
})

export const BuildAssetReference = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("prompt"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Schema.optional(BuildAssetTarget),
    consumer: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("skill"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Schema.optional(BuildAssetTarget),
    consumer: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("command"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Schema.optional(BuildAssetTarget),
    consumer: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("agent"),
    relativePath: Schema.String,
    revision: Schema.String,
    name: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("workflow"),
    relativePath: Schema.String,
    revision: Schema.String,
    name: Schema.optional(Schema.String),
  }),
])
export type BuildAssetReference = typeof BuildAssetReference.Type

const decodeBuildAssetReferences = Schema.decodeUnknownOption(Schema.Array(BuildAssetReference))

const decodeBuildAssetReferencesJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(BuildAssetReference)),
)

const BUILD_SELECTED_ASSETS_BLOCK_PREFIX = `\n\n${BUILD_SELECTED_ASSETS_HEADER}\n`

/**
 * Extracts the authoritative trailing build-asset selection from a complete formatted build prompt.
 * Returns `undefined` for ordinary chat messages (including quotes of prior build prompts) and
 * returns `[]` when a build prompt explicitly selected zero assets.
 */
export function parseBuildAssetSelection(text: string): readonly BuildAssetReference[] | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith(BUILD_PROMPT_PREFIX)) return undefined
  const markerIndex = trimmed.lastIndexOf(BUILD_SELECTED_ASSETS_BLOCK_PREFIX)
  if (markerIndex < 0) return undefined
  const prefix = trimmed.slice(0, markerIndex)
  if (!prefix.includes(BUILD_PROMPT_REQUIREMENTS_MARKER) || !prefix.includes(BUILD_PROMPT_CONTEXT_MARKER)) {
    return undefined
  }
  const payload = trimmed.slice(markerIndex + BUILD_SELECTED_ASSETS_BLOCK_PREFIX.length).trim()
  if (!payload.startsWith("[")) return undefined
  const decoded = decodeBuildAssetReferencesJson(payload)
  return Option.isSome(decoded) ? decoded.value : undefined
}

/** Extracts structured user-selected build asset references from a build prompt message. */
export function parseBuildAssetReferences(text: string): readonly BuildAssetReference[] {
  return parseBuildAssetSelection(text) ?? []
}

/**
 * Reads a user message's build-asset selection, preferring structured prompt metadata over text parsing.
 * Returns `undefined` when the message is not a build input.
 */
export function readBuildAssetSelection(message: {
  readonly metadata?: Record<string, unknown> | undefined
  readonly text: string
}): readonly BuildAssetReference[] | undefined {
  if (message.metadata && Object.hasOwn(message.metadata, BUILD_SELECTED_ASSETS_METADATA_KEY)) {
    const decoded = decodeBuildAssetReferences(message.metadata[BUILD_SELECTED_ASSETS_METADATA_KEY])
    if (Option.isSome(decoded)) return decoded.value
  }
  return parseBuildAssetSelection(message.text)
}

export * as AssetPlacement from "./asset-placement.js"
