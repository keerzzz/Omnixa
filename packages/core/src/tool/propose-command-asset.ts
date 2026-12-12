export * as ProposeCommandAssetTool from "./propose-command-asset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Effect, Schema } from "effect"
import { CommandAsset } from "@omnixa/schema/command-asset"
import path from "node:path"
import { CommandAssetService } from "../command-asset-service.js"
import { CommandAssetPath } from "../command-asset/path.js"
import { Flag } from "../flag/flag.js"
import { normalizeProposalPath, withProposalSource } from "./proposal-utils.js"

const name = "propose_command_asset"

const description = `Propose a command asset to be saved as a reusable slash command.

Call this tool after discussing the command requirements with the user. It validates the
candidate, checks for conflicts in the selected scope, and returns the target and proposal
facts. The user can then review and apply the asset in the Chat right panel.

Usage:
- name: Short descriptive name (1-80 chars)
- description: What this command does (max 300 chars)
- invocation: The slash command invocation string (1-200 chars)
- args: Optional argument description
- source: Full command source text, including any $ARGUMENTS placeholders
- scope, relativePath, baseRevision: Optional fields for editing or repairing an existing command asset in place`

export const Input = Schema.Struct({
  name: CommandAsset.Name,
  description: CommandAsset.Description,
  invocation: CommandAsset.Invocation,
  args: Schema.optional(Schema.String),
  source: CommandAsset.Source,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
})

const Output = CommandAsset.Inspection

export const Plugin = {
  id: "omnixa.tool.propose_command_asset",
  effect: Effect.fn("ProposeCommandAssetTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return

    const service = yield* CommandAssetService.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const explicitPath = normalizeProposalPath(input.relativePath, ".md", input.baseRevision !== undefined)
              if (input.baseRevision !== undefined && explicitPath === undefined)
                return yield* new CommandAssetService.InvalidCandidateError({
                  reason: "baseRevision requires an explicit relativePath",
                })
              const candidate = yield* Effect.try({
                try: () =>
                  CommandAsset.Candidate.make({
                    name: input.name,
                    description: input.description,
                    invocation: input.invocation,
                    ...(input.args === undefined ? {} : { args: input.args }),
                    source: input.source,
                    relativePath: explicitPath
                      ? CommandAssetPath.validateRelativePath(explicitPath)
                      : path.basename(CommandAssetPath.nameToRelativePath(input.name)),
                  }),
                catch: (error) =>
                  new CommandAssetService.InvalidCandidateError({
                    reason: error instanceof Error ? error.message : String(error),
                  }),
              })
              const scope = input.scope ?? "project"
              const output = yield* service.inspect({ candidate, scope })
              if (input.baseRevision !== undefined) {
                if (!output.exists)
                  return yield* new CommandAssetService.InvalidCandidateError({
                    reason: `Target command asset "${output.relativePath}" does not exist in ${scope} scope`,
                  })
                if (output.revision !== input.baseRevision)
                  return yield* new CommandAssetService.InvalidCandidateError({
                    reason: `Base revision mismatch for "${output.relativePath}": expected ${input.baseRevision}, found ${output.revision}`,
                  })
              }
              const pinned = output.exists && (explicitPath !== undefined || input.baseRevision !== undefined)
              const encoded = yield* Schema.encodeEffect(Output)(output)
              return {
                output,
                // Encode the nested Target instance for durable JSON metadata.
                metadata: pinned ? { ...encoded, pinned: true } : encoded,
                content: output.nameConflict
                  ? `Name conflicts with an existing command. Choose a different name.`
                  : output.pathConflict
                    ? `Path conflict. Choose a different name.`
                    : withProposalSource(
                        output.exists
                          ? `Command exists at "${output.relativePath}". Ask user to review before overwriting.`
                          : `Candidate is valid at "${output.relativePath}". Ask user to apply.`,
                        context,
                      ),
              }
            }).pipe(
              Effect.mapError(
                (err) =>
                  new ToolFailure({ message: `Proposal failed: ${err instanceof Error ? err.message : String(err)}` }),
              ),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
