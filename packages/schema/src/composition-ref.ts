import { Schema } from "effect"
import { AssetPlacement } from "./asset-placement.js"
import { optional } from "./schema.js"
import { WorkflowAsset } from "./workflow-asset.js"

export const Digest = Schema.String.pipe(
  Schema.check(Schema.isMinLength(64)),
  Schema.check(Schema.isMaxLength(64)),
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.brand("Composition.Digest"),
  Schema.annotate({ identifier: "Composition.Digest" }),
)
export type Digest = typeof Digest.Type

export const Revision = Schema.String.pipe(
  Schema.check(Schema.isMinLength(64)),
  Schema.check(Schema.isMaxLength(64)),
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.brand("Composition.Revision"),
)
export type Revision = typeof Revision.Type

export const AllowedKind = Schema.Literals(["agent", "prompt", "skill", "workflow", "command", "mcp"])
export type AllowedKind = typeof AllowedKind.Type

export class AgentRef extends Schema.Class<AgentRef>("Composition.AgentRef")({
  kind: Schema.Literal("agent"),
  relativePath: Schema.String,
  revision: Revision,
  target: Schema.Never.pipe(optional),
}) {}

export class PromptRef extends Schema.Class<PromptRef>("Composition.PromptRef")({
  kind: Schema.Literal("prompt"),
  relativePath: Schema.String,
  revision: Revision,
  target: AssetPlacement.Target.pipe(optional),
}) {}

export class SkillRef extends Schema.Class<SkillRef>("Composition.SkillRef")({
  kind: Schema.Literal("skill"),
  relativePath: Schema.String,
  revision: Revision,
  target: AssetPlacement.Target.pipe(optional),
}) {}

export class WorkflowRef extends Schema.Class<WorkflowRef>("Composition.WorkflowRef")({
  kind: Schema.Literal("workflow"),
  relativePath: Schema.String,
  revision: Revision,
  target: Schema.Never.pipe(optional),
}) {}

export class CommandRef extends Schema.Class<CommandRef>("Composition.CommandRef")({
  kind: Schema.Literal("command"),
  relativePath: Schema.String,
  revision: Revision,
  target: AssetPlacement.Target.pipe(optional),
}) {}

export class McpRef extends Schema.Class<McpRef>("Composition.McpRef")({
  kind: Schema.Literal("mcp"),
  relativePath: Schema.String,
  revision: Revision,
  target: Schema.Never.pipe(optional),
}) {}

export const AssetRef = Schema.Union([AgentRef, PromptRef, SkillRef, WorkflowRef, CommandRef, McpRef])
export type AssetRef = typeof AssetRef.Type

export class WorkflowInfo extends Schema.Class<WorkflowInfo>("Composition.WorkflowInfo")({
  name: Schema.String,
  description: Schema.String,
  relativePath: Schema.String,
  revision: Revision,
  steps: Schema.Array(WorkflowAsset.StepDef),
}) {}

export class SkillInfo extends Schema.Class<SkillInfo>("Composition.SkillInfo")({
  name: Schema.String,
  description: Schema.String,
  relativePath: Schema.String,
  revision: Revision,
  target: AssetPlacement.Target.pipe(optional),
}) {}

export class SnapshotSkillData extends Schema.Class<SnapshotSkillData>("Composition.SnapshotSkillData")({
  ...SkillInfo.fields,
  // Optional only for historical reads. Missing content differs from a frozen
  // empty body and must block execution rather than reread the current asset.
  content: Schema.String.pipe(optional),
}) {}
