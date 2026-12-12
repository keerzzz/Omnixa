import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CommandAsset } from "@omnixa/schema/command-asset"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { PluginAsset } from "@omnixa/schema/plugin-asset"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import type { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Schema } from "effect"
import type { Component } from "solid-js"
import { Contract, type MountedSession, type SessionScreen, type SessionTargetRef } from "../sdk"

const DISALLOWED_SEGMENT_CHARS = /[<>:"/\\|?*\x00-\x1F\x7F]/

const WINDOWS_RESERVED_SEGMENT = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i

function isValidSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false

  if (DISALLOWED_SEGMENT_CHARS.test(segment)) return false

  if (WINDOWS_RESERVED_SEGMENT.test(segment)) return false

  if (segment.startsWith(" ") || segment.endsWith(" ") || segment.endsWith(".")) return false

  const bytes = new TextEncoder().encode(segment).length

  return bytes >= 1 && bytes <= 240
}

function isValidRelativePath(value: string, extension: ".md" | ".yaml" | ".plugin.yaml"): boolean {
  if (value.length === 0 || value.startsWith("/") || value.endsWith("/") || value.includes("\\")) return false

  if (!value.endsWith(extension)) return false

  if (new TextEncoder().encode(value).length > 500) return false

  const segments = value.split("/")
  const last = segments.at(-1)

  if (!last || last.length <= extension.length) return false

  const stem = last.slice(0, -extension.length)

  return isValidSegment(stem) && segments.every(isValidSegment)
}

function relativePathSchema(extension: ".md" | ".yaml" | ".plugin.yaml") {
  return Schema.String.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(
      Schema.makeFilter<string>((input) => isValidRelativePath(input, extension), {
        message: `Relative path must stay below its owner and end with ${extension}`,
      }),
    ),
  )
}

export class Input extends Schema.Class<Input>("SkillProposal.Input")({
  name: SkillAsset.Name,
  description: SkillAsset.Description,
  slash: Schema.Boolean,
  content: Schema.String,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class Facts extends Schema.Class<Facts>("SkillProposal.Facts")({
  relativePath: relativePathSchema(".md"),
  exists: Schema.Boolean,
  revision: SkillAsset.BaseRevision,
  nameConflict: Schema.Boolean,
  pathConflict: Schema.Boolean,
  pinned: Schema.optional(Schema.Boolean),
}) {}

export class CommandInput extends Schema.Class<CommandInput>("CommandProposal.Input")({
  name: CommandAsset.Name,
  description: CommandAsset.Description,
  invocation: CommandAsset.Invocation,
  args: Schema.optional(Schema.String),
  source: CommandAsset.Source,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class CommandFacts extends Schema.Class<CommandFacts>("CommandProposal.Facts")({
  ...Facts.fields,
  revision: CommandAsset.BaseRevision,
}) {}

export class PromptInput extends Schema.Class<PromptInput>("PromptProposal.Input")({
  name: PromptAsset.Name,
  description: PromptAsset.Description,
  template: PromptAsset.Template,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class PromptFacts extends Schema.Class<PromptFacts>("PromptProposal.Facts")({
  ...Facts.fields,
  revision: PromptAsset.BaseRevision,
}) {}

export class AgentInput extends Schema.Class<AgentInput>("AgentProposal.Input")({
  name: AgentAsset.Name,
  description: AgentAsset.Description,
  config: AgentAsset.Config,
  source: AgentAsset.Source,
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class AgentFacts extends Schema.Class<AgentFacts>("AgentProposal.Facts")({
  ...Facts.fields,
  revision: AgentAsset.BaseRevision,
  warnings: Schema.Array(AgentAsset.Warning),
}) {}

export class MCPInput extends Schema.Class<MCPInput>("MCPProposal.Input")({
  name: MCPAsset.Name,
  description: MCPAsset.Description,
  command: MCPAsset.Command,
  args: MCPAsset.Candidate.fields.args,
  env: MCPAsset.Candidate.fields.env,
  configJson: MCPAsset.ConfigJson,
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class MCPFacts extends Schema.Class<MCPFacts>("MCPProposal.Facts")({
  ...Facts.fields,
  revision: MCPAsset.BaseRevision,
}) {}

export class PluginInput extends Schema.Class<PluginInput>("PluginProposal.Input")({
  name: PluginAsset.Name,
  description: PluginAsset.Description,
  content: PluginAsset.Content,
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class PluginFacts extends Schema.Class<PluginFacts>("PluginProposal.Facts")({
  ...Facts.fields,
  relativePath: relativePathSchema(".plugin.yaml"),
  revision: PluginAsset.BaseRevision,
}) {}

export class WorkflowInput extends Schema.Class<WorkflowInput>("WorkflowProposal.Input")({
  name: WorkflowAsset.Name,
  description: WorkflowAsset.Description,
  content: WorkflowAsset.Content,
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
}) {}

export class WorkflowFacts extends Schema.Class<WorkflowFacts>("WorkflowProposal.Facts")({
  ...Facts.fields,
  relativePath: relativePathSchema(".yaml"),
  revision: WorkflowAsset.BaseRevision,
}) {}

const storedProposal = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("skill"),
    candidate: SkillAsset.Candidate,
    facts: Facts,
    target: Schema.optional(AssetPlacement.Target),
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("prompt"),
    candidate: PromptAsset.Candidate,
    facts: PromptFacts,
    target: Schema.optional(AssetPlacement.Target),
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("command"),
    candidate: CommandAsset.Candidate,
    facts: CommandFacts,
    target: Schema.optional(AssetPlacement.Target),
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("agent"),
    candidate: AgentAsset.Candidate,
    facts: AgentFacts,
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("mcp"),
    candidate: MCPAsset.Candidate,
    facts: MCPFacts,
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("plugin"),
    candidate: Schema.Struct({ ...PluginAsset.Candidate.fields, relativePath: Schema.String }),
    facts: PluginFacts,
  }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    assetKind: Schema.Literal("workflow"),
    candidate: Schema.Struct({ ...WorkflowAsset.Candidate.fields, relativePath: Schema.String }),
    facts: WorkflowFacts,
  }),
])

/** One approved write, retained until catalog and full content readback prove its result. */
export const WriteIntent = Schema.Struct({
  proposal: storedProposal,
  directory: Schema.String,
  workspace: Schema.optional(Schema.String),
  serverID: Schema.String,
  sessionID: Schema.String,
  overwrite: Schema.Boolean,
  baseRevision: Schema.optional(Schema.String),
  revision: Schema.optional(Schema.String),
  skillReplacement: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("valid"),
        triggers: Schema.Array(Schema.String),
        tags: Schema.Array(Schema.String),
      }),
      Schema.Struct({ kind: Schema.Literal("invalid") }),
    ]),
  ),
})

export type WriteIntent = typeof WriteIntent.Type

export const ProfileWriteIntent = Schema.Struct({
  candidate: CustomProfile.Candidate,
  directory: Schema.String,
  workspace: Schema.optional(Schema.String),
  serverID: Schema.String,
  sessionID: Schema.String,
  overwrite: Schema.Boolean,
  baseRevision: Schema.optional(Schema.String),
  revision: Schema.optional(Schema.String),
})

export type ProfileWriteIntent = typeof ProfileWriteIntent.Type

export type ProposalAssetKind = "skill" | "prompt" | "command" | "agent" | "mcp" | "plugin" | "workflow"

export interface EmbeddedAssetReviewProps {
  /** Owning mounted session whose extension stores retain write intents and reconciliation state. */
  readonly session: MountedSession
  /** Owning session screen for composer actions such as inserting a saved prompt template. */
  readonly screen: SessionScreen
  /** Target session whose messages contain the proposed tool call. */
  readonly target: SessionTargetRef
  /** Asset proposal family to review and save. */
  readonly kind: ProposalAssetKind
  /** Exact candidate key (`${messageID}:${toolID}`) to render inline. */
  readonly candidateKey: string
}

export interface EmbeddedProfileReviewProps {
  /** Owning mounted session whose extension stores retain Profile write intents and reconciliation state. */
  readonly session: MountedSession
  /** Owning session screen for layout and compose handoffs. */
  readonly screen: SessionScreen
  /** Target session whose messages contain the Custom Profile proposal. */
  readonly target: SessionTargetRef
  /** Optional candidate key (`${messageID}:${toolID}`); defaults to the latest Profile proposal. */
  readonly candidateKey?: string
  /** Optional inline handler when the user clicks "Review dependency candidate" inside an aggregated view. */
  readonly onSelectDependency?: (dependency: CustomProfileProposal.Dependency) => void
}

export interface ProposalReview {
  /** Production single-asset review/save component bound to `skill-proposals`'s context and write intents. */
  readonly AssetReview: Component<EmbeddedAssetReviewProps>
  /** Production Custom Profile review/save component bound to `skill-proposals`'s context and write intents. */
  readonly ProfileReview: Component<EmbeddedProfileReviewProps>
}

export const ProposalReview = Contract.define<ProposalReview, "skill-proposals.review">("skill-proposals.review")

export * as SkillProposalContract from "./contract"
