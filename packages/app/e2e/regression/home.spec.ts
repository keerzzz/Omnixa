import { expect, test, type Page } from "@playwright/test"
import {
  expectPath,
  holdRoute,
  NO_PROVIDER,
  project,
  provider,
  REMOTE_SERVER,
  seed,
  SERVER,
  sessionHref,
} from "../utils/app"
import { assistantJourney } from "../utils/assistant-journey"
import { mockOmnixaServer } from "../utils/mock-server"
import { installSseTransport } from "../utils/sse-transport"
import type {
  AgentAssetInfo,
  AgentAssetInvalidEntry,
  AgentAssetSummary,
  NotebookStudioArtifact,
  PersonalMemoryInfo,
  PromptAssetInfo,
  SkillAssetInfo,
  SkillInfo,
  WorkflowAssetInfo,
  WorkPresetInvalidEntry,
  WorkPresetPreset,
} from "@omnixa/client/promise"
import { CustomProfileFixture } from "../utils/custom-profile"
import { ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { Schema } from "effect"
import { SessionTask } from "@omnixa/schema/session-task"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { Composition } from "@omnixa/schema/composition"
import { Model } from "@omnixa/schema/model"
import { CustomCompositionFixture } from "../utils/custom-composition"
import { MockNotFound } from "../utils/mock-api"
import {
  homeModeSessions,
  homeScopeProjectFixture,
  homeSessionMode,
  mockHomeScopeServers,
  selectHomeSessionMode,
  selectGlobalMode,
  waitForHomeModeList,
  waitForHomeScopeGet,
  waitForHomeScopeList,
} from "../utils/home-mode"
import { fixture, mockStressTimeline } from "../utils/session-fixture"
import { mockRemoteServer, mockWorkspace } from "../utils/workspace"
import { APP_READY_TIMEOUT, expectAppVisible } from "../utils/waits"

test.describe.configure({ mode: "parallel" })
test.use({ serviceWorkers: "block" })

const row = (page: Page, title: string) =>
  page.locator('[data-component="home-session-row"]').filter({ hasText: title })

for (const copy of [
  {
    locale: "en",
    modes: "Modes",
    assistant: "Assistant",
    assistantView: "Assistant home view",
    work: "Work",
    memory: "Personal memory",
    memoryRow: "Memory",
    confirm: "Confirm",
    confirmed: "Confirmed",
    refresh: "Refresh",
    edit: "Edit",
    content: "Memory content",
    save: "Save memory",
    reject: "Reject",
    rejected: "Rejected",
    remove: "Delete",
    deleteMemory: "Delete memory",
    deleted: "Deleted",
    source: "Open source session",
    hub: "Agent Hub",
    tasksRefresh: "Refresh tasks",
    taskSource: "Open task session",
  },
  {
    locale: "zh",
    modes: "模式",
    assistant: "助手",
    assistantView: "助手主页视图",
    work: "工作",
    memory: "个人记忆",
    memoryRow: "记忆",
    confirm: "确认",
    confirmed: "已确认",
    refresh: "刷新",
    edit: "编辑",
    content: "记忆内容",
    save: "保存记忆",
    reject: "拒绝",
    rejected: "已拒绝",
    remove: "删除",
    deleteMemory: "删除记忆",
    deleted: "已删除",
    source: "打开来源会话",
    hub: "任务汇总",
    tasksRefresh: "刷新任务",
    taskSource: "打开任务所属会话",
  },
]) {
  test(`MC09 personal Memory keeps confirmation ACK across read failure and edits, rejects, deletes, and opens its source (${copy.locale})`, async ({
    page,
  }, testInfo) => {
    const memory: PersonalMemoryInfo[] = [
      {
        id: "pm_first",
        content: "Prefer precise updates 中文",
        source: "explicit",
        trustLevel: "high",
        sensitivityLevel: "low",
        status: "pending",
        revision: 1,
        sourceSessionID: "ses_memory_source",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "pm_second",
        content: "Possible preference",
        source: "derived",
        trustLevel: "low",
        sensitivityLevel: "medium",
        status: "pending",
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ]

    const state = { unreadable: false }
    const calls: string[] = []
    const openMemory = async (client: Page) => {
      await mockWorkspace(client, {
        name: "Memory Consumer",
        sessions: [{ id: "ses_memory_source", title: "Memory source", mode: "assistant" }],
        memory,
        onMemoryRead: () =>
          state.unreadable ? new InvalidRequestError({ message: "Memory temporarily unavailable" }) : undefined,
        onMemoryAction(action, id, body) {
          calls.push(action)
          const index = memory.findIndex((item) => item.id === id)
          const item = index >= 0 ? memory[index] : undefined

          if (!item) return new InvalidRequestError({ message: "Memory not found" })

          if (body?.expectedRevision !== undefined && body.expectedRevision !== item.revision) {
            return new ConflictError({ message: "Memory revision conflict", resource: "personal_memory" })
          }

          const nextRevision = (item.revision ?? 1) + 1

          if (action === "confirm") {
            state.unreadable = true

            return { ...item, status: "confirmed", revision: nextRevision, updatedAt: 2 }
          }

          if (action === "reject") return { ...item, status: "rejected", revision: nextRevision, updatedAt: 3 }

          if (action === "remove") return { ...item, status: "deleted", revision: nextRevision, updatedAt: 4 }

          if (body && "content" in body && body.content !== undefined)
            return { ...item, content: body.content, revision: nextRevision, updatedAt: 3 }

          return new InvalidRequestError({ message: "Invalid edit" })
        },
        seed: { tabs: [], locale: copy.locale },
      })
      await client.goto("/")
      await client
        .getByRole("navigation", { name: copy.modes, exact: true })
        .getByRole("button", { name: copy.assistant, exact: true })
        .click()
      await expectPath(client, "/mode/assistant")
      // The root Home has a separate button with the same name.
      await client
        .getByRole("group", { name: copy.assistantView, exact: true })
        .getByRole("button", { name: copy.memory, exact: true })
        .click()
      return client.getByRole("region", { name: copy.memory, exact: true })
    }

    const inspector = await openMemory(page)
    const first = inspector.getByRole("listitem", { name: `${copy.memoryRow} pm_first`, exact: true })
    const second = inspector.getByRole("listitem", { name: `${copy.memoryRow} pm_second`, exact: true })
    await expect(first.getByText(memory[0].content, { exact: true })).toBeVisible()
    // Both windows read v1. Only the other window edits it; the stale confirm must leave v2 pending.
    const reviewer = await page.context().newPage()
    const otherInspector = await openMemory(reviewer)
    const otherItem = otherInspector.getByRole("listitem", { name: `${copy.memoryRow} pm_first`, exact: true })
    await expect(otherItem.getByText("Prefer precise updates 中文", { exact: true })).toBeVisible()
    await otherItem.getByRole("button", { name: copy.edit, exact: true }).click()
    await otherInspector.getByRole("textbox", { name: copy.content, exact: true }).fill("Prefer precise updates v2")
    await otherInspector.getByRole("button", { name: copy.save, exact: true }).click()
    await expect(otherItem.getByText("Prefer precise updates v2", { exact: true })).toBeVisible()
    await expect(first.getByText("Prefer precise updates 中文", { exact: true })).toBeVisible()
    await first.getByRole("button", { name: copy.confirm, exact: true }).click()
    await expect(inspector.getByRole("alert")).toContainText("Memory revision conflict")
    expect(memory[0]).toMatchObject({ status: "pending", revision: 2 })
    await reviewer.close()
    await expect(first.getByText("Prefer precise updates v2", { exact: true })).toBeVisible()
    await first.getByRole("button", { name: copy.confirm, exact: true }).click()
    await expect(inspector.getByRole("alert")).toContainText("Memory temporarily unavailable")
    await expect(first.getByRole("button", { name: copy.confirm, exact: true })).toHaveCount(0)
    await expect(first.getByText(copy.confirmed, { exact: true })).toBeVisible()
    state.unreadable = false
    await inspector.getByRole("button", { name: copy.refresh, exact: true }).click()
    await first.getByRole("button", { name: copy.edit, exact: true }).click()
    await inspector.getByRole("textbox", { name: copy.content, exact: true }).fill("Updated precise preference")
    await inspector.getByRole("button", { name: copy.save, exact: true }).click()
    await expect(first.getByText("Updated precise preference", { exact: true })).toBeVisible()
    await second.getByRole("button", { name: copy.reject, exact: true }).click()
    await expect(second.getByText(copy.rejected, { exact: true })).toBeVisible()
    await first.getByRole("button", { name: copy.remove, exact: true }).click()
    await inspector.getByRole("button", { name: copy.deleteMemory, exact: true }).click()
    await expect(first.getByText(copy.deleted, { exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("memory-desktop.png") })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(first).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("memory-narrow.png") })
    await first.getByRole("button", { name: copy.source, exact: true }).click()
    await expect(page).toHaveURL(/\/session\/ses_memory_source$/)
    expect(calls).toEqual(["edit", "confirm", "confirm", "edit", "reject", "remove"])
  })

  test(`MC09 Hub shows location-owned task progress and opens the actual owning Session (${copy.locale})`, async ({
    page,
  }) => {
    const stream = await installSseTransport(page, { server: SERVER })

    const task = new SessionTask.Info({
      id: "tsk_hub",
      sessionID: "ses_hub",
      agentID: "builder",
      content: "Saved Hub result 中文",
      status: "completed",
      priority: "medium",
      revision: 2,
      outputDigest: "Actual Hub digest",
      createdAt: 1,
      updatedAt: 2,
    })

    const tasks = [
      task,
      new SessionTask.Info({ ...task, id: "tsk_other", sessionID: "ses_hub_other", content: "Foreign location task" }),
    ]

    await mockWorkspace(page, {
      name: "Hub Consumer",
      sessions: [
        { id: "ses_hub", title: "Hub owner", mode: "work" },
        { id: "ses_hub_other", title: "Other owner", location: { directory: "/other" }, mode: "work" },
      ],
      tasks,
      seed: { tabs: [], locale: copy.locale },
    })
    await page.goto("/")
    const work = page
      .getByRole("navigation", { name: copy.modes, exact: true })
      .getByRole("button", { name: copy.work, exact: true })
    await work.click()
    await expect(work).toHaveAttribute("aria-current", "page")
    await page.getByRole("button", { name: copy.hub, exact: true }).click()
    const hub = page.getByRole("region", { name: copy.hub, exact: true })
    await expect(hub.getByText("Saved Hub result 中文", { exact: true })).toBeVisible()
    await expect(hub.getByText("Actual Hub digest", { exact: true })).toBeVisible()
    await expect(hub.getByText("Foreign location task", { exact: true })).toHaveCount(0)
    await expect(hub.getByRole("button", { name: copy.tasksRefresh, exact: true })).toBeEnabled()
    tasks[0] = new SessionTask.Info({ ...task, content: "Saved Hub result after reconnect", revision: 3 })
    const connection = await stream.waitForConnection()
    await stream.disconnect()
    await stream.waitForConnection({ after: connection.id })
    await expect(hub.getByText("Saved Hub result after reconnect", { exact: true })).toBeVisible()
    await hub.getByRole("button", { name: copy.taskSource, exact: true }).click()
    await expect(page).toHaveURL(/\/session\/ses_hub$/)
  })
}

async function openHome(
  page: Page,
  input: Parameters<typeof mockStressTimeline>[1] = {},
  seedInput: Parameters<typeof seed>[1] = {},
) {
  await mockStressTimeline(page, input)
  await seed(page, {
    projects: { local: [{ worktree: fixture.directory, expanded: true }] },
    lastProject: { local: fixture.directory },
    ...seedInput,
  })
  await page.goto("/")
}

test("assistant Home switches in place, restores its layout and only loads opened personal tools", async ({
  page,
}, testInfo) => {
  const sessions = homeModeSessions(0)
  const latest = sessions.find((session) => "mode" in session && session.mode === "assistant")!
  await openHome(page, {
    sessions: [
      ...sessions,
      ...Array.from({ length: 12 }, (_, index) => ({
        ...latest,
        id: `ses_home_assistant_older_${index}`,
        title: `Older assistant session ${index}`,
        time: { created: latest.time.created - index - 1, updated: latest.time.updated - index - 1 },
      })),
    ],
  })
  await assistantJourney(page)
  const personalRequests: string[] = []
  const writes: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.origin !== SERVER || request.method() === "OPTIONS") return
    if (/^\/(notebook|kb|memory|delivery|schedule|assistant-preset)(\/|$)/.test(url.pathname))
      personalRequests.push(url.pathname)
    if (request.method() === "POST" && /^\/(api\/session|notebook)(\/|$)/.test(url.pathname)) writes.push(url.pathname)
  })
  await selectGlobalMode(page, "Assistant")
  const views = page.getByRole("group", { name: "Assistant home view" })
  const sessionsView = views.getByRole("button", { name: "Sessions", exact: true })
  const scheduleView = views.getByRole("button", { name: "Reminders & Schedules", exact: true })
  const presetsView = views.getByRole("button", { name: "My Assistants", exact: true })
  const recent = page.getByRole("region", { name: "Recent sessions" })
  const meeting = recent.getByText("Home assistant session", { exact: true })
  const start = page.getByRole("button", { name: "New Assistant session", exact: true })
  const schedule = page.getByRole("region", { name: "Reminders & Schedules" })
  const notebooks = views.getByRole("button", { name: "Research Notebooks", exact: true })
  const tabOrder = () => views.locator("button").evaluateAll((elements) => elements.map((el) => el.textContent?.trim()))

  await expect(sessionsView).toHaveAttribute("aria-pressed", "true")
  await expect(start).toBeInViewport()
  await expect(meeting).toBeInViewport()
  await expect(notebooks).toBeInViewport()
  await expect(presetsView).toBeInViewport()
  await expect(schedule).toHaveCount(0)
  expect(await tabOrder()).toEqual([
    "Sessions",
    "Reminders & Schedules",
    "My Assistants",
    "Research Notebooks",
    "Personal Knowledge Base",
    "Personal memory",
  ])
  expect(personalRequests).toEqual([])

  await scheduleView.press("Enter")
  await expect(scheduleView).toBeFocused()
  await expect(scheduleView).toHaveAttribute("aria-pressed", "true")
  await expect(schedule.getByText("Current reminder", { exact: true })).toBeInViewport()
  await expect(schedule.locator('[data-slot="delivery-card"]')).toHaveCount(2)
  await expect(recent).toBeHidden()
  expect([...personalRequests].sort()).toEqual(["/delivery/recent", "/schedule/pending"])
  await page.screenshot({ path: testInfo.outputPath("assistant-schedule-desktop.png"), animations: "disabled" })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(scheduleView).toHaveAttribute("aria-pressed", "true")
  await expect(schedule.getByText("Current reminder", { exact: true })).toBeInViewport()
  await expect(start).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath("assistant-schedule-390.png"), animations: "disabled" })
  await sessionsView.press("Space")
  await expect(sessionsView).toHaveAttribute("aria-pressed", "true")
  await expect(schedule).toBeHidden()
  await expect(meeting).toBeInViewport()
  await expect(start).toBeInViewport()
  await expect(notebooks).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath("assistant-sessions-390.png"), animations: "disabled" })
  await expectPath(page, "/mode/assistant")
  expect(writes).toEqual([])
  expect([...personalRequests].sort()).toEqual([
    "/delivery/recent",
    "/delivery/recent",
    "/schedule/pending",
    "/schedule/pending",
  ])

  await recent.getByText("Older assistant session 11", { exact: true }).scrollIntoViewIfNeeded()
  await expect(recent.getByText("Older assistant session 11", { exact: true })).toBeInViewport()

  await notebooks.click()
  const notebook = page.getByRole("region", { name: "Research Notebooks" })
  await expect(notebook.getByText("Only in first notebook", { exact: true })).toBeVisible()
  await expect(recent).toBeHidden()
  expect(personalRequests).toContain("/notebook")
  expect(personalRequests.every((path) => /^\/(notebook|delivery|schedule)(\/|$)/.test(path))).toBe(true)
  await sessionsView.click()
  await expect(notebook).toBeHidden()
  await start.click()
  await expect(
    page.locator('[data-component="new-session"]').getByRole("button", { name: /^Session mode/ }),
  ).toHaveText("Assistant")
  expect(writes).toEqual([])
})

test("assistant Home keeps New with no sessions and distinguishes a failed schedule read from an empty one", async ({
  page,
}) => {
  await openHome(page, { sessions: [] })
  const journey = await assistantJourney(page)
  journey.state.schedule = "unavailable"
  await selectGlobalMode(page, "Assistant")
  const start = page.getByRole("button", { name: "New Assistant session", exact: true })
  const recent = page.getByRole("region", { name: "Recent sessions" })
  await expect(start).toBeInViewport()
  await expect(recent.getByText("Nothing here yet", { exact: true })).toBeInViewport()
  await expect(page.getByRole("button", { name: "Research Notebooks", exact: true })).toBeInViewport()
  await page.getByRole("button", { name: "Reminders & Schedules", exact: true }).click()
  const schedule = page.getByRole("region", { name: "Reminders & Schedules" })
  const empty = schedule.getByText("No upcoming schedules or recent reminders.")
  await expect(schedule.getByRole("alert")).toHaveText("Could not load reminders and schedules. Refresh to try again.")
  await expect(empty).toHaveCount(0)
  journey.state.schedule = "empty"
  await schedule.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(empty).toBeVisible()
  await expect(schedule.getByRole("alert")).toHaveCount(0)
  await expect(start).toBeInViewport()
})

test("assistant Home uses the approved Simplified Chinese view labels", async ({ page }, testInfo) => {
  await openHome(page, { sessions: homeModeSessions(0) }, { locale: "zh" })
  await assistantJourney(page)
  await page.goto("/mode/assistant")
  await page.setViewportSize({ width: 390, height: 844 })
  const views = page.getByRole("group", { name: "助手主页视图" })
  await expect(views.getByRole("button", { name: "会话", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(views.getByRole("button", { name: "我的助手", exact: true })).toBeVisible()
  await expect(views.getByRole("button", { name: "研究笔记本", exact: true })).toBeVisible()
  await expect(views.getByRole("button", { name: "个人知识库", exact: true })).toBeVisible()
  await expect(views.getByRole("button", { name: "个人记忆", exact: true })).toBeVisible()
  const schedule = views.getByRole("button", { name: "提醒与日程", exact: true })
  await schedule.press("Enter")
  await expect(schedule).toHaveAttribute("aria-pressed", "true")
  await expect(
    page.getByRole("region", { name: "提醒与日程", exact: true }).getByText("Current reminder"),
  ).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath("assistant-schedule-zh-390.png"), animations: "disabled" })
})

test("assistant notebook switches material scope, saves pasted text and rechecks a historical citation", async ({
  page,
}) => {
  await openHome(page)
  const journey = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const notebook = page.getByRole("region", { name: "Research Notebooks" })
  await expect(notebook.getByText("Only in first notebook", { exact: true })).toBeVisible()
  await notebook.getByRole("button", { name: "Book B" }).click()
  await expect(notebook.getByText("Only in first notebook", { exact: true })).toHaveCount(0)
  await notebook.getByRole("textbox", { name: "Source title" }).fill("Hours")
  const content = "The gallery opens at 10:00.\n\nStaff only.\n\nSaturday entry is free."
  await notebook.getByRole("textbox", { name: "Source text" }).fill(content)
  await notebook.getByRole("button", { name: "Save text source" }).click()
  await expect(notebook.getByText("The gallery opens at 10:00.", { exact: true })).toBeVisible()
  const ask = notebook.getByRole("button", { name: "Ask selected" })
  await notebook.getByRole("checkbox", { name: "The gallery opens at 10:00." }).check()
  await notebook.getByRole("checkbox", { name: "Saturday entry is free." }).check()
  await notebook.getByRole("textbox", { name: "Question" }).fill("What should visitors know?")
  expect(journey.asks).toEqual([])
  await expect(ask).toBeDisabled()
  await page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name }).click()
  await ask.click()
  await expect(notebook.getByRole("alert")).toBeVisible()
  await ask.click()
  await expect(notebook.getByText("Open at ten; Saturday is free.", { exact: true })).toBeVisible()
  expect(journey.asks).toHaveLength(2)
  expect(journey.asks[1]).toEqual({
    intentID: expect.any(String),
    prompt: "What should visitors know?",
    segmentIDs: ["nbg_nb_b_0", "nbg_nb_b_2"],
  })
  expect(journey.asks[0]).toEqual(journey.asks[1])
  expect(journey.askDirectories).toEqual([fixture.directory, fixture.directory])
  await notebook.getByRole("button", { name: "Book A" }).click()
  await notebook.getByRole("button", { name: "Book B" }).click()
  await notebook.getByRole("button", { name: "What should visitors know?" }).click()
  await notebook.getByRole("button", { name: "Hours #3" }).click()
  await expect(notebook.getByRole("region", { name: "Cited passage" })).toHaveText("Saturday entry is free.")
  await notebook.getByRole("button", { name: "Previous opening hours question" }).click()
  const citation = notebook.getByRole("button", { name: "Hours #1" })
  await citation.focus()
  await citation.press("Enter")
  await expect(notebook.getByRole("region", { name: "Cited passage" })).toHaveText("The gallery opens at 10:00.")
  await notebook.getByRole("button", { name: "Remove source" }).click()
  await notebook.getByRole("button", { name: "Confirm removal" }).click()
  await expect(notebook.getByRole("button", { name: "Hours", exact: true })).toHaveCount(0)
  await expect(citation).toHaveCount(0)
  await notebook.getByRole("button", { name: "Source deleted #1" }).click()
  await expect(notebook.getByRole("region", { name: "Cited passage" })).toHaveText("Source deleted")
  expect(journey.versions).toHaveLength(2)
  // A historical summary can still contain the old label; opening it must recheck the version, not its excerpt.
  await notebook.getByRole("button", { name: "Previous opening hours question" }).click()
  await citation.click()
  await expect(notebook.getByRole("region", { name: "Cited passage" })).toHaveText("Source deleted")
  expect(journey.pastes).toEqual([{ title: "Hours", content }])
  expect(journey.asks).toHaveLength(2)
  expect(journey.versions).toEqual(Array(3).fill("/notebook/nb_b/versions/nbv_nb_b"))
})

test("assistant Studio previews before save, recovers a lost save reply, and reopens the notebook copy", async ({
  page,
}) => {
  await openHome(page)
  const journey = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const book = page.getByRole("region", { name: "Research Notebooks" })
  await expect(book.getByRole("checkbox", { name: "Only in first notebook" })).toBeVisible()
  const generate = book.getByRole("button", { name: "Generate briefing" })
  await expect(generate).toBeVisible()
  await expect(generate).toBeDisabled()
  await book.getByRole("checkbox", { name: "Only in first notebook" }).check()
  await page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name }).click()
  await book.getByLabel("Briefing focus (optional)").fill("Front desk")
  const shelf = book.getByRole("button", { name: "Saved Studio work" })
  await shelf.click()
  await expect(book.getByText("No saved Studio work yet.", { exact: true })).toBeVisible()
  expect(journey.studioPosts).toEqual([])
  await generate.click()
  await expect(book.getByText("A briefing for the desk.", { exact: true })).toBeVisible()
  await expect(book.getByText("No saved Studio work yet.", { exact: true })).toBeVisible()
  await expect(book.getByRole("button", { name: "Copy to personal knowledge base" })).toHaveCount(0)
  expect(journey.saves).toEqual([])
  await book.getByRole("textbox", { name: "Briefing title" }).fill("Desk handout")
  const save = book.getByRole("button", { name: "Save briefing", exact: true })
  await save.click()
  await expect(book.getByRole("alert")).toBeVisible()
  await save.click()
  await expect(book.getByText("Saved in this notebook.", { exact: true })).toBeVisible()
  await expect(book.getByRole("button", { name: "Copy to personal knowledge base" })).toBeVisible()
  await book.getByRole("button", { name: "Book B" }).click()
  await shelf.click()
  await expect(book.getByText("No saved Studio work yet.", { exact: true })).toBeVisible()
  await book.getByRole("button", { name: "Book A" }).click()
  await shelf.click()
  await book.getByRole("button", { name: "Desk handout", exact: true }).click()
  await expect(book.getByRole("heading", { name: "Desk handout" })).toBeVisible()
  await expect(book.getByText("A briefing for the desk.", { exact: true })).toBeVisible()
  await book.getByRole("button", { name: "Hours #1" }).click()
  await expect(book.getByRole("region", { name: "Cited passage" })).toHaveText("Only in first notebook")
  await book.getByRole("button", { name: "Briefing: Front desk", exact: true }).click()
  await expect(book.getByText("Saved in this notebook.", { exact: true })).toBeVisible()
  await expect(save).toHaveCount(0)
  expect(journey.saves).toEqual([{ title: "Desk handout" }, { title: "Desk handout" }])
  expect(journey.studioPosts).toEqual([
    { intentID: expect.any(String), format: "briefing", prompt: "Front desk", segmentIDs: ["nbg_nb_a_0"] },
  ])
  expect(journey.asks).toEqual([])
})

const copyArtifact: NotebookStudioArtifact = {
  id: "nba_saved",
  notebookID: "nb_a",
  runID: "nbr_saved",
  format: "briefing",
  title: "Target",
  content: "Saved original",
  citations: [],
  createdAt: 1,
}

test("assistant Studio copies only a saved artifact after review and recovers the same knowledge entry", async ({
  page,
}) => {
  await openHome(page)
  const journey = await assistantJourney(page, copyArtifact)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const book = page.getByRole("region", { name: "Research Notebooks" })
  const kb = page.getByRole("region", { name: "Personal Knowledge Base" })
  const shelf = book.getByRole("button", { name: "Saved Studio work" })
  const action = book.getByRole("button", { name: "Copy to personal knowledge base" })
  const dialog = page.getByRole("dialog", { name: "Copy to personal knowledge base" })
  const confirm = dialog.getByRole("button", { name: "Confirm copy", exact: true })
  const read = book.getByRole("button", { name: "View knowledge entry" })
  await shelf.click()
  await book.getByRole("button", { name: "Target", exact: true }).click()
  await expect(action).toBeVisible()
  await page.setViewportSize({ width: 700, height: 850 })
  await expect(page.locator(".mode-navigation")).toHaveCSS("width", "0px")
  const heading = book.getByRole("heading", { name: "Target", exact: true })
  await expect
    .poll(() =>
      heading
        .or(action)
        .evaluateAll(([title, copy]) => copy.getBoundingClientRect().top - title.getBoundingClientRect().bottom),
    )
    .toBeGreaterThanOrEqual(0)
  expect(journey.previews).toEqual([])
  await action.press("Enter")
  await expect(dialog.getByText("Published copy with [[Target]].", { exact: true })).toBeVisible()
  await expect(dialog.getByText("[[Target]]", { exact: true })).toBeVisible()
  await expect(dialog.getByText(/Book A/)).toBeVisible()
  await expect(confirm).toBeDisabled()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(action).toBeFocused()
  expect(journey.confirmations).toEqual([])
  await expect(kb.getByRole("button", { name: "Public guide" })).toHaveCount(0)
  await action.click()
  await expect(confirm).toBeDisabled()
  await dialog.getByRole("textbox", { name: "Knowledge entry title" }).fill("Public guide")
  await dialog.getByRole("button", { name: "Update preview" }).click()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  expect(journey.confirmations).toHaveLength(1)
  await page.reload()
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await shelf.click()
  await book.getByRole("button", { name: "Target", exact: true }).click()
  await action.click()
  await dialog.getByRole("textbox", { name: "Knowledge entry title" }).fill("Public guide")
  await dialog.getByRole("button", { name: "Update preview" }).click()
  await dialog.getByRole("button", { name: "Retry original copy" }).click()
  await expect(read).toBeVisible()
  await expect(dialog).toHaveCount(0)
  const expected = {
    scope: "global",
    sourceID: "nba_saved",
    sourceKind: "artifact",
    title: "Public guide",
    expectedRevision: "before-removal",
  }
  expect(journey.confirmations).toEqual([
    { ...expected, intentID: expect.any(String) },
    { ...expected, intentID: journey.confirmations[0].intentID },
  ])
  await expect(kb).toHaveCount(0)
  await read.click()
  await expect(kb.getByRole("heading", { name: "Public guide" })).toBeFocused()
  await kb.getByRole("button", { name: "Target", exact: true }).click()
  await kb.getByRole("button", { name: "Edit note" }).click()
  const unsaved = kb.getByRole("textbox", { name: "Note text" })
  await unsaved.fill("Keep my pending edit")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await expect(book.getByText("Saved original", { exact: true })).toBeVisible()
  await read.click()
  await expect(kb.getByRole("alert")).toHaveText(
    "Save or cancel your current knowledge edit before opening the copied entry.",
  )
  await expect(unsaved).toHaveValue("Keep my pending edit")
  await kb.getByRole("button", { name: "Cancel", exact: true }).click()
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await read.click()
  await expect(kb.getByRole("heading", { name: "Public guide" })).toBeVisible()
  await expect(kb.getByText("Published copy with [[Target]].", { exact: true })).toBeVisible()
  await expect(kb.getByRole("button", { name: "Public guide", exact: true })).toHaveCount(1)
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await expect(book.getByText("Saved original", { exact: true })).toBeVisible()
})

test("assistant Studio dismisses a pending copy preview when leaving its notebook owner", async ({ page }) => {
  await openHome(page)
  const journey = await assistantJourney(page, copyArtifact)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const book = page.getByRole("region", { name: "Research Notebooks" })
  const dialog = page.getByRole("dialog", { name: "Copy to personal knowledge base" })
  await book.getByRole("button", { name: "Saved Studio work" }).click()
  await book.getByRole("button", { name: copyArtifact.title, exact: true }).click()
  const pending = await holdRoute(page, (url) => url.pathname === "/notebook/nb_a/promote/preview", { method: "POST" })
  try {
    await book.getByRole("button", { name: "Copy to personal knowledge base" }).click()
    await pending.arrived
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole("button", { name: "Confirm copy" })).toBeDisabled()
    await page.goBack()
    await expect(book).toHaveCount(0)
    await expect(dialog).toHaveCount(0)
  } finally {
    pending.release()
  }
  await selectGlobalMode(page, "Assistant")
  await expect(book).toHaveCount(0)
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await expect(book).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(journey.confirmations).toEqual([])
})

test("assistant flashcards reveal one answer at a time and reset when changing cards or decks", async ({ page }) => {
  await openHome(page)
  const journey = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const book = page.getByRole("region", { name: "Research Notebooks" })
  const generate = book.getByRole("button", { name: "Generate flashcards", exact: true })
  await expect(generate).toBeVisible()
  await expect(generate).toBeDisabled()
  await book.getByRole("checkbox", { name: "Only in first notebook" }).check()
  await page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name }).click()
  await generate.click()
  const deck = book.getByRole("region", { name: "Study flashcards" })
  await expect(deck.getByText("Which book?", { exact: true })).toBeVisible()
  await expect(deck.getByText("Book A", { exact: true })).toHaveCount(0)
  const flip = deck.getByRole("button", { name: "Show answer" })
  await flip.focus()
  await flip.press("Enter")
  await expect(deck.getByText("Book A", { exact: true })).toBeVisible()
  await deck.getByRole("button", { name: "Hours #1" }).click()
  const passage = book.getByRole("region", { name: "Cited passage" })
  await expect(passage).toHaveText("Only in first notebook")
  await deck.getByRole("button", { name: "Next card" }).click()
  await expect(deck.getByText("What topic?", { exact: true })).toBeVisible()
  await expect(deck.getByText("Opening hours", { exact: true })).toHaveCount(0)
  await expect(passage).toHaveCount(0)
  await expect(deck.getByRole("button", { name: "Next card" })).toBeDisabled()
  await deck.getByRole("button", { name: "Previous card" }).click()
  await expect(flip).toHaveAttribute("aria-expanded", "false")
  await expect(deck.getByRole("button", { name: "Previous card" })).toBeDisabled()
  await book.getByRole("button", { name: "Book B" }).click()
  await expect(deck).toHaveCount(0)
  await book.getByRole("button", { name: "Book A" }).click()
  await book.getByRole("button", { name: "Flashcards", exact: true }).click()
  await expect(flip).toBeVisible()
  expect(journey.saves).toEqual([])
  expect(journey.studioPosts).toEqual([
    { intentID: expect.any(String), format: "flashcards", segmentIDs: ["nbg_nb_a_0"] },
  ])
})

test("assistant audio overview is a readable script with keyboard citations and no player", async ({ page }) => {
  await openHome(page)
  const journey = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  const book = page.getByRole("region", { name: "Research Notebooks" })
  const generate = book.getByRole("button", { name: "Generate script", exact: true })
  await expect(generate).toBeVisible()
  await expect(generate).toBeDisabled()
  await book.getByRole("checkbox", { name: "Only in first notebook" }).check()
  await page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name }).click()
  await book.getByRole("textbox", { name: "Script focus (optional)" }).fill("Visitor guide")
  await generate.click()
  const script = book.getByRole("region", { name: "Script transcript" })
  const lines = script.getByRole("listitem")
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toContainText("Speaker A")
  await expect(lines.nth(0)).toContainText("Welcome to the gallery.")
  await expect(lines.nth(1)).toContainText("Speaker B")
  const cite = lines.nth(1).getByRole("button", { name: "Hours #1" })
  await cite.focus()
  await cite.press("Enter")
  await expect(book.getByRole("region", { name: "Cited passage" })).toHaveText("Only in first notebook")
  await expect(book.locator("audio, video")).toHaveCount(0)
  await expect(book.getByRole("button", { name: /play|listen|synthesize/i })).toHaveCount(0)
  expect(journey.saves).toEqual([])
  expect(journey.studioPosts).toEqual([
    { intentID: expect.any(String), format: "audio_script", prompt: "Visitor guide", segmentIDs: ["nbg_nb_a_0"] },
  ])
  await book.getByRole("button", { name: "Book B" }).click()
  await expect(script).toHaveCount(0)
  await book.getByRole("button", { name: "Book A" }).click()
  await book.getByRole("button", { name: "Audio script: Visitor guide" }).click()
  await expect(lines.nth(1)).toContainText("Check the posted hours.")
})

test("assistant keeps personal material on the canonical local connection when the focused server changes", async ({
  page,
}) => {
  await openHome(page, { sessions: await mockHomeScopeServers(page) })
  await assistantJourney(page)
  const requested: string[] = []
  await page.route(
    (url) => url.origin === REMOTE_SERVER && /^\/(notebook|kb|memory|delivery|schedule)(?:\/|$)/.test(url.pathname),
    (route) => {
      requested.push(new URL(route.request().url()).pathname)
      return route.fulfill({ json: [], headers: { "access-control-allow-origin": "*" } })
    },
  )
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Research Notebooks", exact: true }).click()
  await expect(page.getByText("Only in first notebook", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Reminders & Schedules", exact: true }).click()
  await expect(page.getByText("Current reminder", { exact: true })).toBeVisible()
  const remote = page
    .locator("[data-home-row]")
    .filter({ hasText: "Scope server B" })
    .getByRole("button", { name: /Scope server B/ })
  await remote.press("Enter")
  await expect(
    page.getByText("Personal materials stay on this computer. Select its local server to open them."),
  ).toBeVisible()
  await expect(page.getByText("Only in first notebook", { exact: true })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Reminders & Schedules" })).toHaveCount(0)
  expect(requested).toEqual([])
})

test("assistant reminders preserve unknown read state from older servers", async ({ page }) => {
  await openHome(page)
  const fixture = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Reminders & Schedules", exact: true }).click()
  const panel = page.getByRole("region", { name: "Reminders & Schedules" })
  const legacy = panel.getByRole("listitem").filter({ hasText: "Legacy reminder" })
  await expect(legacy).toContainText("Read status unknown")
  await expect(legacy.getByRole("button")).toHaveCount(0)
  const recent = panel.getByRole("listitem").filter({ hasText: "Current reminder" })
  fixture.state.markReadFails = true
  await recent.getByRole("button").click()
  await expect(panel.getByRole("alert")).toHaveText("Could not mark this reminder as read. Try again.")
  expect(fixture.read).toEqual([])
  fixture.state.markReadFails = false
  await recent.getByRole("button", { name: "Mark read" }).click()
  await expect(recent.getByRole("button")).toHaveCount(0)
  await expect(recent).toContainText("Read")
  expect(fixture.read).toEqual(["current"])
})

test("assistant KB opens the current backlink passage and saves only an explicit edit", async ({ page }) => {
  await openHome(page)
  const fixture = await assistantJourney(page)
  await selectGlobalMode(page, "Assistant")
  await page.getByRole("button", { name: "Personal Knowledge Base", exact: true }).click()
  const panel = page.getByRole("region", { name: "Personal Knowledge Base" })
  await panel.getByRole("button", { name: "Target", exact: true }).click()
  await panel.getByRole("button", { name: /Roadmap.*See \[\[Target/ }).press("Enter")
  await expect(panel.locator("mark")).toHaveText("See [[Target|hours]].")
  expect(fixture.edits).toEqual([])
  await panel.getByRole("button", { name: "Edit note" }).click()
  await panel.getByRole("textbox", { name: "Note text" }).fill("New personal note")
  await panel.getByRole("button", { name: "Save note" }).click()
  await expect(panel.getByText("New personal note", { exact: true })).toBeVisible()
  expect(fixture.edits).toEqual([{ content: "New personal note" }])
})

test("the session menu opens from row actions or context input and renames, exports, and deletes a Home session", async ({
  page,
}) => {
  await openHome(page, { sessions: fixture.sessions.map((session) => ({ ...session, mode: "coding" })) })

  const target = row(page, fixture.expected.targetTitle)

  const more = page
    .locator(`[data-component="home-session-row-container"][data-session-id="${fixture.targetID}"]`)
    .getByRole("button", { name: "More options", exact: true })

  await expect(target).toBeVisible()

  await target.focus()
  await target.press("Shift+F10")
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeHidden()
  await expect(target).toBeFocused()

  const box = await target.boundingBox()
  await target.click({ button: "right", position: { x: 48, y: 12 } })
  await expect(page).toHaveURL("/")
  await expect(page.getByRole("menuitem")).toHaveText([
    "Rename",
    "Fork from message",
    "Copy Session ID",
    "Export…",
    "Delete…",
  ])
  const menu = await page.locator('[data-component="menu-v2-content"]').boundingBox()
  expect(Math.abs((menu?.x ?? 0) - (box?.x ?? 0) - 48)).toBeLessThan(4)
  await page.keyboard.press("Escape")

  await target.hover()
  await expect(more).toHaveCSS("opacity", "1")
  await more.click()
  await expect(page).toHaveURL("/")
  await expect(page.getByRole("menuitem")).toHaveText([
    "Rename",
    "Fork from message",
    "Copy Session ID",
    "Export…",
    "Delete…",
  ])

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await page.getByRole("menuitem", { name: "Copy Session ID", exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(fixture.targetID)
  await expect(page).toHaveURL("/")
  await more.click()
  await page.getByRole("menuitem", { name: "Fork from message", exact: true }).click()
  const fork = page.getByRole("dialog", { name: "Fork from message", exact: true })
  await expect(fork.getByRole("textbox")).toBeFocused()
  await fork.locator(`[data-slot="list-item"][data-key="${fixture.expected.targetMessageIDs.at(-1)}"]`).click()
  await expect(fork).toContainText(fixture.targetID)
  await expect(fork.getByText(fixture.expected.targetTitle, { exact: true })).toBeVisible()
  await fork.getByRole("button", { name: "Confirm fork", exact: true }).press("Escape")
  await expect(fork).toBeHidden()
  await more.click()
  await page.getByRole("menuitem", { name: "Rename" }).click()
  const title = page.locator('[data-component="home-session-rename"]')
  await expect(title).toBeFocused()
  await expect(title).toHaveValue(fixture.expected.targetTitle)
  await title.fill("Renamed from Home")

  const renamed = page.waitForRequest(
    (request) =>
      request.method() === "PATCH" && new URL(request.url()).pathname.endsWith(`/session/${fixture.targetID}`),
  )

  await title.press("Enter")
  expect((await renamed).postDataJSON()).toEqual({ title: "Renamed from Home" })
  const renamedRow = row(page, "Renamed from Home")
  await renamedRow.click()
  await expect(page).toHaveURL(new RegExp(`/session/${fixture.targetID}$`))
  await expect(page.locator('[data-slot="titlebar-tabs"] a').filter({ hasText: "Renamed from Home" })).toBeVisible()
  await page.getByRole("button", { name: "Home" }).click()
  await expect(page).toHaveURL("/")

  await renamedRow.hover()
  await more.click()
  const download = page.waitForEvent("download")
  await page.getByRole("menuitem", { name: "Export…" }).click()
  expect((await download).suggestedFilename()).toBe("renamed-from-home.json")

  await more.click()
  await page.getByRole("menuitem", { name: "Delete…" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText('Delete session "Renamed from Home"?')

  const removed = page.waitForRequest(
    (request) => request.method() === "DELETE" && new URL(request.url()).pathname.endsWith(`/${fixture.targetID}`),
  )

  await dialog.getByRole("button", { name: "Delete session" }).click()
  await removed
  await expect(renamedRow).toBeHidden()
})

test("the Home shortcut focuses session search, and the Home button leaves focus alone", async ({ page }) => {
  await mockStressTimeline(page)
  await seed(page, {
    projects: { local: [{ worktree: fixture.directory, expanded: true }] },
    lastProject: { local: fixture.directory },
    tabs: [fixture.sourceID],
  })
  await page.goto(sessionHref(fixture.sourceID))
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeEditable({ timeout: APP_READY_TIMEOUT })
  await editor.click()

  await page.keyboard.press("ControlOrMeta+b")
  const search = page.getByRole("textbox", { name: /Search sessions/ })
  await expect(search).toBeFocused()
  await page.keyboard.type("jump")
  await expect(page.getByRole("option")).toHaveCount(1)
  await expect(page.getByRole("option")).toContainText(fixture.expected.targetTitle)

  await page.keyboard.press("ControlOrMeta+b")
  await expectPath(page, sessionHref(fixture.sourceID))

  await page.getByRole("button", { name: "Home", exact: true }).click()
  await expect(search).toHaveValue("")
  await expect(search).not.toBeFocused()
})

test("Home shows loaded sessions before the location request resolves", async ({ page }) => {
  const location = await holdRoute(page, (url) => url.pathname === "/api/location")
  await openHome(page)
  await expectAppVisible(row(page, fixture.expected.sourceTitle))
  location.release()
})

test("Home and the directory picker load without newer browser APIs", async ({ page }) => {
  await page.addInitScript(() => {
    // Safari 16.6 has none of these APIs. Remove them before the web entry runs.
    // SAFETY: `Partial` only makes the static method optional so `delete` type-checks; the target is the real global.
    delete (Map as Partial<typeof Map>).groupBy
    // SAFETY: as above, for the real global `Promise`.
    delete (Promise as Partial<typeof Promise>).withResolvers
    // SAFETY: as above, for the real global `Promise`.
    delete (Promise as Partial<typeof Promise>).try
  })
  await openHome(page, { fileList: () => [] })
  const target = row(page, fixture.expected.targetTitle)
  await expect(target).toBeVisible()

  await page.getByRole("button", { name: "Add project", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("button", { name: "Select folder", exact: true })).toBeEnabled()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(target).toBeVisible()
})

test("adding a project to a signed-out server re-pairs it, then continues at the paired address", async ({ page }) => {
  // The saved address rejects the new token, so saving moves the server to the link's address.
  const paired = "http://127.0.0.1:4098"
  await mockRemoteServer(page, { name: "Remote", password: "old-password" })
  await mockOmnixaServer(page, {
    server: paired,
    directory: "/remote/paired",
    project: project({ id: "proj_paired", directory: "/remote/paired" }),
    provider: NO_PROVIDER,
    sessions: [],
    pageMessages: () => ({ items: [] }),
    fileList: () => [],
    password: "session-token",
    pairing: { code: "one-time-code", token: "session-token" },
  })
  await openHome(page, { fileList: () => [] })
  const remote = page.locator("[data-home-row]").filter({ hasText: "Remote" })
  await expect(page.getByRole("button", { name: "Authenticate", exact: true })).toBeVisible()

  await remote.getByRole("button", { name: "Add project", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "Edit server" })
  await editor.getByLabel("Pairing link", { exact: true }).fill(`${paired}/auth/connect/one-time-code`)
  await editor.getByRole("button", { name: "Save", exact: true }).click()

  // The folder picker reads the paired address; the removed one would reject the request.
  const picker = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Select folder" }) })
  await expect(picker.getByRole("button", { name: "Select folder", exact: true })).toBeEnabled()
  await expect(picker.getByText("Unable to read this folder")).toHaveCount(0)
})

test("a server whose saved password changes works with the new password", async ({ page }) => {
  await expectServerPasswordChange(page, { preview: 401, save: 200 })
})

test("a server keeps its saved password when the new one passes preview but fails on save", async ({ page }) => {
  await expectServerPasswordChange(page, { preview: 200, save: 401 })
})

async function expectServerPasswordChange(page: Page, status: { preview: number; save: number }) {
  const saved = "old-password"
  const edited = "new-password"
  const accepted = { password: saved }
  await mockOmnixaServer(page, {
    server: REMOTE_SERVER,
    directory: "/remote/project",
    project: project({ id: "proj_remote", directory: "/remote/project" }),
    provider: NO_PROVIDER,
    sessions: [],
    pageMessages: () => ({ items: [] }),
    fileList: () => [],
    password: () => accepted.password,
  })
  await seed(page, {
    storage: {
      "omnixa.global.dat:server": {
        list: [{ type: "http", displayName: "Remote", http: { url: REMOTE_SERVER, password: saved } }],
      },
    },
  })
  // Keep the initial poll and the preview cached even on a slow worker.
  await page.clock.setFixedTime(Date.now())
  await openHome(page, { fileList: () => [] })
  const remote = page.locator("[data-home-row]").filter({ hasText: "Remote" })
  const picker = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: "Select folder" }) })

  // Use the server once, so its controller exists with the old password.
  await remote.getByRole("button", { name: "Add project", exact: true }).click()
  await expect(picker.getByRole("button", { name: "Select folder", exact: true })).toBeEnabled()
  await picker.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(picker).toHaveCount(0)

  await remote.getByRole("button", { name: "More options", exact: true }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "Edit server", exact: true })
  const info = `${REMOTE_SERVER}/api/info`
  accepted.password = status.preview === 200 ? edited : saved
  const preview = page.waitForRequest((request) => request.method() === "GET" && request.url() === info)
  await editor.getByLabel("Password", { exact: true }).fill(edited)
  const response = await (await preview).response()
  expect(response?.status()).toBe(status.preview)
  expect(await response?.finished()).toBeNull()

  // Hold the new GET so a poll after the dialog closes cannot stand in for verification.
  const verification = await holdRoute(page, info, { method: "GET" })
  accepted.password = status.save === 200 ? edited : saved

  try {
    await editor.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => verification.requests.length).toBe(1)
    await expect(editor.getByRole("button", { name: "Checking…", exact: true })).toBeDisabled()
  } finally {
    verification.release()
  }

  const result = await verification.requests[0].response()
  expect(result?.status()).toBe(status.save)

  if (status.save === 401) {
    await expect(editor.getByRole("alert")).toHaveText("Could not connect to server")
    await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  }
  await expect(editor).toHaveCount(0)

  // After a rejected edit the server still requires the original password to list the folder.
  const listing = page.waitForResponse((response) => {
    const url = new URL(response.url())

    return response.request().method() === "GET" && url.origin === REMOTE_SERVER && url.pathname === "/api/fs/list"
  })
  await remote.getByRole("button", { name: "Add project", exact: true }).click()
  expect((await listing).status()).toBe(200)
  await expect(picker.getByRole("button", { name: "Select folder", exact: true })).toBeEnabled()
  await expect(picker.getByText("Unable to read this folder")).toHaveCount(0)
}

test("Escape discards a pending server edit and leaves the reopened editor intact", async ({ page }) => {
  await mockRemoteServer(page, { name: "Remote" })
  // Keep background polls on the initial result. Changing just the name does not trigger a preview.
  await page.clock.setFixedTime(Date.now())
  await openHome(page)
  const rows = page.locator("[data-home-row]")
  const remote = rows.filter({ has: page.getByText("Remote", { exact: true }) })
  const editor = page.getByRole("dialog", { name: "Edit server", exact: true })
  const name = editor.getByLabel("Server name (optional)", { exact: true })
  const edit = async () => {
    await remote.getByRole("button", { name: "More options", exact: true }).click()
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
    await expect(name).toHaveValue("Remote")
  }
  const expectOriginal = async () => {
    await expect(remote.getByRole("button", { name: /Remote/ })).toBeEnabled()
    await expect(rows.getByText("Discarded edit", { exact: true })).toHaveCount(0)
  }

  await expectOriginal()
  await edit()
  await name.fill("Discarded edit")
  const save = await holdRoute(page, `${REMOTE_SERVER}/api/info`, { method: "GET" })

  try {
    await editor.getByRole("button", { name: "Save", exact: true }).click()
    await expect.poll(() => save.requests.length).toBe(1)
    await expect(editor.getByRole("button", { name: "Checking…", exact: true })).toBeDisabled()
    await page.keyboard.press("Escape")
    await expect(editor).toHaveCount(0)
    await edit()
    await name.fill("Current draft")
  } finally {
    save.release()
  }

  const response = await save.requests[0].response()
  expect(response?.status()).toBe(200)
  expect(await response?.finished()).toBeNull()
  await expect(name).toBeEditable()
  await expect(name).toHaveValue("Current draft")
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expectOriginal()
  await page.reload()
  await expectOriginal()
})

const recovery = "C:/Omnixa/Worktrees/project-menu-recovery"

const worktree =
  "C:/Omnixa/Worktrees/project-42/long-folder-name-for-checking-wrapped-worktree-paths/another-long-folder-name"

for (const state of [
  { name: "local", directory: fixture.directory, icon: "monitor" },
  { name: "worktree", directory: worktree, icon: "outline-worktree" },
  { name: "closed worktree", directory: recovery, icon: "outline-worktree", recovery: "closed" },
  { name: "unopened worktree", directory: recovery, icon: "outline-worktree", recovery: "unopened" },
]) {
  test(`the session project menu opens settings and Home for a ${state.name} project`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const workspace = state.directory !== fixture.directory
    const messages = Promise.withResolvers<void>()
    await mockStressTimeline(page, {
      directory: state.directory,
      // An image icon keeps the avatar initial out of the menu item text.
      project: {
        ...fixture.project,
        sandboxes: workspace ? [state.directory] : [],
        icon: {
          url: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>')}`,
        },
      },
      sessions: fixture.sessions.map((item) => ({ ...item, directory: state.directory })),
      beforeMessagesResponse: (input) =>
        state.recovery && input.sessionID === fixture.targetID ? messages.promise : Promise.resolve(),
    })

    // An unopened project has no stored project list or tabs.
    if (state.recovery !== "unopened")
      await seed(page, {
        projects: { local: [{ worktree: fixture.directory, expanded: true }] },
        lastProject: { local: fixture.directory },
        tabs: [fixture.sourceID, fixture.targetID],
      })
    const name = fixture.project.name

    if (state.recovery === "closed") {
      await page.goto("/")
      const project = page.locator('[data-component="home-project-row"]').filter({ hasText: name })
      await project.locator("..").getByRole("button", { name: "More options", exact: true }).click()
      await page.getByRole("menuitem", { name: "Close", exact: true }).click()
      await expect(project).toHaveCount(0)
      await page.locator(`[data-titlebar-tab-link][href="${sessionHref(fixture.targetID)}"]`).click()
    }

    if (state.recovery !== "closed") await page.goto(sessionHref(fixture.targetID))

    const header = page.getByRole("heading", { name: fixture.expected.targetTitle, exact: true }).locator("..")
    const trigger = header.getByRole("button", { name, exact: true })
    const menu = page.getByRole("menu", { name, exact: true })
    const projectItem = menu.getByRole("menuitem", { name, exact: true })
    const pathItem = menu.getByRole("menuitem", { name: state.directory, exact: true })
    const settings = page.getByTestId("settings-screen")
    await expect(header.getByRole("heading")).toHaveText(fixture.expected.targetTitle)

    for (const loaded of state.recovery ? [false, true] : [true]) {
      if (loaded) {
        if (state.recovery) await trigger.focus()
        messages.resolve()
        await expect(header.getByRole("button", { name: "More options", exact: true })).toBeVisible()

        if (state.recovery) await expect(trigger).toBeFocused()
      }

      await expect(trigger.locator("use")).toHaveAttribute("href", `#omnixa-v2-icon-${state.icon}`)
      await trigger.click()
      await expect(menu.getByRole("menuitem")).toHaveText([name, state.directory, "Edit project"])
      await expect(pathItem).toBeDisabled()
      await page.keyboard.press("Escape")
      await expect(menu).toBeHidden()
      await expect(trigger).toBeFocused()
      await trigger.press("ArrowDown")
      await expect(projectItem).toBeFocused()
      await page.keyboard.press("ArrowDown")
      await expect(pathItem).toBeFocused()

      for (const key of ["Enter", "Space"]) {
        await page.keyboard.press(key)
        await expect(menu).toBeVisible()
        await expect(pathItem).toBeFocused()
      }

      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Enter")
      await expect(settings.getByRole("textbox", { name: "Project name", exact: true })).toHaveValue(name)
      await settings.getByRole("button", { name: "Back to projects", exact: true }).click()
      await settings.getByRole("button", { name: "Back to app", exact: true }).click()
      await expect(settings).toBeHidden()
    }

    if (state.name === "local") {
      const navigation = page
        .locator('[data-slot="session-review-toggle"]')
        .getByRole("button", { name: "Projects", exact: true })

      await expect(navigation).toHaveAttribute("aria-expanded", "false")
      await navigation.click()
      const sidebar = page.locator("#shell-project-sidebar")
      await expect(sidebar).toBeVisible()
      await expect(sidebar.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0)
      await expect(sidebar.getByRole("button", { name: "Help", exact: true })).toHaveCount(0)
    }

    await trigger.click()
    await projectItem.click()
    await expect(page).toHaveURL(new URL("/", page.url()).href)
    const project = page.locator('[data-component="home-project-row"]').filter({ hasText: name })
    await expect(project).toHaveAttribute("data-selected", "")
    await expect(
      page.locator(`[data-component="home-session-row-container"][data-session-id="${fixture.targetID}"]`),
    ).toBeVisible()

    if (state.name !== "local") return

    await expect(page.locator("#shell-project-sidebar")).toBeHidden()
    await expect(page.locator('[data-slot="home-projects-scroll"]')).toHaveCount(1)
    await expect(page.locator('[data-slot="home-panel"] [data-slot="home-projects-scroll"]')).toHaveCount(1)
    const home = page.locator('[data-slot="home-panel"]')
    const rail = page.locator("#global-mode-navigation")
    await expect(home.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0)
    await expect(home.getByRole("button", { name: "Help", exact: true })).toHaveCount(0)
    await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
    await expect(rail.getByRole("button", { name: "Help", exact: true })).toBeVisible()
    await project.click()
    await expect(project).not.toHaveAttribute("data-selected", "")
    await expect(
      page.locator(`[data-component="home-session-row-container"][data-session-id="${fixture.targetID}"]`),
    ).toBeVisible()
  })
}

test("the project menu path arrow has a glyph when the page has an older icon sprite", async ({ page }) => {
  const history = Promise.withResolvers<void>()
  await mockStressTimeline(page, {
    beforeMessagesResponse: (input) => (input.sessionID === fixture.targetID ? history.promise : Promise.resolve()),
  })
  await seed(page, { projects: { local: [{ worktree: fixture.directory, expanded: true }] }, tabs: [fixture.targetID] })
  // A page cached before the arrow icon shipped carries a sprite without it.
  await page.route(
    (url) => url.pathname === sessionHref(fixture.targetID),
    async (route) => {
      const response = await route.fetch()
      await route.fulfill({
        response,
        body: (await response.text()).replace(
          '<div id="root"',
          '<svg id="omnixa-v2-icon-sprite" width="0" height="0" aria-hidden="true"><symbol id="omnixa-v2-icon-monitor" viewBox="0 0 16 16"><path d="M1 1h14v14H1z"/></symbol></svg><div id="root"',
        ),
      })
    },
  )
  const header = page.getByRole("heading", { name: fixture.expected.targetTitle, exact: true }).locator("..")
  const trigger = header.getByRole("button", { name: fixture.project.name, exact: true })
  const menu = page.getByRole("menu", { name: fixture.project.name, exact: true })

  try {
    await page.goto(sessionHref(fixture.targetID))
    await expect(header.getByRole("heading")).toHaveText(fixture.expected.targetTitle)
    await trigger.click()
    await expect(menu).toBeVisible()
  } finally {
    history.resolve()
  }

  // The project menu opened on the identity header must survive the switch to the loaded timeline.
  await expect(header.getByRole("button", { name: "More options", exact: true })).toBeVisible()

  const arrow = menu
    .getByRole("menuitem", { name: fixture.directory, exact: true })
    .locator('[data-slot="session-project-open-icon"]')

  await expect(arrow).toHaveCount(1)
  await expect
    .poll(() => arrow.locator("svg").evaluate((element: SVGSVGElement) => element.getBBox().width))
    .toBeGreaterThan(0)
  await expect(page.locator("#omnixa-v2-icon-sprite")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
})

test("B06 exposes explicit builtin roots on Custom and requires a selected project before preview", async ({
  page,
}) => {
  const creates: unknown[] = []
  const calls: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname

    if (/\/custom-composition\/(?:plan|start|adopt)$/.test(path) || /\/session\/[^/]+\/prompt$/.test(path))
      calls.push(path)
  })
  await openHome(page, {
    sessions: [],
    skills: [],
    commands: [],
    onSessionCreate: (input) => void creates.push(input),
  })
  await selectGlobalMode(page, "Custom")
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  await expect(composition).toBeVisible()
  await expect(page.locator('[data-component="home-workspace-context"]')).toHaveCount(0)
  await expect(composition.getByRole("button", { name: "Build", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(composition.getByRole("button", { name: "Preview composition", exact: true })).toBeDisabled()
  await expect(composition.getByText("Choose a project to preview a composition.", { exact: true })).toBeVisible()
  await composition.getByRole("button", { name: "Plan", exact: true }).press("Enter")
  await expect(composition.getByRole("button", { name: "Plan", exact: true })).toHaveAttribute("aria-pressed", "true")
  await composition.getByRole("button", { name: "Meta", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Meta", exact: true })).toHaveAttribute("aria-pressed", "true")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  await expect(
    page.locator('[data-component="home-workspace-context"]').getByText(fixture.directory, { exact: true }),
  ).toBeVisible()
  await expect(composition.getByText(fixture.directory, { exact: true })).toBeVisible()
  await expect(composition.getByRole("button", { name: "Preview composition", exact: true })).toBeEnabled()
  await expectPath(page, "/mode/custom")
  expect(calls).toEqual([])
  expect(creates).toEqual([])
})

test("B06 preserves the reviewed builtin root and chosen model through explicit plan and start without sending", async ({
  page,
}, testInfo) => {
  const directory = "/builtin/adoption"
  const plans: Composition.CompositionInput[] = []
  const starts: Composition.StartInput[] = []
  const prompts: unknown[] = []
  const creates: unknown[] = []
  const value = CustomCompositionFixture.plan("build")
  await mockWorkspace(page, {
    name: "Builtin Adoption",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    skills: [],
    commands: [],
    provider: provider({ id: "first", name: "Default model" }, { id: "selected", name: "Selected model" }),
    onCompositionPlan(input) {
      expect(input.directory).toBe(directory)
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(value)
    },
    onCompositionStart(input) {
      expect(input.directory).toBe(directory)
      starts.push(input.body)

      return CustomCompositionFixture.startAnswer(input.body, directory, value)
    },
    onPrompt: (input) => void prompts.push(input),
    onSessionCreate: (input) => void creates.push(input),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Builtin Adoption" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const model = composition.getByRole("group", { name: "Composition model", exact: true }).getByRole("button")
  await expect(model).toBeEnabled()
  await model.click()
  await page.getByRole("option", { name: "Selected model (omnixa)", exact: true }).click()
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(composition.getByRole("heading", { name: "Composition preview", exact: true })).toBeVisible()
  await expect(
    composition
      .getByLabel("Composition preview", { exact: true })
      .getByText(CustomCompositionFixture.revision, { exact: true }),
  ).toBeVisible()
  await expect(composition.getByText("Built-in", { exact: true })).toBeVisible()
  await expect(composition.locator("dl").getByText("Selected model (omnixa)", { exact: true })).toBeVisible()
  await expect(composition.getByText("Permissions are checked for each operation.", { exact: true })).toBeVisible()
  expect(starts).toEqual([])
  expect(prompts).toEqual([])
  await composition.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(composition.getByRole("heading", { name: "Composition preview", exact: true })).toHaveCount(0)
  await expect(model).toHaveText("Selected model (omnixa)")
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
  await composition.getByRole("button", { name: "Create session", exact: true }).press("Enter")
  await expect.poll(() => starts.length).toBe(1)
  const createdID = starts[0].sessionID
  expect(createdID).toMatch(/^ses_/)

  if (!createdID) throw new Error("Custom start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(createdID))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  const summary = page.locator('summary[aria-label="Adopted composition"]')
  await summary.click()
  const adopted = page.getByRole("region", { name: "Adopted composition", exact: true })
  await expect(adopted.getByText(CustomCompositionFixture.revision, { exact: true })).toBeVisible()
  await expect(adopted.getByText("Built-in", { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("adopted-composition.png") })
  await page.reload()
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  await summary.click()
  await expect(adopted.getByText(CustomCompositionFixture.revision, { exact: true })).toBeVisible()
  expect(plans).toHaveLength(2)
  expect(plans[0]).toMatchObject({
    source: "temporary",
    root: { source: "builtin", id: "build" },
    agents: [],
    bindings: {},
    requestedCapabilities: [],
  })
  expect(plans[0].source === "temporary" ? plans[0].root?.revision : undefined).toBeUndefined()
  expect(starts[0]).toMatchObject({
    composition: value.input,
    expectedPlanDigest: value.digest,
    model: { id: "selected", providerID: "omnixa" },
  })
  expect(prompts).toEqual([])
  expect(creates).toEqual([])
})

test("B06 discards a late preview after the selected project changes and starts only the new owner", async ({
  page,
}) => {
  const directory = "/builtin/source-a"
  const nextDirectory = "/builtin/source-b"
  const pending = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  const starts: { directory: string; body: Composition.StartInput }[] = []
  const first = CustomCompositionFixture.plan("build")
  const second = CustomCompositionFixture.plan("plan", { revision: "d".repeat(64), digest: "e".repeat(64) })
  await mockWorkspace(page, {
    name: "Source A",
    directory,
    project: { id: "proj_source_a" },
    projects: [
      project({ id: "proj_source_a", directory, name: "Source A" }),
      project({ id: "proj_source_b", directory: nextDirectory, name: "Source B" }),
    ],
    sessions: [],
    async onCompositionPlan(input) {
      if (input.directory === directory) {
        entered.resolve()
        await pending.promise
        finished.resolve()

        return CustomCompositionFixture.planAnswer(first)
      }

      expect(input.directory).toBe(nextDirectory)

      return CustomCompositionFixture.planAnswer(second)
    },
    onCompositionStart(input) {
      starts.push(input)

      return CustomCompositionFixture.startAnswer(input.body, input.directory, second, "proj_source_b")
    },
    seed: {
      tabs: [],
      projects: {
        local: [
          { worktree: directory, expanded: true },
          { worktree: nextDirectory, expanded: true },
        ],
      },
    },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Source A" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await entered.promise
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Source B" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  await expect(composition.getByText(nextDirectory, { exact: true })).toBeVisible()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toHaveCount(0)
  await composition.getByRole("button", { name: "Plan", exact: true }).click()
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(
    composition.getByLabel("Composition preview", { exact: true }).getByText("d".repeat(64), { exact: true }),
  ).toBeVisible()
  pending.resolve()
  await finished.promise
  await expect(
    composition
      .getByLabel("Composition preview", { exact: true })
      .getByText(CustomCompositionFixture.revision, { exact: true }),
  ).toHaveCount(0)
  await expect(composition.getByRole("button", { name: "Plan", exact: true })).toHaveAttribute("aria-pressed", "true")
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect.poll(() => starts.length).toBe(1)
  expect(starts[0]).toMatchObject({
    directory: nextDirectory,
    body: { composition: second.input, expectedPlanDigest: second.digest },
  })
  const createdID = starts[0].body.sessionID

  if (!createdID) throw new Error("Custom start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(createdID))
})

test("B06 preserves creation ACK after canonical readback fails and retries only opening the saved Session", async ({
  page,
}) => {
  const directory = "/builtin/readback"
  const state = { unavailable: true }
  const starts: Composition.StartInput[] = []
  const prompts: unknown[] = []
  const value = CustomCompositionFixture.plan("build")
  await mockWorkspace(page, {
    name: "Builtin Readback",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(value),
    onCompositionStart(input) {
      starts.push(input.body)

      return CustomCompositionFixture.startAnswer(input.body, directory, value)
    },
    sessionReadError: () => (state.unavailable ? new MockNotFound({ message: "Readback unavailable" }) : undefined),
    onPrompt: (input) => void prompts.push(input),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Builtin Readback" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect(composition.getByRole("alert")).toContainText("Readback unavailable")
  await expect(
    composition.getByText("Session created. Submit a prompt in the session to begin.", { exact: true }),
  ).toBeVisible()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toHaveCount(0)
  await expect(composition.getByRole("button", { name: "Open created session", exact: true })).toBeEnabled()
  expect(starts).toHaveLength(1)
  state.unavailable = false
  await composition.getByRole("button", { name: "Open created session", exact: true }).click()
  const createdID = starts[0].sessionID

  if (!createdID) throw new Error("Custom start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(createdID))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(starts).toHaveLength(1)
  expect(prompts).toEqual([])
})

test("B06 retries a lost start reply with the same confirmation and adopts exactly one saved Session", async ({
  page,
}) => {
  const stream = await installSseTransport(page, { server: SERVER })
  const directory = "/builtin/lost-reply"
  const plans: Composition.CompositionInput[] = []
  const starts: Composition.StartInput[] = []
  const prompts: unknown[] = []
  const value = CustomCompositionFixture.plan("build")

  const workspace = await mockWorkspace(page, {
    name: "Builtin Lost Reply",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(value)
    },
    onCompositionStart(input) {
      starts.push(input.body)

      return { ...CustomCompositionFixture.startAnswer(input.body, directory, value), disconnect: starts.length === 1 }
    },
    onPrompt: (input) => void prompts.push(input),
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Builtin Lost Reply" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Retry confirmation", exact: true })).toBeEnabled()
  expect(starts).toHaveLength(1)
  expect(workspace.sessions).toHaveLength(1)
  await expect(composition.getByRole("button", { name: "Build", exact: true })).toBeDisabled()
  await expect(composition.getByRole("button", { name: "Preview composition", exact: true })).toBeDisabled()
  const connection = await stream.waitForConnection()
  const nextConnection = stream.waitForConnection({ after: connection.id })
  await stream.disconnect("B06 reconnect after losing the start reply")
  const reconnected = await nextConnection
  expect(reconnected.id).toBeGreaterThan(connection.id)
  expect((await stream.connections()).find((item) => item.id === connection.id)?.endedBy).toBe("disconnect")
  await expect(composition.getByRole("button", { name: "Retry confirmation", exact: true })).toBeEnabled()
  expect(starts).toHaveLength(1)
  expect(plans).toHaveLength(1)
  expect(workspace.sessions).toHaveLength(1)
  await composition.getByRole("button", { name: "Retry confirmation", exact: true }).click()
  await expect.poll(() => starts.length).toBe(2)
  const createdID = starts[0].sessionID

  if (!createdID) throw new Error("Custom start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(createdID))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(starts[1]).toEqual(starts[0])
  expect(workspace.sessions).toHaveLength(1)
  expect(workspace.sessions[0].id).toBe(createdID)
  expect(plans).toHaveLength(1)
  expect(prompts).toEqual([])
})

test("B06 releases a rejected stale confirmation for a new preview without creating or sending", async ({ page }) => {
  const directory = "/builtin/stale-confirmation"
  const revision = "d".repeat(64)
  const first = CustomCompositionFixture.plan("build")
  const revised = CustomCompositionFixture.plan("build", { revision, digest: "e".repeat(64) })
  const plans: Composition.CompositionInput[] = []
  const starts: Composition.StartInput[] = []
  const prompts: unknown[] = []
  const creates: unknown[] = []

  const workspace = await mockWorkspace(page, {
    name: "Builtin Stale Confirmation",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(plans.length === 1 ? first : revised)
    },
    onCompositionStart(input) {
      starts.push(input.body)

      if (starts.length === 1)
        return CustomCompositionFixture.staleAnswer("build", CustomCompositionFixture.revision, revision)

      return CustomCompositionFixture.startAnswer(input.body, directory, revised)
    },
    onPrompt: (input) => void prompts.push(input),
    onSessionCreate: (input) => void creates.push(input),
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Builtin Stale Confirmation" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(
    composition
      .getByLabel("Composition preview", { exact: true })
      .getByText(CustomCompositionFixture.revision, { exact: true }),
  ).toBeVisible()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect(composition.getByRole("alert")).toContainText(
    `Builtin root 'build' revision mismatch: expected ${CustomCompositionFixture.revision}, found ${revision}`,
  )
  await expect(composition.getByRole("button", { name: "Preview composition", exact: true })).toBeEnabled()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toHaveCount(0)
  await expect(composition.getByRole("button", { name: "Retry confirmation", exact: true })).toHaveCount(0)
  await expect(composition.getByRole("button", { name: "Build", exact: true })).toHaveAttribute("aria-pressed", "true")
  expect(starts).toHaveLength(1)
  expect(workspace.sessions).toHaveLength(0)
  expect(prompts).toEqual([])
  expect(creates).toEqual([])

  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await expect(
    composition.getByLabel("Composition preview", { exact: true }).getByText(revision, { exact: true }),
  ).toBeVisible()
  await expect(
    composition
      .getByLabel("Composition preview", { exact: true })
      .getByText(CustomCompositionFixture.revision, { exact: true }),
  ).toHaveCount(0)
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect.poll(() => starts.length).toBe(2)
  const createdID = starts[1].sessionID

  if (!createdID) throw new Error("Custom start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(createdID))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(starts[0]).toMatchObject({ composition: first.input, expectedPlanDigest: first.digest })
  expect(starts[1]).toMatchObject({ composition: revised.input, expectedPlanDigest: revised.digest })
  expect(workspace.sessions).toHaveLength(1)
  expect(workspace.sessions[0].id).toBe(createdID)
  expect(plans).toHaveLength(2)
  expect(prompts).toEqual([])
  expect(creates).toEqual([])
})

for (const entry of [
  { from: "list", mode: "chat", label: "Chat" },
  { from: "project", mode: "work", label: "Work" },
  { from: "titlebar", mode: "assistant", label: "Assistant" },
  { from: "shortcut", mode: "chat", label: "Chat" },
] as const) {
  test(`Home selected mode reaches ${entry.from} New and its created session`, async ({ page }) => {
    const creates: Schema.JsonObject[] = []
    await openHome(page, {
      sessions: entry.from === "project" ? await mockHomeScopeServers(page) : homeModeSessions(2),
      provider: provider({ id: "home-choice-model", name: "Home Choice Model" }),
      onSessionCreate: (body) => {
        creates.push(body)
      },
    })
    await selectHomeSessionMode(page, entry.label)
    await expectPath(page, "/")
    await expect(page.locator('[data-action="home-new-session"]')).toHaveText(`New ${entry.label} session`)

    if (entry.from === "list") await page.locator('[data-action="home-new-session"]').click()

    if (entry.from === "project") {
      const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name })

      const remoteProject = page
        .locator('[data-component="home-project-row"]')
        .filter({ hasText: "Scope remote project" })

      await remoteProject.click()
      await expect(remoteProject).toHaveAttribute("data-selected", "")
      await expect(homeSessionMode(page)).toHaveText(entry.label)
      await expect(row(page, "Home remote cached exact")).toBeVisible()
      await expect(page.locator('[data-action="home-new-session"]')).toHaveText(`New ${entry.label} session`)
      await projectRow.click()
      await expect(projectRow).toHaveAttribute("data-selected", "")
      await expect(remoteProject).not.toHaveAttribute("data-selected", "")
      await expect(homeSessionMode(page)).toHaveText(entry.label)
      await expect(row(page, "Home local cached exact")).toBeVisible()
      await expect(page.locator('[data-action="home-new-session"]')).toHaveText(`New ${entry.label} session`)
      await projectRow.hover()
      await projectRow.locator("..").locator('[data-action="home-project-new-session"]').click()
    }

    if (entry.from === "titlebar")
      await page.getByRole("banner").getByRole("button", { name: "New session", exact: true }).click()

    if (entry.from === "shortcut") await page.keyboard.press("Control+t")

    const draft = page.locator('[data-component="new-session"]')
    await expect(draft.locator('[data-component="composer-editor"]')).toBeEditable()
    await expect(draft.getByRole("button", { name: /^Session mode(?: |$)/ })).toHaveText(entry.label)
    await expect(
      draft.getByText(
        {
          chat: "Discuss ideas, research questions, and create reusable assets.",
          work: "Create documents, reports, and other deliverables from a work preset.",
          assistant: "Handle personal requests and coordinate ongoing tasks.",
        }[entry.mode],
        { exact: true },
      ),
    ).toBeVisible()
    expect(creates).toEqual([])
    await page.locator('[data-component="composer"]').getByRole("button", { name: "Choose agent", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "build", exact: true }).click()
    await draft.locator('[data-component="composer-editor"]').fill(`Create ${entry.mode} from Home ${entry.from}.`)
    await page.locator('[data-action="composer-submit"]').click()
    await expect.poll(() => creates).toEqual([expect.objectContaining({ mode: entry.mode, agent: "build" })])
    const created = creates[0]

    if (!created) throw new Error("Missing Home session creation")
    await expectPath(page, sessionHref(String(created.id)))
    await expect(
      page
        .getByRole("navigation", { name: "Modes", exact: true })
        .getByRole("button", { name: entry.label, exact: true }),
    ).toHaveAttribute("aria-current", "page")
  })
}

test("Home Coding adopts a saved Agent only after preview confirmation", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const creates: Schema.JsonObject[] = []
  const plans: Schema.JsonObject[] = []
  const asset: AgentAssetSummary & AgentAssetInfo = {
    kind: "agent",
    name: "release-reviewer",
    description: "Reviews a release diff",
    relativePath: "agents/release-reviewer.md",
    revision: WK_REV_C,
    mode: "primary",
    hidden: false,
    disabled: false,
    config: "{}",
    source: "Review the release diff.",
  }
  const grant = new Composition.AdoptionGrant({ token: "coding-agent-confirmation" })

  await openHome(page, {
    sessions: homeModeSessions(1),
    provider: provider({ id: "home-coding-agent-model", name: "Coding Agent Model" }),
    agentAssets: [asset],
    onSessionPlanAgent: (body) => {
      plans.push(body)
      const input = new Composition.TemporaryInput({
        source: "temporary",
        root: Schema.decodeUnknownSync(Composition.AssetRoot)(body.root),
        model: body.model === undefined ? undefined : Schema.decodeUnknownSync(Model.Selection)(body.model),
        agents: [],
        bindings: { orchestrator: new Composition.Binding({ prompts: [], skills: [], commands: [] }) },
        presentation: "native",
        requestedCapabilities: [],
      })
      const plan = new Composition.Plan({
        version: 2,
        digest: Composition.Digest.make(WK_REV_B),
        executionDigest: Composition.Digest.make(WK_REV_A),
        valid: true,
        input,
        agents: [],
        commands: [],
        instructions: [],
        skills: [],
        capabilities: [],
        mcp: { requested: [], effective: [], denied: [] },
        diagnostics: [],
        adoption: grant,
      })

      return { status: 200, body: { data: Schema.encodeSync(Schema.toCodecJson(Composition.Plan))(plan) } }
    },
    onSessionCreate: (body) => {
      creates.push(body)
    },
  })
  await selectHomeSessionMode(page, "Coding")
  await expect(page.locator('[data-action="home-new-session"]')).toHaveText("New Coding session")
  await page.locator('[data-action="home-new-session"]').click()

  const draft = page.locator('[data-component="new-session"]')
  await expect(draft.locator('[data-component="composer-editor"]')).toBeEditable({ timeout: 30_000 })
  const adoption = draft.getByRole("region", { name: "Saved Coding agents", exact: true })
  await expect(
    adoption.getByText("Adopt a saved Agent for this Coding session (Optional)", { exact: true }),
  ).toBeVisible()
  await expect(
    draft.getByText("Build or change software and verify the resulting files.", { exact: true }),
  ).toBeVisible()
  const agentSelect = adoption.getByRole("button", { name: /^Saved Agent(?: |$)/ })
  await expect(agentSelect).toHaveText("Choose a saved Agent")
  await agentSelect.click()
  await page.getByRole("option", { name: "release-reviewer", exact: true }).click()
  await draft.locator('[data-component="composer-editor"]').fill("Review this release diff.")
  await page.locator('[data-action="composer-submit"]').click()
  await expect(page.getByText("Preview and confirm the saved Agent before starting this session.")).toBeVisible()
  expect(creates).toEqual([])

  await adoption.getByRole("button", { name: "Preview Agent", exact: true }).click()
  await expect(adoption.getByText(asset.relativePath)).toBeVisible()
  const versions = adoption.getByRole("button", { name: "Version details", exact: true })
  await expect(versions).toHaveAttribute("aria-expanded", "false")
  await expect(adoption.getByText(`Revision ${asset.revision}`, { exact: true })).toBeHidden()
  await testInfo.attach("closure-visual-coding-agent-folded.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-coding-agent-folded.json", {
    body: JSON.stringify(
      await adoption.evaluate((element) => {
        const root = document.documentElement
        const style = getComputedStyle(element)
        const focus = document.activeElement
        return {
          viewport: { width: innerWidth, height: innerHeight },
          locale: root.lang,
          direction: root.dir,
          theme: {
            name: root.getAttribute("data-theme"),
            scheme: root.getAttribute("data-color-scheme"),
            computed: getComputedStyle(root).colorScheme,
          },
          text: element.textContent?.trim().slice(0, 160),
          sample: { color: style.color, background: style.backgroundColor, fontSize: style.fontSize },
          backgrounds: [element, element.parentElement, document.body, root].flatMap((item) =>
            item ? [{ element: item.tagName, color: getComputedStyle(item).backgroundColor }] : [],
          ),
          focus: focus
            ? {
                element: focus.tagName,
                id: focus.id,
                role: focus.getAttribute("role"),
                label: focus.getAttribute("aria-label"),
              }
            : null,
        }
      }),
    ),
    contentType: "application/json",
  })
  await versions.click()
  await expect(adoption.getByText(`Revision ${asset.revision}`, { exact: true })).toBeVisible()
  await expect(adoption.getByText(`Plan digest ${WK_REV_B}`, { exact: true })).toBeVisible()
  await expect(adoption.getByText(`Frozen execution digest ${WK_REV_A}`, { exact: true })).toBeVisible()
  await testInfo.attach("closure-visual-coding-agent-expanded.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-coding-agent-expanded.json", {
    body: JSON.stringify(
      await adoption.evaluate((element) => {
        const root = document.documentElement
        const style = getComputedStyle(element)
        const focus = document.activeElement
        return {
          viewport: { width: innerWidth, height: innerHeight },
          locale: root.lang,
          direction: root.dir,
          theme: {
            name: root.getAttribute("data-theme"),
            scheme: root.getAttribute("data-color-scheme"),
            computed: getComputedStyle(root).colorScheme,
          },
          text: element.textContent?.trim().slice(0, 160),
          sample: { color: style.color, background: style.backgroundColor, fontSize: style.fontSize },
          backgrounds: [element, element.parentElement, document.body, root].flatMap((item) =>
            item ? [{ element: item.tagName, color: getComputedStyle(item).backgroundColor }] : [],
          ),
          focus: focus
            ? {
                element: focus.tagName,
                id: focus.id,
                role: focus.getAttribute("role"),
                label: focus.getAttribute("aria-label"),
              }
            : null,
        }
      }),
    ),
    contentType: "application/json",
  })
  expect(plans).toHaveLength(1)
  expect(plans[0]).toMatchObject({
    location: { directory: fixture.directory },
    root: {
      source: "asset",
      id: asset.name,
      relativePath: asset.relativePath,
      revision: asset.revision,
    },
  })
  expect(creates).toEqual([])

  const confirm = adoption.getByRole("button", { name: "Confirm and use this Agent", exact: true })
  await confirm.scrollIntoViewIfNeeded()
  await expect(confirm).toBeInViewport()
  const tip = draft.locator('[data-component="new-session-tip"]')
  await expect(tip).toBeVisible()
  const agentBox = await adoption.boundingBox()
  const tipBox = await tip.boundingBox()
  if (!agentBox || !tipBox) throw new Error("Agent adoption and tip must have layout bounds")
  expect(tipBox.y).toBeGreaterThanOrEqual(agentBox.y + agentBox.height)
  await testInfo.attach("closure-visual-coding-agent-confirm-visible.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-coding-agent-layout.json", {
    body: JSON.stringify({ agent: agentBox, tip: tipBox, confirm: await confirm.boundingBox() }),
    contentType: "application/json",
  })
  await tip.scrollIntoViewIfNeeded()
  await expect(tip).toBeInViewport({ ratio: 1 })
  await testInfo.attach("closure-visual-coding-agent-tip-scrolled.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-coding-agent-tip-scrolled.json", {
    body: JSON.stringify(
      await tip.evaluate((element) => {
        const bounds = element.getBoundingClientRect()
        const scrollers = []
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent)
          if (!/(auto|scroll)/.test(style.overflowY) || parent.scrollHeight <= parent.clientHeight) continue
          scrollers.push({
            element: parent.tagName,
            component: parent.getAttribute("data-component"),
            slot: parent.getAttribute("data-slot"),
            overflowY: style.overflowY,
            scrollTop: parent.scrollTop,
            scrollHeight: parent.scrollHeight,
            clientHeight: parent.clientHeight,
          })
        }
        return {
          viewport: { width: innerWidth, height: innerHeight },
          text: element.textContent?.trim(),
          tip: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          scrollers,
        }
      }),
    ),
    contentType: "application/json",
  })
  await confirm.scrollIntoViewIfNeeded()
  await expect(confirm).toBeInViewport()
  await confirm.click()
  await draft.locator('[data-component="composer-editor"]').fill("Review this release diff.")
  await page.locator('[data-action="composer-submit"]').click()
  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({
    mode: "coding",
    agent: asset.name,
    location: { directory: fixture.directory },
    agentAdoption: {
      root: {
        source: "asset",
        kind: "agent",
        id: asset.name,
        relativePath: asset.relativePath,
        revision: asset.revision,
      },
      expectedPlanDigest: WK_REV_B,
      adoption: { token: grant.token },
    },
  })
})

test("Home Custom selection opens the composition through list and titlebar New", async ({ page }) => {
  await openHome(page, { sessions: homeModeSessions(2) })
  await selectHomeSessionMode(page, "Custom")
  await page.locator('[data-action="home-new-session"]').click()
  await expectPath(page, "/mode/custom")
  await expect(page.getByRole("region", { name: "Start a Custom task", exact: true })).toBeVisible()
  await page.goto("/")
  await expect(homeSessionMode(page)).toHaveText("Custom")
  await page.getByRole("banner").getByRole("button", { name: "New session", exact: true }).click()
  await expectPath(page, "/mode/custom")
})

test("Home work summary loads waiting children, separates running work and opens the owning session", async ({
  page,
}, testInfo) => {
  const parentID = "ses_home_attention"
  const middleID = "ses_home_attention_delegate"
  const childID = "ses_home_attention_child"
  const runningID = "ses_home_running"
  const completedID = "ses_home_completed"
  const executions: string[] = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/api\/session(?:$|\/[^/]+\/(?:prompt|interrupt)$)/.test(new URL(request.url()).pathname)
    )
      executions.push(request.url())
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockWorkspace(page, {
    name: "Home workspace",
    sessions: [
      { id: parentID, title: "Review project changes", mode: "work" },
      { id: middleID, parentID, title: "Review delegation", mode: "work" },
      { id: childID, parentID: middleID, title: "Review child", mode: "work" },
      { id: runningID, title: "Run the regression checks", mode: "work", outcome: "succeeded" },
      { id: completedID, title: "Updated project notes", mode: "work", outcome: "succeeded" },
    ],
    sessionStatus: { [childID]: { type: "busy" }, [runningID]: { type: "busy" } },
    sessionPermissions: {
      [childID]: [
        {
          id: "per_home_child",
          sessionID: childID,
          action: "read",
          resources: ["src/review.ts"],
          metadata: {},
          save: [],
        },
      ],
    },
    seed: { tabs: [] },
  })
  await page.goto("/")
  const summary = page.getByRole("complementary", { name: "Work summary", exact: true })
  const waiting = summary.getByRole("region", { name: "Needs your attention", exact: true })
  const running = summary.getByRole("region", { name: "In progress", exact: true })
  const completed = summary.getByRole("region", { name: "Recently completed", exact: true })
  await expect(waiting.getByRole("button", { name: /Review project changes/ })).toBeVisible()
  await expect(running.getByRole("button", { name: /Run the regression checks/ })).toBeVisible()
  await expect(running.getByRole("button", { name: /Review project changes/ })).toHaveCount(0)
  await expect(completed.getByRole("button", { name: /Updated project notes/ })).toBeVisible()
  await expect(completed.getByRole("button", { name: /Run the regression checks/ })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("home-summary-wide.png") })
  await page.setViewportSize({ width: 390, height: 844 })
  await summary.scrollIntoViewIfNeeded()
  await expect(waiting.getByRole("button", { name: /Review project changes/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath("home-summary-narrow.png") })
  await waiting.getByRole("button", { name: /Review project changes/ }).click()
  await expectPath(page, sessionHref(parentID))
  await expect(page.locator('[data-component="dock-prompt"][data-kind="permission"]')).toContainText("src/review.ts")
  expect(executions).toEqual([])
})

test("global mode navigation drives Home and New without changing an existing draft", async ({ page }) => {
  const creates: unknown[] = []
  await page.setViewportSize({ width: 1280, height: 800 })
  await openHome(page, {
    sessions: homeModeSessions(),
    onSessionCreate: (input) => {
      creates.push(input)
    },
  })
  await assistantJourney(page)
  await expect(homeSessionMode(page)).toHaveText("Choose a session mode")
  const navigation = page.getByRole("navigation", { name: "Modes", exact: true })
  await expect(navigation.getByRole("button")).toHaveCount(8)
  await expect(navigation.getByRole("button", { name: "Modes", exact: true })).toHaveCount(0)
  await expect(navigation).toHaveCSS("width", "56px")
  const rail = await navigation.boundingBox()
  expect(rail?.x).toBe(await navigation.evaluate((element) => element.parentElement?.getBoundingClientRect().x))
  expect(rail?.height).toBeGreaterThan(200)
  const geometry = new Map<string, Awaited<ReturnType<typeof navigation.boundingBox>>>()

  const modes = [
    { id: "chat", label: "Chat", hint: "Discuss ideas, research questions, and create reusable assets." },
    { id: "coding", label: "Coding", hint: "Build or change software and verify the resulting files." },
    { id: "work", label: "Work", hint: "Create documents, reports, and other deliverables from a work preset." },
    { id: "assistant", label: "Assistant", hint: "Handle personal requests and coordinate ongoing tasks." },
    { id: "custom", label: "Custom" },
  ] as const

  for (const mode of modes) {
    const button = navigation.getByRole("button", { name: mode.label, exact: true })
    await expect(button.locator("svg use")).toHaveAttribute("href", `#omnixa-v2-icon-rail-${mode.id}`)
    await expect(button.locator("svg")).toHaveAttribute("width", "20")
    await expect(button).toHaveCSS("width", "44px")
    await expect(button).toHaveCSS("height", "44px")
    const center = await button.evaluate((element) => {
      const button = element.getBoundingClientRect()
      const icon = element.querySelector("svg")!.getBoundingClientRect()
      return {
        x: icon.x + icon.width / 2 - button.x - button.width / 2,
        y: icon.y + icon.height / 2 - button.y - button.height / 2,
      }
    })
    expect(center).toEqual({ x: 0, y: 0 })
    const strokes = page.locator(`#omnixa-v2-icon-rail-${mode.id} [stroke="currentColor"]`)
    expect(await strokes.count()).toBeGreaterThan(0)
    for (const stroke of await strokes.all()) await expect(stroke).toHaveCSS("stroke-width", "1.25px")
    geometry.set(mode.id, await button.boundingBox())
  }

  await expect(navigation.locator('[data-slot="active-indicator"]')).toHaveCount(8)
  const drafts: { href: string; label: string }[] = []

  for (const mode of modes.filter((mode) => mode.id !== "custom")) {
    await selectGlobalMode(page, mode.label)
    await expectPath(page, `/mode/${mode.id}`)
    await expect(homeSessionMode(page)).toHaveText(mode.label)
    await expect(
      page.getByRole("region", { name: "Recent sessions", exact: true }).getByText(mode.hint, { exact: true }),
    ).toBeVisible()
    expect(creates).toEqual([])
    await expect(
      page.getByRole("navigation", { name: "Modes" }).getByRole("button", { name: mode.label, exact: true }),
    ).toHaveAttribute("aria-current", "page")
    const button = navigation.getByRole("button", { name: mode.label, exact: true })
    const indicator = button.locator('[data-slot="active-indicator"]')
    await expect(indicator).toHaveCSS("opacity", "1")
    await expect(indicator).toHaveCSS("width", "1px")
    await expect(indicator).toHaveCSS("height", "20px")
    expect(await button.boundingBox()).toEqual(geometry.get(mode.id))
    await page.locator('[data-action="home-new-session"]').click()
    const editor = page.locator('[data-component="new-session"] [data-component="composer-editor"]')
    await expect(editor).toBeEditable()
    await expect(
      page.locator('[data-component="new-session"]').getByRole("button", { name: /^Session mode(?: |$)/ }),
    ).toHaveText(mode.label)
    await expect(page.locator('[data-component="new-session"]').getByText(mode.hint, { exact: true })).toBeVisible()
    expect(creates).toEqual([])
    await editor.fill(`Keep ${mode.id} draft`)
    drafts.push({ href: new URL(page.url()).pathname + new URL(page.url()).search, label: mode.label })
  }

  await expect(page.getByRole("navigation", { name: "Modes", exact: true })).toHaveCount(1)
  await selectGlobalMode(page, "Custom")
  await expectPath(page, "/mode/custom")
  await expect(homeSessionMode(page)).toHaveText("Custom")
  await expect(row(page, "Home custom session")).toBeVisible()
  await page.locator('[data-action="home-new-session"]').click()
  await expect(page.getByRole("region", { name: "Start a Custom task", exact: true })).toBeVisible()
  await expectPath(page, "/mode/custom")
  expect(creates).toEqual([])

  for (const draft of drafts) {
    await page.locator(`[data-titlebar-tab-link][href="${draft.href}"]`).click()
    await expect(
      page.locator('[data-component="new-session"]').getByRole("button", { name: /^Session mode(?: |$)/ }),
    ).toHaveText(draft.label)
    await expect(page.locator('[data-component="new-session"] [data-component="composer-editor"]')).toHaveText(
      `Keep ${draft.label.toLowerCase()} draft`,
    )
  }

  const toggle = page.getByRole("button", { name: "Collapse navigation", exact: true })
  const main = page.getByRole("main")
  const width = await main.evaluate((element) => element.getBoundingClientRect().width)
  await toggle.click()
  const restore = page.getByRole("button", { name: "Expand navigation", exact: true })
  await expect(restore).toHaveAttribute("aria-expanded", "false")
  await expect(navigation).toHaveCount(0)
  await expect(page.locator("#global-mode-navigation")).toHaveJSProperty("inert", true)
  await expect.poll(() => main.evaluate((element) => element.getBoundingClientRect().width)).toBe(width + 56)
  await page.reload()
  await expect(restore).toBeVisible()
  await expect(navigation).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('[data-slot="mobile-tabs-trigger"]')).toBeVisible()
  await expect(restore).toHaveAttribute("aria-expanded", "false")
  await restore.focus()
  await expect(restore).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(navigation).toBeVisible()
  await expect(page.locator("#global-mode-navigation")).toHaveJSProperty("inert", false)
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await navigation.getByRole("button", { name: "Coding", exact: true }).click()
  await expectPath(page, "/mode/coding")
  await expect(navigation.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test("narrow windows hide global navigation without changing the desktop preference", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openHome(page)
  await assistantJourney(page)
  const rail = page.getByRole("navigation", { name: "Modes", exact: true })
  const expand = page.getByRole("button", { name: "Expand navigation", exact: true })
  const collapse = page.getByRole("button", { name: "Collapse navigation", exact: true })
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await expect(page.locator("#global-mode-navigation")).toHaveJSProperty("inert", true)
  await expect
    .poll(() => page.getByRole("main").evaluate((el) => el.parentElement!.clientWidth - el.clientWidth))
    .toBe(0)
  await expand.press("Enter")
  await rail.getByRole("button", { name: "Assistant", exact: true }).click()
  await expectPath(page, "/mode/assistant")
  await expect(expand).toBeVisible()
  await expect(page.getByRole("button", { name: "Research Notebooks", exact: true })).toBeVisible()
  await expect(page.getByRole("region", { name: "Research Notebooks" })).toHaveCount(0)
  const footer = page.getByRole("contentinfo", { name: "Workspace status" })
  await expect(footer.getByRole("button", { name: /^New session location/ })).toBeEnabled()
  await expect(footer).toHaveText("", { useInnerText: true })
  await page.screenshot({ path: testInfo.outputPath("assistant-home-390.png"), animations: "disabled" })
  await expand.click()
  await page.reload()
  await expect(expand).toBeVisible()
  await page.setViewportSize({ width: 768, height: 844 })
  await expect(rail).toBeVisible()
  await page.setViewportSize({ width: 767, height: 844 })
  await expect(expand).toBeVisible()
  await page.setViewportSize({ width: 1024, height: 844 })
  await collapse.click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expand.click()
  await expect(rail).toBeVisible()
  await page.setViewportSize({ width: 1024, height: 844 })
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(rail).toHaveCount(0)
})

test("global navigation rail hosts Settings/Help on desktop and lets users add and remove custom modes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await openHome(page)
  const rail = page.locator("#global-mode-navigation")
  const settings = rail.getByRole("button", { name: "Settings", exact: true })
  const help = rail.getByRole("button", { name: "Help", exact: true })
  await expect(settings).toBeVisible()
  await expect(help).toBeVisible()

  await settings.click()
  await expectPath(page, "/settings")
  await expect(settings).toHaveAttribute("aria-current", "page")

  await rail.getByRole("button", { name: "Add mode", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Add custom mode", exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole("textbox", { name: "Mode name", exact: true }).fill("Research Lab")
  await dialog.getByRole("button", { name: "Add and configure", exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/\/mode\/custom\?rail=/)
  const customButton = rail.getByRole("button", { name: "Research Lab", exact: true })
  await expect(customButton).toBeVisible()
  await expect(customButton).toHaveAttribute("aria-current", "page")
  await expect(rail.getByRole("button", { name: "Custom", exact: true })).not.toHaveAttribute("aria-current", "page")

  await rail.getByRole("button", { name: "Add mode", exact: true }).click()
  await dialog.getByRole("button", { name: "Remove Research Lab from rail", exact: true }).click()
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(customButton).toHaveCount(0)
})

test("Home requires a selected session mode before offering New", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await openHome(page, { sessions: homeModeSessions(2) })
  const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name })
  const create = page.locator('[data-action="home-new-session"]')
  const projectCreate = projectRow.locator("..").locator('[data-action="home-project-new-session"]')
  const drafts = page.locator('[data-titlebar-tab-link][href^="/new-session"]')
  await expect(projectRow).toBeEnabled()
  await expect(row(page, "Home coding session")).toBeVisible()
  await expect(row(page, "Home work session")).toBeVisible()
  await expect(create).toHaveCount(0)
  await expect(homeSessionMode(page)).toHaveText("Choose a session mode")
  await expect(projectCreate).toHaveCount(0)
  await expect(drafts).toHaveCount(0)
  await projectRow.click()
  await expect(projectRow).toHaveAttribute("data-selected", "")
  await expect(homeSessionMode(page)).toHaveText("Choose a session mode")
  await expect(create).toHaveCount(0)
  await expect(projectCreate).toHaveCount(0)
  await projectRow.hover()
  await projectRow.locator("..").getByRole("button", { name: "More options", exact: true }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: "Edit project", exact: true })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "New session", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await page.keyboard.press("Control+t")
  await expect(page.locator("[data-sonner-toast]").getByText("Choose a session mode", { exact: true })).toBeVisible()
  await expectPath(page, "/")
  await expect(drafts).toHaveCount(0)
  await expect(page.locator('[data-component="new-session"]')).toHaveCount(0)
  await homeSessionMode(page).click()
  const choices = page.getByRole("listbox")
  await expect(choices.getByRole("option")).toHaveText(["Chat", "Coding", "Work", "Assistant", "Custom"])
  await choices.getByRole("option", { name: "Work", exact: true }).click()
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(create).toHaveText("New Work session")
  await expect(projectCreate).toBeEnabled()
  await expect(row(page, "Home work session")).toBeVisible()
  const reloaded = waitForHomeModeList(page, "work")
  await page.reload()
  expect(new URL((await reloaded).url()).searchParams.get("mode")).toBe("work")
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(create).toHaveText("New Work session")
  await expect(drafts).toHaveCount(0)
})

test("Home filters mode before its quota, persists the filter, and keeps cross-mode tabs readable", async ({
  page,
}) => {
  const created: unknown[] = []
  const initialList = waitForHomeModeList(page)
  await openHome(
    page,
    {
      sessions: homeModeSessions(),
      onSessionCreate: (input) => {
        created.push(input)
      },
    },
    { tabs: ["ses_home_mode_coding_199"] },
  )
  expect(new URL((await initialList).url()).searchParams.get("mode")).toBeNull()
  const rows = page.locator('[data-component="home-session-row"]')
  const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name })
  const tab = page.locator(`[data-titlebar-tab-link][href="${sessionHref("ses_home_mode_coding_199")}"]`)
  await expect(homeSessionMode(page)).toHaveText("Choose a session mode")
  await expect(rows).toHaveCount(64)
  await expect(row(page, "Home work session")).toHaveCount(0)
  await expect(tab).toBeVisible()
  await expect(projectRow).toBeEnabled()

  for (const mode of [
    { value: "chat", label: "Chat", id: "ses_home_mode_chat_case" },
    { value: "work", label: "Work", id: "ses_home_mode_work_case" },
    { value: "assistant", label: "Assistant", id: "ses_home_mode_assistant_case" },
    { value: "custom", label: "Custom", id: "ses_home_mode_custom_case" },
  ] as const) {
    const requested = waitForHomeModeList(page, mode.value)
    await selectHomeSessionMode(page, mode.label)
    const query = new URL((await requested).url()).searchParams
    expect(query.get("mode")).toBe(mode.value)
    expect(query.get("parentID")).toBe("null")
    await expect(rows).toHaveCount(1)
    await expect(
      page.locator(`[data-component="home-session-row-container"][data-session-id="${mode.id}"]`),
    ).toBeVisible()
    await expect(tab).toBeVisible()
    await expect(projectRow).toBeEnabled()
  }

  expect(created).toHaveLength(0)

  await selectHomeSessionMode(page, "Work")
  await expect(row(page, "Home work session")).toBeVisible()
  const reloaded = waitForHomeModeList(page, "work")
  await page.reload()
  await reloaded
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(rows).toHaveCount(1)
  await expect(row(page, "Home work session")).toBeVisible()
  await expect(tab).toBeVisible()

  await projectRow.click()
  await expect(projectRow).toHaveAttribute("data-selected", "")
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(rows).toHaveCount(1)
  await projectRow.click()
  await expect(projectRow).not.toHaveAttribute("data-selected", "")
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(rows).toHaveCount(1)

  await tab.click()
  await expectPath(page, sessionHref("ses_home_mode_coding_199"))
  await expect(page.getByRole("heading", { name: "Home coding 199", exact: true })).toBeVisible()
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable({ timeout: APP_READY_TIMEOUT })
  await page.getByRole("button", { name: "Home", exact: true }).click()
  await expectPath(page, "/")
  await expect(homeSessionMode(page)).toHaveText("Work")
  await expect(rows).toHaveCount(1)
  await expect(row(page, "Home work session")).toBeVisible()
  await expect(tab).toBeVisible()
  expect(created).toHaveLength(0)
})

test("Home keeps Work selected across server A to B, reload, and back to A", async ({ page }) => {
  await openHome(
    page,
    { sessions: await mockHomeScopeServers(page) },
    {
      tabs: ["ses_home_scope_local_cached", { session: "ses_home_scope_remote_cached", server: REMOTE_SERVER }],
    },
  )

  const local = page
    .locator("[data-home-row]")
    .filter({ hasText: "Scope server A" })
    .getByRole("button", { name: /Scope server A/ })

  const remote = page
    .locator("[data-home-row]")
    .filter({ hasText: "Scope server B" })
    .getByRole("button", { name: /Scope server B/ })

  const rows = page.locator('[data-component="home-session-row-container"]')
  const tabs = page.locator('[data-slot="titlebar-tabs"] [data-titlebar-tab-link]')
  const localTab = tabs.filter({ hasText: "Home local cached exact" })
  const remoteTab = tabs.filter({ hasText: "Home remote cached exact" })

  const expectList = async (listed: ReturnType<typeof waitForHomeModeList>, server: string) => {
    const url = new URL((await listed).url())
    expect(url.origin).toBe(server)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: "5000",
      order: "desc",
      parentID: "null",
      mode: "work",
    })
  }

  const expectHome = async (scope: "local" | "remote") => {
    await expectPath(page, "/")
    await expect(homeSessionMode(page)).toHaveText("Work")
    await expect(scope === "local" ? local : remote).toHaveAttribute("data-selected", "")
    await expect(scope === "local" ? remote : local).not.toHaveAttribute("data-selected", "")
    await expect(rows).toHaveCount(2)
    await expect(
      page.locator(`[data-component="home-session-row-container"][data-session-id="ses_home_scope_${scope}_cached"]`),
    ).toBeVisible()
    await expect(
      page.locator(`[data-component="home-session-row-container"][data-session-id="ses_home_scope_${scope}_pending"]`),
    ).toBeVisible()
    await expect(tabs).toHaveCount(2)
    await expect(localTab).toHaveAttribute("href", sessionHref("ses_home_scope_local_cached"))
    await expect(remoteTab).toHaveAttribute("href", sessionHref("ses_home_scope_remote_cached", REMOTE_SERVER))
    await expect(localTab).toBeVisible()
    await expect(remoteTab).toBeVisible()
  }

  await expect(homeSessionMode(page)).toHaveText("Choose a session mode")
  await expect(local).toHaveAttribute("data-selected", "")
  await expect(rows).toHaveCount(2)
  await expect(localTab).toBeVisible()
  await expect(remoteTab).toBeVisible()
  const firstWork = waitForHomeModeList(page, "work")
  await selectHomeSessionMode(page, "Work")
  await expectList(firstWork, SERVER)
  await expectHome("local")

  const remoteWork = waitForHomeModeList(page, "work")
  await expect(remote).toBeEnabled({ timeout: APP_READY_TIMEOUT })
  await remote.focus()
  await expect(remote).toBeFocused()
  await remote.press("Enter")
  await expectList(remoteWork, REMOTE_SERVER)
  await expectHome("remote")

  const reloadedWork = waitForHomeModeList(page, "work")
  await page.reload()
  await expectList(reloadedWork, REMOTE_SERVER)
  await expectHome("remote")

  const restoredWork = waitForHomeModeList(page, "work")
  await expect(local).toBeEnabled({ timeout: APP_READY_TIMEOUT })
  await local.focus()
  await expect(local).toBeFocused()
  await local.press("Enter")
  await expectList(restoredWork, SERVER)
  await expectHome("local")
})

test("Home mode scopes text and exact discovery, while mode omission and mutations keep their views consistent", async ({
  page,
}) => {
  await openHome(page, { sessions: homeModeSessions(0) })
  const rows = page.locator('[data-component="home-session-row"]')
  const search = page.getByRole("textbox", { name: /Search sessions/ })
  const results = page.locator("#home-session-search-results")
  await expect(rows).toHaveCount(6)

  const unscoped = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_coding_case",
  )

  await search.fill("ses_home_mode_coding_case")
  const unscopedResponse = await unscoped
  expect(unscopedResponse.status()).toBe(200)
  expect(new URL(unscopedResponse.url()).searchParams.get("mode")).toBeNull()
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Home coding session")
  await search.fill("")
  const codingList = waitForHomeModeList(page, "coding")
  await selectHomeSessionMode(page, "Coding")
  await codingList
  await expect(rows).toHaveCount(2)
  await expect(row(page, "Home coding session")).toBeVisible()
  await expect(row(page, "Home legacy coding session")).toBeVisible()

  const workList = waitForHomeModeList(page, "work")
  await selectHomeSessionMode(page, "Work")
  await workList
  await expect(rows).toHaveCount(1)
  await search.fill("Home")
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Home work session")

  const mismatch = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_coding_case",
  )

  await search.fill("ses_home_mode_coding_case")
  const mismatchResponse = await mismatch
  expect(mismatchResponse.status()).toBe(200)
  expect(new URL(mismatchResponse.url()).searchParams.get("mode")).toBeNull()
  await expect(results.getByRole("option")).toHaveCount(0)
  await expect(results.getByText("No sessions found for ses_home_mode_coding_case", { exact: true })).toBeVisible()

  await search.fill("")
  await page.keyboard.press("ControlOrMeta+Shift+P")
  const palette = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Search commands and sessions") })
  const paletteInput = palette.getByRole("textbox")
  await expect(paletteInput).toBeFocused()

  const paletteListed = page.waitForResponse((response) => {
    const url = new URL(response.url())

    return (
      response.request().method() === "GET" &&
      url.pathname === "/api/session" &&
      url.searchParams.get("mode") === "work" &&
      url.searchParams.get("search") === "Home"
    )
  })

  await paletteInput.fill("Home")
  expect((await paletteListed).status()).toBe(200)
  const paletteSessions = palette.getByRole("option").filter({ hasText: /Home .* session/ })
  await expect(paletteSessions).toHaveCount(1)
  await expect(paletteSessions).toContainText("Home work session")

  const paletteExact = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_coding_case",
  )

  const paletteSearch = page.waitForResponse((response) => {
    const url = new URL(response.url())

    return (
      response.request().method() === "GET" &&
      url.pathname === "/api/session" &&
      url.searchParams.get("mode") === "work" &&
      url.searchParams.get("search") === "ses_home_mode_coding_case"
    )
  })

  await paletteInput.fill("ses_home_mode_coding_case")
  const paletteResponses = await Promise.all([paletteExact, paletteSearch])
  expect(paletteResponses.map((response) => response.status())).toEqual([200, 200])
  await expect(palette.getByRole("option")).toHaveCount(0)
  await expect(palette.getByText("No results found", { exact: true })).toBeVisible()
  await paletteInput.press("Escape")
  await expect(palette).toBeHidden()

  await row(page, "Home work session").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
  const title = page.locator('[data-component="home-session-rename"]')
  await expect(title).toBeFocused()
  await title.fill("Renamed Home work")

  const renamed = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_work_case",
  )

  await title.press("Enter")
  expect((await renamed).status()).toBe(204)
  await expect(title).toBeHidden()
  await expect(row(page, "Renamed Home work")).toBeVisible()
  await selectHomeSessionMode(page, "Coding")
  await expect(rows).toHaveCount(2)
  await expect(row(page, "Home coding session")).toBeVisible()
  await expect(row(page, "Home legacy coding session")).toBeVisible()
  await expect(row(page, "Renamed Home work")).toHaveCount(0)
  await selectHomeSessionMode(page, "Work")
  await expect(rows).toHaveCount(1)
  await expect(row(page, "Renamed Home work")).toBeVisible()

  await row(page, "Renamed Home work").click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText('Delete session "Renamed Home work"?')

  const removed = page.waitForResponse(
    (response) =>
      response.request().method() === "DELETE" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_work_case",
  )

  await dialog.getByRole("button", { name: "Delete session", exact: true }).click()
  expect((await removed).status()).toBe(204)
  await expect(dialog).toBeHidden()
  await expect(rows).toHaveCount(0)
  await selectHomeSessionMode(page, "Coding")
  await expect(rows).toHaveCount(2)
  await expect(row(page, "Renamed Home work")).toHaveCount(0)
  await expect(row(page, "Home legacy coding session")).toBeVisible()
  await selectHomeSessionMode(page, "Work")
  await expect(rows).toHaveCount(0)
})

test("a late Home exact reply cannot replace a result from the newly selected mode", async ({ page }) => {
  await openHome(page, { sessions: homeModeSessions(0) })
  const workList = waitForHomeModeList(page, "work")
  await selectHomeSessionMode(page, "Work")
  await workList
  await expect(row(page, "Home work session")).toBeVisible()
  const search = page.getByRole("textbox", { name: /Search sessions/ })
  const results = page.locator("#home-session-search-results")
  await search.fill("ses_home_mode_work_case")
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Home work session")
  await search.fill("Home")
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Home work session")

  const late = await holdRoute(page, (url) => url.pathname === "/api/session/ses_home_mode_work_case", {
    method: "GET",
  })

  const lateReply = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname === "/api/session/ses_home_mode_work_case",
  )

  try {
    await search.fill("ses_home_mode_work_case")
    await late.arrived
    const codingList = waitForHomeModeList(page, "coding")
    await selectHomeSessionMode(page, "Coding")
    await codingList
    await expect(page.locator('[data-component="home-session-row"]')).toHaveCount(2)

    const currentReply = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).pathname === "/api/session/ses_home_mode_coding_case",
    )

    await search.fill("ses_home_mode_coding_case")
    expect((await currentReply).status()).toBe(200)
    await expect(results.getByRole("option")).toHaveCount(1)
    await expect(results.getByRole("option")).toContainText("Home coding session")

    late.release()
    const response = await lateReply
    expect(response.status()).toBe(200)
    await response.body()
    expect(await response.finished()).toBeNull()
    await expect(search).toHaveValue("ses_home_mode_coding_case")
    await expect(results.getByRole("option")).toHaveCount(1)
    await expect(results.getByRole("option")).toContainText("Home coding session")
    await expect(results.getByRole("option").filter({ hasText: "Home work session" })).toHaveCount(0)
  } finally {
    late.release()
  }
})

for (const state of ["cached", "pending"] as const) {
  test(`Home drops a ${state} exact owner when keyboard selection changes the server`, async ({ page }) => {
    await openHome(page, { sessions: await mockHomeScopeServers(page) })
    const search = page.getByRole("textbox", { name: /Search sessions/ })
    const results = page.locator("#home-session-search-results")
    const sourceID = `ses_home_scope_local_${state}`
    const sourceReply = waitForHomeScopeGet(page, sourceID)
    await search.fill(sourceID)
    expect((await sourceReply).status()).toBe(200)
    await expect(results.getByRole("option")).toHaveCount(1)
    await expect(results.getByRole("option")).toContainText(`Home local ${state} exact`)

    const late =
      state === "pending"
        ? await holdRoute(page, (url) => url.origin === SERVER && url.pathname === `/api/session/${sourceID}`, {
            method: "GET",
          })
        : undefined

    const lateReply = late ? waitForHomeScopeGet(page, sourceID) : undefined

    try {
      if (late) {
        await search.fill("Home")
        await expect(results.getByRole("option")).toHaveCount(2)
        await search.fill(sourceID)
        await late.arrived
      }

      const remote = page
        .locator("[data-home-row]")
        .filter({ hasText: "Scope server B" })
        .getByRole("button", { name: /Scope server B/ })

      await expect(remote).toBeEnabled({ timeout: APP_READY_TIMEOUT })
      const remoteList = waitForHomeScopeList(page, REMOTE_SERVER)
      // Keyboard activation has no outside pointerdown to close the old exact.
      await remote.focus()
      await expect(remote).toBeFocused()
      await remote.press("Enter")
      expect((await remoteList).status()).toBe(200)
      await expect(remote).toHaveAttribute("data-selected", "")
      await expect(row(page, "Home remote cached exact")).toBeEnabled()
      await expect(search).toHaveValue("")
      await expect(results.getByRole("option")).toHaveCount(0)
      await search.focus()
      await search.press("Enter")
      await expectPath(page, "/")
      await expect(
        page.locator(`[data-titlebar-tab-link][href="${sessionHref(sourceID, REMOTE_SERVER)}"]`),
      ).toHaveCount(0)

      if (late && lateReply) {
        const currentReply = waitForHomeScopeGet(page, "ses_home_scope_remote_cached", REMOTE_SERVER)
        await search.fill("ses_home_scope_remote_cached")
        expect((await currentReply).status()).toBe(200)
        await expect(results.getByRole("option")).toHaveCount(1)
        await expect(results.getByRole("option")).toContainText("Home remote cached exact")
        late.release()
        const response = await lateReply
        expect(response.status()).toBe(200)
        await response.body()
        expect(await response.finished()).toBeNull()
        await expect(search).toHaveValue("ses_home_scope_remote_cached")
        await expect(results.getByRole("option")).toHaveCount(1)
        await expect(results.getByRole("option")).toContainText("Home remote cached exact")
        await expect(
          page.locator(`[data-titlebar-tab-link][href="${sessionHref(sourceID, REMOTE_SERVER)}"]`),
        ).toHaveCount(0)
      }

      if (state !== "cached") return
      // Scope cancellation is already asserted above; this later selector cannot mask that red.
      const filtered = waitForHomeModeList(page, "work")
      await selectHomeSessionMode(page, "Work")
      expect(new URL((await filtered).url()).origin).toBe(REMOTE_SERVER)
      await expect(row(page, "Home remote cached exact")).toBeEnabled()
      // A fresh same-mode child remains readable; the exact path is not the root index filter.
      await expect(row(page, "Home remote child exact")).toHaveCount(0)
      const childReply = waitForHomeScopeGet(page, "ses_home_scope_remote_child", REMOTE_SERVER)
      await search.fill("ses_home_scope_remote_child")
      const response = await childReply
      expect(response.status()).toBe(200)
      expect((await response.json()).data.parentID).toBe("ses_home_scope_remote_cached")
      await expect(results.getByRole("option")).toHaveCount(1)
      await expect(results.getByRole("option")).toContainText("Home remote child exact")
      await results.getByRole("option").click()
      await expectPath(page, sessionHref("ses_home_scope_remote_child", REMOTE_SERVER))
      await expect(page.getByRole("heading", { name: "Home remote child exact", exact: true })).toBeVisible()
      await expect(page.getByRole("button", { name: "Back to main session.", exact: true })).toBeEnabled()
    } finally {
      late?.release()
    }
  })
}

for (const state of ["cached", "pending"] as const) {
  test(`Home clears a ${state} exact owner when selected Project worktrees hydrate`, async ({ page }) => {
    const scope = homeScopeProjectFixture()
    await openHome(page, {
      sessions: scope.sessions,
      project: { ...fixture.project, sandboxes: [] },
      worktrees: scope.worktrees,
    })
    const search = page.getByRole("textbox", { name: /Search sessions/ })
    const results = page.locator("#home-session-search-results")
    const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: fixture.project.name })
    await expect(row(page, "Home hydrated worktree")).toBeVisible()

    const inventory = await holdRoute(
      page,
      (url) =>
        url.origin === SERVER &&
        url.pathname === "/api/worktree" &&
        url.searchParams.get("projectID") === fixture.project.id,
      { method: "GET" },
    )

    const inventoryReply = page.waitForResponse((response) => {
      const url = new URL(response.url())

      return (
        response.request().method() === "GET" &&
        url.origin === SERVER &&
        url.pathname === "/api/worktree" &&
        url.searchParams.get("projectID") === fixture.project.id
      )
    })

    const sourceID = `ses_home_scope_local_${state}`

    try {
      await expect(projectRow).toBeEnabled()
      await projectRow.focus()
      await expect(projectRow).toBeFocused()
      await projectRow.press("Enter")
      await inventory.arrived
      await expect(projectRow).toHaveAttribute("data-selected", "")
      await expect(row(page, "Home hydrated worktree")).toHaveCount(0)
      const sourceReply = waitForHomeScopeGet(page, sourceID)
      await search.fill(sourceID)
      expect((await sourceReply).status()).toBe(200)
      await expect(results.getByRole("option")).toHaveCount(1)
      await expect(results.getByRole("option")).toContainText(`Home local ${state} exact`)

      // Warm the exact path before holding the next GET, so prefetch cannot stand in for its reply.
      const late =
        state === "pending"
          ? await holdRoute(page, (url) => url.origin === SERVER && url.pathname === `/api/session/${sourceID}`, {
              method: "GET",
            })
          : undefined

      const lateReply = late ? waitForHomeScopeGet(page, sourceID) : undefined

      try {
        if (late) {
          await search.fill("Home")
          await expect(results.getByRole("option")).toHaveCount(2)
          await search.fill(sourceID)
          await late.arrived
        }

        await expect(search).toBeFocused()

        // No UI action follows typing: the real inventory response changes the selected scope.
        inventory.release()
        const hydrated = await inventoryReply
        expect(hydrated.status()).toBe(200)
        await hydrated.body()
        expect(await hydrated.finished()).toBeNull()
        await expect(row(page, "Home hydrated worktree")).toBeEnabled()
        await expect(search).toHaveValue("")
        await expect(results.getByRole("option")).toHaveCount(0)

        if (late && lateReply) {
          late.release()
          const response = await lateReply
          expect(response.status()).toBe(200)
          await response.body()
          expect(await response.finished()).toBeNull()
          await expect(search).toHaveValue("")
          await expect(results.getByRole("option")).toHaveCount(0)
        }

        // The DOM input kept focus during hydration. New typing must reopen live results.
        await expect(search).toBeFocused()
        await search.pressSequentially("Home")
        await expect(results).toBeVisible()
        await expect(results.getByRole("option")).toHaveCount(3)
        await expect(results.getByRole("option").filter({ hasText: "Home local cached exact" })).toBeVisible()
        await expect(results.getByRole("option").filter({ hasText: "Home local pending exact" })).toBeVisible()
        await expect(results.getByRole("option").filter({ hasText: "Home hydrated worktree" })).toBeVisible()
        await expectPath(page, "/")
        await expect(page.locator(`[data-titlebar-tab-link][href="${sessionHref(sourceID)}"]`)).toHaveCount(0)
      } finally {
        late?.release()
      }
    } finally {
      inventory.release()
    }
  })
}

const WK_REV_A = "a".repeat(64)
const WK_REV_B = "b".repeat(64)
const WK_REV_C = "c".repeat(64)

function workTestAgents() {
  return [
    {
      id: "work-orchestrator",
      name: "work-orchestrator",
      mode: "primary" as const,
      hidden: false,
      request: { settings: {}, headers: {}, body: {} },
      permissions: [],
      handoffs: [],
      ordinaryModes: ["work"] as ("coding" | "chat" | "assistant" | "custom" | "work")[],
    },
    {
      id: "meta",
      name: "meta",
      mode: "primary" as const,
      hidden: false,
      request: { settings: {}, headers: {}, body: {} },
      permissions: [],
      handoffs: [],
      ordinaryModes: ["coding", "chat", "assistant", "custom", "work"] as (
        | "coding"
        | "chat"
        | "assistant"
        | "custom"
        | "work"
      )[],
    },
    {
      id: "build",
      name: "build",
      mode: "all" as const,
      hidden: false,
      request: { settings: {}, headers: {}, body: {} },
      permissions: [],
      handoffs: [],
      ordinaryModes: ["coding"] as ("coding" | "chat" | "assistant" | "custom" | "work")[],
    },
  ]
}

function workPresetSample(overrides: Partial<WorkPresetPreset> & { id: string; title: string }): WorkPresetPreset {
  return {
    category: "general-office",
    description: `${overrides.title} description`,
    guided: true,
    guidance: `Guidance for ${overrides.title}`,
    questions: [],
    outputType: "markdown",
    artifact: { title: overrides.title, filename: `${overrides.id}.md` },
    recommendedAgent: "work-orchestrator",
    requireReview: false,
    linkedAssets: [],
    origin: "builtin",
    pinned: false,
    enabled: true,
    revision: WK_REV_A,
    ...overrides,
  }
}

async function ensureWorkProjectSelected(page: Page, name: string) {
  const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: name })

  if ((await projectRow.getAttribute("data-selected")) === null) {
    await projectRow.click()
  }

  await expect(projectRow).toHaveAttribute("data-selected", "")

  return projectRow
}

test("WK01 Work Home hides git branch, requires explicit directory, renders fail-closed invalid banner, and creates preview-only Drafts (AC02, AC05)", async ({
  page,
}) => {
  const directory = "C:/Omnixa/WorkHomeLaunchpad"
  const presets: WorkPresetPreset[] = [
    workPresetSample({
      id: "code-review-handoff",
      title: "Code Review Handoff",
      category: "it-development",
      recommendedAgent: "meta",
      requireReview: true,
      pinned: false,
    }),
    workPresetSample({
      id: "storyboard-video",
      title: "Storyboard Video",
      category: "video-creation",
      recommendedAgent: "work-orchestrator",
      pinned: true,
      outputType: "mixed",
      artifact: { title: "Storyboard", filename: "storyboard.md" },
    }),
    workPresetSample({
      id: "weekly-report",
      title: "Weekly Report",
      category: "general-office",
      origin: "location",
      relativePath: "weekly-report.md",
      requireReview: true,
      artifact: { title: "Weekly Report", filename: "weekly.md" },
    }),
  ]
  const invalidPresets: WorkPresetInvalidEntry[] = [
    {
      scope: "location",
      relativePath: "broken-override.md",
      errorTag: "parse_error",
      message: "Invalid YAML frontmatter",
    },
  ]
  const workflowAssets: WorkflowAssetInfo[] = [
    {
      kind: "workflow",
      name: "release-sop",
      description: "Healthy SOP",
      relativePath: "workflows/healthy.md",
      revision: WK_REV_A,
      content: "steps:\n  - id: step_1\n    agent: work-orchestrator\n",
      version: "1",
      triggers: [],
      steps: [{ id: "step_1", name: "Run", agent: "work-orchestrator" }],
    },
    {
      kind: "workflow",
      name: "broken-sop",
      description: "Broken child agent SOP",
      relativePath: "workflows/broken.md",
      revision: WK_REV_B,
      content: "steps:\n  - id: step_1\n    agent: agents/missing-reviewer.md\n",
      version: "1",
      triggers: [],
      steps: [{ id: "step_1", name: "Review", agent: "agents/missing-reviewer.md" }],
    },
  ]
  const agentAssets: (AgentAssetSummary & AgentAssetInfo)[] = [
    {
      kind: "agent",
      name: "work-orchestrator",
      description: "Built-in orchestrator",
      relativePath: "agents/work-orchestrator.md",
      revision: WK_REV_A,
      mode: "primary",
      hidden: false,
      disabled: false,
      config: "{}",
      source: "Orchestrator",
    },
  ]
  const agentAssetInvalid: AgentAssetInvalidEntry[] = [
    {
      relativePath: "agents/missing-reviewer.md",
      errorTag: "bad_frontmatter",
    },
  ]
  const profiles = [
    CustomProfileFixture.info("build", {
      name: "Daily Analyst",
      description: "Custom composition bridge",
      relativePath: "profiles/analyst.yaml",
      revision: WK_REV_C,
    }),
  ]
  const promptAssets: PromptAssetInfo[] = [
    {
      kind: "prompt",
      name: "style-guide",
      description: "Tone guide",
      relativePath: "prompts/style.md",
      revision: WK_REV_B,
      template: "Keep paragraphs concise.",
      target: { scope: "location", root: `${directory}/.omnixa/prompts` },
    },
  ]
  const skillAssets: SkillAssetInfo[] = [
    {
      kind: "skill",
      name: "verify-diffs",
      description: "Verify every diff hunk",
      relativePath: "skills/verify-diffs/SKILL.md",
      revision: WK_REV_C,
      slash: false,
      content: "Verify every diff hunk.",
      triggers: [],
      tags: [],
      target: { scope: "location", root: `${directory}/.omnixa/skills` },
    },
  ]

  const mutations: string[] = []
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method())) {
      mutations.push(`${request.method()} ${pathname}`)
    }
  })

  await mockOmnixaServer(page, {
    directory,
    project: project({ id: "proj_work_wk01", directory, name: "WorkHomeLaunchpad" }),
    sessions: [],
    pageMessages: () => ({ items: [] }),
    provider: provider(),
    agents: workTestAgents(),
    workPresets: presets,
    workPresetInvalid: invalidPresets,
    workflowAssets,
    agentAssets,
    agentAssetInvalid,
    profiles,
    promptAssets,
    skillAssets,
  })
  await seed(page, {
    projects: { local: [{ worktree: directory, expanded: true }] },
  })

  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")

  // Git branch indicator must remain hidden in Work mode.
  await expect(page.locator('[data-slot="workspace-branch"]')).toHaveCount(0)

  const workbench = page.locator('[data-component="work-workbench"]')
  await expect(workbench).toBeVisible()
  await expect(workbench).toContainText("Select or add a save directory")
  await expect(workbench.getByRole("button", { name: "Free-form Draft", exact: true })).toBeDisabled()

  // Select explicit save directory on the left.
  const projectRow = page.locator('[data-component="home-project-row"]').filter({ hasText: "WorkHomeLaunchpad" })
  await projectRow.click()
  await expect(projectRow).toHaveAttribute("data-selected", "")

  // Clear initial project-selection inventory refreshes so launch assertions strictly track Draft creation.
  mutations.length = 0

  // Fail-closed invalid Playbook override banner.
  const alerts = workbench.locator('[role="alert"]')
  await expect(alerts.first()).toContainText("broken-override.md")
  await expect(alerts.first()).toContainText("Invalid YAML frontmatter")

  // Pinned Playbooks sort first.
  const playbookCards = workbench.locator('[data-component="work-playbook-card"]')
  await expect(playbookCards).toHaveCount(3)
  await expect(playbookCards.first()).toHaveAttribute("data-preset-id", "storyboard-video")

  // Workflow SOP cards inspect step agent health inline.
  const brokenWorkflow = workbench.locator('[data-component="work-workflow-card"]').filter({ hasText: "broken-sop" })
  await expect(brokenWorkflow).toContainText("agents/missing-reviewer.md")
  await expect(brokenWorkflow.getByRole("button", { name: "Start in Meta", exact: true })).toBeDisabled()

  const healthyWorkflow = workbench.locator('[data-component="work-workflow-card"]').filter({ hasText: "release-sop" })
  await expect(healthyWorkflow.getByRole("button", { name: "Start in Meta", exact: true })).toBeEnabled()

  // Ad-hoc temporary mount bar strictly exposes the 6 Composition.AssetRef kinds (no plugin or custom-profile).
  const mountSelects = workbench.locator('[data-component="work-adhoc-mounts"] select[data-slot="work-select"]')
  const mountKindValues = await mountSelects
    .nth(0)
    .locator("option")
    .evaluateAll((opts) => opts.flatMap((opt) => (opt instanceof HTMLOptionElement ? [opt.value] : [])))
  expect(mountKindValues).toEqual(["prompt", "skill", "command", "workflow", "agent", "mcp"])

  await mountSelects.nth(0).selectOption("prompt")
  await mountSelects.nth(1).selectOption("prompts/style.md")
  await workbench.getByRole("button", { name: "Mount asset", exact: true }).click()
  await expect(workbench.locator('[data-component="work-adhoc-mounts"]')).toContainText("prompts/style.md")
  await mountSelects.nth(0).selectOption("skill")
  await mountSelects.nth(1).selectOption("skills/verify-diffs/SKILL.md")
  await workbench.getByRole("button", { name: "Mount asset", exact: true }).click()
  await expect(workbench.locator('[data-component="work-adhoc-mounts"]')).toContainText("skills/verify-diffs/SKILL.md")

  // Launching a Playbook opens a Draft preview only (zero mutations).
  await playbookCards.first().getByRole("button", { name: "Start Draft", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  const preview = page.locator('[data-component="work-draft-contract-preview"]')
  await expect(preview).toBeVisible()
  await expect(preview).toContainText("Storyboard Video")
  await expect(preview).toContainText("prompts/style.md")
  await expect(preview).toContainText("skills/verify-diffs/SKILL.md")
  expect(mutations.filter((entry) => entry !== "POST /api/worktree/refresh")).toEqual([])

  // Return to Work Home and launch a healthy Workflow SOP into Meta.
  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")
  await ensureWorkProjectSelected(page, "WorkHomeLaunchpad")
  mutations.length = 0
  await healthyWorkflow.getByRole("button", { name: "Start in Meta", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(page.locator('[data-component="work-draft-contract-preview"]')).toContainText(
    "Workflow SOP: release-sop",
  )
  await expect(page.locator('[data-component="work-draft-contract-preview"]')).toContainText(
    "Agent locked to meta (workflow bound)",
  )
  expect(mutations.filter((entry) => entry !== "POST /api/worktree/refresh")).toEqual([])

  // Return to Work Home and click Open in Custom on Saved Custom Preset card.
  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")
  await ensureWorkProjectSelected(page, "WorkHomeLaunchpad")
  const profileCard = workbench
    .locator('[data-component="work-custom-profile-card"]')
    .filter({ hasText: "Daily Analyst" })
  await profileCard.getByRole("button", { name: "Open in Custom", exact: true }).click()
  await expect(page.locator('[data-component="home-workspace-grid"][data-mode="custom"]')).toBeVisible()
})

test("WK02 Work Home cancels stale inventory replies when switching servers (AC06)", async ({ page }) => {
  const dirA = "C:/Omnixa/WorkScopeA"
  const dirB = "/remote/WorkScopeB"

  await mockOmnixaServer(page, {
    directory: dirA,
    project: project({ id: "proj_work_a", directory: dirA, name: "WorkScopeA" }),
    sessions: [],
    pageMessages: () => ({ items: [] }),
    provider: provider(),
    agents: workTestAgents(),
    workPresets: [workPresetSample({ id: "stale-server-a-preset", title: "Stale Local Preset" })],
  })
  await mockRemoteServer(page, {
    name: "Work Server B",
    directory: dirB,
    project: project({ id: "proj_work_b", directory: dirB, name: "WorkScopeB" }),
    sessions: [],
    pageMessages: () => ({ items: [] }),
    provider: provider(),
    agents: workTestAgents(),
    workPresets: [workPresetSample({ id: "fresh-server-b-preset", title: "Fresh Remote Preset" })],
  })
  await seed(page, {
    servers: [
      { url: SERVER, name: "Work Server A" },
      { url: REMOTE_SERVER, name: "Work Server B" },
    ],
    projects: {
      local: [{ worktree: dirA, expanded: true }],
      [REMOTE_SERVER]: [{ worktree: dirB, expanded: true }],
    },
    lastProject: {
      local: dirA,
      [REMOTE_SERVER]: dirB,
    },
  })

  // Register holdRoute after mockOmnixaServer so Playwright invokes it first.
  const gate = await holdRoute(page, (url) => url.origin === SERVER && url.pathname === "/work-preset", {
    method: "GET",
  })

  try {
    await page.goto("/")
    await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
    await selectGlobalMode(page, "Work")

    // Trigger load on Work Server A and hold its GET /work-preset response.
    await ensureWorkProjectSelected(page, "WorkScopeA")
    await gate.arrived

    // Switch focused server + project to Work Server B before SERVER responds.
    await ensureWorkProjectSelected(page, "WorkScopeB")

    const workbench = page.locator('[data-component="work-workbench"]')
    await expect(workbench).toContainText("Fresh Remote Preset")

    gate.release()
    await expect(workbench).toContainText("Fresh Remote Preset")
    await expect(workbench.locator('[data-preset-id="stale-server-a-preset"]')).toHaveCount(0)
  } finally {
    gate.release()
  }
})

test("WK03 Work Home Manage Playbooks supports pin, disable, create, edit CAS, delete, and 6-kind picker across reloads (AC07)", async ({
  page,
}) => {
  const directory = "C:/Omnixa/WorkManage"
  const promptAssets: PromptAssetInfo[] = [
    {
      kind: "prompt",
      name: "legal-style",
      description: "Legal formatting prompt",
      relativePath: "prompts/legal.md",
      revision: WK_REV_B,
      template: "Use numbered headings.",
    },
  ]

  await mockOmnixaServer(page, {
    directory,
    project: project({ id: "proj_work_manage", directory, name: "WorkManage" }),
    sessions: [],
    pageMessages: () => ({ items: [] }),
    provider: provider(),
    agents: workTestAgents(),
    workPresets: [
      workPresetSample({
        id: "builtin-playbook",
        title: "Builtin Playbook",
        origin: "builtin",
        pinned: false,
        enabled: true,
      }),
    ],
    promptAssets,
  })
  await seed(page, {
    projects: { local: [{ worktree: directory, expanded: true }] },
    lastProject: { local: directory },
  })

  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")
  await ensureWorkProjectSelected(page, "WorkManage")

  const workbench = page.locator('[data-component="work-workbench"]')
  const launchTab = workbench.getByRole("tab", { name: "Launch", exact: true })
  const manageTab = workbench.getByRole("tab", { name: "Manage Playbooks", exact: true })
  await launchTab.focus()
  await launchTab.press("ArrowRight")
  await expect(manageTab).toHaveAttribute("aria-selected", "true")

  // Pin & Disable built-in preset.
  const builtinRow = workbench.locator('[data-manage-preset-id="builtin-playbook"]')
  await builtinRow.getByRole("button", { name: "Pin", exact: true }).click()
  await expect(builtinRow.getByRole("button", { name: "Unpin", exact: true })).toBeVisible()
  await builtinRow.getByRole("button", { name: "Disable", exact: true }).click()
  await expect(builtinRow.getByRole("button", { name: "Enable", exact: true })).toBeVisible()

  // Verify 6-kind linked asset picker inside Manage form omits plugin and custom-profile.
  const form = workbench.locator('[data-component="work-manage-form"]')
  const formKindValues = await form
    .getByRole("combobox", { name: "Linked assets (6 supported kinds)", exact: true })
    .locator("option")
    .evaluateAll((opts) => opts.flatMap((opt) => (opt instanceof HTMLOptionElement ? [opt.value] : [])))
  expect(formKindValues).toEqual(["prompt", "skill", "command", "workflow", "agent", "mcp"])

  // Create custom Playbook + clarification question + linked prompt asset.
  await form.getByLabel("Playbook ID").fill("quarterly-ops")
  await form.getByLabel("Relative file path").fill("quarterly-ops.md")
  await form.getByLabel("Title", { exact: true }).fill("Quarterly Ops")
  await form.getByLabel("Description").fill("Quarterly operational metrics review.")
  await form.getByLabel("Artifact title").fill("Ops Brief")
  await form.getByLabel("Artifact filename").fill("ops.md")
  await form.getByLabel("Require artifact review before writing to disk").check()
  await form.getByRole("button", { name: "Add question", exact: true }).click()
  await form.getByPlaceholder("Key").fill("kpi_shift")
  await form.getByPlaceholder("Prompt").fill("What KPI shifted?")
  await form.getByLabel("Guidance prompt (Markdown)").fill("Summarize KPI shifts concisely.")
  await form.getByRole("button", { name: "Mount asset", exact: true }).click()
  await expect(form).toContainText("prompts/legal.md")
  await form.getByRole("button", { name: "Save Playbook", exact: true }).click()

  const customRow = workbench.locator('[data-manage-preset-id="quarterly-ops"]')
  await expect(customRow).toBeVisible()
  await expect(customRow).toContainText("Quarterly Ops")

  // Reload page and confirm stateful mock retains created Playbook and pin state across reloads.
  await page.reload()
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")
  await ensureWorkProjectSelected(page, "WorkManage")
  await workbench.getByRole("tab", { name: "Manage Playbooks", exact: true }).click()
  await expect(workbench.locator('[data-manage-preset-id="quarterly-ops"]')).toContainText("Quarterly Ops")
  await expect(
    workbench.locator('[data-manage-preset-id="builtin-playbook"]').getByRole("button", { name: "Unpin", exact: true }),
  ).toBeVisible()

  // Edit loads the content asynchronously while the create form is still mounted.
  const content = await holdRoute(page, (url) => url.origin === SERVER && url.pathname === "/work-preset/content", {
    method: "GET",
  })

  const title = form.getByLabel("Title", { exact: true })

  try {
    await customRow.getByRole("button", { name: "Edit", exact: true }).click()
    await content.arrived
    await title.focus()
    await expect(title).not.toBeFocused()
    await expect(workbench.getByRole("button", { name: "New Playbook", exact: true })).toBeDisabled()
  } finally {
    content.release()
  }

  await expect(form).toHaveAccessibleName("Edit Playbook: quarterly-ops")
  await expect(title).toHaveValue("Quarterly Ops")
  await title.fill("Quarterly Ops v2")
  const applyCall = page.waitForRequest(
    (request) => request.method() === "POST" && new URL(request.url()).pathname === "/work-preset/apply",
  )
  await form.getByRole("button", { name: "Save Playbook", exact: true }).click()
  const applyRequest = await applyCall
  const applied = Schema.decodeUnknownSync(WorkPreset.ApplyInput)(applyRequest.postDataJSON())
  expect(applied.baseRevision).toBeTruthy()
  expect(applied.overwrite).toBe(true)
  expect(applied.candidate.id).toBe("quarterly-ops")
  expect(applied.candidate.title).toBe("Quarterly Ops v2")
  await expect(workbench.locator('[data-manage-preset-id="quarterly-ops"]')).toContainText("Quarterly Ops v2")

  await workbench
    .locator('[data-manage-preset-id="quarterly-ops"]')
    .getByRole("button", { name: "Delete", exact: true })
    .click()
  await expect(workbench.locator('[data-manage-preset-id="quarterly-ops"]')).toHaveCount(0)
})

test("WK04 HomeWorkSummary groups Work sessions strictly by deliveryState, fetches zero message lists, and supports narrow + RTL layouts (AC08)", async ({
  page,
}) => {
  const directory = "C:/Omnixa/WorkSummary"
  const messageFetches: string[] = []
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (/^\/api\/session\/[^/]+\/message$/.test(pathname)) {
      messageFetches.push(pathname)
    }
  })

  await mockWorkspace(page, {
    name: "WorkSummary",
    directory,
    project: { id: "proj_work_summary", name: "WorkSummary" },
    provider: provider(),
    agents: workTestAgents(),
    sessionStatus: {
      ses_wk_run: { type: "running" },
    },
    sessions: [
      {
        id: "ses_wk_wait",
        title: "Work Waiting Permission",
        mode: "work",
        directory,
        projectID: "proj_work_summary",
      },
      {
        id: "ses_wk_run",
        title: "Work Active Run",
        mode: "work",
        directory,
        projectID: "proj_work_summary",
      },
      {
        id: "ses_wk_succeeded_no_delivery",
        title: "Work Succeeded Without Delivery",
        mode: "work",
        directory,
        projectID: "proj_work_summary",
        outcome: "succeeded",
        workSummary: {
          outputMode: "document",
          deliveryState: "none",
          reviewRequired: false,
        },
      },
      {
        id: "ses_wk_review",
        title: "Work Review Pending",
        mode: "work",
        directory,
        projectID: "proj_work_summary",
        outcome: "succeeded",
        workSummary: {
          outputMode: "document",
          deliveryState: "review_pending",
          reviewRequired: true,
          artifactPath: "docs/draft.md",
        },
      },
      {
        id: "ses_wk_applied",
        title: "Work Applied Delivery",
        mode: "work",
        directory,
        projectID: "proj_work_summary",
        outcome: "succeeded",
        workSummary: {
          outputMode: "document",
          deliveryState: "applied",
          reviewRequired: false,
          artifactPath: "docs/final.md",
        },
      },
    ],
    sessionPermissions: {
      ses_wk_wait: [
        {
          id: "perm_wk_wait",
          sessionID: "ses_wk_wait",
          action: "bash",
          resources: ["ls"],
          metadata: {},
          save: [],
        },
      ],
    },
  })

  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await selectGlobalMode(page, "Work")
  await ensureWorkProjectSelected(page, "WorkSummary")

  const summary = page.locator('[data-component="home-work-summary"]')
  await expect(summary).toBeVisible()

  const attentionSection = summary.locator("section").filter({ hasText: "Needs your attention" })
  const runningSection = summary.locator("section").filter({ hasText: "In progress" })
  const reviewSection = summary.locator("section").filter({ hasText: "Pending review" })
  const appliedSection = summary.locator("section").filter({ hasText: "Delivered files" })

  await expect(attentionSection).toContainText("Work Waiting Permission")
  await expect(runningSection).toContainText("Work Active Run")
  await expect(reviewSection).toContainText("Work Review Pending")
  await expect(reviewSection).toContainText("docs/draft.md")
  await expect(appliedSection).toContainText("Work Applied Delivery")
  await expect(appliedSection).toContainText("docs/final.md")

  // Critical AC08: session.outcome === "succeeded" WITHOUT deliveryState === "applied" must NEVER appear as delivered!
  await expect(appliedSection).not.toContainText("Work Succeeded Without Delivery")
  expect(messageFetches).toEqual([])

  // Narrow viewport (<768px) layout check
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('[data-component="work-workbench"]')).toBeVisible()
  const narrowOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(narrowOverflow).toBe(false)

  // RTL layout & keyboard navigation check
  await page.evaluate(() => {
    document.documentElement.dir = "rtl"
  })
  const rtlOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(rtlOverflow).toBe(false)
})

test("Chat home defaults to Sessions with zero asset or personal requests, preserves Root Home, and gates scoped New in Chat until target resolves", async ({
  page,
}) => {
  const directory = "/chat/zero-requests"
  const assetRequests: string[] = []
  const personalRequests: string[] = []

  page.on("request", (request) => {
    if (request.method() === "OPTIONS") return
    const pathname = new URL(request.url()).pathname
    if (/^\/(?:agent|prompt|skill|command|workflow|mcp|plugin)-asset(?:\/|$)/.test(pathname)) {
      assetRequests.push(pathname)
    }
    if (/^\/(?:memory|agent-task|notebook|kb|schedule\/pending|delivery\/recent)(?:\/|$)/.test(pathname)) {
      personalRequests.push(pathname)
    }
  })

  await mockWorkspace(page, {
    name: "ChatZero",
    directory,
    project: { id: "proj_chat_zero", name: "ChatZero" },
    agents: workTestAgents(),
    sessions: [{ id: "ses_chat_zero", title: "Chat greeting", mode: "chat", directory, projectID: "proj_chat_zero" }],
    seed: { tabs: [] },
  })

  await page.goto("/")
  await expectAppVisible(page.getByRole("navigation", { name: "Modes", exact: true }))
  await expect(page.getByRole("group", { name: "Chat home view", exact: true })).toHaveCount(0)

  await selectGlobalMode(page, "Chat")
  await expectPath(page, "/mode/chat")

  const viewGroup = page.getByRole("group", { name: "Chat home view", exact: true })
  await expect(viewGroup.getByRole("button", { name: "Sessions", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(viewGroup.getByRole("button", { name: "Asset library", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  )
  await expect(page.getByRole("button", { name: "New Chat session", exact: true })).toHaveCount(1)
  await expect(row(page, "Chat greeting")).toBeVisible()
  expect(assetRequests).toEqual([])
  expect(personalRequests).toEqual([])

  const heldSkillList = await holdRoute(page, (url) => url.origin === SERVER && url.pathname === "/skill-asset", {
    method: "GET",
  })

  try {
    await viewGroup.getByRole("button", { name: "Asset library", exact: true }).click()
    await expectPath(page, "/mode/chat?view=assets")
    const library = page.getByRole("region", { name: "Asset library", exact: true })
    await expect(library).toBeVisible()
    await library.getByRole("tab", { name: "Skills", exact: true }).click()
    await heldSkillList.arrived

    const newSkillButton = page.getByRole("button", { name: "New Skill in Chat", exact: true })
    await expect(newSkillButton).toBeDisabled()

    heldSkillList.release()
    await expect(newSkillButton).toBeEnabled()
  } finally {
    heldSkillList.release()
  }
})

test("Chat home Asset library pins draft Location against worktree preferences, persists @skill pill across reload, repairs invalid source, and tracks back/project/Custom links", async ({
  page,
}) => {
  const dirA = "/chat/project-a"
  const dirB = "/chat/project-b"
  const revA = "a".repeat(64)
  const revB = "b".repeat(64)
  const rawBrokenSkill = '---\nkind: skill\nname: ""\n---\nBroken skill in location scope.\n'
  const skillTarget = { scope: "location" as const, root: `${dirA}/.omnixa/skills` }

  const activeSkillAsset: SkillAssetInfo = {
    kind: "skill",
    name: "AuditSkill",
    description: "Audit changed modules",
    relativePath: "shared/audit.md",
    revision: revA,
    slash: false,
    content: "Inspect every changed line carefully.\n",
    triggers: [],
    tags: [],
    target: skillTarget,
  }

  const unnamedNestedSkillAsset: SkillAssetInfo = {
    kind: "skill",
    name: "SKILL",
    description: "Nested SKILL.md without explicit frontmatter name",
    relativePath: "review-helper/SKILL.md",
    revision: revA,
    slash: false,
    content: "Follow the nested SKILL.md instructions.\n",
    triggers: [],
    tags: [],
    target: skillTarget,
  }

  const runtimeSkills: SkillInfo[] = [
    {
      id: "skl_audit_active",
      name: activeSkillAsset.name,
      description: activeSkillAsset.description,
      content: activeSkillAsset.content,
      path: `${skillTarget.root}/${activeSkillAsset.relativePath}`,
    },
    {
      id: "review-helper",
      name: "review-helper",
      description: unnamedNestedSkillAsset.description,
      content: unnamedNestedSkillAsset.content,
      path: `${skillTarget.root}/${unnamedNestedSkillAsset.relativePath}`,
    },
  ]

  const worktreeCreates: unknown[] = []
  const sessionCreates: Record<string, unknown>[] = []
  const prompts: { sessionID: string; body: Record<string, unknown> }[] = []

  await mockWorkspace(page, {
    name: "ProjectA",
    directory: dirA,
    project: { id: "proj_chat_assets_a", name: "ProjectA" },
    projects: [
      project({ id: "proj_chat_assets_a", directory: dirA, name: "ProjectA" }),
      project({ id: "proj_chat_assets_b", directory: dirB, name: "ProjectB" }),
    ],
    agents: workTestAgents(),
    sessions: [],
    skills: () => runtimeSkills,
    skillAssets: [activeSkillAsset, unnamedNestedSkillAsset],
    skillAssetInvalid: [{ relativePath: "shared/broken.md", errorTag: "bad_frontmatter", target: skillTarget }],
    onAssetSource(input) {
      if (input.kind === "skill" && input.path === "shared/broken.md") {
        return {
          relativePath: "shared/broken.md",
          revision: revB,
          content: rawBrokenSkill,
          status: "invalid",
          errorTag: "bad_frontmatter",
          target: skillTarget,
        }
      }
      return undefined
    },
    onWorktreeCreate(body) {
      worktreeCreates.push(body)
      return { status: 200, body: { directory: `${dirA}/unexpected-worktree` } }
    },
    onSessionCreate(body) {
      sessionCreates.push(body)
    },
    onPrompt(call) {
      prompts.push(call)
    },
    seed: {
      tabs: [],
      projects: {
        local: [
          { worktree: dirA, expanded: true },
          { worktree: dirB, expanded: true },
        ],
      },
      lastProject: { local: dirA },
      settings: {
        workspaces: {
          defaultDestination: "new",
          lastUsed: { "local\u0000proj_chat_assets_a": "workspace" },
        },
      },
    },
  })

  await page.route(
    (url) => url.origin === SERVER && url.pathname === "/agent-asset",
    async (route) => {
      if (route.request().method() === "OPTIONS") return route.fallback()
      const reqDir = new URL(route.request().url()).searchParams.get("directory")
      const name = reqDir === dirB ? "BetaAgent" : "AlphaAgent"
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          assets: [
            {
              kind: "agent",
              name,
              description: `${name} summary`,
              relativePath: `${name.toLowerCase()}.md`,
              revision: revA,
            },
          ],
          invalid: [],
        }),
      })
    },
  )

  await page.goto("/mode/chat?view=assets")
  const library = page.getByRole("region", { name: "Asset library", exact: true })
  await expect(library.getByText("AlphaAgent", { exact: true })).toBeVisible()

  // Switch project on the left sidebar and verify Asset library reloads for ProjectB, then switch back to ProjectA.
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "ProjectB" }).click()
  await expect(library.getByText("BetaAgent", { exact: true })).toBeVisible()
  await expect(library.getByText("AlphaAgent", { exact: true })).toHaveCount(0)
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "ProjectA" }).click()
  await expect(library.getByText("AlphaAgent", { exact: true })).toBeVisible()

  // Select Skills -> AuditSkill -> Use in Chat: opens draft with @AuditSkill pill that survives reload and submits to dirA without worktree creation.
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /AuditSkill/ }).click()
  await expect(library.locator('[data-slot="custom-code-block"]')).toHaveJSProperty(
    "textContent",
    activeSkillAsset.content,
  )
  await library.getByRole("button", { name: "Use in Chat", exact: true }).click()

  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeEditable({ timeout: APP_READY_TIMEOUT })
  await expect(editor.locator('[data-mention="skill"]')).toHaveText("@skl_audit_active")

  // Verify Titlebar goBack returns to /mode/chat?view=assets, then goForward returns to the draft, and reload preserves @skl_audit_active.
  const draftID = new URL(page.url()).searchParams.get("draftId")
  expect(draftID).toBeTruthy()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("omnixa.window.browser.dat:tabs") ?? ""))
    .toContain(draftID!)
  await page.keyboard.press("ControlOrMeta+[")
  await expectPath(page, "/mode/chat?view=assets")
  await page.keyboard.press("ControlOrMeta+]")
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await page.reload()
  await expect(editor).toBeEditable({ timeout: APP_READY_TIMEOUT })
  await expect(editor.locator('[data-mention="skill"]')).toHaveText("@skl_audit_active")
  const send = page.getByRole("button", { name: "Send", exact: true })
  await expect(send).toBeEnabled({ timeout: APP_READY_TIMEOUT })

  await editor.press("End")
  await editor.pressSequentially("run audit")
  await send.click()

  await expect.poll(() => sessionCreates.length).toBe(1)
  await expect.poll(() => prompts.length).toBe(1)
  expect(worktreeCreates).toEqual([])
  expect(sessionCreates[0]).toMatchObject({
    mode: "chat",
    location: { directory: dirA },
  })
  expect(prompts[0]?.body.skills).toEqual([
    { id: "skl_audit_active", mention: expect.objectContaining({ text: "@skl_audit_active" }) },
  ])

  // Verify nested SKILL.md without frontmatter name (listed as "SKILL" at review-helper/SKILL.md) opens Chat draft with @review-helper.
  await page.goto("/mode/chat?view=assets")
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /review-helper\/SKILL\.md/ }).click()
  await library.getByRole("button", { name: "Use in Chat", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(editor).toBeEditable({ timeout: APP_READY_TIMEOUT })
  await expect(editor.locator('[data-mention="skill"]')).toHaveText("@review-helper")

  // Verify Edit in Chat and Fix in Chat include scope, relativePath, baseRevision, and raw broken content, and Open in Custom navigates to /mode/custom?tab=compose.
  await page.goto("/mode/chat?view=assets")
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /AuditSkill/ }).click()
  await library.getByRole("button", { name: "Edit in Chat", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(editor).toContainText('scope: "location"')
  await expect(editor).toContainText('relativePath: "shared/audit.md"')
  await expect(editor).toContainText(`baseRevision: "${revA}"`)

  await page.goto("/mode/chat?view=assets")
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByText("Invalid files skipped (1)", { exact: true }).click()
  await library.getByRole("button", { name: /shared\/broken\.md/ }).click()
  await expect(library.locator('[data-slot="custom-code-block"]')).toHaveJSProperty("textContent", rawBrokenSkill)
  await library.getByRole("button", { name: "Fix in Chat", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(editor).toContainText('scope: "location"')
  await expect(editor).toContainText('relativePath: "shared/broken.md"')
  await expect(editor).toContainText(`baseRevision: "${revB}"`)
  await expect(editor).toContainText("bad_frontmatter")
  await expect(editor).toContainText("Broken skill in location scope.")

  await page.goto("/mode/chat?view=assets")
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /AuditSkill/ }).click()
  await library.getByRole("button", { name: "Open in Custom", exact: true }).click()
  await expectPath(page, "/mode/custom")
  await expect(page.getByRole("tab", { name: "Compose", exact: true })).toHaveAttribute("aria-selected", "true")
})

test("Chat home revokes in-flight Use in Chat sync when switching back to Sessions or changing projects", async ({
  page,
}) => {
  const dirA = "/chat/revoke-a"
  const dirB = "/chat/revoke-b"
  const revA = "a".repeat(64)
  const skillTarget = { scope: "location" as const, root: `${dirA}/.omnixa/skills` }
  const activeSkillAsset: SkillAssetInfo = {
    kind: "skill",
    name: "SlowSkill",
    description: "Syncs slowly",
    relativePath: "slow.md",
    revision: revA,
    slash: false,
    content: "Slow skill instructions.\n",
    triggers: [],
    tags: [],
    target: skillTarget,
  }
  const runtimeSkills: SkillInfo[] = [
    {
      id: "skl_slow",
      name: activeSkillAsset.name,
      description: activeSkillAsset.description,
      content: activeSkillAsset.content,
      path: `${skillTarget.root}/${activeSkillAsset.relativePath}`,
    },
  ]

  const sessionCreates: Record<string, unknown>[] = []

  await mockWorkspace(page, {
    name: "RevokeA",
    directory: dirA,
    project: { id: "proj_revoke_a", name: "RevokeA" },
    projects: [
      project({ id: "proj_revoke_a", directory: dirA, name: "RevokeA" }),
      project({ id: "proj_revoke_b", directory: dirB, name: "RevokeB" }),
    ],
    agents: workTestAgents(),
    sessions: [],
    skills: () => runtimeSkills,
    skillAssets: [activeSkillAsset],
    onSessionCreate(body) {
      sessionCreates.push(body)
    },
    seed: {
      tabs: [],
      projects: {
        local: [
          { worktree: dirA, expanded: true },
          { worktree: dirB, expanded: true },
        ],
      },
      lastProject: { local: dirA },
    },
  })

  await page.goto("/mode/chat?view=assets")
  const viewGroup = page.getByRole("group", { name: "Chat home view", exact: true })
  const library = page.getByRole("region", { name: "Asset library", exact: true })
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /SlowSkill/ }).click()

  const matchSkillUrl = (url: URL) => url.origin === SERVER && url.pathname === "/api/skill"

  // Case 1: Hold /api/skill during Use in Chat, switch to Sessions before releasing -> 0 draft tabs, stays on /mode/chat.
  const holdSwitchView = await holdRoute(page, matchSkillUrl, { method: "GET" })
  const viewSkillReply = page.waitForResponse(
    (response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/skill",
  )

  try {
    await library.getByRole("button", { name: "Use in Chat", exact: true }).click()
    await holdSwitchView.arrived
    await viewGroup.getByRole("button", { name: "Sessions", exact: true }).click()
    await expectPath(page, "/mode/chat")
    holdSwitchView.release()
    const settled = await viewSkillReply.catch(() => undefined)
    if (settled) await settled.finished().catch(() => undefined)
    await expectPath(page, "/mode/chat")
    await expect(page.locator("[data-titlebar-tab-link]")).toHaveCount(0)
    expect(sessionCreates).toEqual([])
  } finally {
    holdSwitchView.release()
  }

  // Case 2: Re-open Asset library, hold /api/skill during Use in Chat, switch project before releasing -> 0 draft tabs.
  await page.unroute(matchSkillUrl)
  await viewGroup.getByRole("button", { name: "Asset library", exact: true }).click()
  await library.getByRole("tab", { name: "Skills", exact: true }).click()
  await library.getByRole("button", { name: /SlowSkill/ }).click()

  const holdSwitchProject = await holdRoute(page, matchSkillUrl, { method: "GET" })
  const projectSkillReply = page.waitForResponse(
    (response) => response.request().method() === "GET" && new URL(response.url()).pathname === "/api/skill",
  )

  try {
    await library.getByRole("button", { name: "Use in Chat", exact: true }).click()
    await holdSwitchProject.arrived
    await page.locator('[data-component="home-project-row"]').filter({ hasText: "RevokeB" }).click()
    holdSwitchProject.release()
    const settled = await projectSkillReply.catch(() => undefined)
    if (settled) await settled.finished().catch(() => undefined)
    await expectPath(page, "/mode/chat?view=assets")
    await expect(page.locator("[data-titlebar-tab-link]")).toHaveCount(0)
    expect(sessionCreates).toEqual([])
  } finally {
    holdSwitchProject.release()
  }
})

test("Home searches server history within the selected project before the fifty-result limit", async ({ page }) => {
  const stream = await installSseTransport(page, { server: SERVER })
  const projectID = "proj_home_history"
  const directory = "C:/Omnixa/HomeHistory"
  const sessions = [
    { id: "ses_history_target", title: "Archived handbook", mode: "coding", time: { created: 1, updated: 1 } },
    ...Array.from({ length: 320 }, (_, index) => ({
      id: "ses_history_recent_" + index,
      title: "Recent work " + index,
      mode: "coding",
      time: { created: index + 100, updated: index + 100 },
    })),
    ...Array.from({ length: 60 }, (_, index) => ({
      id: "ses_history_other_" + index,
      title: "Archived handbook from another project " + index,
      projectID: "proj_history_other",
      directory: "C:/Omnixa/OtherHistory",
      mode: "coding",
      time: { created: index + 1000, updated: index + 1000 },
    })),
  ]
  await mockWorkspace(page, {
    name: "HomeHistory",
    directory,
    project: { id: projectID },
    sessions,
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectHomeSessionMode(page, "Coding")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "HomeHistory" }).click()
  const search = page.getByRole("textbox", { name: /Search sessions/ })
  await expect(search).toHaveAttribute("placeholder", "Search sessions in HomeHistory")
  const results = page.locator("#home-session-search-results")
  await search.fill("handbook")
  await expect(results.getByRole("option")).toHaveCount(0)
  const listed = page.waitForRequest((request) => {
    const url = new URL(request.url())

    return (
      request.method() === "GET" && url.pathname === "/api/session" && url.searchParams.get("search") === "handbook"
    )
  })
  await page.getByRole("button", { name: "Search server history", exact: true }).click()
  const query = new URL((await listed).url()).searchParams
  expect(Object.fromEntries(query)).toMatchObject({
    project: projectID,
    parentID: "null",
    search: "handbook",
    limit: "50",
    mode: "coding",
  })
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Archived handbook")
  await expect(page.getByText(/HomeHistory.*50/)).toBeVisible()

  const connection = await stream.waitForConnection()
  const late = await holdRoute(
    page,
    (url) => url.origin === SERVER && url.pathname === "/api/session" && url.searchParams.get("search") === "handbook",
    { method: "GET" },
  )
  const lateReply = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.origin === SERVER &&
      url.pathname === "/api/session" &&
      url.searchParams.get("search") === "handbook"
    )
  })
  await search.fill("")
  await search.fill("handbook")
  try {
    await page.getByRole("button", { name: "Search server history", exact: true }).click()
    expect(Object.fromEntries(new URL((await late.arrived).url()).searchParams)).toMatchObject({
      project: projectID,
      parentID: "null",
      search: "handbook",
      limit: "50",
      mode: "coding",
    })
    await stream.disconnect("History response belongs to the previous connection")
    await stream.waitForConnection({ after: connection.id })
    await expect(search).toHaveValue("")
  } finally {
    late.release()
  }
  const response = await lateReply
  expect(response.status()).toBe(200)
  await response.body()
  expect(await response.finished()).toBeNull()
  await expect(search).toHaveValue("")
  await expect(results.getByRole("option")).toHaveCount(0)
  await search.fill("handbook")
  await page.getByRole("button", { name: "Search server history", exact: true }).click()
  await expect(results.getByRole("option")).toHaveCount(1)
  await expect(results.getByRole("option")).toContainText("Archived handbook")
})

test("Home distinguishes a failed session load from an empty list and retries without losing cached rows", async ({
  page,
}, testInfo) => {
  await page.clock.install()
  const state = { failed: true }
  await mockWorkspace(page, {
    name: "HomeLoadFailure",
    sessions: [{ id: "ses_home_load_recovered", title: "Recovered session", mode: "coding" }],
    onSessionList: () => (state.failed ? { status: 400, body: "Session inventory unavailable" } : undefined),
    seed: { tabs: [] },
  })
  await page.goto("/")
  const recent = page.getByRole("region", { name: "Recent sessions", exact: true })
  await expect(recent.getByRole("alert")).toContainText("Session inventory unavailable")
  await expect(recent.getByText("Nothing here yet", { exact: true })).toHaveCount(0)
  await testInfo.attach("closure-visual-home-first-error.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-home-first-error.json", {
    body: JSON.stringify(
      await recent.getByRole("alert").evaluate((element) => {
        const root = document.documentElement
        const style = getComputedStyle(element)
        const focus = document.activeElement
        return {
          viewport: { width: innerWidth, height: innerHeight },
          locale: root.lang,
          direction: root.dir,
          theme: {
            name: root.getAttribute("data-theme"),
            scheme: root.getAttribute("data-color-scheme"),
            computed: getComputedStyle(root).colorScheme,
          },
          text: element.textContent?.trim().slice(0, 160),
          sample: { color: style.color, background: style.backgroundColor, fontSize: style.fontSize },
          backgrounds: [element, element.parentElement, document.body, root].flatMap((item) =>
            item ? [{ element: item.tagName, color: getComputedStyle(item).backgroundColor }] : [],
          ),
          focus: focus
            ? {
                element: focus.tagName,
                id: focus.id,
                role: focus.getAttribute("role"),
                label: focus.getAttribute("aria-label"),
              }
            : null,
        }
      }),
    ),
    contentType: "application/json",
  })
  state.failed = false
  await recent.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(recent.getByText("Recovered session", { exact: true })).toBeVisible()
  await expect(recent.getByRole("alert")).toHaveCount(0)
  await recent.getByText("Recovered session", { exact: true }).click()
  await expectPath(page, sessionHref("ses_home_load_recovered"))
  state.failed = true
  await page.clock.fastForward(31_000)
  await page.getByRole("button", { name: "Home", exact: true }).click()
  await expect(recent.getByRole("alert")).toContainText("Session inventory unavailable")
  await expect(recent.getByText("Recovered session", { exact: true })).toBeVisible()
  await testInfo.attach("closure-visual-home-refresh-error.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-home-refresh-error.json", {
    body: JSON.stringify(
      await recent.getByRole("alert").evaluate((element) => {
        const root = document.documentElement
        const style = getComputedStyle(element)
        const focus = document.activeElement
        return {
          viewport: { width: innerWidth, height: innerHeight },
          locale: root.lang,
          direction: root.dir,
          theme: {
            name: root.getAttribute("data-theme"),
            scheme: root.getAttribute("data-color-scheme"),
            computed: getComputedStyle(root).colorScheme,
          },
          text: element.textContent?.trim().slice(0, 160),
          sample: { color: style.color, background: style.backgroundColor, fontSize: style.fontSize },
          backgrounds: [element, element.parentElement, document.body, root].flatMap((item) =>
            item ? [{ element: item.tagName, color: getComputedStyle(item).backgroundColor }] : [],
          ),
          focus: focus
            ? {
                element: focus.tagName,
                id: focus.id,
                role: focus.getAttribute("role"),
                label: focus.getAttribute("aria-label"),
              }
            : null,
        }
      }),
    ),
    contentType: "application/json",
  })
  state.failed = false
  await recent.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(recent.getByRole("alert")).toHaveCount(0)
})
