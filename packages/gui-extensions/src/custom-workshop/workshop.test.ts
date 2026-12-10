import { describe, expect, test } from "bun:test"
import type {
  JsonValue,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionMessageUser,
} from "@omnixa/client/promise"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CustomWorkshop } from "./workshop"

function userMessage(id: string, text: string, metadata?: Record<string, JsonValue>): SessionMessageUser {
  return {
    id,
    type: "user",
    time: { created: 1 },
    text,
    ...(metadata ? { metadata } : {}),
  }
}

function selectionMetadata(refs: readonly JsonValue[]): Record<string, JsonValue> {
  return {
    [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [...refs],
  }
}

function assistantTool(
  id: string,
  name: string,
  input: Record<string, JsonValue>,
  metadata?: Record<string, JsonValue>,
  status: "completed" | "running" = "completed",
): SessionMessageAssistantTool {
  if (status === "completed") {
    return {
      type: "tool",
      id,
      name,
      time: { created: 1, completed: 2 },
      state: {
        status: "completed",
        input,
        content: [{ type: "text", text: "Candidate ready" }],
        ...(metadata ? { metadata } : {}),
      },
    }
  }
  return {
    type: "tool",
    id,
    name,
    time: { created: 1 },
    state: { status: "running", input, metadata: metadata ?? {} },
  }
}

function assistantMessage(id: string, tools: SessionMessageAssistantTool[]): SessionMessageInfo {
  return {
    id,
    type: "assistant",
    time: { created: 2 },
    agent: "meta",
    content: tools,
    model: { providerID: "fixture", id: "fixture" },
  }
}

describe("CustomWorkshop.isExplicitBuildSession", () => {
  test("returns false for ordinary Chat/Meta messages and plain quoted build text", () => {
    const quoted = userMessage(
      "msg_quote",
      [
        "Keep the previous plan. Here is an example of wording I saw:",
        "Selected existing assets for this build: none.",
      ].join("\n"),
    )
    expect(CustomWorkshop.isExplicitBuildSession([userMessage("msg_chat", "Help me design an agent")])).toBe(false)
    expect(CustomWorkshop.isExplicitBuildSession([quoted])).toBe(false)
  })

  test("returns true for delivered explicit build messages with structured metadata", () => {
    const ref: Record<string, JsonValue> = {
      kind: "skill",
      relativePath: "existing-guidelines.md",
      revision: "a".repeat(64),
      target: { scope: "project", root: "/tmp/repo/.omnixa/skills" },
      consumer: "orchestrator",
    }
    const buildMsg = userMessage(
      "msg_build",
      `Create a docs maintainer.\n\nGoal:\nCheck README drift\n${AssetPlacement.BUILD_PROMPT_REQUIREMENTS_MARKER}Return proposals only.`,
      selectionMetadata([ref]),
    )
    expect(CustomWorkshop.isExplicitBuildSession([buildMsg])).toBe(true)
    expect(CustomWorkshop.isExplicitBuildSession([buildMsg], new Set(["msg_build"]))).toBe(false)
  })
})

describe("CustomWorkshop.summarizeWorkshop", () => {
  test("extracts latest delivered build brief, selected assets, 7 asset proposal kinds, and profile proposals", () => {
    const ref: AssetPlacement.BuildAssetReference = {
      kind: "skill",
      relativePath: "guides/review.md",
      revision: "b".repeat(64),
      target: { scope: "project", root: "/tmp/repo/.omnixa/skills" },
      consumer: "orchestrator",
    }
    const refJson: Record<string, JsonValue> = {
      kind: ref.kind,
      relativePath: ref.relativePath,
      revision: ref.revision,
      target: { scope: "project", root: "/tmp/repo/.omnixa/skills" },
      consumer: "orchestrator",
    }
    const deliveredBuild = userMessage(
      "msg_user_1",
      [
        `${AssetPlacement.BUILD_PROMPT_PREFIX}Docs Maintainer.`,
        "",
        "Goal:",
        "Audit README.md against src/index.ts",
        "",
        AssetPlacement.BUILD_PROMPT_REQUIREMENTS_MARKER.trim(),
        "Propose assets and wait for explicit approval.",
      ].join("\n"),
      selectionMetadata([refJson]),
    )
    const pendingNextBuild = userMessage(
      "msg_user_pending",
      "Build another team\n\nGoal:\nPending goal\n\nRequirements:\nWait",
      selectionMetadata([]),
    )

    const tools: SessionMessageAssistantTool[] = [
      assistantTool("t_skill", "propose_skill_asset", { name: "Review" }, { relativePath: "Review.md" }),
      assistantTool("t_prompt", "propose_prompt_asset", { name: "Tone" }, { relativePath: "Tone.md" }),
      assistantTool("t_cmd", "propose_command_asset", { name: "Check" }, { relativePath: "Check.md" }),
      assistantTool(
        "t_agent",
        "propose_agent_asset",
        { name: "docs-maintainer" },
        { relativePath: "docs-maintainer.md" },
      ),
      assistantTool("t_mcp", "propose_mcp_asset", { name: "docs-mcp" }, { relativePath: "docs-mcp.yaml" }),
      assistantTool("t_plugin", "propose_plugin_asset", { name: "lint-plugin" }, { relativePath: "lint-plugin.yaml" }),
      assistantTool("t_wf", "propose_workflow_asset", { name: "docs-flow" }, { relativePath: "docs-flow.yaml" }),
      assistantTool("t_running", "propose_skill_asset", { name: "InProgress" }, undefined, "running"),
      assistantTool(
        "t_profile",
        "propose_custom_profile",
        { name: "Docs Team" },
        {
          status: "pending",
          name: "Docs Team",
          description: "Docs team",
          relativePath: "docs-team.yaml",
          goal: "Keep docs aligned",
          inputs: ["README.md"],
          deliverables: ["Updated README.md"],
          acceptance: ["bun run check:docs passes"],
          draft: {
            agents: [],
            bindings: {},
            presentation: "native",
            requestedCapabilities: [],
            mcpBindings: [],
          },
          dependencies: [
            {
              kind: "agent",
              candidate: {
                name: "docs-maintainer",
                description: "Docs maintainer",
                config: "mode: all",
                source: "Check docs drift.",
                relativePath: "docs-maintainer.md",
              },
              source: { messageID: "msg_01950000000070008000000000000001", id: "t_agent" },
              root: true,
            },
          ],
          pendingDependencies: [
            {
              dependency: {
                kind: "agent",
                candidate: {
                  name: "docs-maintainer",
                  description: "Docs maintainer",
                  config: "mode: all",
                  source: "Check docs drift.",
                  relativePath: "docs-maintainer.md",
                },
                source: { messageID: "msg_01950000000070008000000000000001", id: "t_agent" },
                root: true,
              },
              reason: "not_saved",
            },
          ],
          diagnostics: [],
        },
      ),
    ]

    const summary = CustomWorkshop.summarizeWorkshop(
      [deliveredBuild, assistantMessage("msg_asst_1", tools), pendingNextBuild],
      new Set(["msg_user_pending"]),
    )

    expect(summary.explicitBuild).toBe(true)
    expect(summary.goal).toBe("Audit README.md against src/index.ts")
    expect(summary.selectedAssets).toEqual([ref])
    expect(summary.assets.map((entry) => entry.kind)).toEqual([
      "skill",
      "prompt",
      "command",
      "agent",
      "mcp",
      "plugin",
      "workflow",
    ])
    expect(summary.profiles).toHaveLength(1)
    expect(summary.profiles[0]).toMatchObject({
      key: "msg_asst_1:t_profile",
      name: "Docs Team",
      relativePath: "docs-team.yaml",
      status: "pending",
      pendingDependencyCount: 1,
    })
    expect(summary.proposalKeys).toHaveLength(8)
    expect(summary.proposals).toHaveLength(8)
  })
})

describe("CustomWorkshop.recordObservedProposals", () => {
  test("treats initial hydration and prepended history pages as already seen, while reporting live tail completions once", () => {
    // 1. Initial hydration snapshots existing messages without reporting fresh live proposals.
    const initial = CustomWorkshop.recordObservedProposals(
      undefined,
      ["msg_10", "msg_11"],
      [{ key: "msg_11:call_init", messageID: "msg_11" }],
    )
    expect(initial.freshLiveKeys).toEqual([])

    // 2. Loading an earlier page prepends older messages before msg_10 -> must NOT report fresh live keys.
    const paged = CustomWorkshop.recordObservedProposals(
      initial.tracker,
      ["msg_01", "msg_02", "msg_10", "msg_11"],
      [
        { key: "msg_02:call_old", messageID: "msg_02" },
        { key: "msg_11:call_init", messageID: "msg_11" },
      ],
    )
    expect(paged.freshLiveKeys).toEqual([])

    // 3. A live completion appended at the tail IS reported once, and never repeated on re-evaluation.
    const live = CustomWorkshop.recordObservedProposals(
      paged.tracker,
      ["msg_01", "msg_02", "msg_10", "msg_11", "msg_12"],
      [
        { key: "msg_02:call_old", messageID: "msg_02" },
        { key: "msg_11:call_init", messageID: "msg_11" },
        { key: "msg_12:call_live", messageID: "msg_12" },
      ],
    )
    expect(live.freshLiveKeys).toEqual(["msg_12:call_live"])

    const repeated = CustomWorkshop.recordObservedProposals(
      live.tracker,
      ["msg_01", "msg_02", "msg_10", "msg_11", "msg_12"],
      [
        { key: "msg_02:call_old", messageID: "msg_02" },
        { key: "msg_11:call_init", messageID: "msg_11" },
        { key: "msg_12:call_live", messageID: "msg_12" },
      ],
    )
    expect(repeated.freshLiveKeys).toEqual([])
  })
})
