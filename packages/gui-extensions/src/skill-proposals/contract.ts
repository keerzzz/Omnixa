import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CommandAsset } from "@omnixa/schema/command-asset"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { PluginAsset } from "@omnixa/schema/plugin-asset"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { Schema } from "effect"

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

export * as SkillProposalContract from "./contract"
