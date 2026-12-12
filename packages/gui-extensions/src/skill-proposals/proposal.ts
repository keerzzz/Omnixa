import type {
  AgentAssetApplyOutput,
  AgentAssetContentOutput,
  AgentAssetListOutput,
  AssetPlacementSourceSnapshot,
  CommandAssetApplyOutput,
  CommandAssetContentOutput,
  CommandAssetListOutput,
  CommandInfo,
  LocationRef,
  McpAssetApplyOutput,
  McpAssetContentOutput,
  McpAssetListOutput,
  PluginAssetApplyOutput,
  PluginAssetContentOutput,
  PluginAssetListOutput,
  PromptAssetApplyOutput,
  PromptAssetContentOutput,
  PromptAssetListOutput,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionMessageToolStateCompleted,
  SkillAssetApplyOutput,
  SkillAssetContentOutput,
  SkillAssetListOutput,
  SkillInfo,
  WorkflowAssetApplyOutput,
  WorkflowAssetContentOutput,
  WorkflowAssetListOutput,
} from "@omnixa/client/promise"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CommandAsset } from "@omnixa/schema/command-asset"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { PluginAsset } from "@omnixa/schema/plugin-asset"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { Match, Option, Predicate, Schema, type Types } from "effect"
import { SkillProposalContract } from "./contract"
import { candidateKey } from "./index"

const decodeAgentInput = Schema.decodeUnknownOption(SkillProposalContract.AgentInput)

const decodeAgentFacts = Schema.decodeUnknownOption(SkillProposalContract.AgentFacts)

const decodeAgentInfo = Schema.decodeUnknownOption(AgentAsset.Info)

const decodeAgentResult = Schema.decodeUnknownOption(AgentAsset.ApplyResult)

const decodeInput = Schema.decodeUnknownOption(SkillProposalContract.Input)

const decodeCommandInput = Schema.decodeUnknownOption(SkillProposalContract.CommandInput)

const decodePromptInput = Schema.decodeUnknownOption(SkillProposalContract.PromptInput)

const decodeMCPInput = Schema.decodeUnknownOption(SkillProposalContract.MCPInput)

const decodePluginInput = Schema.decodeUnknownOption(SkillProposalContract.PluginInput)

const decodeWorkflowInput = Schema.decodeUnknownOption(SkillProposalContract.WorkflowInput)

const decodeFacts = Schema.decodeUnknownOption(SkillProposalContract.Facts)

const decodeTarget = Schema.decodeUnknownOption(AssetPlacement.Target)

const decodeSourceSnapshot = Schema.decodeUnknownOption(AssetPlacement.SourceSnapshot)

const decodeInspection = Schema.decodeUnknownOption(SkillAsset.Inspection)

const decodeCommandInspection = Schema.decodeUnknownOption(CommandAsset.Inspection)

const decodePromptInspection = Schema.decodeUnknownOption(PromptAsset.Inspection)

const decodeCommandFacts = Schema.decodeUnknownOption(SkillProposalContract.CommandFacts)

const decodePromptFacts = Schema.decodeUnknownOption(SkillProposalContract.PromptFacts)

const decodeMCPFacts = Schema.decodeUnknownOption(SkillProposalContract.MCPFacts)

const decodePluginFacts = Schema.decodeUnknownOption(SkillProposalContract.PluginFacts)

const decodeWorkflowFacts = Schema.decodeUnknownOption(SkillProposalContract.WorkflowFacts)

const decodeInfo = Schema.decodeUnknownOption(SkillAsset.Info)

const decodeCommandInfo = Schema.decodeUnknownOption(CommandAsset.Info)

const decodePromptInfo = Schema.decodeUnknownOption(PromptAsset.Info)

const decodeMCPInfo = Schema.decodeUnknownOption(MCPAsset.Info)

const decodePluginInfo = Schema.decodeUnknownOption(Schema.toCodecJson(PluginAsset.Info))

const decodeWorkflowInfo = Schema.decodeUnknownOption(Schema.toCodecJson(WorkflowAsset.Info))

class AgentCatalog extends Schema.Class<AgentCatalog>("AgentProposal.Catalog")({
  assets: Schema.Array(AgentAsset.Summary),
  invalid: Schema.Array(AgentAsset.InvalidEntry),
}) {}

const decodeAgentCatalog = Schema.decodeUnknownOption(AgentCatalog)

class Catalog extends Schema.Class<Catalog>("SkillProposal.Catalog")({
  assets: Schema.Array(SkillAsset.Summary),
  invalid: Schema.Array(SkillAsset.InvalidEntry),
  target: Schema.optionalKey(AssetPlacement.Target),
}) {}

class CommandCatalog extends Schema.Class<CommandCatalog>("CommandProposal.Catalog")({
  assets: Schema.Array(CommandAsset.Summary),
  invalid: Schema.Array(CommandAsset.InvalidEntry),
  target: Schema.optionalKey(AssetPlacement.Target),
}) {}

class PromptCatalog extends Schema.Class<PromptCatalog>("PromptProposal.Catalog")({
  assets: Schema.Array(PromptAsset.Summary),
  invalid: Schema.Array(PromptAsset.InvalidEntry),
  target: Schema.optionalKey(AssetPlacement.Target),
}) {}

class MCPCatalog extends Schema.Class<MCPCatalog>("MCPProposal.Catalog")({
  assets: Schema.Array(MCPAsset.Summary),
  invalid: Schema.Array(MCPAsset.InvalidEntry),
}) {}

class PluginCatalog extends Schema.Class<PluginCatalog>("PluginProposal.Catalog")({
  assets: Schema.Array(PluginAsset.Summary),
  invalid: Schema.Array(PluginAsset.InvalidEntry),
  bridged: Schema.Array(PluginAsset.BridgeEntry),
}) {}

class WorkflowCatalog extends Schema.Class<WorkflowCatalog>("WorkflowProposal.Catalog")({
  assets: Schema.Array(WorkflowAsset.Summary),
  invalid: Schema.Array(WorkflowAsset.InvalidEntry),
}) {}

const decodeCatalog = Schema.decodeUnknownOption(Catalog)

const decodeCommandCatalog = Schema.decodeUnknownOption(CommandCatalog)

const decodePromptCatalog = Schema.decodeUnknownOption(PromptCatalog)

const decodeMCPCatalog = Schema.decodeUnknownOption(MCPCatalog)

const decodePluginCatalog = Schema.decodeUnknownOption(Schema.toCodecJson(PluginCatalog))

const decodeWorkflowCatalog = Schema.decodeUnknownOption(Schema.toCodecJson(WorkflowCatalog))

function completedProposal(
  tool: SessionMessageAssistantTool,
): tool is SessionMessageAssistantTool & { state: SessionMessageToolStateCompleted } {
  return (
    (tool.name === "propose_skill_asset" ||
      tool.name === "propose_command_asset" ||
      tool.name === "propose_prompt_asset" ||
      tool.name === "propose_agent_asset" ||
      tool.name === "propose_mcp_asset" ||
      tool.name === "propose_plugin_asset" ||
      tool.name === "propose_workflow_asset") &&
    tool.state.status === "completed"
  )
}

export function read(tool: SessionMessageAssistantTool) {
  if (!completedProposal(tool)) return { kind: "invalid", issue: "proposal.pending" } as const

  const declaredInput =
    tool.name === "propose_agent_asset" && Object.hasOwn(tool.state.input, "configAgentID")
      ? tool.state.metadata && Object.hasOwn(tool.state.metadata, "candidate")
        ? tool.state.metadata.candidate
        : undefined
      : tool.state.input

  if (
    !Predicate.isObject(declaredInput) ||
    !Match.value(tool.name)
      .pipe(
        Match.when("propose_agent_asset", () => ["name", "description", "config", "source"]),
        Match.when("propose_command_asset", () => ["name", "description", "invocation", "source"]),
        Match.when("propose_prompt_asset", () => ["name", "description", "template"]),
        Match.when("propose_mcp_asset", () => ["name", "description", "command", "args", "env", "configJson"]),
        Match.when("propose_plugin_asset", () => ["name", "description", "content"]),
        Match.when("propose_workflow_asset", () => ["name", "description", "content"]),
        Match.orElse(() => ["name", "description", "slash", "content"]),
      )
      .every((key) => Object.hasOwn(declaredInput, key))
  )
    return { kind: "invalid", issue: "proposal.inputMissing" } as const

  const metadata = tool.state.metadata

  const input = Match.value(tool.name).pipe(
    Match.when(
      "propose_agent_asset",
      () =>
        ({
          assetKind: "agent",
          value: Option.getOrUndefined(decodeAgentInput(declaredInput)),
          facts: Option.getOrUndefined(decodeAgentFacts(metadata)),
        }) as const,
    ),
    Match.when(
      "propose_command_asset",
      () =>
        ({
          assetKind: "command",
          value: Option.getOrUndefined(decodeCommandInput(tool.state.input)),
          facts: Option.getOrUndefined(decodeCommandFacts(metadata)),
        }) as const,
    ),
    Match.when(
      "propose_prompt_asset",
      () =>
        ({
          assetKind: "prompt",
          value: Option.getOrUndefined(decodePromptInput(tool.state.input)),
          facts: Option.getOrUndefined(decodePromptFacts(metadata)),
        }) as const,
    ),
    Match.when(
      "propose_mcp_asset",
      () =>
        ({
          assetKind: "mcp",
          value: Option.getOrUndefined(decodeMCPInput(tool.state.input)),
          facts: Option.getOrUndefined(decodeMCPFacts(metadata)),
        }) as const,
    ),
    Match.when(
      "propose_plugin_asset",
      () =>
        ({
          assetKind: "plugin",
          value: Option.getOrUndefined(decodePluginInput(tool.state.input)),
          facts: Option.getOrUndefined(decodePluginFacts(metadata)),
        }) as const,
    ),
    Match.when(
      "propose_workflow_asset",
      () =>
        ({
          assetKind: "workflow",
          value: Option.getOrUndefined(decodeWorkflowInput(tool.state.input)),
          facts: Option.getOrUndefined(decodeWorkflowFacts(metadata)),
        }) as const,
    ),
    Match.orElse(
      () =>
        ({
          assetKind: "skill",
          value: Option.getOrUndefined(decodeInput(tool.state.input)),
          facts: Option.getOrUndefined(decodeFacts(metadata)),
        }) as const,
    ),
  )

  if (!input.value) return { kind: "invalid", issue: "proposal.inputInvalid" } as const

  if (
    input.assetKind === "skill" &&
    (input.value.slash ||
      [tool.state.input.triggers, tool.state.input.tags].some(
        (value) => value !== undefined && (!Array.isArray(value) || value.length !== 0),
      ))
  )
    return { kind: "invalid", issue: "proposal.basicOnly" } as const

  if (
    !metadata ||
    !["relativePath", "exists", "revision", "nameConflict", "pathConflict"].every((key) =>
      Object.hasOwn(metadata, key),
    ) ||
    (input.assetKind === "agent" && !Object.hasOwn(metadata, "warnings"))
  )
    return { kind: "invalid", issue: "proposal.factsMissing" } as const

  if (!input.facts) return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  const facts = input.facts

  if (facts.exists !== (facts.revision !== null) || (facts.pathConflict && !facts.exists))
    return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  if (facts.relativePath.includes("/") && !facts.exists)
    return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  const extension = input.assetKind === "plugin" ? ".plugin.yaml" : input.assetKind === "workflow" ? ".yaml" : ".md"
  const requestedPath = AssetPlacement.normalizeProposalPath(
    input.value.relativePath,
    extension,
    input.value.baseRevision !== undefined,
  )?.replaceAll("\\", "/")

  if (requestedPath !== undefined && requestedPath !== facts.relativePath)
    return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  if (facts.pinned === true && !facts.exists) return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  // Plugin and Workflow candidates share a shape; the persisted tool name owns their identity.
  if (input.assetKind === "workflow") {
    const candidate = WorkflowAsset.Candidate.make({
      name: input.value.name,
      description: input.value.description,
      content: input.value.content,
      relativePath: facts.relativePath,
    })

    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: {
        name: candidate.name,
        description: candidate.description,
        content: candidate.content,
        relativePath: facts.relativePath,
      },
      facts: input.facts,
    } as const
  }

  if (input.assetKind === "plugin") {
    const candidate = PluginAsset.Candidate.make({
      name: input.value.name,
      description: input.value.description,
      content: input.value.content,
      relativePath: facts.relativePath,
    })

    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: {
        name: candidate.name,
        description: candidate.description,
        content: candidate.content,
        relativePath: facts.relativePath,
      },
      facts: input.facts,
    } as const
  }

  if (input.assetKind === "mcp")
    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: MCPAsset.Candidate.make({
        name: input.value.name,
        description: input.value.description,
        command: input.value.command,
        args: input.value.args,
        env: input.value.env,
        configJson: input.value.configJson,
        relativePath: facts.relativePath,
      }),
      facts: input.facts,
    } as const

  if (input.assetKind === "agent")
    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: AgentAsset.Candidate.make({
        name: input.value.name,
        description: input.value.description,
        config: input.value.config,
        source: input.value.source,
        relativePath: facts.relativePath,
      }),
      facts: input.facts,
    } as const

  const placement: Types.Mutable<Pick<SkillAsset.Info, "target">> = {}

  if (Object.hasOwn(metadata, "target")) {
    const target = Option.getOrUndefined(decodeTarget(metadata.target))

    if (!target) return { kind: "invalid", issue: "proposal.factsInvalid" } as const

    placement.target = target
  }

  if (facts.pinned === true && !placement.target) return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  if (input.value.scope !== undefined && placement.target && placement.target.scope !== input.value.scope)
    return { kind: "invalid", issue: "proposal.factsInvalid" } as const

  if (input.assetKind === "prompt")
    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: PromptAsset.Candidate.make({
        name: input.value.name,
        description: input.value.description,
        template: input.value.template,
        relativePath: facts.relativePath,
      }),
      facts: input.facts,
      ...placement,
    } as const

  if (input.assetKind === "command") {
    const optional: Types.Mutable<Pick<SkillProposalContract.CommandInput, "args">> = {}

    if (Object.hasOwn(input.value, "args")) optional.args = input.value.args

    return {
      kind: "ready",
      assetKind: input.assetKind,
      candidate: CommandAsset.Candidate.make({
        name: input.value.name,
        description: input.value.description,
        invocation: input.value.invocation,
        ...optional,
        source: input.value.source,
        relativePath: facts.relativePath,
      }),
      facts: input.facts,
      ...placement,
    } as const
  }

  return {
    kind: "ready",
    assetKind: input.assetKind,
    candidate: SkillAsset.Candidate.make({
      name: input.value.name,
      description: input.value.description,
      content: input.value.content,
      slash: false,
      triggers: [],
      tags: [],
      relativePath: facts.relativePath,
    }),
    facts: input.facts,
    ...placement,
  } as const
}

export type Ready = Extract<ReturnType<typeof read>, { kind: "ready" }>

export type PinnedInspectionIssue = "target.pinnedMoved" | "target.pinnedMissing"

export function pinnedInspectionIssue(
  proposal: Extract<Ready, { assetKind: "skill" | "command" | "prompt" }>,
  // SAFETY: Inspects untrusted HTTP payloads only after checking own Inspection fields and decoding via Schema.
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
  response: unknown,
  requestedScope: AssetPlacement.Scope,
): PinnedInspectionIssue | undefined {
  if (proposal.facts.pinned !== true) return undefined

  if (!proposal.target || requestedScope !== proposal.target.scope) return "target.pinnedMoved"

  if (
    !Predicate.isObject(response) ||
    !Object.keys(
      Match.value(proposal.assetKind).pipe(
        Match.when("prompt", () => PromptAsset.Inspection.fields),
        Match.when("command", () => CommandAsset.Inspection.fields),
        Match.orElse(() => SkillAsset.Inspection.fields),
      ),
    ).every((key) => Object.hasOwn(response, key))
  )
    return undefined

  const inspection = Match.value(proposal.assetKind).pipe(
    Match.when("prompt", () => Option.getOrUndefined(decodePromptInspection(response))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandInspection(response))),
    Match.orElse(() => Option.getOrUndefined(decodeInspection(response))),
  )

  if (!inspection) return undefined

  if (!sameTarget(proposal.target, inspection.target)) return "target.pinnedMoved"

  if (!inspection.exists || inspection.revision === null) return "target.pinnedMissing"

  return undefined
}

export function inspected(
  proposal: Extract<Ready, { assetKind: "skill" | "command" | "prompt" }>,
  // SAFETY: This HTTP reply parser checks own fields and the family's canonical Inspection/Facts before returning a review.
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
  response: unknown,
  requestedScope: AssetPlacement.Scope,
) {
  if (
    !Predicate.isObject(response) ||
    !Object.keys(
      Match.value(proposal.assetKind).pipe(
        Match.when("prompt", () => PromptAsset.Inspection.fields),
        Match.when("command", () => CommandAsset.Inspection.fields),
        Match.orElse(() => SkillAsset.Inspection.fields),
      ),
    ).every((key) => Object.hasOwn(response, key))
  )
    return undefined

  const inspection = Match.value(proposal.assetKind).pipe(
    Match.when("prompt", () => Option.getOrUndefined(decodePromptInspection(response))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandInspection(response))),
    Match.orElse(() => Option.getOrUndefined(decodeInspection(response))),
  )

  if (
    proposal.facts.pinned === true &&
    (!proposal.target ||
      !inspection ||
      requestedScope !== proposal.target.scope ||
      !sameTarget(proposal.target, inspection.target) ||
      !inspection.exists ||
      inspection.revision === null)
  )
    return undefined

  const reviewed = Match.value(proposal).pipe(
    Match.when({ assetKind: "prompt" }, (selected) => {
      const facts = Option.getOrUndefined(decodePromptFacts(response))

      if (!facts) return undefined

      return {
        ...selected,
        facts:
          selected.facts.pinned === true
            ? new SkillProposalContract.PromptFacts({
                relativePath: facts.relativePath,
                exists: facts.exists,
                revision: facts.revision,
                nameConflict: facts.nameConflict,
                pathConflict: facts.pathConflict,
                pinned: true,
              })
            : facts,
      }
    }),
    Match.when({ assetKind: "command" }, (selected) => {
      const facts = Option.getOrUndefined(decodeCommandFacts(response))

      if (!facts) return undefined

      return {
        ...selected,
        facts:
          selected.facts.pinned === true
            ? new SkillProposalContract.CommandFacts({
                relativePath: facts.relativePath,
                exists: facts.exists,
                revision: facts.revision,
                nameConflict: facts.nameConflict,
                pathConflict: facts.pathConflict,
                pinned: true,
              })
            : facts,
      }
    }),
    Match.when({ assetKind: "skill" }, (selected) => {
      const facts = Option.getOrUndefined(decodeFacts(response))

      if (!facts) return undefined

      return {
        ...selected,
        facts:
          selected.facts.pinned === true
            ? new SkillProposalContract.Facts({
                relativePath: facts.relativePath,
                exists: facts.exists,
                revision: facts.revision,
                nameConflict: facts.nameConflict,
                pathConflict: facts.pathConflict,
                pinned: true,
              })
            : facts,
      }
    }),
    Match.exhaustive,
  )

  if (
    !inspection ||
    !reviewed ||
    inspection.target.scope !== requestedScope ||
    reviewed.facts.relativePath !== proposal.candidate.relativePath ||
    reviewed.facts.exists !== (reviewed.facts.revision !== null) ||
    (reviewed.facts.pathConflict && !reviewed.facts.exists)
  )
    return undefined

  return { ...reviewed, target: inspection.target }
}

export function list(messages: readonly SessionMessageInfo[], kind: Ready["assetKind"] = "skill") {
  return messages.flatMap((message) => {
    if (message.type !== "assistant") return []

    return message.content.flatMap((tool) => {
      if (tool.type !== "tool" || !completedProposal(tool)) return []

      if (tool.name !== `propose_${kind}_asset`) return []

      const name = Schema.decodeUnknownOption(Schema.String)(tool.state.input.name)

      return [
        {
          key: candidateKey(message.id, tool.id),
          name: Option.isSome(name) ? name.value : tool.id,
          tool,
          proposal: read(tool),
          // This is a derived identity, not a proposal store. Changed persisted input/facts revoke the old confirmation.
          stamp: JSON.stringify([message.id, tool.id, tool.state.input, tool.state.metadata, tool.state.content]),
        },
      ]
    })
  })
}

export function current(
  proposal: Ready,
  content:
    | SkillAssetContentOutput
    | CommandAssetContentOutput
    | PromptAssetContentOutput
    | AgentAssetContentOutput
    | McpAssetContentOutput
    | PluginAssetContentOutput
    | WorkflowAssetContentOutput,
  catalog:
    | SkillAssetListOutput
    | CommandAssetListOutput
    | PromptAssetListOutput
    | AgentAssetListOutput
    | McpAssetListOutput
    | PluginAssetListOutput
    | WorkflowAssetListOutput,
) {
  const candidate = proposal.candidate

  const info = Match.value(proposal.assetKind).pipe(
    Match.when("workflow", () => Option.getOrUndefined(decodeWorkflowInfo(content))),
    Match.when("plugin", () => Option.getOrUndefined(decodePluginInfo(content))),
    Match.when("mcp", () => Option.getOrUndefined(decodeMCPInfo(content))),
    Match.when("agent", () => Option.getOrUndefined(decodeAgentInfo(content))),
    Match.when("prompt", () => Option.getOrUndefined(decodePromptInfo(content))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandInfo(content))),
    Match.orElse(() => Option.getOrUndefined(decodeInfo(content))),
  )

  const inventory = Match.value(proposal.assetKind).pipe(
    Match.when("workflow", () => Option.getOrUndefined(decodeWorkflowCatalog(catalog))),
    Match.when("plugin", () => Option.getOrUndefined(decodePluginCatalog(catalog))),
    Match.when("mcp", () => Option.getOrUndefined(decodeMCPCatalog(catalog))),
    Match.when("agent", () => Option.getOrUndefined(decodeAgentCatalog(catalog))),
    Match.when("prompt", () => Option.getOrUndefined(decodePromptCatalog(catalog))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandCatalog(catalog))),
    Match.orElse(() => Option.getOrUndefined(decodeCatalog(catalog))),
  )

  if (
    !info ||
    !inventory ||
    info.relativePath !== candidate.relativePath ||
    inventory.invalid.some((entry) => entry.relativePath === candidate.relativePath)
  )
    return { kind: "blocked", issue: "error.current" } as const

  if (
    (proposal.assetKind === "skill" || proposal.assetKind === "command" || proposal.assetKind === "prompt") &&
    (info.kind !== proposal.assetKind ||
      !sameTarget(proposal.target, "target" in info ? info.target : undefined) ||
      !sameTarget(proposal.target, "target" in inventory ? inventory.target : undefined))
  )
    return { kind: "blocked", issue: "error.current" } as const

  if (inventory.assets.some((entry) => entry.name === candidate.name && entry.relativePath !== candidate.relativePath))
    return { kind: "blocked", issue: "error.nameConflict" } as const

  const summary = inventory.assets.find((entry) => entry.relativePath === candidate.relativePath)

  if (
    !summary ||
    summary.revision !== info.revision ||
    summary.name !== info.name ||
    summary.description !== info.description
  )
    return { kind: "blocked", issue: "error.changed" } as const

  return { kind: "ready", current: info } as const
}

/** Catalog identity and full candidate equality are both required after an uncertain write. */
export function readback(
  proposal: Ready,
  content: Parameters<typeof current>[1],
  catalog: Parameters<typeof current>[2],
  skillReplacement?: SkillReplacementExpectation,
) {
  const observed = current(proposal, content, catalog)

  if (observed.kind !== "ready") return undefined

  // current decodes JSON numbers; applied must receive the original wire value.
  if (content.kind === "agent") {
    if (proposal.assetKind !== "agent") return undefined

    return applied(proposal, { asset: content, warnings: [...proposal.facts.warnings] }, skillReplacement)
  }

  return applied(proposal, content, skillReplacement)
}

export function currentInvalid(
  proposal: Ready,
  source: AssetPlacementSourceSnapshot,
  catalog:
    | SkillAssetListOutput
    | CommandAssetListOutput
    | PromptAssetListOutput
    | AgentAssetListOutput
    | McpAssetListOutput
    | PluginAssetListOutput
    | WorkflowAssetListOutput,
) {
  const candidate = proposal.candidate
  const snapshot = Option.getOrUndefined(decodeSourceSnapshot(source))

  const inventory = Match.value(proposal.assetKind).pipe(
    Match.when("workflow", () => Option.getOrUndefined(decodeWorkflowCatalog(catalog))),
    Match.when("plugin", () => Option.getOrUndefined(decodePluginCatalog(catalog))),
    Match.when("mcp", () => Option.getOrUndefined(decodeMCPCatalog(catalog))),
    Match.when("agent", () => Option.getOrUndefined(decodeAgentCatalog(catalog))),
    Match.when("prompt", () => Option.getOrUndefined(decodePromptCatalog(catalog))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandCatalog(catalog))),
    Match.orElse(() => Option.getOrUndefined(decodeCatalog(catalog))),
  )

  if (
    !snapshot ||
    !inventory ||
    snapshot.status !== "invalid" ||
    snapshot.relativePath !== candidate.relativePath ||
    inventory.assets.some((entry) => entry.relativePath === candidate.relativePath)
  )
    return { kind: "blocked", issue: "error.current" } as const

  const invalidEntry = inventory.invalid.find((entry) => entry.relativePath === candidate.relativePath)

  if (!invalidEntry) return { kind: "blocked", issue: "error.changed" } as const

  if (
    (proposal.assetKind === "skill" || proposal.assetKind === "command" || proposal.assetKind === "prompt") &&
    (!sameTarget(proposal.target, snapshot.target) ||
      !sameTarget(proposal.target, "target" in inventory ? inventory.target : undefined))
  )
    return { kind: "blocked", issue: "error.current" } as const

  if (inventory.assets.some((entry) => entry.name === candidate.name && entry.relativePath !== candidate.relativePath))
    return { kind: "blocked", issue: "error.nameConflict" } as const

  return {
    kind: "ready",
    current: {
      relativePath: snapshot.relativePath,
      revision: snapshot.revision,
      content: snapshot.content,
      errorTag: snapshot.errorTag ?? invalidEntry.errorTag,
    },
  } as const
}

export type SkillReplacementExpectation =
  | { readonly kind: "valid"; readonly triggers: readonly string[]; readonly tags: readonly string[] }
  | { readonly kind: "invalid" }

export function applied(
  proposal: Ready,
  response:
    | SkillAssetApplyOutput
    | CommandAssetApplyOutput
    | PromptAssetApplyOutput
    | AgentAssetApplyOutput
    | McpAssetApplyOutput
    | PluginAssetApplyOutput
    | WorkflowAssetApplyOutput,
  skillReplacement?: SkillReplacementExpectation,
) {
  if (proposal.assetKind === "agent") {
    const candidate = proposal.candidate
    const result = Option.getOrUndefined(decodeAgentResult(response))

    if (
      !result ||
      result.asset.relativePath !== candidate.relativePath ||
      result.asset.name !== candidate.name ||
      result.asset.description !== candidate.description ||
      result.asset.config !== candidate.config ||
      result.asset.source !== candidate.source ||
      result.asset.handoffs.length !== 0
    )
      return undefined

    const optional: Types.Mutable<Pick<AgentAsset.Info, "card">> = {}

    if (Object.hasOwn(result.asset, "card")) optional.card = result.asset.card

    return {
      kind: result.asset.kind,
      name: result.asset.name,
      description: result.asset.description,
      relativePath: result.asset.relativePath,
      revision: result.asset.revision,
      config: result.asset.config,
      source: result.asset.source,
      handoffs: result.asset.handoffs,
      ...optional,
      warnings: result.warnings,
    }
  }

  const info = Match.value(proposal.assetKind).pipe(
    Match.when("workflow", () => Option.getOrUndefined(decodeWorkflowInfo(response))),
    Match.when("plugin", () => Option.getOrUndefined(decodePluginInfo(response))),
    Match.when("mcp", () => Option.getOrUndefined(decodeMCPInfo(response))),
    Match.when("prompt", () => Option.getOrUndefined(decodePromptInfo(response))),
    Match.when("command", () => Option.getOrUndefined(decodeCommandInfo(response))),
    Match.orElse(() => Option.getOrUndefined(decodeInfo(response))),
  )

  if (
    !info ||
    info.relativePath !== proposal.candidate.relativePath ||
    info.name !== proposal.candidate.name ||
    info.description !== proposal.candidate.description
  )
    return undefined

  if (proposal.assetKind === "workflow") {
    if (info.kind !== "workflow" || info.content !== proposal.candidate.content) return undefined

    return info
  }

  if (proposal.assetKind === "plugin") {
    if (info.kind !== "plugin" || info.content !== proposal.candidate.content) return undefined

    return info
  }

  if (proposal.assetKind === "mcp") {
    const candidate = proposal.candidate

    if (
      info.kind !== "mcp" ||
      info.command !== candidate.command ||
      info.args.length !== candidate.args.length ||
      info.args.some((value, index) => value !== candidate.args[index]) ||
      Object.keys(info.env).length !== Object.keys(candidate.env).length ||
      Object.entries(candidate.env).some(([key, value]) => !Object.hasOwn(info.env, key) || info.env[key] !== value) ||
      info.configJson !== candidate.configJson
    )
      return undefined

    return info
  }

  if (proposal.assetKind === "prompt") {
    if (
      info.kind !== "prompt" ||
      !sameTarget(proposal.target, info.target) ||
      info.template !== proposal.candidate.template
    )
      return undefined

    return info
  }

  if (proposal.assetKind === "command") {
    const candidate = proposal.candidate

    if (
      info.kind !== "command" ||
      !sameTarget(proposal.target, info.target) ||
      info.invocation !== candidate.invocation ||
      info.args !== candidate.args ||
      info.source !== candidate.source
    )
      return undefined

    return info
  }

  if (
    info.kind !== "skill" ||
    !sameTarget(proposal.target, info.target) ||
    info.content !== proposal.candidate.content ||
    info.slash
  )
    return undefined

  if (!skillReplacement) {
    if (info.triggers.length !== 0 || info.tags.length !== 0) return undefined

    return info
  }

  if (
    skillReplacement.kind === "valid" &&
    (info.triggers.length !== skillReplacement.triggers.length ||
      info.triggers.some((value, index) => value !== skillReplacement.triggers[index]) ||
      info.tags.length !== skillReplacement.tags.length ||
      info.tags.some((value, index) => value !== skillReplacement.tags[index]))
  )
    return undefined

  return info
}

function sameTarget(expected: AssetPlacement.Target | undefined, actual: AssetPlacement.Target | undefined) {
  if (!expected || !actual) return expected === actual

  return expected.scope === actual.scope && expected.root === actual.root
}

export function native(
  asset: Pick<SkillAssetApplyOutput, "relativePath" | "name" | "description" | "content" | "target">,
  location: LocationRef,
  skills: readonly SkillInfo[],
) {
  // Explicit targets were checked at readback; only legacy replies derive their owner from the Session Location.
  // ConfigSkillPlugin.refresh and SkillFile.id decide the native winner and ID.
  const path =
    (asset.target?.root ?? location.directory.replace(/[\\/]+$/, "") + "/.omnixa/skills")
      .replaceAll("\\", "/")
      .replace(/\/+$/, "") +
    "/" +
    asset.relativePath

  return skills.find(
    (skill) =>
      skill.path.replaceAll("\\", "/") === path &&
      skill.name === asset.name &&
      (skill.description ?? "") === asset.description &&
      skill.content === asset.content,
  )
}

export function nativeCommand(
  asset: Pick<CommandAssetApplyOutput, "relativePath" | "description">,
  commands: readonly CommandInfo[],
) {
  // ConfigCommandPlugin.decode owns the filename lookup. Public Command.Info carries no path/body provenance.
  const name = asset.relativePath.replace(/\.md$/, "")

  return commands.find((command) => command.name === name && (command.description ?? "") === asset.description)
}

export * as SkillProposal from "./proposal"
