export * as ProposeCustomProfileTool from "./propose-custom-profile.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Option, Schema } from "effect"
import { Agent } from "@omnixa/schema/agent"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { McpScope } from "@omnixa/schema/mcp-scope"
import type { Session } from "@omnixa/schema/session"
import type { SessionMessage } from "@omnixa/schema/session-message"
import { AgentAsset } from "../agent-asset.js"
import { CommandAsset } from "../command-asset.js"
import { MCPAsset } from "../mcp-asset.js"
import { PluginAsset } from "../plugin-asset.js"
import { PromptAsset } from "../prompt-asset.js"
import { SkillAsset } from "../skill-asset.js"
import { WorkflowAsset } from "../workflow-asset.js"
import { AgentAssetService } from "../agent-asset-service.js"
import { CommandAssetService } from "../command-asset-service.js"
import { MCPAssetService } from "../mcp-asset-service.js"
import { PromptAssetService } from "../prompt-asset-service.js"
import { SkillAssetService } from "../skill-asset-service.js"
import { CustomProfileService } from "../custom-profile-service.js"
import { CompositionResolver } from "../composition-resolver.js"
import { SessionStore } from "../session/store.js"
import { Flag } from "../flag/flag.js"
import { normalizeProposalPath } from "./proposal-utils.js"

export const name = "propose_custom_profile"
export const Input = CustomProfileProposal.Input
export const Output = CustomProfileProposal.Output
const recorded = Schema.Struct({
  relativePath: Schema.String,
  candidate: Schema.optional(Schema.Unknown),
  target: Schema.optional(AssetPlacement.Target),
})
interface DependencyReadback {
  readonly asset: { readonly name: string; readonly relativePath: string; readonly revision: string }
  readonly raw: AssetPlacement.SourceSnapshot
  readonly target: AssetPlacement.Target | undefined
  readonly expected: string
}

export function preview(input: typeof Input.Type, sessionID: Session.ID) {
  return Effect.gen(function* () {
    const sessions = yield* SessionStore.Service
    const prompts = yield* PromptAsset.Service
    const skills = yield* SkillAsset.Service
    const commands = yield* CommandAsset.Service
    const agents = yield* AgentAsset.Service
    const mcps = yield* MCPAsset.Service
    const plugins = yield* PluginAsset.Service
    const workflows = yield* WorkflowAsset.Service
    const profiles = yield* CustomProfileService.Service
    const resolver = yield* CompositionResolver.Service

    const results = yield* Effect.forEach(input.dependencies, (dependency) =>
      Effect.gen(function* () {
        const source = yield* sessions.message(dependency.source.messageID)
        const part =
          source?.message.type === "assistant"
            ? source.message.content.find((part) => part.type === "tool" && part.id === dependency.source.id)
            : undefined
        if (source?.sessionID !== sessionID || part?.type !== "tool" || part.state.status !== "completed")
          return { dependency, reason: "proposal_unavailable" as const }
        if (part.name !== `propose_${dependency.kind}_asset`)
          return { dependency, reason: "proposal_mismatch" as const }
        const metadata = Schema.decodeUnknownOption(recorded)(part.state.metadata)
        if (Option.isNone(metadata)) return { dependency, reason: "proposal_mismatch" as const }
        const expected = Schema.decodeUnknownOption(CustomProfileProposal.Dependency)({
          ...dependency,
          ...("scope" in dependency ? { scope: part.state.input.scope ?? "project" } : {}),
          candidate: metadata.value.candidate ?? {
            ...part.state.input,
            relativePath: metadata.value.relativePath,
            ...(dependency.kind === "skill" ? { triggers: [], tags: [] } : {}),
          },
        })
        if (
          Option.isNone(expected) ||
          JSON.stringify(Schema.encodeSync(CustomProfileProposal.Dependency)(expected.value)) !==
            JSON.stringify(Schema.encodeSync(CustomProfileProposal.Dependency)(dependency))
        )
          return { dependency, reason: "proposal_mismatch" as const }
        const readback = yield* Effect.gen<Effect.Effect<unknown, unknown>, DependencyReadback>(function* () {
          if (dependency.kind === "prompt") {
            const owner = yield* prompts.select(dependency.scope)
            yield* owner.reload()
            const asset = yield* owner.getByPath(dependency.candidate.relativePath)
            const raw = yield* owner.readSource(asset.relativePath)
            return { asset, raw, target: owner.target, expected: PromptAssetService.render(dependency.candidate) }
          }
          if (dependency.kind === "skill") {
            const owner = yield* skills.select(dependency.scope)
            yield* owner.reload()
            const asset = yield* owner.getByPath(dependency.candidate.relativePath)
            const raw = yield* owner.readSource(asset.relativePath)
            return {
              asset,
              raw,
              target: owner.target,
              expected: SkillAssetService.render(dependency.candidate, raw.content).content,
            }
          }
          if (dependency.kind === "command") {
            const owner = yield* commands.select(dependency.scope)
            yield* owner.reload()
            const asset = yield* owner.getByPath(dependency.candidate.relativePath)
            const raw = yield* owner.readSource(asset.relativePath)
            return { asset, raw, target: owner.target, expected: CommandAssetService.render(dependency.candidate) }
          }
          if (dependency.kind === "agent") {
            yield* agents.reload()
            const asset = yield* agents.getByPath(dependency.candidate.relativePath)
            return {
              asset,
              raw: yield* agents.readSource(asset.relativePath),
              target: undefined,
              expected: AgentAssetService.render(dependency.candidate),
            }
          }
          if (dependency.kind === "mcp") {
            yield* mcps.reload()
            const asset = yield* mcps.getByPath(dependency.candidate.relativePath)
            return {
              asset,
              raw: yield* mcps.readSource(asset.relativePath),
              target: undefined,
              expected: MCPAssetService.render(dependency.candidate),
            }
          }
          if (dependency.kind === "workflow") {
            yield* workflows.reload()
            const asset = yield* workflows.getByPath(dependency.candidate.relativePath ?? "")
            return {
              asset,
              raw: yield* workflows.readSource(asset.relativePath),
              target: undefined,
              expected: dependency.candidate.content,
            }
          }
          yield* plugins.reload()
          const asset = yield* plugins.getByPath(dependency.candidate.relativePath ?? "")
          return {
            asset,
            raw: yield* plugins.readSource(asset.relativePath),
            target: undefined,
            expected: dependency.candidate.content,
          }
        }).pipe(Effect.option)
        if (Option.isNone(readback)) return { dependency, reason: "not_saved" as const }
        const value = readback.value
        if (
          value.raw.status !== "valid" ||
          value.raw.content !== value.expected ||
          value.raw.revision !== value.asset.revision ||
          (metadata.value.target !== undefined &&
            (metadata.value.target.root !== value.target?.root || metadata.value.target.scope !== value.target?.scope))
        )
          return { dependency, reason: "readback_mismatch" as const }
        return { dependency, asset: value.asset, target: value.target }
      }),
    )
    const pendingDependencies = results.flatMap((result) =>
      result.reason === undefined ? [] : [new CustomProfileProposal.PendingDependency(result)],
    )
    if (pendingDependencies.length > 0) {
      const output = new CustomProfileProposal.Pending({
        ...input,
        status: "pending",
        pendingDependencies,
        diagnostics: [],
      })
      return output
    }
    const draft = yield* Effect.try({
      try: () =>
        results.reduce((draft, result) => {
          if (result.asset === undefined) return draft
          const dependency = result.dependency
          const ref = {
            kind: dependency.kind,
            relativePath: result.asset.relativePath,
            revision: Composition.Revision.make(result.asset.revision),
          }
          if (dependency.kind === "agent") {
            if (dependency.root)
              return new CustomProfileProposal.Draft({
                ...draft,
                root: new Composition.AssetRoot({
                  ...ref,
                  kind: "agent",
                  source: "asset",
                  id: Agent.ID.make(result.asset.name),
                }),
              })
            return new CustomProfileProposal.Draft({
              ...draft,
              agents: [
                ...draft.agents.filter((asset) => asset.relativePath !== ref.relativePath),
                new Composition.AgentRef({ ...ref, kind: "agent" }),
              ],
            })
          }
          if (dependency.kind === "workflow")
            return new CustomProfileProposal.Draft({
              ...draft,
              workflow: new Composition.WorkflowRef({ ...ref, kind: "workflow" }),
            })
          if (dependency.kind === "plugin") return draft
          if (dependency.kind === "mcp") {
            if (dependency.binding === undefined) return draft
            const binding = McpScope.decodeBinding({
              ...dependency.binding,
              ref: { relativePath: ref.relativePath, revision: ref.revision },
            })
            return new CustomProfileProposal.Draft({
              ...draft,
              mcpBindings: [...draft.mcpBindings.filter((entry) => entry.serverName !== binding.serverName), binding],
            })
          }
          const consumer = dependency.consumer ?? "orchestrator"
          const binding = draft.bindings[consumer] ?? new Composition.Binding({ prompts: [], skills: [], commands: [] })
          const target = result.target
          const field = dependency.kind === "prompt" ? "prompts" : dependency.kind === "skill" ? "skills" : "commands"
          const keep = (asset: Composition.PromptRef | Composition.SkillRef | Composition.CommandRef) =>
            asset.relativePath !== ref.relativePath || asset.target?.root !== target?.root
          const next =
            dependency.kind === "prompt"
              ? new Composition.PromptRef({ ...ref, kind: "prompt", target })
              : dependency.kind === "skill"
                ? new Composition.SkillRef({ ...ref, kind: "skill", target })
                : new Composition.CommandRef({ ...ref, kind: "command", target })
          return new CustomProfileProposal.Draft({
            ...draft,
            bindings: {
              ...draft.bindings,
              [consumer]: new Composition.Binding({ ...binding, [field]: [...binding[field].filter(keep), next] }),
            },
          })
        }, input.draft),
      catch: (error) => new ToolFailure({ message: `Profile dependency binding is invalid: ${String(error)}` }),
    })
    const capture = yield* resolver.resolve(new Composition.TemporaryInput({ ...draft, source: "temporary" }))
    if (!capture.valid || capture.input.source !== "temporary")
      return yield* new ToolFailure({ message: "Composition draft is invalid", error: capture.diagnostics })
    const profile = yield* Effect.try({
      try: () =>
        CustomProfile.decodeProfile({
          ...draft,
          root: capture.input.source === "temporary" ? capture.input.root : draft.root,
          kind: "custom-profile",
          name: input.name,
          description: input.description,
        }),
      catch: (error) => new ToolFailure({ message: `Canonical Profile validation failed: ${String(error)}` }),
    })
    const normalizedPath = normalizeProposalPath(input.relativePath, ".yaml", false) ?? input.relativePath
    const candidate = new CustomProfile.Candidate({
      name: input.name,
      description: input.description,
      relativePath: normalizedPath,
      profile,
    })
    const proposed = yield* profiles.propose(candidate)
    const canonical = new CustomProfile.Candidate({ ...candidate, relativePath: proposed.relativePath })
    const plan = yield* resolver.previewProfile(canonical)
    const output = new CustomProfileProposal.Ready({
      ...input,
      draft: new CustomProfileProposal.Draft({ ...draft, root: profile.root }),
      status: "ready",
      pendingDependencies: [],
      diagnostics: plan.diagnostics,
      candidate: canonical,
      plan,
      proposed,
    })
    return output
  }).pipe(
    Effect.mapError((error) =>
      error instanceof ToolFailure
        ? error
        : new ToolFailure({
            message: `Profile proposal failed: ${error instanceof Error ? error.message : String(error)}`,
          }),
    ),
  )
}

export const resolveSaved = Effect.fn("ProposeCustomProfileTool.resolveSaved")(function* (input: {
  readonly sessionID: Session.ID
  readonly messageID: SessionMessage.ID
  readonly id: string
}) {
  const sessions = yield* SessionStore.Service
  const source = yield* sessions.message(input.messageID)
  const matches =
    source?.message.type === "assistant" && source.message.executionMeta === undefined
      ? source.message.content.filter((part) => part.type === "tool" && part.id === input.id)
      : []
  const part = matches.length === 1 ? matches[0] : undefined
  if (
    source?.sessionID !== input.sessionID ||
    part?.type !== "tool" ||
    part.name !== name ||
    part.state.status !== "completed"
  )
    return yield* new ToolFailure({ message: "The exact completed Profile proposal is unavailable in this Session" })
  const proposal = yield* Schema.decodeUnknownEffect(Input)(part.state.input).pipe(
    Effect.mapError(() => new ToolFailure({ message: "The saved Profile proposal input is invalid" })),
  )
  return yield* preview(proposal, input.sessionID)
})

export const Plugin = {
  id: "omnixa.tool.propose_custom_profile",
  effect: Effect.fn("ProposeCustomProfileTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return
    const sessions = yield* SessionStore.Service
    const prompts = yield* PromptAsset.Service
    const skills = yield* SkillAsset.Service
    const commands = yield* CommandAsset.Service
    const agents = yield* AgentAsset.Service
    const mcps = yield* MCPAsset.Service
    const plugins = yield* PluginAsset.Service
    const workflows = yield* WorkflowAsset.Service
    const profiles = yield* CustomProfileService.Service
    const resolver = yield* CompositionResolver.Service
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          description:
            "Preview a reusable Custom Profile from a goal, expected inputs, deliverables, acceptance criteria, and a composition draft. Unsaved dependencies must reference exact completed proposal tools in this Session using the messageID and id returned by each propose_*_asset tool. Pending output is not adoptable. Only after exact saved readback does this tool capture the builtin root revision and return a canonical Profile candidate for apply_asset.",
          options: { codemode: false },
          input: Input,
          output: Output,
          execute: (input, context) =>
            preview(input, context.sessionID).pipe(
              Effect.provideService(SessionStore.Service, sessions),
              Effect.provideService(PromptAsset.Service, prompts),
              Effect.provideService(SkillAsset.Service, skills),
              Effect.provideService(CommandAsset.Service, commands),
              Effect.provideService(AgentAsset.Service, agents),
              Effect.provideService(MCPAsset.Service, mcps),
              Effect.provideService(PluginAsset.Service, plugins),
              Effect.provideService(WorkflowAsset.Service, workflows),
              Effect.provideService(CustomProfileService.Service, profiles),
              Effect.provideService(CompositionResolver.Service, resolver),
              Effect.map((output) => ({
                output,
                metadata: Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
                  Schema.encodeSync(CustomProfileProposal.Json)(output),
                ),
                content:
                  output.status === "pending"
                    ? `${output.pendingDependencies.length} dependencies still need exact approved save/readback. This draft cannot be adopted.`
                    : output.plan.valid
                      ? `Canonical Profile is ready for approved save at ${output.candidate.relativePath}.`
                      : "Canonical Profile is complete; resolve the reported runtime diagnostics before adoption.",
              })),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
