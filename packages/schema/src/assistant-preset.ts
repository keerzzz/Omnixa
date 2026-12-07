export * as AssistantPreset from "./assistant-preset.js"

import { Effect, Schema } from "effect"
import { AssetPlacement } from "./asset-placement.js"
import { McpRef, PromptRef, SkillRef } from "./composition-ref.js"
import { optional } from "./schema.js"
import { WorkflowAsset } from "./workflow-asset.js"

/** Stable SHA-256 revision of the catalog-owned assistant preset definition. */
export const Revision = WorkflowAsset.Revision.annotate({ identifier: "AssistantPreset.Revision" })
export type Revision = typeof Revision.Type

export const RecommendedAgent = Schema.Literals(["meta", "build", "plan"]).annotate({
  identifier: "AssistantPreset.RecommendedAgent",
})
export type RecommendedAgent = typeof RecommendedAgent.Type

export const WorkspaceWriteMode = Schema.Literals(["ask", "deny"]).annotate({
  identifier: "AssistantPreset.WorkspaceWriteMode",
})
export type WorkspaceWriteMode = typeof WorkspaceWriteMode.Type

export const defaultCapabilities = {
  kb: true,
  memory: true,
  reminders: true,
  websearch: true,
  workspaceWrite: "ask" as WorkspaceWriteMode,
} as const

export const Capabilities = Schema.Struct({
  kb: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  memory: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  reminders: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  websearch: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  workspaceWrite: WorkspaceWriteMode.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("ask" as WorkspaceWriteMode)),
    Schema.withConstructorDefault(Effect.succeed("ask" as WorkspaceWriteMode)),
  ),
}).annotate({ identifier: "AssistantPreset.Capabilities" })
export type Capabilities = typeof Capabilities.Type

/** Narrowed asset reference union permitted on an AssistantPreset (prompt, skill, or mcp only). */
export const LinkedAssetRef = Schema.Union([PromptRef, SkillRef, McpRef]).annotate({
  identifier: "AssistantPreset.LinkedAssetRef",
})
export type LinkedAssetRef = typeof LinkedAssetRef.Type

export const Origin = Schema.Literals(["builtin", "global", "project", "location"]).annotate({
  identifier: "AssistantPreset.Origin",
})
export type Origin = typeof Origin.Type

export const Preset = Schema.Struct({
  id: Schema.String,
  revision: Revision,
  title: Schema.String,
  description: Schema.String,
  icon: Schema.String.pipe(optional),
  guidance: Schema.String,
  recommendedAgent: RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("meta" as RecommendedAgent)),
    Schema.withConstructorDefault(Effect.succeed("meta" as RecommendedAgent)),
  ),
  capabilities: Capabilities.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(defaultCapabilities)),
    Schema.withConstructorDefault(Effect.succeed(defaultCapabilities)),
  ),
  linkedAssets: Schema.Array(LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
    Schema.withConstructorDefault(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
  ),
  origin: Origin.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("builtin" as Origin)),
    Schema.withConstructorDefault(Effect.succeed("builtin" as Origin)),
  ),
  relativePath: Schema.String.pipe(optional),
  pinned: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
  enabled: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true)),
  ),
  content: Schema.String.pipe(optional),
}).annotate({ identifier: "AssistantPreset.Preset" })
export type Preset = typeof Preset.Type

export const ErrorTag = Schema.Literals(["parse_error", "bad_frontmatter", "bad_body", "id_conflict"]).annotate({
  identifier: "AssistantPreset.ErrorTag",
})
export type ErrorTag = typeof ErrorTag.Type

export const InvalidEntry = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String,
  id: Schema.String.pipe(optional),
  errorTag: ErrorTag,
  message: Schema.String,
}).annotate({ identifier: "AssistantPreset.InvalidEntry" })
export type InvalidEntry = typeof InvalidEntry.Type

export const ListResult = Schema.Struct({
  presets: Schema.Array(Preset),
  invalid: Schema.Array(InvalidEntry),
}).annotate({ identifier: "AssistantPreset.ListResult" })
export type ListResult = typeof ListResult.Type

export const Candidate = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
  title: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.String,
  icon: Schema.String.pipe(optional),
  guidance: Schema.String.check(Schema.isMinLength(1)),
  recommendedAgent: RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("meta" as RecommendedAgent)),
    Schema.withConstructorDefault(Effect.succeed("meta" as RecommendedAgent)),
  ),
  capabilities: Capabilities.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(defaultCapabilities)),
    Schema.withConstructorDefault(Effect.succeed(defaultCapabilities)),
  ),
  linkedAssets: Schema.Array(LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
    Schema.withConstructorDefault(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
  ),
}).annotate({ identifier: "AssistantPreset.Candidate" })
export type Candidate = typeof Candidate.Type

export const ApplyInput = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String.pipe(optional),
  candidate: Candidate,
  baseRevision: Revision.pipe(optional),
  overwrite: Schema.Boolean,
}).annotate({ identifier: "AssistantPreset.ApplyInput" })
export type ApplyInput = typeof ApplyInput.Type

export const RemoveInput = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String,
  baseRevision: Revision.pipe(optional),
}).annotate({ identifier: "AssistantPreset.RemoveInput" })
export type RemoveInput = typeof RemoveInput.Type

export const PreferenceInput = Schema.Struct({
  id: Schema.String,
  scope: Schema.Literals(["global", "location"]).pipe(optional),
  pinned: Schema.Boolean.pipe(optional),
  enabled: Schema.Boolean.pipe(optional),
}).annotate({ identifier: "AssistantPreset.PreferenceInput" })
export type PreferenceInput = typeof PreferenceInput.Type
