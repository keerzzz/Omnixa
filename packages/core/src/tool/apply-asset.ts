export * as ApplyAssetTool from "./apply-asset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Schema } from "effect"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CommandAsset } from "@omnixa/schema/command-asset"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { PluginAsset } from "@omnixa/schema/plugin-asset"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { AbsolutePath, optional } from "@omnixa/schema/schema"
import { FSUtil } from "@omnixa/util/fs-util"
import { AgentAssetService } from "../agent-asset-service.js"
import { CommandAssetService } from "../command-asset-service.js"
import { CustomProfileService } from "../custom-profile-service.js"
import { MCPAssetService } from "../mcp-asset-service.js"
import { PluginAssetService } from "../plugin-asset-service.js"
import { PromptAssetService } from "../prompt-asset-service.js"
import { SkillAssetService } from "../skill-asset-service.js"
import { WorkflowAssetService } from "../workflow-asset-service.js"
import { AgentAssetPath } from "../agent-asset/path.js"
import { CommandAssetPath } from "../command-asset/path.js"
import { CustomProfilePath } from "../custom-profile/path.js"
import { MCPAssetPath } from "../mcp-asset/path.js"
import { PluginAssetPath } from "../plugin-asset/path.js"
import { PromptAssetPath } from "../prompt-asset/path.js"
import { SkillAssetPath } from "../skill-asset/path.js"
import { WorkflowAssetPath } from "../workflow-asset/path.js"
import { FileAccess } from "../file-access.js"
import { Flag } from "../flag/flag.js"
import { LocationMutation } from "../location-mutation.js"
import { Permission } from "../permission.js"
import { fileDiff } from "./plugin/file-diff.js"

export const name = "apply_asset"
const common = {
  baseRevision: Schema.NullOr(Composition.Revision),
  overwrite: Schema.Boolean,
  scope: AssetPlacement.Scope.pipe(optional),
  target: AssetPlacement.Target.pipe(optional),
}
export const Input = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("prompt"), candidate: PromptAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("skill"), candidate: SkillAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("command"), candidate: CommandAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("agent"), candidate: AgentAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("mcp"), candidate: MCPAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("plugin"), candidate: PluginAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("workflow"), candidate: WorkflowAsset.Candidate, ...common }),
  Schema.Struct({ kind: Schema.Literal("custom-profile"), candidate: CustomProfile.Candidate, ...common }),
]).pipe(Schema.toTaggedUnion("kind"))
export const Output = Schema.Struct({
  kind: Schema.String,
  relativePath: Schema.String,
  revision: Schema.String,
  target: AssetPlacement.Target.pipe(optional),
  warnings: Schema.Array(AgentAsset.Warning),
})

interface PreparedSave {
  readonly placement: AssetPlacement.Target | undefined
  readonly resolve: () => Effect.Effect<LocationMutation.Target, unknown>
  readonly render: (previous?: string) => string
  readonly apply: () => Effect.Effect<
    {
      readonly asset: { readonly relativePath: string; readonly revision: string }
      readonly warnings: ReadonlyArray<AgentAsset.Warning>
    },
    unknown
  >
}

export const Plugin = {
  id: "omnixa.tool.apply_asset",
  effect: Effect.fn("ApplyAssetTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return
    const prompts = yield* PromptAssetService.Service
    const skills = yield* SkillAssetService.Service
    const commands = yield* CommandAssetService.Service
    const agents = yield* AgentAssetService.Service
    const mcps = yield* MCPAssetService.Service
    const plugins = yield* PluginAssetService.Service
    const workflows = yield* WorkflowAssetService.Service
    const profiles = yield* CustomProfileService.Service
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service
    const access = yield* FileAccess.Service
    const permission = yield* Permission.Service
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          description:
            "Save a reviewed reusable asset through its canonical owner. Scoped prompt/skill/command saves accept global/project/location; all other kinds require location. The actual file diff is approved with edit permission before CAS save and exact registry readback.",
          options: { codemode: false, permission: "edit" },
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const scoped = input.kind === "prompt" || input.kind === "skill" || input.kind === "command"
              if (!scoped && ((input.scope !== undefined && input.scope !== "location") || input.target !== undefined))
                return yield* new ToolFailure({ message: `${input.kind} assets support location scope only` })
              const prepared = yield* Effect.gen<Effect.Effect<unknown, unknown>, PreparedSave>(function* () {
                const base = { baseRevision: input.baseRevision, overwrite: input.overwrite }
                if (input.kind === "prompt") {
                  const inspection = yield* prompts.inspect({
                    candidate: input.candidate,
                    scope: input.scope ?? input.target?.scope ?? "project",
                  })
                  const resolve = () =>
                    PromptAssetPath.resolveSelectedTarget(inspection.relativePath, inspection.target, mutation, fs)
                  return {
                    placement: inspection.target,
                    resolve,
                    render: () => PromptAssetService.render(input.candidate),
                    apply: () =>
                      prompts
                        .apply({ ...base, candidate: input.candidate, target: inspection.target })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                if (input.kind === "skill") {
                  const inspection = yield* skills.inspect({
                    candidate: input.candidate,
                    scope: input.scope ?? input.target?.scope ?? "project",
                  })
                  const resolve = () =>
                    SkillAssetPath.resolveSelectedTarget(inspection.relativePath, inspection.target, mutation, fs)
                  return {
                    placement: inspection.target,
                    resolve,
                    render: (previous?: string) => SkillAssetService.render(input.candidate, previous).content,
                    apply: () =>
                      skills
                        .apply({ ...base, candidate: input.candidate, target: inspection.target })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                if (input.kind === "command") {
                  const inspection = yield* commands.inspect({
                    candidate: input.candidate,
                    scope: input.scope ?? input.target?.scope ?? "project",
                  })
                  const resolve = () =>
                    CommandAssetPath.resolveSelectedTarget(inspection.relativePath, inspection.target, mutation, fs)
                  return {
                    placement: inspection.target,
                    resolve,
                    render: () => CommandAssetService.render(input.candidate),
                    apply: () =>
                      commands
                        .apply({ ...base, candidate: input.candidate, target: inspection.target })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                if (input.kind === "agent") {
                  const inspection = yield* agents.propose(input.candidate)
                  return {
                    placement: undefined,
                    resolve: () => AgentAssetPath.resolveSafeTarget(inspection.relativePath, mutation, fs),
                    render: () => AgentAssetService.render(input.candidate),
                    apply: () => agents.apply({ ...base, candidate: input.candidate }),
                  }
                }
                if (input.kind === "mcp") {
                  const inspection = yield* mcps.propose(input.candidate)
                  return {
                    placement: undefined,
                    resolve: () => MCPAssetPath.resolveSafeTarget(inspection.relativePath, mutation, fs),
                    render: () => MCPAssetService.render(input.candidate),
                    apply: () =>
                      mcps
                        .apply({ ...base, candidate: input.candidate })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                if (input.kind === "plugin") {
                  const inspection = yield* plugins.propose(input.candidate)
                  return {
                    placement: undefined,
                    resolve: () => PluginAssetPath.resolveSafeTarget(inspection.relativePath, mutation, fs),
                    render: () => input.candidate.content,
                    apply: () =>
                      plugins
                        .apply({ ...base, candidate: input.candidate })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                if (input.kind === "workflow") {
                  const inspection = yield* workflows.propose(input.candidate)
                  return {
                    placement: undefined,
                    resolve: () => WorkflowAssetPath.resolveSafeTarget(inspection.relativePath, mutation, fs),
                    render: () => input.candidate.content,
                    apply: () =>
                      workflows
                        .apply({ ...base, candidate: input.candidate })
                        .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                  }
                }
                const inspection = yield* profiles.propose(input.candidate)
                return {
                  placement: undefined,
                  resolve: () => CustomProfilePath.resolveSafeTarget(inspection.relativePath, mutation),
                  render: () => CustomProfileService.render(input.candidate),
                  apply: () =>
                    profiles
                      .apply({ ...base, candidate: input.candidate })
                      .pipe(Effect.map((asset) => ({ asset, warnings: [] }))),
                }
              })
              if (
                input.target !== undefined &&
                (prepared.placement?.scope !== input.target.scope || prepared.placement.root !== input.target.root)
              )
                return yield* new ToolFailure({
                  message: "Reviewed asset owner changed; inspect and approve the new target",
                })
              const target = yield* prepared.resolve()
              yield* access.authorizeExternal(
                [
                  {
                    ...target,
                    externalDirectory: target.externalDirectory
                      ? {
                          ...target.externalDirectory,
                          directory: AbsolutePath.make(target.externalDirectory.directory),
                        }
                      : undefined,
                  },
                ],
                context,
              )
              const previous = yield* fs
                .readFileString(target.absolute)
                .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
              yield* permission.assert({
                action: "edit",
                resources: [target.resource],
                save: [target.resource],
                metadata: {
                  kind: input.kind,
                  files: [
                    fileDiff(
                      target.resource,
                      previous ?? "",
                      prepared.render(previous),
                      previous === undefined ? "added" : "modified",
                    ),
                  ],
                },
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: "tool", messageID: context.messageID, id: context.id },
              })
              const confirmed = yield* prepared.resolve()
              if (
                confirmed.absolute !== target.absolute ||
                confirmed.resource !== target.resource ||
                confirmed.externalDirectory?.directory !== target.externalDirectory?.directory ||
                confirmed.externalDirectory?.resource !== target.externalDirectory?.resource ||
                confirmed.externalDirectory?.save !== target.externalDirectory?.save
              )
                return yield* new ToolFailure({
                  message: "Asset file target changed during approval; inspect and approve it again",
                })
              const result = yield* prepared.apply()
              const output = {
                kind: input.kind,
                relativePath: result.asset.relativePath,
                revision: result.asset.revision,
                target: prepared.placement,
                warnings: result.warnings.map((warning) => new AgentAsset.Warning(warning)),
              }
              return {
                output,
                metadata: Schema.encodeSync(Output)(output),
                content: `Saved ${input.kind} ${output.relativePath} at revision ${output.revision}.`,
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure
                  ? error
                  : new ToolFailure({
                      message: `Asset save failed: ${error instanceof Error ? error.message : String(error)}`,
                    }),
              ),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
