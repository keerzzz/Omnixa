export * as ProposePromptAssetTool from "./propose-prompt-asset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Effect, Schema } from "effect"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import path from "node:path"
import { Flag } from "../flag/flag.js"
import { PromptAssetPath } from "../prompt-asset/path.js"
import { PromptAssetService } from "../prompt-asset-service.js"
import { normalizeProposalPath, withProposalSource, type ProposalSource } from "./proposal-utils.js"

const name = "propose_prompt_asset"

const description = `Propose a prompt asset to be saved as a reusable template.

Call this tool after discussing the prompt requirements with the user. It validates the
candidate, checks for conflicts in the selected scope, and returns the target and proposal
facts. The user can then review and apply the asset in the Chat right panel.

Usage:
- \`name\`: Short descriptive name (1-80 chars)
- \`description\`: What this prompt does (max 300 chars)
- \`template\`: The full prompt template content (1-100000 bytes)
- \`scope\`, \`relativePath\`, \`baseRevision\`: Optional fields for editing or repairing an existing prompt asset in place`

export const Input = Schema.Struct({
  name: PromptAsset.Name,
  description: PromptAsset.Description,
  template: PromptAsset.Template,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
})

const Output = PromptAsset.Inspection

export function propose(input: typeof Input.Type, service: PromptAssetService.Interface, source?: ProposalSource) {
  return Effect.gen(function* () {
    const explicitPath = normalizeProposalPath(input.relativePath, ".md", input.baseRevision !== undefined)
    if (input.baseRevision !== undefined && explicitPath === undefined)
      return yield* new PromptAssetService.InvalidCandidateError({
        reason: "baseRevision requires an explicit relativePath",
      })
    const candidate = yield* Effect.try({
      try: () =>
        PromptAsset.Candidate.make({
          name: input.name,
          description: input.description,
          template: input.template,
          relativePath: explicitPath
            ? PromptAssetPath.validateRelativePath(explicitPath)
            : path.basename(PromptAssetPath.nameToRelativePath(input.name)),
        }),
      catch: (error) =>
        new PromptAssetService.InvalidCandidateError({
          reason: error instanceof Error ? error.message : String(error),
        }),
    })
    const scope = input.scope ?? "project"
    const output = yield* service.inspect({ candidate, scope })
    if (input.baseRevision !== undefined) {
      if (!output.exists)
        return yield* new PromptAssetService.InvalidCandidateError({
          reason: `Target prompt asset "${output.relativePath}" does not exist in ${scope} scope`,
        })
      if (output.revision !== input.baseRevision)
        return yield* new PromptAssetService.InvalidCandidateError({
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
          ? `Name conflicts with an existing asset. Choose a different name.`
          : output.pathConflict
            ? `Path conflict. Choose a different name.`
            : output.exists
              ? `Asset exists at "${output.relativePath}". Ask user to review before overwriting.`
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
  id: "omnixa.tool.propose_prompt_asset",
  effect: Effect.fn("ProposePromptAssetTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return

    const service = yield* PromptAssetService.Service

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
