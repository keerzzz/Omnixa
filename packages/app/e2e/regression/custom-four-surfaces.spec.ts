import type {
  AgentAssetInfo,
  AgentAssetSummary,
  CommandAssetInfo,
  MCPAssetInfo,
  PermissionRequest,
  PluginAssetBridgeEntry,
  PluginAssetInfo,
  PromptAssetInfo,
  SkillAssetInfo,
  WorkflowAssetInfo,
} from "@omnixa/client/promise"
import { ConflictError } from "@omnixa/protocol/errors"
import type { CustomProfileApplyPayload } from "@omnixa/protocol/groups/custom-profile"
import { Agent } from "@omnixa/schema/agent"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { McpScope } from "@omnixa/schema/mcp-scope"
import { AbsolutePath } from "@omnixa/schema/schema"
import { SessionTask } from "@omnixa/schema/session-task"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { expect, test, type Page } from "@playwright/test"
import { Schema, Struct } from "effect"
import { expectPath, holdRoute, project, provider, session, sessionHref, SERVER } from "../utils/app"
import { CustomCompositionFixture } from "../utils/custom-composition"
import { CustomProfileFixture } from "../utils/custom-profile"
import { selectGlobalMode } from "../utils/home-mode"
import { openSidePanel } from "../utils/side-panel"
import { abortNextDraftWrite, mockWorkspace } from "../utils/workspace"
import { installSseTransport } from "../utils/sse-transport"
import { expectAppVisible } from "../utils/waits"

test.use({ serviceWorkers: "block" })

const revA = "a".repeat(64)
const revB = "b".repeat(64)
const revC = "c".repeat(64)
const revD = "d".repeat(64)

function reviewerAgent(): AgentAssetSummary & AgentAssetInfo {
  return {
    kind: "agent",
    name: "reviewer",
    description: "Reviews changes and verifies invariants",
    relativePath: "reviewer.md",
    revision: revA,
    config: "mode: subagent\n",
    source: "Review carefully.\n",
    mode: "subagent",
    hidden: false,
    disabled: false,
    handoffs: [],
  }
}

function reviewWorkflow(): WorkflowAssetInfo {
  return {
    kind: "workflow",
    name: "review-flow",
    description: "Two-step code review workflow",
    relativePath: "review-flow.yaml",
    revision: revB,
    version: "1",
    triggers: ["manual"],
    content: "kind: workflow\nname: review-flow\nsteps:\n  - id: s1\n    name: Review\n    agent: reviewer\n",
    steps: [
      { id: "s1", name: "Review", agent: "reviewer", next: "s2" },
      { id: "s2", name: "PlanCheck", agent: "build", next: "END" },
    ],
  }
}

function promptFixture(scope: "location" | "project" | "global", directory: string): PromptAssetInfo {
  return {
    kind: "prompt",
    name: `review-${scope}`,
    description: `Prompt in ${scope} scope`,
    relativePath: "shared/review.md",
    revision: scope === "global" ? revC : revB,
    template: `Review code under ${scope}.`,
    target: {
      scope,
      root: scope === "global" ? "/global/.omnixa/prompts" : `${directory}/.omnixa/prompts`,
    },
  }
}

function skillFixture(directory: string): SkillAssetInfo {
  return {
    kind: "skill",
    name: "verify-diffs",
    description: "Verify git diffs thoroughly",
    relativePath: "verify-diffs/SKILL.md",
    revision: revC,
    slash: false,
    content: "Verify every diff hunk.",
    triggers: [],
    tags: [],
    target: { scope: "location", root: `${directory}/.omnixa/skills` },
  }
}

function commandFixture(directory: string): CommandAssetInfo {
  return {
    kind: "command",
    name: "audit",
    description: "Run static audit",
    relativePath: "audit.md",
    revision: revD,
    invocation: "/audit",
    source: "Run audit checks.",
    target: { scope: "location", root: `${directory}/.omnixa/commands` },
  }
}

function mcpFixture(): MCPAssetInfo {
  return {
    kind: "mcp",
    name: "docs-mcp",
    description: "Internal docs MCP server",
    relativePath: "docs.md",
    revision: revA,
    command: "npx",
    args: ["docs-mcp"],
    env: {},
    configJson: '{"transport":"stdio"}',
  }
}

function pluginFixture(): PluginAssetInfo {
  return {
    kind: "plugin",
    name: "lint-plugin",
    description: "Saved plugin asset declaration",
    relativePath: "lint.plugin.yaml",
    revision: revB,
    version: "1.0.0",
    source: { type: "mcp", mcp: { name: "docs-mcp" } },
    hooks: [],
    content: 'kind: plugin\nname: lint-plugin\nversion: "1.0.0"\n',
  }
}

function bridgedPlugin(): PluginAssetBridgeEntry {
  return {
    name: "external-codex-skill",
    description: "Discovered externally",
    source: "codex",
    category: "skills",
    originPath: "/home/demo/.codex/skills",
    format: "codex-skill-v1",
    bundled: { commands: 0, skills: 1, agents: 0, hooks: 0, mcpServers: 0 },
  }
}

function aiDraftProfile(directory: string) {
  return CustomProfileFixture.info("build", {
    name: "AI Review Team",
    description: "Saved team for AI draft context",
    relativePath: "team/ai-review.yaml",
    revision: revD,
    profile: {
      agents: [
        new Composition.AgentRef({
          kind: "agent",
          relativePath: "reviewer.md",
          revision: Composition.Revision.make(revA),
        }),
      ],
      bindings: {
        orchestrator: new Composition.Binding({
          prompts: [
            new Composition.PromptRef({
              kind: "prompt",
              relativePath: "shared/review.md",
              revision: Composition.Revision.make(revB),
              target: new AssetPlacement.Target({
                scope: "project",
                root: AbsolutePath.make(`${directory}/.omnixa/prompts`),
              }),
            }),
          ],
          skills: [
            new Composition.SkillRef({
              kind: "skill",
              relativePath: "verify-diffs/SKILL.md",
              revision: Composition.Revision.make(revC),
              target: new AssetPlacement.Target({
                scope: "location",
                root: AbsolutePath.make(`${directory}/.omnixa/skills`),
              }),
            }),
          ],
          commands: [
            new Composition.CommandRef({
              kind: "command",
              relativePath: "audit.md",
              revision: Composition.Revision.make(revD),
              target: new AssetPlacement.Target({
                scope: "location",
                root: AbsolutePath.make(`${directory}/.omnixa/commands`),
              }),
            }),
          ],
        }),
        "agents/reviewer": new Composition.Binding({ prompts: [], skills: [], commands: [] }),
      },
      workflow: new Composition.WorkflowRef({
        kind: "workflow",
        relativePath: "review-flow.yaml",
        revision: Composition.Revision.make(revB),
      }),
      mcpBindings: [
        new McpScope.McpServerBinding({
          serverName: "docs-mcp",
          ref: { relativePath: "docs.md", revision: Composition.Revision.make(revA) },
          transport: "stdio",
          command: ["npx", "docs-mcp"],
          credentialRef: McpScope.CredentialRef.make("cred_docs"),
        }),
      ],
    },
  })
}

async function expectAiDraftContext(page: Page, directory: string, profile: ReturnType<typeof aiDraftProfile>) {
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeEditable()
  await expect(editor).toContainText("Selected location and composition references:")
  const text = await editor.innerText()
  expect(
    Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(
      text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1),
    ),
  ).toEqual({
    location: { directory },
    profile: { name: profile.name, relativePath: profile.relativePath, revision: profile.revision },
    composition: {
      root: profile.profile.root,
      agents: profile.profile.agents.map((agent) => ({ relativePath: agent.relativePath, revision: agent.revision })),
      bindings: profile.profile.bindings,
      workflow: profile.profile.workflow,
      mcpBindings: profile.profile.mcpBindings,
      presentation: profile.profile.presentation,
      requestedCapabilities: profile.profile.requestedCapabilities,
    },
  })
  return text
}

test("Use Home displays real team cards, filters roles, and reuses visible details in the sidebar", async ({
  page,
}, testInfo) => {
  const finance = CustomProfileFixture.info("meta", {
    name: "财报尽调团队",
    description: "核验财务数据并检查潜在风险。",
    relativePath: "finance.yaml",
    profile: {
      agents: [
        new Composition.AgentRef({
          kind: "agent",
          relativePath: "verifier.md",
          revision: Composition.Revision.make(revA),
        }),
        new Composition.AgentRef({
          kind: "agent",
          relativePath: "challenger.md",
          revision: Composition.Revision.make(revA),
        }),
      ],
      bindings: {
        orchestrator: new Composition.Binding({
          prompts: [
            new Composition.PromptRef({
              kind: "prompt",
              relativePath: "checks.md",
              revision: Composition.Revision.make(revA),
            }),
          ],
          skills: [],
          commands: [],
        }),
      },
      workflow: new Composition.WorkflowRef({
        kind: "workflow",
        relativePath: "financial-review.yaml",
        revision: Composition.Revision.make(revA),
      }),
      mcpBindings: [
        {
          serverName: "Office 文档服务",
          ref: { relativePath: "office.md", revision: Composition.Revision.make(revA) },
          transport: "stdio",
          command: ["node", "office.mjs"],
        },
      ],
    },
  })
  const solo = CustomProfileFixture.info("build", {
    name: "跨境多语种文案助手",
    description: "结合当地表达与合规词表生成商品文案。",
    relativePath: "copy.yaml",
  })
  const profiles = [
    finance,
    solo,
    ...Array.from({ length: 8 }, (_, index) =>
      CustomProfileFixture.info("plan", {
        name: `其他助手 ${index}`,
        description: "代码分析与任务规划。",
        relativePath: `other-${index}.yaml`,
      }),
    ),
  ]
  const reads: string[] = []
  const mutations: string[] = []
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (request.method() === "POST" && /^\/(?:custom-(?:composition|profile)|api\/session)(?:\/|$)/.test(pathname))
      mutations.push(pathname)
  })
  await mockWorkspace(page, {
    name: "首页视觉验证",
    sessions: [],
    profiles,
    seed: { tabs: [], locale: "zh" },
    onProfileContent(input) {
      reads.push(input.path)
      const profile = profiles.find((profile) => profile.relativePath === input.path)
      if (!profile) throw new Error("Unexpected profile")
      return CustomProfileFixture.infoAnswer(profile)
    },
    onCompositionHealth: () => ({
      status: 200,
      body: Schema.encodeSync(Schema.toCodecJson(Composition.Health))(
        new Composition.Health({ status: "degraded", diagnostics: [], staleRevisions: [] }),
      ),
    }),
  })
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.goto("/mode/custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "首页视觉验证" }).click()
  const catalog = page.getByRole("region", { name: "我的智能体与团队", exact: true })
  const financeCard = page.locator('[data-component="custom-team-card"]').filter({ hasText: "财报尽调团队" })
  await expect(financeCard.getByText("3 个角色", { exact: true })).toBeVisible()
  await expect(financeCard.getByText("提示词 / 技能 / 命令：1 / 0 / 0", { exact: true })).toBeVisible()
  expect(reads).not.toContain("other-7.yaml")
  await financeCard.getByRole("button", { name: "查看配置", exact: true }).click()
  const sidebar = page.getByRole("complementary", { name: "当前所选组合摘要", exact: true })
  await expect(sidebar.getByText("verifier.md", { exact: true })).toBeVisible()
  await expect(sidebar.getByText("checks.md", { exact: true })).toBeVisible()
  await expect(sidebar.getByText("Office 文档服务", { exact: true })).toBeVisible()
  await sidebar.getByRole("button", { name: "检查引用时效", exact: true }).click()
  await expect(financeCard.getByText("有可用更新", { exact: true })).toBeVisible()
  expect(reads.filter((path) => path === "finance.yaml")).toHaveLength(1)
  const layout = await page.locator('[data-component="custom-use-layout"]').evaluate((element) => {
    const main = element.children[0].getBoundingClientRect()
    const sidebar = element.children[1].getBoundingClientRect()
    return { mainRight: main.right, sidebarLeft: sidebar.left }
  })
  expect(layout.sidebarLeft).toBeGreaterThan(layout.mainRight)
  await page.screenshot({ path: testInfo.outputPath("custom-home-populated-zh.png") })
  await catalog.getByRole("button", { name: "单智能体助手", exact: true }).click()
  await expect(financeCard).toBeHidden()
  await expect(
    page.locator('[data-component="custom-team-card"]').filter({ hasText: "跨境多语种文案助手" }),
  ).toBeVisible()
  expect(mutations).toEqual([])
})

test("Surface 1: zero-asset Use Home starts a two-stage task with retry-safe firstInputID and honest boundaries", async ({
  page,
}, testInfo) => {
  const directory = "/custom/use-home"
  const starts: Composition.StartInput[] = []
  const promptCalls: { id?: string; text?: string; files?: unknown[] }[] = []
  const genericCreates: unknown[] = []
  const hiddenAssetCalls: string[] = []
  let failPromptOnce = true
  const plan = CustomCompositionFixture.plan("plan")

  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname

    if (/^\/(?:agent|prompt|skill|command|workflow|mcp|plugin)-asset/.test(pathname)) hiddenAssetCalls.push(pathname)
  })

  await mockWorkspace(page, {
    name: "Use Home Project",
    directory,
    project: { id: "proj_custom_use" },
    sessions: [],
    profiles: [],
    provider: provider({ id: "fast", name: "Fast Model" }),
    onSessionCreate: (body) => void genericCreates.push(body),
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
    onCompositionStart(input) {
      starts.push(input.body)

      return CustomCompositionFixture.startAnswer(input.body, directory, plan, "proj_custom_use")
    },
    onPrompt(input) {
      const body = input.body as { id?: string; text?: string; files?: unknown[] }
      promptCalls.push(body)

      if (failPromptOnce) {
        failPromptOnce = false
        throw new Error("Transient prompt admission error")
      }
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Use Home Project" }).click()

  const useRegion = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await expect(useRegion).toBeVisible()
  // Zero-asset cold start: Build, Plan (read-only), Meta are available without saved assets.
  await expect(useRegion.getByRole("button", { name: /Plan/ })).toContainText("Read-only planning")
  await useRegion.getByRole("button", { name: /Plan/ }).click()
  // Hidden Compose / Assets tabs must not fetch any 7-kind asset catalogs while on Surface 1.
  expect(hiddenAssetCalls).toEqual([])
  // Work handoff is honestly disabled.
  await expect(useRegion.getByRole("button", { name: "Run in Work (not yet available)", exact: true })).toBeDisabled()

  await useRegion.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Review architecture plan")
  await useRegion.getByRole("textbox", { name: "Materials & files", exact: true }).fill("src/main.ts")
  await useRegion.getByRole("button", { name: "Add path", exact: true }).click()
  await expect(useRegion.getByText("main.ts", { exact: true })).toBeVisible()

  await page.screenshot({ path: testInfo.outputPath("surface1-use-home-wide.png") })

  // Stage 1 + Stage 2: Preview -> Start -> prompt fails once (unknown ACK) -> retry same firstInputID without repeating start!
  await useRegion.getByRole("button", { name: "Preview & start task", exact: true }).click()
  await expect(useRegion.getByRole("button", { name: "Start task session", exact: true })).toBeEnabled()
  await useRegion.getByRole("button", { name: "Start task session", exact: true }).click()

  await expect(useRegion.getByRole("button", { name: "Retry sending task", exact: true })).toBeEnabled()
  expect(starts).toHaveLength(1)
  expect(promptCalls).toHaveLength(1)
  const firstInputID = promptCalls[0]?.id
  expect(firstInputID).toBeTruthy()
  expect(promptCalls[0]?.files).toEqual([{ uri: `file://${directory}/src/main.ts`, name: "main.ts" }])

  await page.reload()
  await expect(useRegion.getByRole("button", { name: "Retry sending task", exact: true })).toBeEnabled()
  await useRegion.getByRole("button", { name: "Retry sending task", exact: true }).click()
  await expectPath(page, sessionHref(starts[0].sessionID!))
  expect(starts).toHaveLength(1)
  expect(promptCalls).toHaveLength(2)
  expect(promptCalls[1]?.id).toBe(firstInputID)
  expect(genericCreates).toEqual([])
})

for (const stage of ["compose-adopt", "use-adopt", "first-prompt"] as const) {
  test(
    "F6 " + stage + " ignores an old ACK after SSE reconnect and retries the same durable intent",
    async ({ page }) => {
      const directory = "/custom/reconnect-" + stage
      const starts: Composition.StartInput[] = []
      const prompts: Schema.JsonObject[] = []
      const received = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const finished = Promise.withResolvers<void>()
      const plan = CustomCompositionFixture.plan("build")
      const transport = await installSseTransport(page, { server: SERVER })
      await mockWorkspace(page, {
        name: "Reconnect " + stage,
        directory,
        sessions: [],
        profiles: [],
        onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
        async onCompositionStart(input) {
          starts.push(input.body)
          if (stage !== "first-prompt" && starts.length === 1) {
            received.resolve()
            await release.promise
            finished.resolve()
          }
          return CustomCompositionFixture.startAnswer(input.body, directory, plan)
        },
        async onPrompt(input) {
          prompts.push(input.body)
          if (stage === "first-prompt" && prompts.length === 1) {
            received.resolve()
            await release.promise
            finished.resolve()
          }
        },
        seed: { tabs: [] },
      })
      await page.goto("/")
      await selectGlobalMode(page, "Custom")
      await page
        .locator('[data-component="home-project-row"]')
        .filter({ hasText: "Reconnect " + stage })
        .click()
      if (stage === "compose-adopt") await page.getByRole("tab", { name: "Compose", exact: true }).click()
      const surface = page.getByRole("region", {
        name: stage === "compose-adopt" ? "Custom composition" : "Start a Custom task",
        exact: true,
      })
      if (stage !== "compose-adopt")
        await surface
          .getByRole("textbox", { name: "Task instructions", exact: true })
          .fill("Keep this task through reconnect")
      await surface
        .getByRole("button", {
          name: stage === "compose-adopt" ? "Preview composition" : "Preview & start task",
          exact: true,
        })
        .click()
      const connection = await transport.waitForConnection()
      try {
        await surface
          .getByRole("button", {
            name: stage === "compose-adopt" ? "Create session" : "Start task session",
            exact: true,
          })
          .click()
        await received.promise
        await transport.disconnect()
        await transport.waitForConnection({ after: connection.id })
      } finally {
        release.resolve()
      }
      await finished.promise
      const retry = surface.getByRole("button", {
        name: stage === "first-prompt" ? "Retry sending task" : "Retry confirmation",
        exact: true,
      })
      await expect(retry).toBeEnabled()
      if (stage !== "compose-adopt")
        await expect(surface.getByRole("textbox", { name: "Task instructions", exact: true })).toHaveValue(
          "Keep this task through reconnect",
        )
      expect(starts).toHaveLength(1)
      expect(prompts).toHaveLength(stage === "first-prompt" ? 1 : 0)
      await retry.click()
      const id = starts[0]?.sessionID
      if (!id) throw new Error("Reconnect fixture requires the reserved Session ID")
      await expectPath(page, sessionHref(id))
      if (stage === "first-prompt") {
        expect(starts).toHaveLength(1)
        expect(prompts).toHaveLength(2)
        expect(prompts[1]?.id).toBe(prompts[0]?.id)
      }
      if (stage !== "first-prompt") {
        expect(starts).toHaveLength(2)
        expect(starts[1]).toEqual(starts[0])
      }
    },
  )
}

for (const retry of ["frozen", "edited"] as const) {
  test(`Custom creation ${retry} recovery preserves the correct request identity`, async ({ page }) => {
    const directory = "/custom/create-recovery"
    const starts: Composition.StartInput[] = []
    const plan = CustomCompositionFixture.plan("build")
    await mockWorkspace(page, {
      name: "Recover creation",
      directory,
      sessions: [],
      profiles: [],
      onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
      onCompositionStart(input) {
        starts.push(input.body)
        if (starts.length === 1) return { status: 503, body: { message: "Response lost" } }
        return CustomCompositionFixture.startAnswer(input.body, directory, plan)
      },
      onPrompt: () => {},
      seed: { tabs: [] },
    })
    await page.goto("/")
    await selectGlobalMode(page, "Custom")
    await page.locator('[data-component="home-project-row"]').filter({ hasText: "Recover creation" }).click()
    const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
    await use.getByRole("button", { name: "Preview & start task", exact: true }).click()
    await use.getByRole("button", { name: "Create empty session", exact: true }).click()
    await expect(use.getByRole("button", { name: "Retry confirmation", exact: true })).toBeVisible()
    if (retry === "edited") {
      await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("A different task")
      await expect(use.getByRole("button", { name: "Preview & start task", exact: true })).toBeVisible()
      await use.getByRole("button", { name: "Preview & start task", exact: true }).click()
      await use.getByRole("button", { name: "Start task session", exact: true }).click()
    } else {
      await use.getByRole("button", { name: /^Plan\b/ }).click()
      await page.reload()
      await use.getByRole("button", { name: "Retry confirmation", exact: true }).click()
    }
    await expect.poll(() => starts.length).toBe(2)
    await expectPath(page, sessionHref(starts[1].sessionID!))
    expect(starts).toHaveLength(2)
    if (retry === "edited") expect(starts[1].sessionID).not.toBe(starts[0].sessionID)
    else expect(starts[1]).toEqual(starts[0])
  })
}

test("Custom attachments upload the selected CSV bytes and retain the resulting path after reload", async ({
  page,
}) => {
  const directory = "/custom/upload-bytes"
  const writes: { path: string; directory: string; body: string }[] = []
  const prompts: { files?: { uri: string; name: string }[] }[] = []
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9FkAAAAASUVORK5CYII="
  const plan = CustomCompositionFixture.plan("build")
  await mockWorkspace(page, {
    name: "Upload bytes",
    directory,
    sessions: [],
    onFileWrite(write) {
      if (write.path.endsWith("/failed.csv")) throw new Error("Fixture upload failed")
      writes.push(write)
    },
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
    onCompositionStart: (input) => CustomCompositionFixture.startAnswer(input.body, directory, plan),
    onPrompt: (input) => void prompts.push(input.body as (typeof prompts)[number]),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Upload bytes" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Analyze the selected CSV")
  await use
    .locator('input[type="file"]')
    .setInputFiles({ name: "failed.csv", mimeType: "text/csv", buffer: Buffer.from("fail") })
  await expect(use.getByRole("alert")).toContainText("Upload failed")
  await expect(use.getByRole("button", { name: "Remove material failed.csv", exact: true })).toHaveCount(0)
  await use.locator('input[type="file"]').setInputFiles([
    {
      name: "sales.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("item,amount\nselected,123\n"),
    },
    { name: "pixel.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") },
  ])
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ directory, body: "item,amount\nselected,123\n" })
  expect(writes[0]?.path).toMatch(/\/uploads\/[0-9a-f-]+\/sales\.csv$/)
  await expect(use.getByText("sales.csv", { exact: true })).toBeVisible()
  await expect(use.getByText("pixel.png", { exact: true })).toBeVisible()
  await page.reload()
  await expect(use.getByText("pixel.png", { exact: true })).toBeVisible()
  await expect(use.getByText("sales.csv", { exact: true })).toBeVisible()
  await use.getByRole("button", { name: "Preview & start task", exact: true }).click()
  await use.getByRole("button", { name: "Start task session", exact: true }).click()
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]?.files).toEqual([
    { uri: `file://${writes[0]?.path}`, name: "sales.csv" },
    { uri: `data:image/png;base64,${png}`, name: "pixel.png" },
  ])
})

test("Custom CAS keeps the original edit revision after an external change and tab remount", async ({ page }) => {
  const initial = CustomProfileFixture.info("build", {
    name: "Concurrent team",
    relativePath: "concurrent.yaml",
    description: "Original",
    revision: revA,
  })
  let current = initial
  const requests: { baseRevision?: string }[] = []
  await mockWorkspace(page, {
    name: "CAS remount",
    directory: "/custom/cas-remount",
    sessions: [],
    profiles: () => [current],
    onProfileApply(input) {
      requests.push(input.body)
      if (input.body.baseRevision !== current.revision)
        return {
          status: 409,
          body: { _tag: "ConflictError", resource: current.relativePath, message: "Revision changed" },
        }
      return CustomProfileFixture.infoAnswer(current)
    },
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "CAS remount" }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Concurrent team (concurrent.yaml)", exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue("Original")
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill("My unsaved edit")
  current = CustomProfileFixture.info("build", {
    name: "Concurrent team",
    relativePath: "concurrent.yaml",
    description: "External change",
    revision: revB,
  })
  await page.getByRole("tab", { name: "Use", exact: true }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()
  await expect(profile.getByRole("button", { name: "Overwrite profile", exact: true })).toBeEnabled()
  await profile.getByRole("button", { name: "Overwrite profile", exact: true }).click()
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]?.baseRevision).toBe(revA)
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    "My unsaved edit",
  )
  await expect(profile.getByRole("button", { name: "Reload profile", exact: true })).toBeVisible()
})

test("Custom profile switching requires an explicit discard of a dirty composition draft", async ({ page }) => {
  const saved = CustomProfileFixture.info("build", { name: "Other team", relativePath: "other.yaml" })
  await mockWorkspace(page, { name: "Keep dirty draft", sessions: [], profiles: [saved], seed: { tabs: [] } })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Keep dirty draft" }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill("Keep my work")
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Other team (other.yaml)", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Unsaved composition draft", exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Keep editing", exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue("Keep my work")
  await page.reload()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue("Keep my work")
  await page.getByRole("tab", { name: "Use", exact: true }).click()
  await page.getByRole("button", { name: "New composition", exact: true }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Keep editing", exact: true }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue("Keep my work")
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Other team (other.yaml)", exact: true }).click()
  await dialog.getByRole("button", { name: "Discard and continue", exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue("Other team")
})

test("Surface 2: Compose Workspace wires real role bindings, workflow diagnostics, MCP Profile gate, and draft reload", async ({
  page,
}, testInfo) => {
  const directory = "/custom/compose-team"
  const plans: Composition.CompositionInput[] = []
  const writes: unknown[] = []
  const removals: string[] = []
  const savedProfiles: CustomProfile.Info[] = []
  const reviewer = reviewerAgent()
  const workflow = reviewWorkflow()
  const prompt = promptFixture("project", directory)
  const skill = skillFixture(directory)
  const mcp = mcpFixture()

  await mockWorkspace(page, {
    name: "Compose Team",
    directory,
    project: { id: "proj_compose_team" },
    sessions: [],
    profiles: () => savedProfiles,
    agentAssets: [reviewer],
    promptAssets: [prompt],
    skillAssets: [skill],
    commandAssets: [commandFixture(directory)],
    workflowAssets: [workflow],
    mcpAssets: [mcp],
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(CustomCompositionFixture.plan("build"))
    },
    onProfileApply(input) {
      writes.push(input.body)
      const info = new CustomProfile.Info({
        kind: "custom-profile",
        name: input.body.candidate.name,
        description: input.body.candidate.description,
        relativePath: input.body.candidate.relativePath,
        revision: CustomProfile.Revision.make(revD),
        profile: input.body.candidate.profile,
      })
      savedProfiles.splice(0, savedProfiles.length, info)

      return CustomProfileFixture.infoAnswer(info)
    },
    onProfileRemove(input) {
      removals.push(input.body.relativePath)
      savedProfiles.splice(0, savedProfiles.length)

      return { status: 200, body: { relativePath: input.body.relativePath, referencingProfiles: [] } }
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Compose Team" }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()

  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  // Select workflow BEFORE adding reviewer -> diagnoses both missing member and root-only mismatch!
  const workflowSection = compose.getByRole("region", { name: "Workflow", exact: true })
  await workflowSection.getByRole("group", { name: "Select workflow", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${workflow.name} (${workflow.relativePath})`, exact: true }).click()
  await expect(workflowSection.getByText("Missing executor member: reviewer", { exact: true })).toBeVisible()
  await expect(
    workflowSection.getByText("build is the root agent; workflow steps must target a declared executor member.", {
      exact: true,
    }),
  ).toBeVisible()

  // Add reviewer member -> s1 matches!
  const definitions = compose.getByRole("region", { name: "Agent definitions", exact: true })
  await definitions.getByRole("button", { name: "Add executor", exact: true }).click()
  await expect(workflowSection.getByText("Executor matched", { exact: true })).toBeVisible()

  // Equip reviewer role with a Project-scoped Prompt!
  const bindingsSection = compose.getByRole("region", { name: "Per-role equipment", exact: true })
  await bindingsSection.getByRole("button", { name: /reviewer \(0\)/ }).click()
  await expect(bindingsSection.getByText("Consumer key: agents/reviewer", { exact: true })).toBeVisible()
  await bindingsSection.getByRole("button", { name: "Project", exact: true }).click()
  await bindingsSection.getByRole("button", { name: "Mount to role", exact: true }).first().click()
  await expect(
    bindingsSection.locator("li").filter({ hasText: "Unmount" }).getByText("shared/review.md", { exact: true }),
  ).toBeVisible()
  await bindingsSection.getByRole("button", { name: "Skills", exact: true }).click()
  await bindingsSection.getByRole("button", { name: "Location", exact: true }).click()
  await bindingsSection.getByRole("button", { name: "Mount to role", exact: true }).click()
  await expect(
    bindingsSection.locator("li").filter({ hasText: "Unmount" }).getByText(skill.relativePath, { exact: true }),
  ).toBeVisible()

  // Preview sends REAL bindings (never hardcoded `{}`) and workflow ref!
  await compose.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect.poll(() => plans.length).toBe(1)
  expect(plans[0]).toMatchObject({
    source: "temporary",
    workflow: { kind: "workflow", relativePath: workflow.relativePath, revision: workflow.revision },
    bindings: {
      "agents/reviewer": {
        prompts: [
          {
            kind: "prompt",
            relativePath: "shared/review.md",
            revision: revB,
            target: { scope: "project", root: `${directory}/.omnixa/prompts` },
          },
        ],
        skills: [
          {
            kind: "skill",
            relativePath: skill.relativePath,
            revision: skill.revision,
            target: skill.target,
          },
        ],
      },
    },
  })

  // Adding MCP binding blocks TemporaryInput preview (never silently drops MCP) and requires saving Profile.
  const mcpSection = compose.getByRole("region", { name: "External capabilities (MCP)", exact: true })
  await mcpSection.getByRole("group", { name: "Bind from saved MCP asset", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${mcp.name} (${mcp.relativePath})`, exact: true }).click()
  await mcpSection.getByRole("textbox", { name: "Command and args", exact: true }).fill("npx docs-mcp")
  await mcpSection.getByRole("button", { name: "Add MCP binding", exact: true }).click()
  await compose.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(
    compose.getByText("Save profile before previewing or starting with MCP bindings.", { exact: true }),
  ).toBeVisible()
  expect(plans).toHaveLength(1)

  // Save Profile with full bindings + workflow + mcpBindings, then verify Location-scoped delete!
  const profileSection = compose.getByRole("region", { name: "Custom profiles", exact: true })
  await profileSection.getByRole("textbox", { name: "Profile name", exact: true }).fill("Review Team")
  await profileSection.getByRole("textbox", { name: "Profile path", exact: true }).fill("team/review.yaml")
  await page.screenshot({ path: testInfo.outputPath("surface2-compose-workspace.png") })

  await profileSection.getByRole("button", { name: "Save profile", exact: true }).click()
  await expect(profileSection.getByText("Saved profile ready.", { exact: true })).toBeVisible()
  expect(writes).toHaveLength(1)

  // Reload page: persisted Compose draft stays on Compose tab with profile intact.
  await page.reload()
  await expect(page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ })).toHaveAttribute("aria-selected", "true")

  // Delete Profile via Location-scoped POST /custom-profile/delete without a Session.
  await profileSection.getByRole("button", { name: "Delete profile", exact: true }).click()
  await profileSection.getByRole("alert").getByRole("button", { name: "Delete profile", exact: true }).click()
  await expect.poll(() => removals).toEqual(["team/review.yaml"])
})

test("Custom AI drafts carry the selected location and composition identities without executing", async ({ page }) => {
  const directory = "/custom/ai-draft-context"
  const profile = aiDraftProfile(directory)
  const profileRead = Promise.withResolvers<void>()
  const releaseProfile = Promise.withResolvers<void>()
  const mutations: string[] = []

  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const pathname = new URL(request.url()).pathname
    if (/^\/(?:custom-(?:composition|profile)|api\/session)(?:\/|$)/.test(pathname)) mutations.push(pathname)
  })

  await mockWorkspace(page, {
    name: "AI Draft Context",
    directory,
    project: { id: "proj_ai_draft_context" },
    sessions: [],
    profiles: [profile],
    onProfileContent: async () => {
      profileRead.resolve()
      await releaseProfile.promise
      return CustomProfileFixture.infoAnswer(profile)
    },
    agentAssets: [reviewerAgent()],
    promptAssets: [promptFixture("project", directory)],
    skillAssets: [skillFixture(directory)],
    commandAssets: [commandFixture(directory)],
    workflowAssets: [reviewWorkflow()],
    mcpAssets: [mcpFixture()],
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "AI Draft Context" }).click()

  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.getByRole("button", { name: /AI Review Team/ }).click()
  const discuss = use.getByRole("button", { name: "Discuss in Chat", exact: true })
  await profileRead.promise
  try {
    await expect(discuss).toBeDisabled()
    expect(mutations).toEqual([])
  } finally {
    releaseProfile.resolve()
  }
  await expect(discuss).toBeEnabled()
  await discuss.click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  const draftURL = page.url()
  const draftText = await expectAiDraftContext(page, directory, profile)
  expect(mutations).toEqual([])
  await expect
    .poll(async () => {
      const documents = await page.evaluate(async () => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("omnixa-drafts", 1)
          request.addEventListener("success", () => resolve(request.result))
          request.addEventListener("error", () => reject(request.error))
        })
        try {
          return await new Promise<unknown[]>((resolve, reject) => {
            const request = database.transaction("documents", "readonly").objectStore("documents").getAll()
            request.addEventListener("success", () => resolve(request.result))
            request.addEventListener("error", () => reject(request.error))
          })
        } finally {
          database.close()
        }
      })
      return Schema.decodeUnknownSync(Schema.Array(Schema.String))(documents).some((document) =>
        document.includes(JSON.stringify(draftText)),
      )
    })
    .toBe(true)
  await page.reload()
  await expect(page).toHaveURL(draftURL)
  expect(await expectAiDraftContext(page, directory, profile)).toBe(draftText)
  expect(mutations).toEqual([])

  await page.goBack()
  await expect(use).toBeVisible()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  const profileSection = compose.getByRole("region", { name: "Custom profiles", exact: true })
  await profileSection.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "AI Review Team (team/ai-review.yaml)", exact: true }).click()
  await expect(profileSection.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(profile.name)
  await expect(profileSection.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(
    profile.relativePath,
  )
  await compose.getByRole("button", { name: "Draft with AI in Chat", exact: true }).click()
  const composeDraftText = await expectAiDraftContext(page, directory, profile)
  const composeDraftURL = page.url()
  const agent = page.locator('[data-component="composer"]').getByRole("button", { name: "Choose agent", exact: true })
  await expect(agent).toContainText("meta")
  await page.reload()
  await expect(page).toHaveURL(composeDraftURL)
  expect(await expectAiDraftContext(page, directory, profile)).toBe(composeDraftText)
  await expect(agent).toContainText("meta")
  await agent.click()
  await page.getByRole("menuitemradio", { name: "plan", exact: true }).click()
  await expect(agent).toContainText("plan")
  expect(mutations).toEqual([])
  await page.reload()
  await expect(page).toHaveURL(composeDraftURL)
  expect(await expectAiDraftContext(page, directory, profile)).toBe(composeDraftText)
  await expect(agent).toContainText("plan")
  expect(mutations).toEqual([])
})

test("Custom keeps the task and opens no draft when the prefilled write is aborted", async ({ page }) => {
  const errors: string[] = []
  const mutations: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (request.method() === "POST" && /^\/(?:custom-(?:composition|profile)|api\/session)(?:\/|$)/.test(path))
      mutations.push(path)
  })
  await mockWorkspace(page, { name: "Refused draft", sessions: [], seed: { tabs: [] } })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Refused draft" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const task = use.getByRole("textbox", { name: "Task instructions", exact: true })
  const discuss = use.getByRole("button", { name: "Discuss in Chat", exact: true })
  await task.fill("Keep this task when storage fails")
  await expect(discuss).toBeEnabled()
  const url = page.url()
  const tabs = page.locator("[data-titlebar-tab-slot]")
  const titles = await tabs.allTextContents()
  await using write = await abortNextDraftWrite(page)
  await discuss.click()
  expect(await write.evaluate((state) => state.aborted)).toMatch(/^omnixa\.draft\..+:draft:prompt$/)
  await expect(page).toHaveURL(url)
  await expect(page.getByText("Request failed", { exact: true })).toBeVisible()
  await expect(task).toHaveValue("Keep this task when storage fails")
  await expect(discuss).toBeEnabled()
  await expect(page.locator('[data-component="new-session"]')).toHaveCount(0)
  expect(await tabs.allTextContents()).toEqual(titles)
  expect(mutations).toEqual([])
  expect(errors).toEqual([])
})

test("Custom AI draft handoff discards held hydration after changing the selected project", async ({
  page,
}, testInfo) => {
  const directory = "/custom/draft-lifetime/original"
  const otherDirectory = "/custom/draft-lifetime/other"
  const received = Promise.withResolvers<{ key: string; empty: boolean }>()
  const release = Promise.withResolvers<void>()
  const resumed = Promise.withResolvers<string>()
  const mutations: string[] = []
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.exposeBinding("__holdCustomDraftHydration", async (_source, key: string, empty: boolean) => {
    received.resolve({ key, empty })
    await release.promise
  })
  await page.exposeBinding("__customDraftHydrationResumed", (_source, key: string) => {
    resumed.resolve(key)
  })
  await page.addInitScript(() => {
    const bindings: Window & {
      __holdCustomDraftHydration?: (key: string, empty: boolean) => Promise<void>
      __customDraftHydrationResumed?: (key: string) => Promise<void>
    } = window
    const hold = bindings.__holdCustomDraftHydration
    const notifyResumed = bindings.__customDraftHydrationResumed
    if (!hold || !notifyResumed) throw new Error("Custom draft hydration bindings must be installed")
    // oxlint-disable-next-line typescript/unbound-method -- get.call below supplies the native receiver.
    const get = IDBObjectStore.prototype.get
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key)
      if (this.name !== "documents" || typeof key !== "string" || !/^omnixa\.draft\..+:draft:prompt$/.test(key))
        return request
      const add = request.addEventListener.bind(request)
      Object.defineProperty(request, "addEventListener", {
        value(
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ) {
          if (listener === null) return
          if (type !== "success") return add(type, listener, options)
          return add(
            type,
            (event: Event) => {
              void hold(key, request.result === undefined).then(() => {
                if (typeof listener === "function") listener.call(request, event)
                else listener.handleEvent(event)
                void notifyResumed(key)
              })
            },
            options,
          )
        },
      })
      return request
    }
  })
  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const pathname = new URL(request.url()).pathname
    if (/^\/(?:custom-(?:composition|profile)|api\/session)(?:\/|$)/.test(pathname)) mutations.push(pathname)
  })
  await mockWorkspace(page, {
    name: "Original Custom draft owner",
    directory,
    project: { id: "proj_custom_draft_original" },
    projects: [
      project({ id: "proj_custom_draft_original", directory, name: "Original Custom draft owner" }),
      project({ id: "proj_custom_draft_other", directory: otherDirectory, name: "Other Custom draft owner" }),
    ],
    sessions: [],
    seed: {
      tabs: [],
      projects: {
        local: [
          { worktree: directory, expanded: true },
          { worktree: otherDirectory, expanded: true },
        ],
      },
    },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Original Custom draft owner" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const task = use.getByRole("textbox", { name: "Task instructions", exact: true })
  await task.fill("Keep the original Custom project input")
  const discuss = use.getByRole("button", { name: "Discuss in Chat", exact: true })
  await expect(discuss).toBeEnabled()
  const otherProject = page
    .locator('[data-component="home-project-row"]')
    .filter({ hasText: "Other Custom draft owner" })
  const tabs = page.locator("[data-titlebar-tab-slot]")
  const titles = await tabs.allTextContents()
  const customURL = page.url()
  try {
    await discuss.click()
    const hydration = await received.promise
    expect(hydration.key).toMatch(/^omnixa\.draft\..+:draft:prompt$/)
    expect(hydration.empty).toBe(true)
    await expect(page.locator('[data-component="new-session"]')).toHaveCount(0)
    const listed = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return (
        request.method() === "GET" &&
        url.pathname === "/custom-profile" &&
        url.searchParams.get("directory") === otherDirectory
      )
    })
    await otherProject.click()
    await listed
    await expect(otherProject).toHaveAttribute("aria-current", "page")
    await expect(task).toHaveValue("")
    await task.fill("Keep the other Custom project input")
    await expect(discuss).toBeEnabled()
    await expect(page).toHaveURL(customURL)
  } finally {
    release.resolve()
  }
  expect(await resumed.promise).toBe((await received.promise).key)
  // The empty draft has no asynchronous blob reads; one real task drains its hydration and newDraft continuations.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
          channel.port1.close()
          channel.port2.close()
          resolve()
        }
        channel.port2.postMessage(null)
      }),
  )
  const documents = await page.evaluate(
    async (key) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("omnixa-drafts", 1)
        request.addEventListener("success", () => resolve(request.result))
        request.addEventListener("error", () => reject(request.error))
      })
      try {
        return await new Promise<unknown>((resolve, reject) => {
          const request = database.transaction("documents").objectStore("documents").getAll(IDBKeyRange.only(key))
          request.addEventListener("success", () => resolve(request.result))
          request.addEventListener("error", () => reject(request.error))
        })
      } finally {
        database.close()
      }
    },
    (await received.promise).key,
  )
  const outcome = {
    hydration: await received.promise,
    hydrationResumed: await resumed.promise,
    route: page.url(),
    tabs: await tabs.allTextContents(),
    documents,
    mutations,
  }
  await testInfo.attach("custom-draft-hydration-release.json", {
    body: JSON.stringify(outcome, null, 2),
    contentType: "application/json",
  })
  expect(outcome.tabs).toEqual(titles)
  expect(outcome.documents).toEqual([])
  expect(outcome.route).toBe(customURL)
  await expect(otherProject).toHaveAttribute("aria-current", "page")
  await expect(task).toHaveValue("Keep the other Custom project input")
  await expect(page.locator('[data-component="new-session"]')).toHaveCount(0)
  expect(mutations).toEqual([])
  expect(errors).toEqual([])
  await expect(page.getByText("Request failed", { exact: true })).toBeHidden()
})

test("Custom surfaces explain how to enable the server feature while disconnected", async ({ page }) => {
  const transport = await installSseTransport(page, { server: SERVER, manualReconnectHandshake: true })
  await mockWorkspace(page, {
    name: "Custom Feature Gate",
    directory: "/custom/feature-gate",
    sessions: [],
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Custom Feature Gate" }).click()

  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const guidance = /Set OMNIXA_CUSTOM_MODE=true on the server process before startup, then connect to it/
  const catalog = use.getByRole("region", { name: "My agents and teams", exact: true })
  const initial = await transport.waitForConnection()
  await expect(catalog).toBeVisible()
  await expect(use.getByText(guidance)).toHaveCount(0)
  await transport.disconnect()
  await expect(catalog.getByRole("status").filter({ hasText: guidance })).toBeVisible()
  await transport.waitForConnection({ after: initial.id })
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  await expectAppVisible(compose)
  await expect(compose.getByRole("status").filter({ hasText: guidance })).toBeVisible()
})

test("agent asset identity colors match both origin path and revision in Compose and Assets", async ({ page }) => {
  const cases = [
    { relativePath: "team/defined.md", revision: revA, expected: "#123456" },
    { relativePath: "team/stale.md", revision: revC, expected: "currentColor" },
    { relativePath: "team/unbound.md", revision: revA, expected: "currentColor" },
  ]
  await mockWorkspace(page, {
    name: "Agent identity colors",
    directory: "/custom/agent-identity-colors",
    sessions: [],
    agents: [
      { ...Agent.Info.default(Agent.ID.make("build")), color: "error", originKind: "builtin" },
      {
        ...Agent.Info.default(Agent.ID.make("defined")),
        color: "#123456",
        originKind: "user",
        originRelativePath: "team/defined.md",
        originRevision: revA,
      },
      {
        ...Agent.Info.default(Agent.ID.make("stale")),
        color: "success",
        originKind: "user",
        originRelativePath: "team/stale.md",
        originRevision: revB,
      },
    ],
    agentAssets: cases.map((item) => ({
      ...reviewerAgent(),
      name: "build",
      relativePath: item.relativePath,
      revision: item.revision,
    })),
    seed: { tabs: [] },
  })
  await page.goto("/mode/custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Agent identity colors" }).click()
  await page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ }).click()
  const definitions = page.getByRole("region", { name: "Agent definitions", exact: true })
  for (const item of cases) {
    const icon = definitions
      .getByRole("listitem")
      .filter({ hasText: item.relativePath })
      .locator('[data-slot="icon-svg"]')
    await expect(icon).toHaveCSS("--omnxa-core-color", item.expected)
    expect(await icon.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0)
  }
  await page.getByRole("tab", { name: "Assets", exact: true }).click()
  const assets = page.getByRole("region", { name: "Asset library", exact: true })
  for (const item of cases) {
    await assets.getByRole("button").filter({ hasText: item.relativePath }).click()
    const icon = assets.getByRole("heading", { name: "build", exact: true }).locator('[data-slot="icon-svg"]')
    await expect(icon).toHaveCSS("--omnxa-core-color", item.expected)
    expect(await icon.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0)
  }
})

test("Surface 3: Asset Library covers 7 kinds, paired scopes, snapshotsComplete=false warning, and Plugin 4-way separation", async ({
  page,
}, testInfo) => {
  const directory = "/custom/assets-lib"
  const referenceQueries: { kind: string; path: string; scope?: string; targetRoot?: string }[] = []
  const assetRemovals: { kind: string; relativePath: string; target?: { scope: string; root: string } }[] = []
  const promptGlobal = promptFixture("global", directory)
  const prompts = [promptFixture("location", directory), promptGlobal]

  await mockWorkspace(page, {
    name: "Assets Lib",
    directory,
    project: { id: "proj_assets_lib" },
    sessions: [],
    agentAssets: [reviewerAgent()],
    promptAssets: () => prompts,
    skillAssets: [skillFixture(directory)],
    commandAssets: [commandFixture(directory)],
    workflowAssets: [reviewWorkflow()],
    mcpAssets: [mcpFixture()],
    pluginAssets: [pluginFixture()],
    pluginBridged: [bridgedPlugin()],
    plugins: [
      { id: "builtin-git", source: { type: "builtin" }, features: { server: true }, state: { status: "active" } },
    ],
    onCompositionReferences(input) {
      referenceQueries.push({
        kind: input.kind,
        path: input.path,
        scope: input.scope,
        targetRoot: input.targetRoot,
      })

      return {
        status: 200,
        body: {
          profiles: [],
          snapshots: [],
          snapshotsComplete: false,
        },
      }
    },
    onAssetRemove(input) {
      assetRemovals.push({ kind: input.kind, relativePath: input.relativePath, target: input.target })
      const index = prompts.findIndex(
        (item) => item.relativePath === input.relativePath && item.target?.scope === input.target?.scope,
      )

      if (index >= 0) prompts.splice(index, 1)
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Assets Lib" }).click()
  await page.getByRole("tab", { name: "Assets", exact: true }).click()

  const assets = page.getByRole("region", { name: "Asset library", exact: true })
  await expect(assets).toBeVisible()
  // Exactly 7 asset kinds; CustomProfile is not listed in Asset Library.
  await expect(assets.getByRole("tab")).toHaveCount(7)
  // Agent tab must NOT show owner scope selector.
  await expect(assets.getByRole("group", { name: "Owner scope", exact: true })).toHaveCount(0)

  // Switch to Prompts -> Owner scope selector appears -> select Global -> check references passes paired scope + targetRoot!
  await assets.getByRole("tab", { name: "Prompts", exact: true }).click()
  const scopeGroup = assets.getByRole("group", { name: "Owner scope", exact: true })
  await expect(scopeGroup).toBeVisible()
  await scopeGroup.getByRole("button", { name: "Global", exact: true }).click()
  await assets.getByRole("button", { name: /review-global/ }).click()
  await assets.getByRole("button", { name: "Check references", exact: true }).click()

  // snapshotsComplete=false MUST display warning alert and NEVER claim "No profiles or readable session snapshots".
  await expect(
    assets.getByText(
      "Some historical session snapshots could not be read reliably. Reference counts may be incomplete; do not assume zero references.",
      { exact: true },
    ),
  ).toBeVisible()
  await expect(
    assets.getByText("No profiles or readable session snapshots reference this asset.", { exact: true }),
  ).toHaveCount(0)
  expect(referenceQueries).toEqual([
    {
      kind: "prompt",
      path: "shared/review.md",
      scope: "global",
      targetRoot: "/global/.omnixa/prompts",
    },
  ])

  await page.screenshot({ path: testInfo.outputPath("surface3-asset-library-prompts.png") })

  // Delete Global prompt via Location-scoped endpoint carrying paired target.
  await assets.getByRole("button", { name: "Delete asset", exact: true }).click()
  await assets.getByRole("alert").getByRole("button", { name: "Delete asset", exact: true }).click()
  await expect
    .poll(() => assetRemovals)
    .toEqual([
      {
        kind: "prompt",
        relativePath: "shared/review.md",
        target: { scope: "global", root: "/global/.omnixa/prompts" },
      },
    ])

  // Switch to Plugins -> verify 4-way separation (saved definitions, external bridged, runtime server plugins, GUI note).
  await assets.getByRole("tab", { name: "Plugins", exact: true }).click()
  await expect(assets.getByRole("group", { name: "Owner scope", exact: true })).toHaveCount(0)
  await expect(assets.getByText("Saved plugin asset definitions", { exact: true })).toBeVisible()
  await expect(
    assets.getByText("External discovered entries (read-only · not installed)", { exact: true }),
  ).toBeVisible()
  await expect(assets.getByText("external-codex-skill", { exact: true })).toBeVisible()
  await expect(assets.getByText("Active server runtime plugins (read-only)", { exact: true })).toBeVisible()
  await expect(assets.getByText("builtin-git", { exact: true })).toBeVisible()
  await expect(
    assets.getByText("GUI extensions are managed separately under Settings → Extensions.", { exact: true }),
  ).toBeVisible()
  await assets.getByRole("button", { name: /lint-plugin/ }).click()
  await expect(
    assets.getByText("Plugin assets are not mountable directly into compositions.", { exact: true }),
  ).toBeVisible()
})

test("editing a Session's saved Profile preserves bindings and capabilities absent from the snapshot", async ({
  page,
}) => {
  const { directory, sessionID, profile, snapshot } = CustomProfileFixture.sessionWithSavedProfile()
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []

  await mockWorkspace(page, {
    name: "Edit from session",
    directory,
    sessions: [{ id: sessionID, title: "Review", mode: "custom", agent: "plan" }],
    compositions: { [sessionID]: snapshot },
    profiles: [profile],
    onProfileApply(input) {
      writes.push(input.body)

      return {
        status: 409,
        body: Schema.encodeSync(Schema.toCodecJson(ConflictError))(
          new ConflictError({ resource: profile.relativePath, message: "Changed" }),
        ),
      }
    },
  })
  // A persisted Compose tab can already own an editor while the discard dialog is open.
  await page.goto("/mode/custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Edit from session" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  const description = compose.getByRole("textbox", { name: "Profile description", exact: true })
  await description.fill("Discard this draft")
  await expect(page.getByRole("tab", { name: "Compose Unsaved edits", exact: true, selected: true })).toBeVisible()
  await expect(description).toHaveValue("Discard this draft")

  await page.goto(sessionHref(sessionID))
  await page.locator('summary[aria-label="Adopted composition"]').click()
  const preview = compose.getByRole("button", { name: "Preview composition", exact: true })
  const chat = compose.getByRole("button", { name: "Draft with AI in Chat", exact: true })

  const content = await holdRoute(
    page,
    (url) =>
      url.origin === SERVER &&
      url.pathname === "/custom-profile/content" &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("path") === profile.relativePath,
    { method: "GET" },
  )

  try {
    await page.getByRole("button", { name: "Edit in Compose workspace", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Unsaved composition draft", exact: true })
    await dialog.getByRole("button", { name: "Discard and continue", exact: true }).click()
    await content.arrived
    await expect(description).toBeDisabled()
    await expect(preview).toBeDisabled()
    await expect(chat).toBeDisabled()
  } finally {
    content.release()
  }

  await expect(description).toHaveValue(profile.description)
  expect(content.requests).toHaveLength(1)
  await expect(chat).toBeEnabled()
  await preview.click()
  await expect(
    compose.getByText("Save profile before previewing or starting with MCP bindings.", { exact: true }),
  ).toBeVisible()
  const nextDescription = "Only change the description"
  await description.fill(nextDescription)
  await compose.getByRole("button", { name: "Overwrite profile", exact: true }).click()
  await expect(compose.getByRole("button", { name: "Reload profile", exact: true })).toBeVisible()
  expect(writes).toEqual([
    {
      baseRevision: profile.revision,
      overwrite: true,
      candidate: {
        name: profile.name,
        relativePath: profile.relativePath,
        description: nextDescription,
        profile: Struct.assign(profile.profile, { description: nextDescription }),
      },
    },
  ])
})

for (const original of ["changed", "missing"] as const) {
  test(`a Session snapshot opens as a new draft when its saved Profile is ${original}`, async ({ page }) => {
    const { directory, sessionID, profile, snapshot } = CustomProfileFixture.sessionWithSavedProfile()

    const profiles =
      original === "changed"
        ? [CustomProfileFixture.info("build", { relativePath: profile.relativePath, revision: revC })]
        : []

    const plans: Composition.CompositionInput[] = []
    const writes: (typeof CustomProfileApplyPayload.Type)[] = []

    await mockWorkspace(page, {
      name: "Recover from session",
      directory,
      sessions: [{ id: sessionID, title: "Review", mode: "custom", agent: "plan" }],
      compositions: { [sessionID]: snapshot },
      profiles: () => profiles,
      onCompositionPlan(input) {
        plans.push(input.body)

        return CustomCompositionFixture.planAnswer(CustomCompositionFixture.plan("plan"))
      },
      onProfileApply(input) {
        writes.push(input.body)
        const saved = CustomProfileFixture.info("plan", Struct.assign(input.body.candidate, { revision: revD }))
        profiles.push(saved)

        return CustomProfileFixture.infoAnswer(saved)
      },
    })

    await page.goto(sessionHref(sessionID))
    await page.locator('summary[aria-label="Adopted composition"]').click()
    await page.getByRole("button", { name: "Edit in Compose workspace", exact: true }).click()
    const compose = page.getByRole("region", { name: "Custom composition", exact: true })
    const name = compose.getByRole("textbox", { name: "Profile name", exact: true })
    const path = compose.getByRole("textbox", { name: "Profile path", exact: true })
    await expect(page.getByRole("tab", { name: "Compose Unsaved edits", exact: true, selected: true })).toBeVisible()
    await expect(name).toHaveValue("")
    await expect(path).toHaveValue("")
    await expect(compose.getByRole("button", { name: "Delete profile", exact: true })).toHaveCount(0)
    await compose.getByRole("button", { name: "Preview composition", exact: true }).click()
    await expect(compose.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
    expect(plans).toMatchObject([{ source: "temporary", root: profile.profile.root }])

    await name.fill("Recovered team")
    await path.fill(profile.relativePath)
    await expect(compose.getByRole("button", { name: "Overwrite profile", exact: true })).toHaveCount(0)
    await expect(compose.getByRole("button", { name: "Save profile", exact: true })).toBeEnabled()
    await path.fill("team/recovered.yaml")
    await compose.getByRole("button", { name: "Save profile", exact: true }).click()
    await expect(compose.getByText("Saved profile ready.", { exact: true })).toBeVisible()
    expect(writes).toMatchObject([
      { overwrite: false, candidate: { relativePath: "team/recovered.yaml", profile: { root: profile.profile.root } } },
    ])
    expect(writes[0]?.baseRevision).toBeUndefined()
  })
}

test("Surface 4: Session Detail separates adopted Snapshot from actual participants and opens Compose draft without mutating history", async ({
  page,
}, testInfo) => {
  const worktree = "/custom/session-detail"
  const directory = `${worktree}/sandbox`
  const plans: string[] = []
  const rootID = "ses_custom_detail_root"
  const childID = "ses_custom_detail_child"
  const reviewer = { ...reviewerAgent(), name: "Code Reviewer", relativePath: "team/code-reviewer.md" }
  const workflow = reviewWorkflow()
  const now = Date.now()

  const snapshot = new Composition.SnapshotV2({
    version: 2,
    sessionID: rootID,
    digest: Composition.Digest.make(revA),
    profilePath: "team/review.yaml",
    profileRevision: Composition.Revision.make(revB),
    createdAt: now,
    data: new Composition.SnapshotDataV2({
      root: new Composition.BuiltinRoot({ source: "builtin", id: "build", revision: Composition.Revision.make(revA) }),
      agents: [],
      executors: [
        {
          id: Agent.ID.make(reviewer.name),
          relativePath: reviewer.relativePath,
          revision: Composition.Revision.make(reviewer.revision),
          info: Schema.decodeUnknownSync(Agent.Info)({
            id: reviewer.name,
            name: reviewer.name,
            description: reviewer.description,
            mode: "subagent",
            permissions: [],
            request: { settings: {}, headers: {}, body: {} },
            hidden: false,
            handoffs: [],
          }),
        },
      ],
      workflow: new Composition.WorkflowInfo({
        relativePath: workflow.relativePath,
        revision: Composition.Revision.make(workflow.revision),
        name: workflow.name,
        description: workflow.description,
        steps: [new WorkflowAsset.StepDef({ id: "s1", name: "Review", agent: "reviewer", next: "END" })],
      }),
      bindings: {
        "agents/code-reviewer": new Composition.SnapshotBindingData({
          instructions: [],
          prompts: [
            { relativePath: "shared/review.md", revision: Composition.Revision.make(revB), content: "Review." },
          ],
          skills: [],
          commands: [],
        }),
      },
      instructions: [],
      prompts: [],
      skills: [],
      tools: new Composition.SnapshotToolInfo({
        fingerprints: [],
        catalogDigest: Composition.Digest.make(revA),
        catalog: [],
      }),
    }),
  })

  const rootSession = session({ id: rootID, title: "Custom Review Run", directory, mode: "custom", agent: "build" })
  const childSession = session({
    id: childID,
    parentID: rootID,
    title: "Reviewer child run",
    directory,
    mode: "custom",
    agent: "reviewer",
  })

  const childPermissions: PermissionRequest[] = [
    {
      id: "per_child_1",
      sessionID: childID,
      action: "bash",
      resources: ["npm test"],
    },
  ]

  await mockWorkspace(page, {
    name: "Session Detail Project",
    directory,
    project: { id: "proj_session_detail", worktree, canonical: worktree, sandboxes: [directory] },
    onCompositionPlan(input) {
      plans.push(input.directory)
      return CustomCompositionFixture.planAnswer(CustomCompositionFixture.plan("build"))
    },
    sessions: [rootSession, childSession],
    compositions: { [rootID]: snapshot },
    permissions: childPermissions,
    sessionPermissions: { [childID]: childPermissions },
    tasks: [
      new SessionTask.Info({
        id: "task_1",
        sessionID: rootID,
        content: "Audit modified modules",
        status: "in_progress",
        priority: "high",
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }),
    ],
    workflows: {
      [rootID]: {
        run: {
          id: "wfr_1",
          sessionID: rootID,
          snapshotDigest: revA,
          workflowName: workflow.name,
          workflowRevision: workflow.revision,
          status: "running",
          revision: 1,
          timeCreated: now,
          timeUpdated: now,
        },
        steps: [
          {
            id: "wfs_1",
            runId: "wfr_1",
            stepId: "s1",
            agentId: "reviewer",
            status: "running",
            attempt: 2,
            revision: 1,
            childSessionId: childID,
            timeCreated: now,
          },
        ],
      },
    },
    onCompositionHealth: () => ({
      status: 200,
      body: {
        status: "degraded",
        diagnostics: [{ code: "stale", severity: "warning", message: "reviewer.md has a newer revision." }],
        staleRevisions: [],
      },
    }),
    seed: {
      projects: { local: [{ worktree, expanded: true }] },
      lastProject: { local: worktree },
      tabs: [{ session: rootID }],
    },
  })

  await page.goto(sessionHref(rootID))
  // Pending child permission renders in the canonical owning Session Composer request dock.
  await expectAppVisible(page.getByText("Permission required", { exact: true }))

  // Session header has NO asset library buttons piled into it.
  await expect(page.getByRole("banner").getByRole("button", { name: /Asset|资产/i })).toHaveCount(0)

  // Expand Adopted composition summary -> shows configured vs actual counts separately.
  await page.locator('summary[aria-label="Adopted composition"]').click()
  const adoptedSummary = page.getByRole("region", { name: "Adopted composition", exact: true })
  await expect(adoptedSummary.getByText("Configured roles: 2", { exact: true })).toBeVisible()
  await expect(adoptedSummary.getByText("Actual execution records: 2", { exact: true })).toBeVisible()

  // Open right-sidebar Team configuration panel via the real session panel launcher.
  await openSidePanel(page, "Team configuration")
  const panel = page.locator('[data-component="session-composition-panel"]')
  await expect(panel).toBeVisible()
  await expect(panel.getByText("Configured roles: 2", { exact: true })).toBeVisible()
  await expect(panel.getByText("Execution records: 2", { exact: true })).toBeVisible()
  await expect(panel.getByText("Prompts: 1 · Skills: 0 · Commands: 0", { exact: true })).toBeVisible()
  await expect(
    panel.getByText("Waiting for approval or reply in the owning session composer.", { exact: true }).first(),
  ).toBeVisible()
  await expect(panel.getByText("Attempts / turns: 2", { exact: true })).toBeVisible()

  // On-demand freshness check shows drift without mutating current session.
  await panel.getByRole("button", { name: "Check latest definition", exact: true }).click()
  await expect(panel.getByText("Newer asset revisions or warnings exist.", { exact: true })).toBeVisible()
  await expect(panel.getByText("reviewer.md has a newer revision.", { exact: true })).toBeVisible()

  await page.screenshot({ path: testInfo.outputPath("surface4-session-team-panel.png") })

  // Edit in Compose workspace stages snapshot into Compose tab without mutating current session.
  await adoptedSummary.getByRole("button", { name: "Edit in Compose workspace", exact: true }).click()
  await expectPath(page, "/mode/custom")
  const footerLocation = page.getByRole("contentinfo").getByRole("button", { name: /^New session location/ })
  await expect(footerLocation).toContainText("sandbox")
  await footerLocation.click()
  await expect(page.getByRole("dialog", { name: "New session location", exact: true }).locator("code")).toHaveText(
    directory,
  )
  await page.keyboard.press("Escape")
  await expect(page.getByRole("tab", { name: /^Compose(?: Unsaved edits)?$/ })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("region", { name: "Custom composition", exact: true })).toBeVisible()
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  await compose.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect.poll(() => plans).toEqual([directory])
  const description = compose.getByRole("textbox", { name: "Profile description", exact: true })
  await description.fill("Keep sandbox changes")

  const history = await holdRoute(
    page,
    (url) => url.origin === SERVER && url.pathname === `/api/session/${rootID}/message`,
    { method: "GET" },
  )

  try {
    await page.goto(sessionHref(rootID))
    await history.arrived
    await page.locator('summary[aria-label="Adopted composition"]').click()
    await expect(adoptedSummary.getByRole("button", { name: "Edit in Compose workspace", exact: true })).toBeEnabled()
  } finally {
    history.release()
  }

  await expectAppVisible(page.locator('[data-slot="session-timeline-scroll"] [data-session-title]'))
  await expect(adoptedSummary).toBeVisible()
  await adoptedSummary.getByRole("button", { name: "Edit in Compose workspace", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Unsaved composition draft", exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Keep editing", exact: true }).click()
  await expect(description).toHaveValue("Keep sandbox changes")
})

test("Responsive narrow viewport, dark theme, and Chinese locale render cleanly without horizontal overflow", async ({
  page,
}, testInfo) => {
  const directory = "/custom/responsive-zh"
  await mockWorkspace(page, {
    name: "中文自定义项目测试长名称",
    directory,
    project: { id: "proj_zh_narrow" },
    sessions: [],
    profiles: [CustomProfileFixture.info("build", { name: "代码审查与架构设计超长团队名称方案" })],
    seed: {
      tabs: [],
      locale: "zh",
      theme: { id: "oc-2", scheme: "dark" },
    },
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans")
  const rail = page.getByRole("navigation", { name: "模式", exact: true })
  const expand = page.getByRole("button", { name: "展开全局导航", exact: true })
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await expect(rail).toBeHidden()
  await expand.click()
  await rail.getByRole("button", { name: "自定义", exact: true }).click()
  await expect(rail).toBeHidden()
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await expect(page.getByRole("region", { name: "发起自定义任务", exact: true })).toBeVisible()

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow).toBeLessThanOrEqual(2)
  await page.screenshot({ path: testInfo.outputPath("surface1-narrow-dark-zh.png") })

  await page.getByRole("tab", { name: "组合工作页", exact: true }).click()
  await expect(page.getByRole("region", { name: "自定义组合", exact: true })).toBeVisible()
  const composeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(composeOverflow).toBeLessThanOrEqual(2)
  await page.screenshot({ path: testInfo.outputPath("surface2-narrow-dark-zh.png") })

  await page.getByRole("textbox", { name: "配置方案描述", exact: true }).fill("保留中文草稿")
  await expect(page.getByRole("tab", { name: "组合工作页 未保存", exact: true })).toBeVisible()
  await page.getByRole("tab", { name: "使用首页", exact: true }).click()
  await page.getByRole("button", { name: "新建组合", exact: true }).click()

  const dialog = page.getByRole("dialog", { name: "组合草稿尚未保存", exact: true })

  await expect(dialog).toBeVisible()
  await expect(dialog.getByText("要放弃未保存的修改并加载另一个组合吗？", { exact: true })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "放弃修改并继续", exact: true })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "继续编辑", exact: true })).toBeFocused()

  const dialogOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )

  expect(dialogOverflow).toBeLessThanOrEqual(2)
  await page.screenshot({ path: testInfo.outputPath("surface1-unsaved-dialog-narrow-dark-zh.png") })
  await dialog.getByRole("button", { name: "继续编辑", exact: true }).click()

  await page.getByRole("tab", { name: "资产库", exact: true }).click()
  await expect(page.getByRole("region", { name: "资产库", exact: true })).toBeVisible()
  const assetsOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(assetsOverflow).toBeLessThanOrEqual(2)
  await page.screenshot({ path: testInfo.outputPath("surface3-narrow-dark-zh.png") })
})

test("Slice 3: Use Home renders Hero composer above My Agents without nested catalog scroll, and Quick Asset Drawer restores focus on Escape", async ({
  page,
}) => {
  const directory = "/custom/slice3-use-hero"
  const assetRequests: string[] = []
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (/^\/(?:agent|prompt|skill|command|workflow|mcp|plugin)-asset/.test(pathname)) assetRequests.push(pathname)
  })

  await mockWorkspace(page, {
    name: "Slice 3 Use Hero",
    directory,
    project: { id: "proj_slice3_use" },
    sessions: [],
    profiles: [CustomProfileFixture.info("build", { name: "Docs Auditor" })],
    skillAssets: [
      {
        ...skillFixture(directory),
        target: { scope: "project", root: `${directory}/.omnixa/skills` },
      },
    ],
    seed: { tabs: [] },
  })

  await page.setViewportSize({ width: 1360, height: 900 })
  await page.goto("/mode/custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 3 Use Hero" }).click()

  const hero = page.locator('[data-component="custom-hero-composer"]')
  const catalog = page.locator('[data-component="custom-team-catalog"]')
  await expect(hero).toBeVisible()
  await expect(catalog).toBeVisible()

  // Hero composer appears above My Agents & Teams along a single vertical scroll axis (no inner catalog scrollbar).
  const geometry = await page.evaluate(() => {
    const heroBox = document.querySelector('[data-component="custom-hero-composer"]')?.getBoundingClientRect()
    const catalogEl = document.querySelector('[data-component="custom-team-catalog"]')
    const catalogBox = catalogEl?.getBoundingClientRect()
    const overflowY = catalogEl ? getComputedStyle(catalogEl).overflowY : ""
    return {
      heroBottom: heroBox?.bottom ?? 0,
      catalogTop: catalogBox?.top ?? 0,
      overflowY,
    }
  })
  expect(geometry.heroBottom).toBeLessThanOrEqual(geometry.catalogTop + 2)
  expect(geometry.overflowY).not.toBe("auto")
  expect(geometry.overflowY).not.toBe("scroll")

  // Zero asset catalog I/O while the quick asset drawer is closed.
  expect(assetRequests).toEqual([])

  // Opening Quick Asset Library Drawer via keyboard fetches on demand; immediate Escape from trigger closes it without moving focus.
  await page.getByRole("textbox", { name: "Task instructions" }).fill("Keep this draft")
  const trigger = hero.locator('[data-action="custom-toggle-build-assets"]')
  await trigger.focus()
  await page.keyboard.press("Enter")
  const drawer = hero.getByRole("region", { name: "Quick asset library", exact: true })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole("button", { name: /verify-diffs/ })).toBeVisible()
  expect(assetRequests.length).toBeGreaterThan(0)
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toBeFocused()

  // Escape from inside the drawer also closes and restores focus to trigger.
  await page.keyboard.press("Enter")
  await expect(drawer).toBeVisible()
  await drawer.getByRole("button", { name: "Close asset drawer", exact: true }).focus()
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(trigger).toBeFocused()

  // Re-open via keyboard and hand off to full Assets tab via Enter: destination receives keyboard focus and task draft persists.
  await page.keyboard.press("Enter")
  await expect(drawer).toBeVisible()
  const openFull = drawer.getByRole("button", { name: "Open full Assets library", exact: true })
  await page.keyboard.press("Tab")
  await expect(openFull).toBeFocused()
  await page.keyboard.press("Enter")
  const assetsTab = page.getByRole("tab", { name: "Assets", exact: true })
  await expect(page.getByRole("region", { name: "Asset library", exact: true })).toBeVisible()
  await expect(assetsTab).toHaveAttribute("aria-selected", "true")
  await expect(assetsTab).toBeFocused()
  await page.keyboard.press("Tab")
  const focusedInsideAssets = await page.evaluate(
    () => !!document.activeElement?.closest('[role="region"][aria-label="Asset library"]'),
  )
  expect(focusedInsideAssets).toBe(true)

  // Arrow keys move both selection and keyboard focus smoothly back across Compose -> Use while preserving the draft.
  await assetsTab.focus()
  await page.keyboard.press("ArrowLeft")
  const composeTab = page.getByRole("tab", { name: "Compose", exact: true })
  await expect(composeTab).toHaveAttribute("aria-selected", "true")
  await expect(composeTab).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  const useTab = page.getByRole("tab", { name: "Use", exact: true })
  await expect(useTab).toHaveAttribute("aria-selected", "true")
  await expect(useTab).toBeFocused()
  await expect(page.getByRole("textbox", { name: "Task instructions" })).toHaveValue("Keep this draft")
})

for (const scheme of ["light", "dark"] as const) {
  test(`Slice 3: Compose 3-step workbench keeps Preview/Save sticky on desktop, avoids 1024px occlusion, and meets WCAG 2.2 AA contrast in ${scheme} theme`, async ({
    page,
  }) => {
    const directory = `/custom/slice3-compose-${scheme}`
    const longWorkflowFile = "quarterlyReconciliationVerificationWorkflow.yaml"
    await mockWorkspace(page, {
      name: `Slice 3 Compose ${scheme}`,
      directory,
      project: { id: `proj_slice3_compose_${scheme}` },
      sessions: [],
      profiles: [CustomProfileFixture.info("build", { name: "Release Team" })],
      workflowAssets: [
        {
          kind: "workflow",
          name: "release-check",
          description: "Quarterly reconciliation",
          relativePath: longWorkflowFile,
          revision: revB,
          version: "1",
          triggers: ["manual"],
          content:
            "kind: workflow\nname: release-check\nsteps:\n  - id: review\n    name: Review\n    agent: reviewer\n",
          steps: [{ id: "review", name: "Review", agent: "reviewer", next: "END" }],
        },
      ],
      seed: {
        tabs: [],
        locale: "en",
        theme: { id: "oc-2", scheme },
      },
    })

    await page.setViewportSize({ width: 1360, height: 900 })
    await page.goto("/mode/custom")
    await page
      .locator('[data-component="home-project-row"]')
      .filter({ hasText: `Slice 3 Compose ${scheme}` })
      .click()
    await expect(page.locator("html")).toHaveAttribute("data-color-scheme", scheme)

    // Measure sRGB canvas-composited WCAG 2.2 AA contrast on real Use Home and Compose controls.
    const measureContrast = (stage: "home" | "compose") =>
      page.evaluate((currentStage) => {
        const canvas = document.createElement("canvas")
        canvas.width = 1
        canvas.height = 1
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!
        const pixel = () => Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
        const paint = (css: string, opacity = 1) => {
          ctx.globalAlpha = opacity
          ctx.fillStyle = css
          ctx.fillRect(0, 0, 1, 1)
          ctx.globalAlpha = 1
        }
        const luminance = (rgb: number[]) =>
          rgb
            .map((value) => value / 255)
            .map((s) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
            .reduce((sum, channel, idx) => sum + channel * [0.2126, 0.7152, 0.0722][idx], 0)
        const sample = (selector: string, pseudo: string | null = null, focus = false) => {
          const el = document.querySelector(selector)
          if (!el) throw new Error(`Missing contrast target: ${selector}`)
          const style = getComputedStyle(el, pseudo)
          const ancestors: Element[] = []
          for (let node: Element | null = focus ? el.parentElement : el; node; node = node.parentElement) {
            ancestors.unshift(node)
          }
          ctx.clearRect(0, 0, 1, 1)
          paint("white")
          for (const node of ancestors) paint(getComputedStyle(node).backgroundColor)
          const bg = pixel()
          paint(focus ? style.outlineColor : style.color, Number(style.opacity))
          const fg = pixel()
          const l1 = luminance(bg)
          const l2 = luminance(fg)
          return {
            selector,
            pseudo,
            focus,
            outlineStyle: focus ? style.outlineStyle : undefined,
            ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
          }
        }
        return currentStage === "home"
          ? [
              sample("#custom-use-task-input"),
              sample("#custom-use-task-input", "::placeholder"),
              sample('[data-action="custom-toggle-build-assets"]'),
            ]
          : [
              sample('[data-slot="custom-compose-step-button"]'),
              sample('[data-slot="custom-compose-step-button"]', null, true),
              sample('[data-slot="custom-compose-rail"] p.text-v2-text-text-muted'),
              sample('[data-slot="custom-compose-rail"] label'),
              sample('[data-slot="custom-compose-rail"] input[placeholder]', "::placeholder"),
              sample('[data-compose-step="capabilities"] input[placeholder]', "::placeholder"),
            ]
      }, stage)

    for (const item of await measureContrast("home")) {
      expect(item.ratio, `${scheme} home ${item.selector} ${item.pseudo ?? ""}`).toBeGreaterThanOrEqual(4.5)
    }

    // Switch to Compose workbench and verify 3-step keyboard jump navigation + 2-column sticky rail.
    await page.getByRole("tab", { name: "Compose", exact: true }).click()
    const stepsNav = page.getByRole("navigation", { name: "Manual setup steps", exact: true })
    await expect(stepsNav).toBeVisible()
    await expect(stepsNav.getByRole("button", { name: "1. Roles & team", exact: true })).toBeVisible()
    await expect(stepsNav.getByRole("button", { name: "2. Equipment & tools", exact: true })).toBeVisible()
    await expect(stepsNav.getByRole("button", { name: "3. Preview & save", exact: true })).toBeVisible()
    await expect(page.getByRole("textbox", { name: "Profile name", exact: true })).toBeEditable()
    await expect(page.getByRole("textbox", { name: "Profile path", exact: true })).toBeEditable()

    // Trigger real keyboard :focus-visible on step button and measure Compose labels, placeholders, and focus ring.
    await page.locator('[data-slot="custom-compose-step-button"]').nth(1).focus()
    await page.keyboard.press("Shift+Tab")
    await expect(page.locator('[data-slot="custom-compose-step-button"]').first()).toBeFocused()
    for (const item of await measureContrast("compose")) {
      if (item.focus) expect(item.outlineStyle).toBe("solid")
      expect(
        item.ratio,
        `${scheme} compose ${item.selector} ${item.pseudo ?? ""} ${item.focus ? "focus" : "text"}`,
      ).toBeGreaterThanOrEqual(item.focus ? 3 : 4.5)
    }

    const desktopLayout = await page.evaluate(() => {
      const main = document.querySelector('[data-slot="custom-compose-main"]')?.getBoundingClientRect()
      const railEl = document.querySelector('[data-slot="custom-compose-rail"]')
      const rail = railEl?.getBoundingClientRect()
      return {
        mainRight: main?.right ?? 0,
        railLeft: rail?.left ?? 0,
        railPosition: railEl ? getComputedStyle(railEl).position : "",
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })
    expect(desktopLayout.railLeft).toBeGreaterThan(desktopLayout.mainRight)
    expect(desktopLayout.railPosition).toBe("sticky")
    expect(desktopLayout.overflow).toBeLessThanOrEqual(2)

    // Step buttons move keyboard focus to the exact target group.
    await stepsNav.getByRole("button", { name: "2. Equipment & tools", exact: true }).click()
    await expect(page.locator('[data-compose-step="capabilities"]')).toBeFocused()
    await stepsNav.getByRole("button", { name: "3. Preview & save", exact: true }).click()
    await expect(page.locator('[data-compose-step="launch"]')).toBeFocused()

    // Select a long workflow filename and verify zero occlusion at 1360, 1024, and 1023 viewports.
    const workflowRegion = page.getByRole("region", { name: "Workflow", exact: true })
    await workflowRegion.getByRole("group", { name: "Select workflow", exact: true }).getByRole("button").click()
    await page.getByRole("option", { name: `release-check (${longWorkflowFile})`, exact: true }).click()
    const workflowPath = workflowRegion.locator("p code").filter({ hasText: longWorkflowFile })
    await expect(workflowPath).toHaveText(longWorkflowFile)

    for (const width of [1360, 1024, 1023]) {
      await page.setViewportSize({ width, height: 800 })
      await workflowPath.evaluate(async (el) => {
        const main = el.closest('[data-slot="custom-compose-main"]')!
        for (let p = main.parentElement; p; p = p.parentElement) {
          if (!["auto", "scroll"].includes(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight + 2) {
            continue
          }
          p.scrollTop += el.getBoundingClientRect().y - p.getBoundingClientRect().y - p.clientHeight / 2
          break
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      })
      const coveredChars = await workflowPath.evaluate((el) => {
        const textNode = el.firstChild!
        const range = document.createRange()
        const covered: string[] = []
        const text = textNode.textContent ?? ""
        for (let i = 0; i < text.length; i++) {
          range.setStart(textNode, i)
          range.setEnd(textNode, i + 1)
          const rect = range.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          if (!el.contains(hit)) covered.push(text[i] ?? "")
        }
        return covered
      })
      const arrowAccessible = await workflowRegion
        .getByRole("group", { name: "Select workflow", exact: true })
        .getByRole("button")
        .evaluate((button) => {
          const chevron = button.querySelector('[data-slot="select-v2-chevron"]')
          if (!chevron) return false
          const rect = chevron.getBoundingClientRect()
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
          return button.contains(hit)
        })
      expect(coveredChars, `workflow path covered chars at ${width}`).toEqual([])
      expect(arrowAccessible, `workflow chevron accessible at ${width}`).toBe(true)
    }

    // Narrow phone viewports collapse to 1 column with static rail, zero real scroll-container overflow, and zero horizontal pan.
    const workflowButton = workflowRegion
      .getByRole("group", { name: "Select workflow", exact: true })
      .getByRole("button")
    for (const width of [390, 375, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await workflowButton.evaluate(async (el) => {
        const wait = () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        await wait()
        for (let p = el.parentElement; p; p = p.parentElement) {
          p.scrollLeft = 0
          if (!["auto", "scroll"].includes(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight + 2) {
            continue
          }
          p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - p.clientHeight / 2
          break
        }
        await wait()
      })
      const measureNarrow = () =>
        workflowButton.evaluate((el) => {
          const main = document.querySelector('[data-slot="custom-compose-main"]')?.getBoundingClientRect()
          const railEl = document.querySelector('[data-slot="custom-compose-rail"]')
          const rail = railEl?.getBoundingClientRect()
          const viewport = el.closest(".scroll-view__viewport")!
          let scrollContainerOverflow = 0
          for (let p = el.parentElement; p; p = p.parentElement) {
            const st = getComputedStyle(p)
            if (["auto", "scroll"].includes(st.overflowY) || ["auto", "scroll"].includes(st.overflowX)) {
              scrollContainerOverflow = Math.max(scrollContainerOverflow, p.scrollWidth - p.clientWidth)
            }
          }
          const buttonBox = el.getBoundingClientRect()
          return {
            mainBottom: main?.bottom ?? 0,
            railTop: rail?.top ?? 0,
            railPosition: railEl ? getComputedStyle(railEl).position : "",
            documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            scrollContainerOverflow,
            scrollLeft: viewport.scrollLeft,
            buttonX: buttonBox.x,
            buttonY: buttonBox.y + buttonBox.height / 2,
          }
        })
      const before = await measureNarrow()
      expect(before.railTop, `rail stacked below main at ${width}`).toBeGreaterThanOrEqual(before.mainBottom - 2)
      expect(before.railPosition, `rail static at ${width}`).toBe("static")
      expect(before.documentOverflow, `document overflow at ${width}`).toBeLessThanOrEqual(2)
      expect(before.scrollContainerOverflow, `scroll container overflow at ${width}`).toBeLessThanOrEqual(2)

      await page.mouse.move(before.buttonX + 12, before.buttonY)
      await page.mouse.wheel(550, 0)
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            let frames = 0
            function tick() {
              if (++frames >= 6) resolve()
              else requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          }),
      )
      const after = await measureNarrow()
      expect(Math.abs(after.scrollLeft - before.scrollLeft), `horizontal wheel pan at ${width}`).toBeLessThanOrEqual(2)
    }
  })
}
