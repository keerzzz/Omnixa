export * as ProposePluginAssetTool from "./propose-plugin-asset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Candidate, Content, Description, Name } from "@omnixa/schema/plugin-asset"
import { Effect, Schema } from "effect"
import { Flag } from "../flag/flag.js"
import { PluginAsset } from "../plugin-asset.js"
import { PluginAssetService } from "../plugin-asset-service.js"
import { normalizeProposalPath, withProposalSource } from "./proposal-utils.js"

const name = "propose_plugin_asset"

const description = `Propose a plugin declaration to be saved as a reusable .plugin.yaml file.

Call this tool after discussing the plugin requirements with the user. It validates the
candidate YAML content, checks for conflicts with existing plugin assets, and returns the
proposal result. Saving this declaration does not install or activate it as an executable plugin.

Usage:
- \`name\`: Short descriptive name (1-80 chars), matching the YAML name
- \`description\`: What this plugin does (max 300 chars), matching the YAML description
- \`content\`: The full plugin YAML content (must be valid .plugin.yaml format)
- \`relativePath\`, \`baseRevision\`: Optional fields for editing or repairing an existing plugin asset in place`

export const Input = Schema.Struct({
  name: Name,
  description: Description,
  content: Content,
  relativePath: Schema.optional(Schema.String),
  baseRevision: Schema.optional(Schema.String),
})

const Output = Schema.Struct({
  relativePath: Schema.String,
  exists: Schema.Boolean,
  revision: Schema.optional(Schema.String),
  nameConflict: Schema.Boolean,
  pathConflict: Schema.Boolean,
})

export function propose(input: typeof Input.Type, service: PluginAssetService.Interface) {
  return Effect.gen(function* () {
    const explicitPath = normalizeProposalPath(input.relativePath, ".plugin.yaml", input.baseRevision !== undefined)
    if (input.baseRevision !== undefined && explicitPath === undefined)
      return yield* new PluginAssetService.InvalidCandidateError({
        reason: "baseRevision requires an explicit relativePath",
      })
    const result = yield* service.propose(
      Candidate.make({
        name: input.name,
        description: input.description,
        content: input.content,
        ...(explicitPath === undefined ? {} : { relativePath: explicitPath }),
      }),
    )
    if (input.baseRevision !== undefined) {
      if (!result.exists)
        return yield* new PluginAssetService.InvalidCandidateError({
          reason: `Target plugin asset "${result.relativePath}" does not exist`,
        })
      if (result.revision !== input.baseRevision)
        return yield* new PluginAssetService.InvalidCandidateError({
          reason: `Base revision mismatch for "${result.relativePath}": expected ${input.baseRevision}, found ${result.revision}`,
        })
    }
    return result
  }).pipe(
    Effect.mapError(
      (error) =>
        new ToolFailure({ message: `Proposal failed: ${error instanceof Error ? error.message : String(error)}` }),
    ),
  )
}

export function validateContent(content: string): string | null {
  if (content.length > 1_000_000) return "Plugin content exceeds maximum 1000000 bytes."
  const parsed = PluginAsset.parseContent(content)
  if (parsed.kind === "valid") return null
  if (parsed.errorTag === "parse_error") return "Invalid YAML format in plugin content."
  return 'Plugin content does not match the required schema. Required: kind: "plugin", name, description, version; optional: category, author, source, hooks: [{ event, command }].'
}

export const Plugin = {
  id: "omnixa.tool.propose_plugin_asset",
  effect: Effect.fn("ProposePluginAssetTool.Plugin")(function* (ctx: Context) {
    if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return
    const service = yield* PluginAssetService.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            propose(input, service).pipe(
              Effect.map((result) => {
                const pinned =
                  result.exists &&
                  ((input.relativePath !== undefined && input.relativePath.trim() !== "") ||
                    input.baseRevision !== undefined)
                return {
                  output: { ...result, revision: result.revision ?? undefined },
                  metadata: pinned ? { ...result, pinned: true } : { ...result },
                  content: withProposalSource(
                    result.nameConflict
                      ? "Name conflicts with an existing plugin asset. Choose a different name."
                      : result.pathConflict
                        ? "The target file has another plugin name. Review it before replacing it."
                        : result.exists
                          ? `Plugin asset exists at "${result.relativePath}". Ask user to review before overwriting.`
                          : `Candidate is valid at "${result.relativePath}". Ask user to apply.`,
                    context,
                  ),
                }
              }),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
