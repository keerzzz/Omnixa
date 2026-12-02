export * as WorkPreset from "./work-preset.js"

import { Effect, Schema } from "effect"
import { AssetPlacement } from "./asset-placement.js"
import { AssetRef } from "./composition-ref.js"
import { optional } from "./schema.js"
import { WorkflowAsset } from "./workflow-asset.js"

export const Category = Schema.Literals(["it-development", "video-creation", "academic", "general-office"]).annotate({
  identifier: "WorkPreset.Category",
})
export type Category = typeof Category.Type

/** Stable SHA-256 revision of the catalog-owned preset definition. */
export const Revision = WorkflowAsset.Revision.annotate({ identifier: "WorkPreset.Revision" })
export type Revision = typeof Revision.Type

export const OutputType = Schema.Literals(["markdown", "table", "mixed"]).annotate({
  identifier: "WorkPreset.OutputType",
})
export type OutputType = typeof OutputType.Type

export const RecommendedAgent = Schema.Literals(["work-orchestrator", "meta"]).annotate({
  identifier: "WorkPreset.RecommendedAgent",
})
export type RecommendedAgent = typeof RecommendedAgent.Type

export const LinkedAssetRef = AssetRef
export type LinkedAssetRef = AssetRef

export const Origin = Schema.Literals(["builtin", "global", "project", "location"]).annotate({
  identifier: "WorkPreset.Origin",
})
export type Origin = typeof Origin.Type

export const Question = Schema.Struct({
  key: Schema.String,
  prompt: Schema.String,
  required: Schema.Boolean,
  options: Schema.optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "WorkPreset.Question" })
export type Question = typeof Question.Type

export const ArtifactSpec = Schema.Struct({
  title: Schema.String,
  filename: Schema.String,
  relativeDir: Schema.optional(Schema.String),
}).annotate({ identifier: "WorkPreset.ArtifactSpec" })
export type ArtifactSpec = typeof ArtifactSpec.Type

export const Preset = Schema.Struct({
  id: Schema.String,
  revision: Revision,
  title: Schema.String,
  category: Category,
  description: Schema.String,
  guided: Schema.Boolean,
  guidance: Schema.String,
  questions: Schema.Array(Question),
  outputType: OutputType,
  artifact: ArtifactSpec,
  recommendedAgent: RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("work-orchestrator" as RecommendedAgent)),
    Schema.withConstructorDefault(Effect.succeed("work-orchestrator" as RecommendedAgent)),
  ),
  requireReview: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false)),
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
}).annotate({ identifier: "WorkPreset.Preset" })
export type Preset = typeof Preset.Type

export const ErrorTag = Schema.Literals(["parse_error", "bad_frontmatter", "bad_body", "id_conflict"]).annotate({
  identifier: "WorkPreset.ErrorTag",
})
export type ErrorTag = typeof ErrorTag.Type

export const InvalidEntry = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String,
  id: Schema.String.pipe(optional),
  errorTag: ErrorTag,
  message: Schema.String,
}).annotate({ identifier: "WorkPreset.InvalidEntry" })
export type InvalidEntry = typeof InvalidEntry.Type

export const ListResult = Schema.Struct({
  presets: Schema.Array(Preset),
  invalid: Schema.Array(InvalidEntry),
}).annotate({ identifier: "WorkPreset.ListResult" })
export type ListResult = typeof ListResult.Type

export const Candidate = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
  title: Schema.String.check(Schema.isMinLength(1)),
  category: Category,
  description: Schema.String,
  guided: Schema.Boolean,
  guidance: Schema.String.check(Schema.isMinLength(1)),
  questions: Schema.Array(Question),
  outputType: OutputType,
  artifact: ArtifactSpec,
  recommendedAgent: RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("work-orchestrator" as RecommendedAgent)),
    Schema.withConstructorDefault(Effect.succeed("work-orchestrator" as RecommendedAgent)),
  ),
  requireReview: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false)),
  ),
  linkedAssets: Schema.Array(LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
    Schema.withConstructorDefault(Effect.succeed([] as ReadonlyArray<LinkedAssetRef>)),
  ),
}).annotate({ identifier: "WorkPreset.Candidate" })
export type Candidate = typeof Candidate.Type

export const ApplyInput = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String.pipe(optional),
  candidate: Candidate,
  baseRevision: Revision.pipe(optional),
  overwrite: Schema.Boolean,
}).annotate({ identifier: "WorkPreset.ApplyInput" })
export type ApplyInput = typeof ApplyInput.Type

export const RemoveInput = Schema.Struct({
  scope: AssetPlacement.Scope,
  relativePath: Schema.String,
  baseRevision: Revision.pipe(optional),
}).annotate({ identifier: "WorkPreset.RemoveInput" })
export type RemoveInput = typeof RemoveInput.Type

export const PreferenceInput = Schema.Struct({
  id: Schema.String,
  scope: Schema.Literals(["global", "location"]).pipe(optional),
  pinned: Schema.Boolean.pipe(optional),
  enabled: Schema.Boolean.pipe(optional),
}).annotate({ identifier: "WorkPreset.PreferenceInput" })
export type PreferenceInput = typeof PreferenceInput.Type
