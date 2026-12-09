export * as CustomProfileProposal from "./custom-profile-proposal.js"

import { Schema } from "effect"
import { AgentAsset } from "./agent-asset.js"
import { AssetPlacement } from "./asset-placement.js"
import { CommandAsset } from "./command-asset.js"
import { Composition } from "./composition.js"
import { CustomProfile } from "./custom-profile.js"
import { containsSecret, SECRET_PATTERN_LIST } from "./credential-scan.js"
import { MCPAsset } from "./mcp-asset.js"
import { McpScope } from "./mcp-scope.js"
import { PluginAsset } from "./plugin-asset.js"
import { PromptAsset } from "./prompt-asset.js"
import { SessionMessageID } from "./session-message-id.js"
import { SkillAsset } from "./skill-asset.js"
import { WorkflowAsset } from "./workflow-asset.js"
import { optional } from "./schema.js"

export class Source extends Schema.Class<Source>("CustomProfileProposal.Source")({
  messageID: SessionMessageID.ID,
  /** The durable AssistantTool id, not a generated proposal identifier. */
  id: Schema.String,
}) {}

const dependencyFields = {
  source: Source,
  consumer: Composition.ConsumerKey.pipe(optional),
  root: Schema.Boolean.pipe(optional),
}

/** A transport draft has no asset ref until its approved declaration is read back. */
const PendingMcpBindingFields = Schema.Struct({
  serverName: McpScope.McpServerBinding.fields.serverName,
  transport: McpScope.McpServerBinding.fields.transport,
  command: McpScope.McpServerBinding.fields.command,
  url: McpScope.McpServerBinding.fields.url,
  credentialRef: McpScope.McpServerBinding.fields.credentialRef,
})

// Keep unknown keys until the boundary check: Effect's default Struct decoder
// strips them before filters run, including when deriving the JSON codec.
export const PendingMcpBinding = Schema.StructWithRest(PendingMcpBindingFields, [
  Schema.Record(Schema.String, Schema.Unknown),
]).check(
  Schema.makeFilter(
    (binding) => Object.keys(binding).every((key) => Object.hasOwn(PendingMcpBindingFields.fields, key)),
    {
      message: "Pending MCP bindings only accept declared connection fields",
      representation: { id: "omnixa/pendingMcpBindingKeys", payload: {} },
      arbitraryConstraint: {},
      toCode: () => ({
        runtime: `Schema.makeFilter((binding) => Object.keys(binding).every((key) => ${JSON.stringify(Object.keys(PendingMcpBindingFields.fields))}.includes(key)), { message: "Pending MCP bindings only accept declared connection fields" })`,
      }),
    },
  ),
  Schema.makeFilter(
    (binding) =>
      ![...(binding.command ?? []), ...(binding.url === undefined ? [] : [binding.url])].some(containsSecret),
    {
      message: "Pending MCP bindings must not contain secret-like material; use credentialRef",
      representation: { id: "omnixa/pendingMcpNoSecrets", payload: {} },
      arbitraryConstraint: {},
      // Generated clients inline filters; derive their self-contained scanner
      // from the same registry used by canonical MCP binding admission.
      toCode: () => ({
        runtime: `Schema.makeFilter((binding) => ![...(binding.command ?? []), ...(binding.url === undefined ? [] : [binding.url])].some((value) => [${SECRET_PATTERN_LIST.map((pattern) => pattern.regex.toString()).join(", ")}].some((pattern) => pattern.test(value))), { message: "Pending MCP bindings must not contain secret-like material; use credentialRef" })`,
      }),
    },
  ),
)

export const Dependency = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("prompt"),
    candidate: PromptAsset.Candidate,
    scope: AssetPlacement.Scope,
    ...dependencyFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("skill"),
    candidate: SkillAsset.Candidate,
    scope: AssetPlacement.Scope,
    ...dependencyFields,
  }),
  Schema.Struct({
    kind: Schema.Literal("command"),
    candidate: CommandAsset.Candidate,
    scope: AssetPlacement.Scope,
    ...dependencyFields,
  }),
  Schema.Struct({ kind: Schema.Literal("agent"), candidate: AgentAsset.Candidate, ...dependencyFields }),
  Schema.Struct({ kind: Schema.Literal("workflow"), candidate: WorkflowAsset.Candidate, ...dependencyFields }),
  Schema.Struct({
    kind: Schema.Literal("mcp"),
    candidate: MCPAsset.Candidate,
    binding: PendingMcpBinding.pipe(optional),
    ...dependencyFields,
  }),
  Schema.Struct({ kind: Schema.Literal("plugin"), candidate: PluginAsset.Candidate, ...dependencyFields }),
]).pipe(Schema.toTaggedUnion("kind"))
export type Dependency = typeof Dependency.Type

export class Draft extends Schema.Class<Draft>("CustomProfileProposal.Draft")({
  root: Composition.Root.pipe(optional),
  agents: Schema.Array(Composition.AgentRef),
  workflow: Composition.WorkflowRef.pipe(optional),
  bindings: Composition.strictBindings(Composition.Binding),
  presentation: Composition.Presentation,
  requestedCapabilities: Schema.Array(Schema.String),
  mcpBindings: Schema.Array(CustomProfile.McpBinding),
}) {}

export class Input extends Schema.Class<Input>("CustomProfileProposal.Input")({
  name: CustomProfile.Name,
  description: CustomProfile.Description,
  relativePath: Schema.String,
  goal: Schema.String,
  inputs: Schema.Array(Schema.String),
  deliverables: Schema.Array(Schema.String),
  acceptance: Schema.Array(Schema.String),
  draft: Draft,
  dependencies: Schema.Array(Dependency),
}) {}

export class PendingDependency extends Schema.Class<PendingDependency>("CustomProfileProposal.PendingDependency")({
  dependency: Dependency,
  reason: Schema.Literals(["proposal_unavailable", "proposal_mismatch", "not_saved", "readback_mismatch"]),
}) {}

const proposalFields = {
  ...Input.fields,
  pendingDependencies: Schema.Array(PendingDependency),
  diagnostics: Schema.Array(Composition.Diagnostic),
}

export class Pending extends Schema.Class<Pending>("CustomProfileProposal.Pending")({
  ...proposalFields,
  status: Schema.Literal("pending"),
}) {}

export class Ready extends Schema.Class<Ready>("CustomProfileProposal.Ready")({
  ...proposalFields,
  status: Schema.Literal("ready"),
  candidate: CustomProfile.Candidate,
  plan: Composition.Plan,
  proposed: Schema.Struct({
    relativePath: Schema.String,
    exists: Schema.Boolean,
    revision: Schema.NullOr(Schema.String),
    nameConflict: Schema.Boolean,
    pathConflict: Schema.Boolean,
  }),
}) {}

export const Output = Schema.Union([Pending, Ready]).pipe(Schema.toTaggedUnion("status"))
export type Output = typeof Output.Type
export const Json = Schema.toCodecJson(Output)
