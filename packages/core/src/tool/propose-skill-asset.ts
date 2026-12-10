export * as ProposeSkillAssetTool from "./propose-skill-asset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Effect, Schema } from "effect"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import path from "node:path"
import { Flag } from "../flag/flag.js"
import { SkillAssetService } from "../skill-asset-service.js"
import { SkillAssetPath } from "../skill-asset/path.js"
import { normalizeProposalPath, withProposalSource, type ProposalSource } from "./proposal-utils.js"

const name = "propose_skill_asset"

const description = `Propose a skill asset to be saved as a reusable skill.

Call this tool after discussing the skill requirements with the user. It validates the
candidate name and content, checks for conflicts in the selected scope, and returns
the target and proposal facts. The user can then review and apply the asset in the
Chat right panel.

Usage:
- name: Short descriptive name (1-80 chars)
- description: What this skill does (max 300 chars)
- slash: Enable as slash command (boolean)
- content: The full skill content (the instructions/code that defines the skill)
- scope, relativePath, baseRevision: Optional fields for editing or repairing an existing skill asset in place`

export const Input = Schema.Struct({
  name: SkillAsset.Name,
  description: SkillAsset.Description,
  slash: Schema.Boolean,
  content: Schema.String,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
})

const Output = SkillAsset.Inspection

export function propose(input: typeof Input.Type, service: SkillAssetService.Interface, source?: ProposalSource) {
  return Effect.gen(function* () {
    const explicitPath = normalizeProposalPath(input.relativePath, ".md", input.baseRevision !== undefined)
    if (input.baseRevision !== undefined && explicitPath === undefined)
      return yield* new SkillAssetService.InvalidCandidateError({
        reason: "baseRevision requires an explicit relativePath",
      })
    const candidate = yield* Effect.try({
      try: () =>
        SkillAsset.Candidate.make({
          name: input.name,
          description: input.description,
          slash: input.slash,
          content: input.content,
          triggers: [],
          tags: [],
          relativePath: explicitPath
            ? SkillAssetPath.validateRelativePath(explicitPath)
            : path.basename(SkillAssetPath.nameToRelativePath(input.name)),
        }),
      catch: (error) =>
        new SkillAssetService.InvalidCandidateError({
          reason: error instanceof Error ? error.message : String(error),
        }),
    })
    const scope = input.scope ?? "project"
    const output = yield* service.inspect({ candidate, scope })
    if (input.baseRevision !== undefined) {
      if (!output.exists)
        return yield* new SkillAssetService.InvalidCandidateError({
          reason: `Target skill asset "${output.relativePath}" does not exist in ${scope} scope`,
        })
      if (output.revision !== input.baseRevision)
        return yield* new SkillAssetService.InvalidCandidateError({
          reason: `Base revision mismatch for "${output.relativePath}": expected ${input.baseRevision}, found ${output.revision}`,
        })
    }
    const pinned = output.exists && (explicitPath !== undefined || input.baseRevision !== undefined)
    const encoded = yield* Schema.encodeEffect(Output)(output)
    return {
      output,
      // Encode the nested Target instance for durable JSON metadata.
      metadata: pinned ? { ...encoded, pinned: true } : encoded,
      content: withProposalSource(
        output.nameConflict
          ? `Name conflicts with an existing skill. Choose a different name.`
          : output.pathConflict
            ? `Path conflict. Choose a different name.`
            : output.exists
              ? `Skill exists at "${output.relativePath}". Ask user to review before overwriting.`
              : `Candidate is valid at "${output.relativePath}". Ask user to apply.`,
        source,
      ),
    }
  }).pipe(
    Effect.mapError(
      (err) => new ToolFailure({ message: `Proposal failed: ${err instanceof Error ? err.message : String(err)}` }),
    ),
  )
}

export const Plugin = {
  id: "omnixa.tool.propose_skill_asset",
  effect: Effect.fn("ProposeSkillAssetTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return

    const service = yield* SkillAssetService.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) => propose(input, service, context),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
