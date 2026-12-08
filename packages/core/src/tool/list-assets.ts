export * as ListAssetsTool from "./list-assets.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { FSUtil } from "@omnixa/util/fs-util"
import { Effect, Option, Schema } from "effect"
import path from "node:path"
import { Location } from "../location.js"
import { LocationMutation } from "../location-mutation.js"
import { Global } from "@omnixa/util/global"
import { SessionStore } from "../session/store.js"
import { Skill } from "../skill.js"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CustomProfile } from "../custom-profile.js"
import { Credential } from "../credential.js"
import { McpConnection } from "../mcp/connection.js"
import { McpCredentialBindingStore } from "../mcp/binding/store.js"
import { McpReadiness } from "../mcp/readiness.js"

export const name = "list_assets"

const description = `List available chat mode assets (prompts, skills, MCP configs, commands, agents, workflows, plugins) in the current project.

Each asset entry includes its kind, name, and relative path in the .omnixa/ directory.
The agent can then use "read" to view the full content of an asset by its relative path.

Usage:
- \`kind\` (optional): filter by asset type (e.g. "prompt", "skill", "mcp", "command", "agent", "workflow", "plugin"). If omitted, returns all asset types.`

const KIND_DIRS: Record<string, { dir: string }> = {
  prompt: { dir: ".omnixa/prompts" },
  skill: { dir: ".omnixa/skills" },
  mcp: { dir: ".omnixa/mcps" },
  command: { dir: ".omnixa/commands" },
  agent: { dir: ".omnixa/agents" },
  workflow: { dir: ".omnixa/workflows" },
  plugin: { dir: ".omnixa/plugins" },
  "custom-profile": { dir: ".omnixa/custom-profiles" },
}

export const Input = Schema.Struct({
  kind: Schema.optional(Schema.String),
})

const Output = Schema.Struct({
  assets: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      name: Schema.String,
      relativePath: Schema.String,
      revision: Schema.optional(Schema.String),
      target: Schema.optional(AssetPlacement.Target),
    }),
  ),
})

const toModelContent = (assets: ReadonlyArray<{ kind: string; name: string; relativePath: string }>) => {
  if (assets.length === 0) return "No assets found."
  const byKind = new Map<string, Array<{ kind: string; name: string; relativePath: string }>>()
  for (const asset of assets) {
    const list = byKind.get(asset.kind) ?? []
    list.push(asset)
    byKind.set(asset.kind, list)
  }
  const lines = [`Found ${assets.length} asset(s):`]
  for (const [kind, kindAssets] of byKind) {
    lines.push(`- **${kind}**: ${kindAssets.map((asset) => asset.name).join(", ")}`)
  }
  return lines.join("\n")
}

export const Plugin = {
  id: "omnixa.tool.list_assets",
  effect: Effect.fn("ListAssetsTool.Plugin")(function* (ctx: Context) {
    const location = yield* Location.Service
    const fs = yield* FSUtil.Service
    const sessions = Option.getOrUndefined(yield* Effect.serviceOption(SessionStore.Service))
    const skills = Option.getOrUndefined(yield* Effect.serviceOption(Skill.Service))
    const mutation = Option.getOrUndefined(yield* Effect.serviceOption(LocationMutation.Service))
    const global = Option.getOrUndefined(yield* Effect.serviceOption(Global.Service))
    const profiles = Option.getOrUndefined(yield* Effect.serviceOption(CustomProfile.Service))
    const connections = Option.getOrUndefined(yield* Effect.serviceOption(McpConnection.Service))
    const bindings = Option.getOrUndefined(yield* Effect.serviceOption(McpCredentialBindingStore.Service))
    const credentials = Option.getOrUndefined(yield* Effect.serviceOption(Credential.Service))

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
              if ((yield* fs.stat(location.directory)).type !== "Directory")
                return yield* new ToolFailure({
                  message: `Failed to list assets: Location root is not a directory: ${location.directory}`,
                })
              const owner = yield* fs
                .stat(path.join(location.directory, ".omnixa"))
                .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
              if (owner && owner.type !== "Directory")
                return yield* new ToolFailure({
                  message: `Failed to list assets: Asset root is not a directory: ${path.join(location.directory, ".omnixa")}`,
                })
              const all = (yield* Effect.forEach(Object.entries(KIND_DIRS), ([kind, config]) =>
                fs.readDirectory(path.join(location.directory, config.dir)).pipe(
                  Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
                  Effect.map((entries) =>
                    entries
                      .filter((entry) => !entry.startsWith("."))
                      .map((entry) => ({
                        kind,
                        name: entry
                          .replace(/\.agent\.md$/, "")
                          .replace(/\.json$/, "")
                          .replace(/\.yaml$/, "")
                          .replace(/\.md$/, ""),
                        relativePath: `${config.dir}/${entry}`,
                      })),
                  ),
                ),
              )).flat()
              const assets = input.kind ? all.filter((asset) => asset.kind === input.kind) : all
              const session = sessions === undefined ? undefined : yield* sessions.get(context.sessionID)
              if (
                session === undefined ||
                session.location.directory !== location.directory ||
                session.location.workspaceID !== location.workspaceID
              )
                return { output: { assets }, content: toModelContent(assets) }
              if (skills === undefined || mutation === undefined || global === undefined)
                return yield* new ToolFailure({ message: "Asset publication sources are unavailable for this Session" })
              const { AssetPublication } = yield* Effect.promise(() => import("../asset-publication.js"))
              const publication = yield* AssetPublication.read({ fs, mutation, location, global }, yield* skills.list())
              const mcp =
                profiles === undefined ||
                connections === undefined ||
                bindings === undefined ||
                credentials === undefined
                  ? []
                  : yield* McpReadiness.read(publication, { profiles, connections, bindings, credentials })
              const inventory = new AssetPublication.Publication({
                ...publication,
                runtime: { ...publication.runtime, mcp },
              })
              const definitions = publication.definitions
                .flatMap((source) =>
                  source.assets.map((asset) => ({
                    kind: asset.kind,
                    name: asset.name,
                    relativePath: asset.relativePath,
                    revision: asset.revision,
                    target: source.target,
                  })),
                )
                .filter((asset) => input.kind === undefined || asset.kind === input.kind)
              return {
                output: { assets: definitions },
                content: [
                  toModelContent(definitions),
                  "Definition inventory and registered Skills do not grant execution permissions.",
                  ...AssetPublication.toModelAssets(inventory).map((asset) => `${asset.kind}: ${asset.name}`),
                  ...mcp.map((entry) => `MCP readiness: ${JSON.stringify(entry)}`),
                ].join("\n"),
                metadata: { publication: Schema.encodeSync(AssetPublication.Json)(inventory) },
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure
                  ? error
                  : new ToolFailure({ message: `Failed to list assets: ${error.message}` }),
              ),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
