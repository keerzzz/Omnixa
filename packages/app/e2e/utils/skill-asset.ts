import type { Page } from "@playwright/test"
import type {
  AgentAssetListOutput,
  CommandAssetListOutput,
  PromptAssetListOutput,
  McpAssetListOutput,
  PluginAssetListOutput,
  JsonValue,
  SessionMessageInfo,
  SessionMessageToolStateCompleted,
  SkillAssetInfo,
  SkillAssetListOutput,
  WorkflowAssetListOutput,
} from "@omnixa/client/promise"
import { ApiNotFoundError } from "@omnixa/protocol/errors"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CommandAsset } from "@omnixa/schema/command-asset"
import { MCPAsset } from "@omnixa/schema/mcp-asset"
import { PluginAsset } from "@omnixa/schema/plugin-asset"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { Option, Schema } from "effect"

const Applied = Schema.Union([
  SkillAsset.Info,
  CommandAsset.Info,
  PromptAsset.Info,
  AgentAsset.ApplyResult,
  MCPAsset.Info,
  Schema.toCodecJson(PluginAsset.Info),
  Schema.toCodecJson(WorkflowAsset.Info),
])
const decodeApplied = Schema.decodeUnknownOption(Applied)

export function body(name = " Review ") {
  return {
    name,
    description: "Review changed code",
    slash: false,
    content: "Use " + name.trim() + " to inspect the changed code.\n",
  }
}

export function facts(relativePath = "Review.md") {
  return { relativePath, exists: false, revision: null, nameConflict: false, pathConflict: false }
}

export function info(revision: string, content = body().content, target?: SkillAssetInfo["target"]): SkillAssetInfo {
  const result: SkillAssetInfo = {
    kind: "skill",
    ...body(),
    relativePath: "Review.md",
    revision: revision.repeat(64),
    content,
    triggers: [],
    tags: [],
  }

  if (target) result.target = target

  return result
}

export function history(
  label: string,
  input: Record<string, JsonValue> = body(),
  metadata: Record<string, JsonValue> | null = facts(),
  kind: "skill" | "command" | "prompt" | "agent" | "mcp" | "plugin" | "workflow" = "skill",
): SessionMessageInfo[] {
  const userID = "msg_" + kind + "_" + label + "_user"

  const state = {
    status: "completed",
    input,
    content: [{ type: "text", text: "Candidate ready" }],
  } satisfies SessionMessageToolStateCompleted

  if (metadata !== null) Object.assign(state, { metadata })

  return [
    {
      id: userID,
      type: "user",
      text: `Propose a ${kind}`,
      time: { created: 1 },
    },
    {
      id: "msg_" + kind + "_" + label + "_assistant",
      type: "assistant",
      time: { created: 2, completed: 3 },
      metadata: { parentID: userID },
      agent: "build",
      model: { providerID: "omnixa", id: "claude-opus-4-6", variant: "max" },
      content: [
        {
          type: "tool",
          id: "call_" + kind + "_" + label,
          name: `propose_${kind}_asset`,
          time: { created: 2, completed: 3 },
          state,
        },
      ],
    },
  ]
}

export type Reply = { status: number; json: unknown; disconnect?: boolean }

export type Call = { sessionID: string; url: URL; body: unknown }

type Catalog =
  | SkillAssetListOutput
  | CommandAssetListOutput
  | PromptAssetListOutput
  | AgentAssetListOutput
  | McpAssetListOutput
  | PluginAssetListOutput
  | WorkflowAssetListOutput

type Reads = {
  catalog?: (url: URL) => Catalog | undefined | Promise<Catalog | undefined>
  content?: (url: URL) => Reply | undefined | Promise<Reply | undefined>
}

export async function mock(
  page: Page,
  input: Reads & {
    /** Pre-existing assets; after an apply, reads at that placement return the committed version. */
    initial?: Reads
    apply: (call: Call, attempt: number) => Reply | Promise<Reply>
    kind?: "skill" | "command" | "prompt" | "agent" | "mcp" | "plugin" | "workflow"
    agentMode?: AgentAssetListOutput["assets"][number]["mode"]
    inspect?: (call: Call, attempt: number) => Reply | Promise<Reply>
    source?: (url: URL) => Reply | Promise<Reply>
    remove?: (call: Call, attempt: number) => Reply | Promise<Reply>
  },
) {
  const kind = input.kind ?? "skill"
  const calls: Call[] = []
  const deletes: Call[] = []
  const deleteReplies: Call[] = []
  const reads: URL[] = []
  const readReplies: URL[] = []
  const replies: Call[] = []
  const inspections: Call[] = []
  const inspectionReplies: Call[] = []
  const saved = new Map<
    string,
    Map<
      string,
      {
        info: Exclude<typeof Applied.Type, AgentAsset.ApplyResult> | AgentAsset.Info
        wire: unknown
      }
    >
  >()
  const placementKey = (url: URL, scope = url.searchParams.get("scope") ?? "location") =>
    JSON.stringify([url.origin, url.searchParams.get("directory"), url.searchParams.get("workspace"), scope])

  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  }

  await page.route(
    new RegExp(
      `(?:/${kind}-asset(?:/(?:content|source))?|/session/[^/?]+/${kind}-asset/(?:inspect|apply|delete))(?:\\?|$)`,
    ),
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())

      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })

      if (request.method() === "GET") {
        reads.push(url)
        const assets = Array.from(saved.get(placementKey(url))?.values() ?? []).map((entry) => entry.info)
        const target = assets.flatMap((asset) => ("target" in asset && asset.target ? [asset.target] : []))[0]
        const content = saved.get(placementKey(url))?.get(url.searchParams.get("path") ?? "")

        const list = input.catalog ?? (assets.length === 0 ? input.initial?.catalog : undefined)
        const read = input.content ?? (content ? undefined : input.initial?.content)
        const reply =
          url.pathname === "/" + kind + "-asset"
            ? {
                status: 200,
                json: (await list?.(url)) ?? {
                  assets: assets.map((asset) =>
                    asset.kind === "plugin"
                      ? { ...asset, source: asset.source?.type, toolCount: 0 }
                      : asset.kind === "agent"
                        ? { ...asset, mode: input.agentMode }
                        : asset,
                  ),
                  invalid: [],
                  bridged: [],
                  ...(target ? { target } : {}),
                },
              }
            : url.pathname === "/" + kind + "-asset/source"
              ? ((await input.source?.(url)) ?? {
                  status: 404,
                  json: new ApiNotFoundError({ name: "NotFoundError", data: { message: "No scripted source" } }),
                })
              : ((await read?.(url)) ??
                (content
                  ? { status: 200, json: content.wire }
                  : {
                      status: 404,
                      json: new ApiNotFoundError({ name: "NotFoundError", data: { message: "No scripted content" } }),
                    }))

        await route.fulfill({ ...reply, headers })
        readReplies.push(url)

        return
      }

      const match = url.pathname.match(new RegExp(`^/session/([^/]+)/${kind}-asset/(inspect|apply|delete)$`))

      if (request.method() !== "POST" || !match?.[1])
        throw new Error("Unexpected scripted asset route: " + request.method() + " " + url.pathname)

      const body: unknown = request.postDataJSON()
      const call = { sessionID: decodeURIComponent(match[1]), url, body }

      if (match[2] === "inspect") {
        if (kind !== "skill" && kind !== "command" && kind !== "prompt")
          throw new Error("This asset has no scripted inspect endpoint")

        if (kind === "command" && !input.inspect) throw new Error("Command inspect requires its own scripted reply")

        if (kind === "prompt" && !input.inspect) throw new Error("Prompt inspect requires its own scripted reply")

        inspections.push(call)
        const reply = input.inspect ? await input.inspect(call, inspections.length) : defaultInspection(call)
        await route.fulfill({ ...reply, headers })
        inspectionReplies.push(call)

        return
      }

      if (match[2] === "delete") {
        if (!input.remove) throw new Error("Asset deletion is not scripted")

        deletes.push(call)
        await route.fulfill({ ...(await input.remove(call, deletes.length)), headers })
        deleteReplies.push(call)

        return
      }

      calls.push(call)
      const reply = await input.apply(call, calls.length)
      if (reply.status >= 200 && reply.status < 300) {
        const applied = Option.getOrUndefined(decodeApplied(reply.json))
        if (applied) {
          const asset = "asset" in applied ? applied.asset : applied
          const key = placementKey(url, "target" in asset ? asset.target?.scope : undefined)
          const assets = saved.get(key) ?? new Map()
          assets.set(asset.relativePath, {
            info: asset,
            wire:
              "asset" in applied
                ? Schema.encodeSync(AgentAsset.Info)(applied.asset)
                : Schema.encodeSync(Applied)(applied),
          })
          saved.set(key, assets)
        }
      }
      await (reply.disconnect ? route.abort("connectionfailed") : route.fulfill({ ...reply, headers }))
      replies.push(call)
    },
  )

  return { calls, reads, readReplies, replies, deletes, deleteReplies, inspections, inspectionReplies }
}

function defaultInspection(call: Call): Reply {
  const input = Schema.decodeUnknownSync(
    Schema.Struct({ candidate: SkillAsset.Candidate, scope: AssetPlacement.Scope }),
  )(call.body)

  const directory = call.url.searchParams.get("directory")

  if (!directory) throw new Error("Skill inspect must retain its Session directory query")

  return {
    status: 200,
    json: {
      ...facts(input.candidate.relativePath),
      target: {
        scope: input.scope,
        root: input.scope === "global" ? "/global/config/skills" : directory + "/.omnixa/skills",
      },
    },
  }
}

export * as SkillAssets from "./skill-asset"
