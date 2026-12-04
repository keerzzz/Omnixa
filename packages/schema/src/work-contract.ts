export * as WorkContract from "./work-contract.js"

import { Schema } from "effect"
import { AssetPlacement } from "./asset-placement.js"
import { AssetRef, SnapshotSkillData, WorkflowInfo, WorkflowRef } from "./composition-ref.js"
import { optional } from "./schema.js"
import { WorkflowAsset } from "./workflow-asset.js"
import { WorkPreset } from "./work-preset.js"

/** Version of the durable Work execution contract, not the prompt or UI revision. */
export const ContractVersion = Schema.Literal(1).annotate({ identifier: "WorkContract.Version" })
export type ContractVersion = typeof ContractVersion.Type

export const Coordinator = Schema.Literals(["meta", "work-orchestrator"]).annotate({
  identifier: "WorkContract.Coordinator",
})
export type Coordinator = typeof Coordinator.Type

export const Output = Schema.Struct({
  outputType: WorkPreset.OutputType,
  artifact: WorkPreset.ArtifactSpec,
}).annotate({ identifier: "WorkContract.Output" })
export type Output = typeof Output.Type

const ContractExtensionFields = {
  recommendedAgent: WorkPreset.RecommendedAgent.pipe(optional),
  coordinator: Coordinator.pipe(optional),
  requireReview: Schema.Boolean.pipe(optional),
  linkedAssets: Schema.Array(AssetRef).pipe(optional),
}

export const Preset = Schema.Struct({
  source: Schema.Literal("preset"),
  contractVersion: ContractVersion,
  presetID: Schema.String,
  revision: WorkPreset.Revision,
  output: Output,
  ...ContractExtensionFields,
}).annotate({ identifier: "WorkContract.Preset" })
export type Preset = typeof Preset.Type

export const Workflow = Schema.Struct({
  source: Schema.Literal("workflow"),
  contractVersion: ContractVersion,
  workflowID: Schema.String,
  revision: WorkflowAsset.Revision,
  output: Schema.optional(Output),
  ...ContractExtensionFields,
}).annotate({ identifier: "WorkContract.Workflow" })
export type Workflow = typeof Workflow.Type

export const AdHoc = Schema.Struct({
  source: Schema.Literal("ad-hoc"),
  contractVersion: ContractVersion,
  output: Schema.optional(Output),
  ...ContractExtensionFields,
}).annotate({ identifier: "WorkContract.AdHoc" })
export type AdHoc = typeof AdHoc.Type

export const Snapshot = Schema.Union([Preset, Workflow, AdHoc]).annotate({ identifier: "WorkContract.Snapshot" })
export type Snapshot = typeof Snapshot.Type

export const AdoptionPresetInput = Schema.Struct({
  source: Schema.Literal("preset"),
  presetID: Schema.String,
  presetRevision: WorkPreset.Revision.pipe(optional),
  output: Output.pipe(optional),
  linkedAssets: Schema.Array(AssetRef).pipe(optional),
}).annotate({ identifier: "WorkContract.AdoptionPresetInput" })
export type AdoptionPresetInput = typeof AdoptionPresetInput.Type

export const AdoptionWorkflowInput = Schema.Struct({
  source: Schema.Literal("workflow"),
  workflow: WorkflowRef,
  output: Output.pipe(optional),
  linkedAssets: Schema.Array(AssetRef).pipe(optional),
}).annotate({ identifier: "WorkContract.AdoptionWorkflowInput" })
export type AdoptionWorkflowInput = typeof AdoptionWorkflowInput.Type

export const AdoptionAdHocInput = Schema.Struct({
  source: Schema.Literal("ad-hoc"),
  output: Output.pipe(optional),
  linkedAssets: Schema.Array(AssetRef).pipe(optional),
}).annotate({ identifier: "WorkContract.AdoptionAdHocInput" })
export type AdoptionAdHocInput = typeof AdoptionAdHocInput.Type

export const AdoptionInput = Schema.Union([AdoptionPresetInput, AdoptionWorkflowInput, AdoptionAdHocInput]).annotate({
  identifier: "WorkContract.AdoptionInput",
})
export type AdoptionInput = typeof AdoptionInput.Type

export const FrozenPrompt = Schema.Struct({
  name: Schema.String,
  relativePath: Schema.String,
  revision: Schema.String,
  content: Schema.String,
  target: AssetPlacement.Target.pipe(optional),
}).annotate({ identifier: "WorkContract.FrozenPrompt" })
export type FrozenPrompt = typeof FrozenPrompt.Type

export const FrozenCommand = Schema.Struct({
  name: Schema.String,
  description: Schema.String.pipe(optional),
  relativePath: Schema.String,
  revision: Schema.String,
  invocation: Schema.String.pipe(optional),
  args: Schema.String.pipe(optional),
  content: Schema.String,
  target: AssetPlacement.Target.pipe(optional),
  agent: Schema.String.pipe(optional),
  model: Schema.String.pipe(optional),
}).annotate({ identifier: "WorkContract.FrozenCommand" })
export type FrozenCommand = typeof FrozenCommand.Type

export const FrozenMcp = Schema.Struct({
  serverName: Schema.String,
  relativePath: Schema.String,
  revision: Schema.String,
  command: Schema.String.pipe(optional),
  args: Schema.Array(Schema.String).pipe(optional),
  url: Schema.String.pipe(optional),
  enabled: Schema.Boolean,
}).annotate({ identifier: "WorkContract.FrozenMcp" })
export type FrozenMcp = typeof FrozenMcp.Type

export const FrozenAgent = Schema.Struct({
  name: Schema.String,
  relativePath: Schema.String,
  revision: Schema.String,
  agent: Schema.Unknown,
}).annotate({ identifier: "WorkContract.FrozenAgent" })
export type FrozenAgent = typeof FrozenAgent.Type

export const FrozenSnapshot = Schema.Struct({
  contract: Snapshot,
  presetID: Schema.String.pipe(optional),
  presetTitle: Schema.String.pipe(optional),
  guidance: Schema.String.pipe(optional),
  questions: Schema.Array(WorkPreset.Question).pipe(optional),
  prompts: Schema.Array(FrozenPrompt),
  skills: Schema.Array(SnapshotSkillData),
  commands: Schema.Array(FrozenCommand),
  mcps: Schema.Array(FrozenMcp),
  workflow: WorkflowRef.pipe(optional),
  workflowInfo: WorkflowInfo.pipe(optional),
  workflowSnapshot: Schema.Unknown.pipe(optional),
  agents: Schema.Array(FrozenAgent).pipe(optional),
}).annotate({ identifier: "WorkContract.FrozenSnapshot" })
export type FrozenSnapshot = typeof FrozenSnapshot.Type
