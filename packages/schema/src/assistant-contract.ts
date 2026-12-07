export * as AssistantContract from "./assistant-contract.js"

import { Schema } from "effect"
import { AssetPlacement } from "./asset-placement.js"
import { AssistantPreset } from "./assistant-preset.js"
import { Digest, Revision } from "./composition-ref.js"
import { optional } from "./schema.js"
import { Skill } from "./skill.js"

/** Version of the durable Assistant execution contract. */
export const ContractVersion = Schema.Literal(1).annotate({ identifier: "AssistantContract.Version" })
export type ContractVersion = typeof ContractVersion.Type

/** Desensitized public summary exposed on Session projections and durable events. */
export const Summary = Schema.Struct({
  contractVersion: ContractVersion,
  source: Schema.Literals(["default", "preset", "ad-hoc"]),
  presetID: Schema.String.pipe(optional),
  presetTitle: Schema.String.pipe(optional),
  presetRevision: AssistantPreset.Revision.pipe(optional),
  recommendedAgent: AssistantPreset.RecommendedAgent.pipe(optional),
  snapshotDigest: Digest,
}).annotate({ identifier: "AssistantContract.Summary" })
export type Summary = typeof Summary.Type

export const AdoptionPresetInput = Schema.Struct({
  source: Schema.Literal("preset"),
  presetID: Schema.String,
  presetRevision: AssistantPreset.Revision.pipe(optional),
  capabilities: AssistantPreset.Capabilities.pipe(optional),
  linkedAssets: Schema.Array(AssistantPreset.LinkedAssetRef).pipe(optional),
}).annotate({ identifier: "AssistantContract.AdoptionPresetInput" })
export type AdoptionPresetInput = typeof AdoptionPresetInput.Type

export const AdoptionAdHocInput = Schema.Struct({
  source: Schema.Literal("ad-hoc"),
  guidance: Schema.String.pipe(optional),
  capabilities: AssistantPreset.Capabilities.pipe(optional),
  linkedAssets: Schema.Array(AssistantPreset.LinkedAssetRef).pipe(optional),
}).annotate({ identifier: "AssistantContract.AdoptionAdHocInput" })
export type AdoptionAdHocInput = typeof AdoptionAdHocInput.Type

export const AdoptionInput = Schema.Union([AdoptionPresetInput, AdoptionAdHocInput]).annotate({
  identifier: "AssistantContract.AdoptionInput",
})
export type AdoptionInput = typeof AdoptionInput.Type

export const FrozenPrompt = Schema.Struct({
  name: Schema.String,
  relativePath: Schema.String,
  revision: Schema.String,
  content: Schema.String,
  target: AssetPlacement.Target.pipe(optional),
}).annotate({ identifier: "AssistantContract.FrozenPrompt" })
export type FrozenPrompt = typeof FrozenPrompt.Type

export const FrozenSkillHelper = Schema.Struct({
  relativePath: Schema.String,
  content: Schema.String,
  encoding: Schema.Literals(["utf8", "base64"]),
  mime: Schema.String.pipe(optional),
}).annotate({ identifier: "AssistantContract.FrozenSkillHelper" })
export type FrozenSkillHelper = typeof FrozenSkillHelper.Type

export const FrozenSkill = Schema.Struct({
  id: Skill.ID,
  name: Skill.Name,
  description: Schema.String,
  relativePath: Schema.String,
  revision: Revision,
  content: Schema.String,
  target: AssetPlacement.Target.pipe(optional),
  helpers: Schema.Array(FrozenSkillHelper),
}).annotate({ identifier: "AssistantContract.FrozenSkill" })
export type FrozenSkill = typeof FrozenSkill.Type

export const FrozenMcp = Schema.Struct({
  serverName: Schema.String,
  relativePath: Schema.String,
  revision: Revision,
  transportFingerprint: Digest,
  credentialRef: Schema.String.pipe(optional),
  tools: Schema.Array(Schema.String),
}).annotate({ identifier: "AssistantContract.FrozenMcp" })
export type FrozenMcp = typeof FrozenMcp.Type

/** Private frozen content snapshot stored in `session_assistant_snapshot`; never exposed on public endpoints. */
export const FrozenSnapshot = Schema.Struct({
  contract: Summary,
  guidance: Schema.String.pipe(optional),
  capabilities: AssistantPreset.Capabilities,
  prompts: Schema.Array(FrozenPrompt),
  skills: Schema.Array(FrozenSkill),
  mcps: Schema.Array(FrozenMcp),
}).annotate({ identifier: "AssistantContract.FrozenSnapshot" })
export type FrozenSnapshot = typeof FrozenSnapshot.Type
