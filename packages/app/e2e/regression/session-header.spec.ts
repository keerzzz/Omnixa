import type {
  OmnixaEvent,
  SessionMessageInfo,
  DelegationLegacyState,
  DelegationResultInput,
  WorkflowAssetWorkflowStatusResponse,
  WorkflowAssetInfo,
  SessionInstanceCacheDiagnostics,
  MetaAgentMemoryRecord,
  SessionAttemptInfo,
  SessionMessageAssistant,
} from "@omnixa/client/promise"
import { ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { Composition } from "@omnixa/schema/composition"
import { SessionEvent } from "@omnixa/schema/session-event"
import { WorkflowEvent } from "@omnixa/schema/workflow-event"
import { timelinePresets } from "@omnixa/session-ui/timeline/detail"
import { base64Encode } from "@omnixa/util/encode"
import { expect, test, type Page, type Response } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { Schema } from "effect"
import {
  holdRoute,
  project,
  provider,
  REMOTE_SERVER,
  seed,
  session,
  sessionHref,
  sessionKey,
  SERVER,
} from "../utils/app"
import { currentSession, mockServers, rejectSessionRename, type MockServerConfig } from "../utils/mock-server"
import { installSseTransport } from "../utils/sse-transport"
import { fixture, mockStressTimeline } from "../utils/session-fixture"
import { homeModeSessions, waitForHomeModeList } from "../utils/home-mode"
import { expectSessionTitle } from "../utils/waits"
import { mockRemoteServer, mockWorkspace, openSession } from "../utils/workspace"
import { attachSession, openAdvanced, openSidePanel } from "../utils/side-panel"

const tabs = (page: Page) => page.locator('[data-slot="titlebar-tabs"] a')

test.describe.configure({ mode: "parallel" })

test("status bar follows the main location and preserves navigation controls across work surfaces", async ({
  page,
}) => {
  const next = fixture.directory + "/next-workspace"
  await mockStressTimeline(page, {
    projects: [fixture.project, { ...fixture.project, id: "proj_footer_next", worktree: next, name: "Next workspace" }],
  })
  await seed(page, {
    projects: {
      local: [
        { worktree: fixture.directory, expanded: true },
        { worktree: next, expanded: true },
      ],
    },
    lastProject: { local: next },
    tabs: [fixture.sourceID],
    storage: {
      "omnixa.global.dat:layout": {
        home: { sessionMode: "coding", selection: { server: SERVER, directory: next } },
      },
    },
  })
  await page.goto(sessionHref(fixture.sourceID))
  const footer = page.getByRole("contentinfo", { name: "Workspace status" })
  await expect(footer.getByRole("button", { name: /^Main session location/ })).toContainText("SmokeProject")
  await footer.getByRole("button", { name: "Collapse navigation", exact: true }).click()
  await expect(page.locator("#global-mode-navigation")).toHaveAttribute("aria-hidden", "true")
  await expect(footer.getByRole("button", { name: "Expand navigation", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Home", exact: true }).click()
  const location = footer.getByRole("button", { name: /^New session location/ })
  await expect(location).toContainText("next-workspace")
  await expect(footer.getByRole("navigation", { name: "Session inputs", exact: true })).toHaveCount(0)
  await expect(footer.getByRole("button", { name: "View context usage", exact: true })).toHaveCount(0)
  await location.click()
  await expect(page.getByRole("dialog", { name: "New session location", exact: true }).locator("code")).toHaveText(next)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Control+,")
  await expect(page).toHaveURL(/\/settings(?:\?|$)/)
  await expect(footer).toBeVisible()
  await expect(location).toContainText("next-workspace")
  await page.getByRole("button", { name: "Home", exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(location).toContainText("next-workspace")
  await page.getByRole("banner").getByRole("button", { name: "New session", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(footer.getByRole("button", { name: /^Draft location/ })).toContainText("next-workspace")
  await expect(footer.getByRole("navigation", { name: "Session inputs", exact: true })).toHaveCount(0)
  await footer.getByRole("button", { name: "Expand navigation", exact: true }).click()
  await expect(page.locator("#global-mode-navigation")).toHaveAttribute("aria-hidden", "false")
})

test("narrow workspace footer keeps location, input navigation and extension actions usable", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await mockStressTimeline(page, { sessions: fixture.sessions.map((item) => ({ ...item, cost: 12.34 })) })
  await seed(page, { projects: { local: [{ worktree: fixture.directory, expanded: true }] }, tabs: [fixture.sourceID] })
  await page.goto(sessionHref(fixture.sourceID))
  const footer = page.getByRole("contentinfo", { name: "Workspace status" })
  const location = footer.getByRole("button", { name: /^Main session location/ })
  const inputs = footer.getByRole("button", { name: "Session inputs", exact: true })
  const context = footer.getByRole("button", { name: "View context usage", exact: true })
  await expect(footer.getByRole("button", { name: "Session details", exact: true })).toHaveCount(0)
  await expect(context).toHaveAccessibleDescription(/Cost\s+\$12\.34/)
  for (const width of [320, 390, 720, 767, 768, 1280]) {
    await page.setViewportSize({ width, height: 700 })
    for (const control of [location, inputs, context]) await expect(control).toBeInViewport({ ratio: 1 })
    await expect.poll(() => footer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    if (width < 768) {
      await expect(footer).not.toContainText(
        /SmokeProject|Main session location|127\.0\.0\.1|Connected|Context|Cost|Session inputs|\bmain\b/,
        { useInnerText: true },
      )
      await expect(inputs).toHaveText("12/12", { useInnerText: true })
      await expect(context).toHaveText(/^—$|^0%$/, { useInnerText: true })
      await expect(context).toHaveAccessibleDescription(/Context\s+(?:—|0%).*Cost\s+\$12\.34/)
    } else {
      await expect(location.getByText("SmokeProject", { exact: true })).toBeVisible()
      await expect(context).toContainText("Cost $12.34", { useInnerText: true })
      await expect.poll(async () => Math.round((await footer.boundingBox())?.height ?? 0)).toBeLessThanOrEqual(34)
    }
    if (width === 320 || width === 390) {
      await expect
        .poll(
          async () => {
            const [a, b, c] = await Promise.all([location, inputs, context].map((item) => item.boundingBox()))
            if (!a || !b || !c) return false
            const sameRow =
              Math.max(a.y, c.y) < Math.min(a.y + a.height, c.y + c.height) &&
              Math.max(a.y, b.y) < Math.min(a.y + a.height, b.y + b.height)
            const noOverlap = a.x + a.width <= b.x + 1 && b.x + b.width <= c.x + 1
            return sameRow && noOverlap
          },
          { message: `Footer controls share one row without overlap at ${width}px` },
        )
        .toBe(true)
    }
    if (width === 390 || width === 320 || width === 1280)
      await footer.screenshot({ path: testInfo.outputPath(`compact-footer-${width}.png`), animations: "disabled" })
  }
  await page.setViewportSize({ width: 320, height: 700 })
  await inputs.click()
  await expect(page.getByRole("dialog", { name: "Session inputs", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await location.press("Enter")
  const envDialog = page.getByRole("dialog", { name: "Main session location" })
  await expect(envDialog.locator("code")).toHaveText(fixture.directory)
  await expect(envDialog.getByText("main", { exact: true }).first()).toBeVisible()
  await expect(envDialog.getByRole("region", { name: "Session details", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(location).toBeFocused()
})

for (const direction of ["ltr", "rtl"] as const) {
  test(`session header groups controls and exposes session details in ${direction}`, async ({ page }, testInfo) => {
    const work = homeModeSessions(0).find((item) => item.id === "ses_home_mode_work_case")

    const otherProject = {
      ...fixture.project,
      id: "prj_sidebar_other_project",
      worktree: fixture.directory + "/other-project",
      name: "Sidebar other project",
    }

    const otherSession = session({
      id: "ses_sidebar_other_project",
      directory: otherProject.worktree,
      projectID: otherProject.id,
      title: "Sidebar other project session",
      mode: "coding",
    })

    const recent = Array.from({ length: 4 }, (_, index) =>
      session({
        id: "ses_sidebar_recent_" + index,
        directory: fixture.directory,
        projectID: fixture.project.id,
        title: "Sidebar recent " + index,
        created: 1700000000000 - (index + 1) * 1000,
        mode: "coding",
      }),
    )

    const older = recent[3]

    const workUnread = Array.from({ length: 2 }, (_, index) =>
      session({
        id: "ses_sidebar_work_unread_" + index,
        directory: fixture.directory,
        projectID: fixture.project.id,
        title: "Sidebar Work unread " + index,
        mode: "work",
      }),
    )

    const recovered = session({
      id: "ses_sidebar_missing_metadata",
      directory: fixture.directory,
      projectID: fixture.project.id,
      title: "Sidebar recovered notification session",
      created: 1700000000000 - 5000,
      mode: "coding",
    })

    if (!work) throw new Error("The shared mode fixture must contain the Work session")

    if (!older) throw new Error("The sidebar fixture must contain the sixth Coding session")

    const sessions = [
      ...fixture.sessions.map((item) => ({ ...item, mode: "coding" })),
      ...(direction === "ltr" ? [work, ...workUnread, otherSession, ...recent] : []),
    ]

    const mocked = await mockStressTimeline(page, {
      sessions,
      projects: [fixture.project, ...(direction === "ltr" ? [otherProject] : [])],
    })

    await seed(page, {
      projects: {
        local: [
          { worktree: fixture.directory, expanded: true },
          ...(direction === "ltr" ? [{ worktree: otherProject.worktree, expanded: true }] : []),
        ],
      },
      lastProject: { local: fixture.directory },
      tabs: [fixture.sourceID, fixture.targetID, ...(direction === "ltr" ? [work.id] : [])],
      settings: { general: { showStatus: true, showFileTree: false } },
      storage: {
        "omnixa.global.dat:notification": {
          list:
            direction === "ltr"
              ? [
                  {
                    type: "turn-complete",
                    directory: fixture.directory,
                    session: recovered.id,
                    viewed: false,
                    time: Date.now(),
                  },
                ]
              : [],
        },
        "omnixa.global.dat:layout": {
          sidebar: { opened: false, width: 260, workspaces: {}, workspacesDefault: false },
          home: { mode: "work", selection: { server: SERVER } },
          fileTree: { opened: false, width: 240, tab: "changes" },
        },
      },
    })
    await page.goto(sessionHref(fixture.targetID))
    const header = page.locator("[data-session-title]")
    const more = header.getByRole("button", { name: "More options", exact: true })
    const project = header.getByRole("button", { name: fixture.project.name, exact: true })
    const actions = page.locator('[data-slot="session-review-toggle"]')
    const navigation = actions.getByRole("button", { name: "Projects", exact: true })
    const review = actions.getByRole("button", { name: "Toggle review", exact: true })
    const projectPanel = page.locator("#shell-project-sidebar")
    const filePanel = page.locator("#file-tree-panel")
    const sidePanel = page.locator("#session-side-panel-tabs")
    const exposedSide = page.locator('#session-side-panel-tabs:not([aria-hidden="true"][inert])')
    const details = page.getByRole("contentinfo").getByRole("button", { name: /^Main session location/ })
    await expect(header.getByRole("heading")).toHaveText(fixture.expected.targetTitle)
    await expect(
      header.getByRole("button", { name: /^(Skill|Command|Prompt|Agent|MCP|Plugin|Workflow) proposals$/ }),
    ).toHaveCount(0)
    await page.evaluate((direction) => document.documentElement.setAttribute("dir", direction), direction)
    await expect(navigation).toBeVisible()
    await expect(navigation).toHaveAttribute("aria-controls", "shell-project-sidebar")
    await expect(review).toBeVisible()
    await expect(review).toHaveAttribute("aria-controls", "session-side-panel-tabs")
    await expect(navigation).toHaveAttribute("aria-expanded", "false")
    await expect(review).toHaveAttribute("aria-expanded", "false")
    await expect(projectPanel).toBeHidden()
    await expect(projectPanel).toHaveAttribute("aria-hidden", "true")
    await expect(projectPanel).toHaveJSProperty("inert", true)
    await expect(filePanel).toBeHidden()
    await expect(sidePanel).toBeHidden()
    await expect(exposedSide).toHaveCount(0)
    await expect(details).toBeVisible()
    await expect(page.locator('[data-slot="titlebar-v2"]').getByRole("button", { name: "Status" })).toHaveCount(0)
    const titleBounds = await header.getByRole("heading").boundingBox()
    expect(titleBounds).not.toBeNull()

    const preferences = await page.evaluate(() => JSON.parse(localStorage.getItem("settings.v3") ?? "{}"))

    for (const current of [
      { button: navigation, icon: "layout-left", narrowLeft: true },
      { button: review, icon: "sidebar-right", narrowLeft: false },
    ]) {
      const icon = current.button.locator('[data-slot="icon-svg"]')
      await expect(icon.locator("use")).toHaveAttribute("href", `#omnixa-v2-icon-${current.icon}`)
      await expect
        .poll(() =>
          icon.evaluate((element, narrowLeft) => {
            const use = element.querySelector("use")
            const href = use?.getAttribute("href")

            if (!use || !href) return 1

            const bounds = use.getBBox()
            const shapes = Array.from(
              document.querySelectorAll<SVGGeometryElement>(
                `${href} :is(path, rect, line, polyline, polygon, circle, ellipse)`,
              ),
            )

            // Sample the visible divider, excluding the frame's outer edges.
            const divider = Array.from(
              { length: 101 },
              (_, index) => bounds.x + bounds.width * (0.15 + index * 0.007),
            ).filter((x) =>
              shapes.some((shape) => {
                const point = new DOMPoint(x, bounds.y + bounds.height / 2)
                const paint = getComputedStyle(shape)

                return (
                  (paint.fill !== "none" && shape.isPointInFill(point)) ||
                  (paint.stroke !== "none" && shape.isPointInStroke(point))
                )
              }),
            )

            if (!divider.length || !bounds.width) return 1

            const ratio = ((Math.min(...divider) + Math.max(...divider)) / 2 - bounds.x) / bounds.width

            return narrowLeft ? ratio : 1 - ratio
          }, current.narrowLeft),
        )
        .toBeLessThan(0.5)
    }

    for (const editing of [false, true]) {
      if (editing) {
        await header.getByRole("heading").click()
        await expect(header.getByRole("textbox")).toHaveValue(fixture.expected.targetTitle)
        await expect(header.getByRole("textbox")).toBeFocused()
      }

      await expect(header.locator('[data-slot="session-title-child"]')).toHaveCSS("padding-left", "4px")
      await expect(header.locator('[data-slot="session-title-child"]')).toHaveCSS("padding-right", "4px")
      await expect
        .poll(async () => {
          const [icon, title, menu, navigationBounds, sidebar] = await Promise.all(
            [project, header.locator('[data-slot="session-title-child"]'), more, navigation, review].map((control) =>
              control.boundingBox(),
            ),
          )

          if (!icon || !title || !menu || !navigationBounds || !sidebar || !titleBounds) return false

          if (Math.abs(title.y - titleBounds.y) > 0.5 || Math.abs(title.height - titleBounds.height) > 0.5) return false

          if (Math.abs(navigationBounds.width - 28) > 0.5 || Math.abs(sidebar.width - 28) > 0.5) return false

          if (Math.abs(sidebar.x - navigationBounds.x - navigationBounds.width - 8) > 0.5) return false

          return direction === "ltr"
            ? Math.abs(title.x - icon.x - icon.width - 2) <= 0.5 &&
                Math.abs(menu.x - title.x - title.width - 2) <= 0.5 &&
                menu.x + menu.width <= navigationBounds.x
            : Math.abs(icon.x - title.x - title.width - 2) <= 0.5 &&
                Math.abs(title.x - menu.x - menu.width - 2) <= 0.5 &&
                sidebar.x + sidebar.width <= menu.x
        })
        .toBe(true)
    }

    await header.getByRole("textbox").press("Escape")
    await expect(header.getByRole("heading")).toHaveText(fixture.expected.targetTitle)

    await navigation.focus()
    await expect(navigation).toBeFocused()
    const sidebarLoad = direction === "ltr" ? waitForHomeModeList(page, "coding") : undefined
    await navigation.press("Space")

    if (sidebarLoad) await sidebarLoad
    await expect(navigation).toHaveAttribute("aria-expanded", "true")
    await expect(projectPanel).toBeVisible()
    await expect(filePanel).toBeHidden()
    await expect(review).toHaveAttribute("aria-expanded", "false")
    await expect(sidePanel).toBeHidden()
    await expect(exposedSide).toHaveCount(0)

    if (direction === "ltr") {
      const sidebarProject = projectPanel
        .locator('[data-component="home-project-row"]')
        .filter({ hasText: fixture.project.name })

      const projectGroup = sidebarProject.locator("../..")
      const projectIcon = sidebarProject.locator('[data-slot="icon-svg"] use')

      const otherGroup = projectPanel
        .locator('[data-component="home-project-row"]')
        .filter({ hasText: otherProject.name })
        .locator("../..")

      const target = projectGroup
        .locator(`[data-component="home-session-row-container"][data-session-id="${fixture.targetID}"]`)
        .locator('[data-component="home-session-row"]')

      const source = projectGroup
        .locator(`[data-component="home-session-row-container"][data-session-id="${fixture.sourceID}"]`)
        .locator('[data-component="home-session-row"]')

      const workRow = projectGroup
        .locator(`[data-component="home-session-row-container"][data-session-id="${work.id}"]`)
        .locator('[data-component="home-session-row"]')

      const other = otherGroup
        .locator(`[data-component="home-session-row-container"][data-session-id="${otherSession.id}"]`)
        .locator('[data-component="home-session-row"]')

      const olderRow = projectGroup
        .locator(`[data-component="home-session-row-container"][data-session-id="${older.id}"]`)
        .locator('[data-component="home-session-row"]')

      const unreadBadge = sidebarProject.locator("..").locator('[data-component="tag"]')
      const retry = sidebarProject.locator("..").getByRole("button", { name: "Try again", exact: true })
      const showMore = projectGroup.getByRole("button", { name: "Show more", exact: true })
      const showLess = projectGroup.getByRole("button", { name: "Show less", exact: true })

      await expect(sidebarProject).toHaveAttribute("aria-expanded", "true")
      await expect(projectIcon).toHaveAttribute("href", "#omnixa-v2-icon-folder-open")
      await expect(retry).toBeVisible()
      await expect(unreadBadge).toHaveCount(0)
      await expect(target.locator('[data-component="home-session-title"]')).toHaveText(fixture.expected.targetTitle)
      await expect(target.locator('[data-component="project-avatar-v2"]')).toHaveCount(0)
      await expect(source.locator('[data-component="home-session-title"]')).toHaveText(fixture.expected.sourceTitle)
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(5)
      await expect(olderRow).toBeHidden()
      await expect(showMore).toHaveAttribute("aria-expanded", "false")
      await expect(otherGroup.locator('[data-component="home-session-row"]')).toHaveCount(1)
      await expect(projectGroup.locator(`[data-session-id="${otherSession.id}"]`)).toHaveCount(0)
      await expect(other.locator('[data-component="home-session-title"]')).toHaveText(otherSession.title)
      await expect(otherGroup.locator(`[data-session-id="${fixture.targetID}"]`)).toHaveCount(0)
      await expect(workRow).toHaveCount(0)
      await expect(target).toHaveAttribute("aria-current", "page")
      await expect(target).toHaveAttribute("data-selected", "")
      await expect(source).not.toHaveAttribute("aria-current", "page")

      await showMore.focus()
      await expect(showMore).toBeFocused()
      await showMore.press("Enter")
      await expect(showLess).toHaveAttribute("aria-expanded", "true")
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(6)
      await olderRow.click()
      await expectSessionTitle(page, older.title)
      await expect(olderRow).toHaveAttribute("aria-current", "page")
      await showLess.click()
      await expect(olderRow).toBeVisible()
      await expect(olderRow).toHaveAttribute("aria-current", "page")
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(6)
      await target.click()
      await expectSessionTitle(page, fixture.expected.targetTitle)
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(5)
      await expect(olderRow).toBeHidden()

      await page.goto(sessionHref(fixture.childID))
      await expectSessionTitle(page, fixture.expected.childTitle)
      await expect(projectGroup.locator(`[data-session-id="${fixture.childID}"]`)).toHaveCount(0)
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(5)
      await header.getByRole("button", { name: fixture.expected.sourceTitle, exact: true }).click()
      await expectSessionTitle(page, fixture.expected.sourceTitle)
      await expect(page).toHaveURL(new URL(sessionHref(fixture.sourceID), page.url()).href)
      await page.locator(`[data-titlebar-tab-link][href="${sessionHref(fixture.targetID)}"]`).click()
      await expectSessionTitle(page, fixture.expected.targetTitle)
      await expect(target).toHaveAttribute("aria-current", "page")

      const notificationEvents = [
        ...Array.from(
          { length: 3 },
          (_, index) =>
            ({
              id: "evt_sidebar_coding_unread_" + index,
              type: SessionEvent.Execution.Succeeded.type,
              created: 1700000001000 + index,
              durable: { aggregateID: older.id, seq: index + 1, version: 1 },
              data: { sessionID: older.id },
            }) satisfies OmnixaEvent,
        ),
        ...workUnread.map(
          (item, index) =>
            ({
              id: "evt_sidebar_work_unread_" + index,
              type: SessionEvent.Execution.Succeeded.type,
              created: 1700000002000 + index,
              durable: { aggregateID: item.id, seq: 1, version: 1 },
              data: { sessionID: item.id },
            }) satisfies OmnixaEvent,
        ),
      ]

      await mocked.push(notificationEvents)
      await expect(unreadBadge).toHaveText("3")
      await expect(retry).toBeVisible()
      await expect
        .poll(async () => {
          const [labelBounds, badgeBounds, retryBounds] = await Promise.all(
            [sidebarProject.locator('[data-slot="home-row-label"]'), unreadBadge, retry].map((element) =>
              element.boundingBox(),
            ),
          )

          if (!labelBounds || !badgeBounds || !retryBounds) return -Infinity

          return Math.min(
            badgeBounds.x - labelBounds.x - labelBounds.width,
            retryBounds.x - badgeBounds.x - badgeBounds.width,
          )
        })
        .toBeGreaterThanOrEqual(0)
      await sidebarProject.hover({ position: { x: 16, y: 10 } })
      await sidebarProject.locator("..").getByRole("button", { name: "More options", exact: true }).click()
      await page.getByRole("menu").getByRole("menuitem", { name: "Clear notifications", exact: true }).click()
      await expect(unreadBadge).toHaveCount(0)
      await expect(retry).toBeVisible()

      await source.click({ button: "middle" })
      await expect(page).toHaveURL(new URL(sessionHref(fixture.targetID), page.url()).href)
      await expect(target).toHaveAttribute("aria-current", "page")
      await expect(source).not.toHaveAttribute("aria-current", "page")

      await source.click()
      await expectSessionTitle(page, fixture.expected.sourceTitle)
      await expect(page).toHaveURL(new URL(sessionHref(fixture.sourceID), page.url()).href)
      await expect(source).toHaveAttribute("aria-current", "page")
      await expect(target).not.toHaveAttribute("aria-current", "page")
      await expect(projectPanel.locator('[data-component="home-session-row"][aria-current="page"]')).toHaveCount(1)

      await other.click()
      await expectSessionTitle(page, otherSession.title)
      await expect(page).toHaveURL(new URL(sessionHref(otherSession.id), page.url()).href)
      await expect(other).toHaveAttribute("aria-current", "page")
      await expect(source).not.toHaveAttribute("aria-current", "page")
      await expect(projectPanel.locator('[data-component="home-session-row"][aria-current="page"]')).toHaveCount(1)

      await target.click()
      await expectSessionTitle(page, fixture.expected.targetTitle)
      await expect(target).toHaveAttribute("aria-current", "page")

      const pointerDown = await page.evaluateHandle(() => ({
        result: new Promise<{
          project: string | null
          selected: string | null
          expanded: string | null
          background: string | null
          url: string
        }>((resolve) => {
          // Window bubbling observes the row handler before the native click.
          window.addEventListener(
            "pointerdown",
            (event) => {
              const row =
                event.target instanceof Element ? event.target.closest('[data-component="home-project-row"]') : null

              resolve({
                project: row?.textContent?.trim() ?? null,
                selected: row?.getAttribute("data-selected") ?? null,
                expanded: row?.getAttribute("aria-expanded") ?? null,
                background: row?.parentElement ? getComputedStyle(row.parentElement).backgroundColor : null,
                url: location.href,
              })
            },
            { once: true },
          )
        }),
      }))

      await sidebarProject.click({ position: { x: 16, y: 10 } })
      const pressed = await pointerDown.evaluate((value) => value.result)
      await pointerDown.dispose()
      expect(pressed.project).toBe(fixture.project.name)
      expect(pressed.selected).toBe("")
      expect(pressed.expanded).toBe("true")
      expect(pressed.background).toBe("rgba(0, 0, 0, 0)")
      expect(pressed.url).toBe(new URL(sessionHref(fixture.targetID), page.url()).href)
      await expect(sidebarProject).toHaveAttribute("aria-expanded", "false")
      await expect(projectIcon).toHaveAttribute("href", "#omnixa-v2-icon-folder")
      await expect(target).toBeHidden()
      await expect(page).toHaveURL(new URL(sessionHref(fixture.targetID), page.url()).href)
      await sidebarProject.focus()
      await expect(sidebarProject).toBeFocused()
      await sidebarProject.press("Enter")
      await expect(sidebarProject).toHaveAttribute("aria-expanded", "true")
      await expect(projectIcon).toHaveAttribute("href", "#omnixa-v2-icon-folder-open")
      await expect(sidebarProject).toHaveAttribute("data-selected", "")
      await expect(target).toHaveAttribute("aria-current", "page")

      const workLoad = waitForHomeModeList(page, "work")
      await page.locator(`[data-titlebar-tab-link][href="${sessionHref(work.id)}"]`).click()
      await workLoad
      await expectSessionTitle(page, work.title)
      await expect(workRow).toHaveAttribute("aria-current", "page")
      await expect(projectPanel.locator('[data-component="home-session-row"]')).toHaveCount(3)

      try {
        await expect(unreadBadge).toHaveText("2")

        for (const session of workUnread) {
          const row = projectGroup
            .locator(`[data-component="home-session-row-container"][data-session-id="${session.id}"]`)
            .locator('[data-component="home-session-row"]')

          const badge = row.locator('[data-component="tag"]')

          await expect(badge).toHaveText("1")
          await expect(row.locator('[data-component="project-avatar-v2"]')).toHaveCount(0)
          await expect
            .poll(async () => {
              const [title, status] = await Promise.all([
                row.locator('[data-component="home-session-title"]').boundingBox(),
                badge.boundingBox(),
              ])

              if (!title || !status) return -Infinity

              return status.x - title.x - title.width
            })
            .toBeGreaterThanOrEqual(0)
        }
      } finally {
        await testInfo.attach("work-project-notifications", {
          body: JSON.stringify({
            badge: await unreadBadge.textContent(),
            activeSessionID: work.id,
            events: notificationEvents,
            persisted: await page.evaluate(() => localStorage.getItem("omnixa.global.dat:notification")),
          }),
          contentType: "application/json",
        })
      }

      await expect(target).toHaveCount(0)
      await expect(source).toHaveCount(0)
      await expect(other).toHaveCount(0)
      await sidebarProject.hover({ position: { x: 16, y: 10 } })
      await sidebarProject.locator("..").getByRole("button", { name: "More options", exact: true }).click()
      await page.getByRole("menu").getByRole("menuitem", { name: "Clear notifications", exact: true }).click()
      await expect(unreadBadge).toHaveCount(0)
      await page.locator(`[data-titlebar-tab-link][href="${sessionHref(fixture.targetID)}"]`).click()
      await expectSessionTitle(page, fixture.expected.targetTitle)
      await expect(target).toHaveAttribute("aria-current", "page")
      await expect(workRow).toHaveCount(0)
      await expect(projectGroup.locator('[data-component="home-session-row"]')).toHaveCount(5)
      await expect(otherGroup.locator('[data-component="home-session-row"]')).toHaveCount(1)

      await expect(retry).toBeVisible()
      await expect(unreadBadge).toHaveCount(0)
      sessions.push(recovered)

      const recoveredRead = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).origin === SERVER &&
          new URL(response.url()).pathname === `/api/session/${recovered.id}` &&
          response.status() === 200,
      )

      await retry.click()
      expect((await recoveredRead).ok()).toBe(true)
      await expect(retry).toHaveCount(0)
      await expect(unreadBadge).toHaveText("1")
      await expect(target).toHaveAttribute("aria-current", "page")
      await expect(sidebarProject).toHaveAttribute("aria-expanded", "true")
      await expect(page).toHaveURL(new URL(sessionHref(fixture.targetID), page.url()).href)
      await sidebarProject.hover({ position: { x: 16, y: 10 } })
      await sidebarProject.locator("..").getByRole("button", { name: "More options", exact: true }).click()
      await page.getByRole("menu").getByRole("menuitem", { name: "Clear notifications", exact: true }).click()
      await expect(unreadBadge).toHaveCount(0)
    }

    await review.click()
    await expect(review).toHaveAttribute("aria-expanded", "true")
    await expect(sidePanel).toBeVisible()
    await expect(sidePanel).toHaveAttribute("aria-hidden", "false")
    await expect(sidePanel).toHaveJSProperty("inert", false)
    await expect(navigation).toHaveAttribute("aria-expanded", "true")
    await expect(projectPanel).toBeVisible()
    await expect(projectPanel).toHaveAttribute("aria-hidden", "false")
    await expect(projectPanel).toHaveJSProperty("inert", false)

    if (direction === "ltr") {
      const projectBody = projectPanel.getByRole("complementary", { name: "Projects", exact: true })
      const conversation = page.locator('[data-slot="session-chat-panel"]')
      const reviewBody = page.locator("#review-panel")
      const modes = page.getByRole("navigation", { name: "Modes", exact: true })

      await expect
        .poll(async () => {
          const [project, chat, side] = await Promise.all(
            [projectBody, conversation, reviewBody].map((panel) => panel.boundingBox()),
          )

          if (!project || !chat || !side) return { aligned: false, projectGap: null, reviewGap: null }

          return {
            aligned:
              Math.max(project.y, chat.y, side.y) - Math.min(project.y, chat.y, side.y) <= 0.5 &&
              Math.max(project.y + project.height, chat.y + chat.height, side.y + side.height) -
                Math.min(project.y + project.height, chat.y + chat.height, side.y + side.height) <=
                0.5,
            projectGap: Math.round(chat.x - project.x - project.width),
            reviewGap: Math.round(side.x - chat.x - chat.width),
          }
        })
        .toEqual({ aligned: true, projectGap: 8, reviewGap: 8 })

      const [projectPaint, reviewPaint, modePaint] = await Promise.all(
        [projectBody, reviewBody, modes].map((panel) =>
          panel.evaluate((element) => {
            type PanelPaint = { color: string; shadow: string }

            const paint = (current: Element | null): PanelPaint => {
              if (!current) return { color: "", shadow: "" }
              const style = getComputedStyle(current)

              return style.backgroundColor === "rgba(0, 0, 0, 0)" || style.backgroundColor === "transparent"
                ? paint(current.parentElement)
                : { color: style.backgroundColor, shadow: style.boxShadow }
            }

            return paint(element)
          }),
        ),
      )

      expect(projectPaint?.color).toBe(reviewPaint?.color)
      expect(projectPaint?.color).not.toBe(modePaint?.color)
      expect(projectPaint?.shadow).toBe("none")
    }

    await expect(filePanel).toBeHidden()
    await navigation.click()
    await expect(navigation).toHaveAttribute("aria-expanded", "false")
    await expect(projectPanel).toBeHidden()
    await expect(projectPanel).toHaveAttribute("aria-hidden", "true")
    await expect(projectPanel).toHaveJSProperty("inert", true)
    await expect(filePanel).toBeHidden()
    await expect(review).toHaveAttribute("aria-expanded", "true")
    await expect(sidePanel).toBeVisible()
    await expect(sidePanel).toHaveAttribute("aria-hidden", "false")
    await expect(sidePanel).toHaveJSProperty("inert", false)
    await navigation.click()
    await expect(navigation).toHaveAttribute("aria-expanded", "true")
    await expect(projectPanel).toBeVisible()
    await expect(filePanel).toBeHidden()

    if (direction === "ltr") {
      await expect
        .poll(async () => {
          const [project, review] = await Promise.all(
            [projectPanel, page.locator("#review-panel")].map((panel) =>
              panel.evaluate((element) => {
                const style = getComputedStyle(element)

                return { duration: style.transitionDuration, easing: style.transitionTimingFunction }
              }),
            ),
          )

          return { project, review }
        })
        .toEqual({
          project: { duration: "0.24s", easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
          review: { duration: "0.24s", easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        })
    }

    await review.click()
    await expect(review).toHaveAttribute("aria-expanded", "false")
    await expect(sidePanel).toBeHidden()
    await expect(exposedSide).toHaveCount(0)
    await expect(navigation).toHaveAttribute("aria-expanded", "true")
    await expect(projectPanel).toBeVisible()
    await expect(filePanel).toBeHidden()
    await navigation.click()
    await expect(navigation).toHaveAttribute("aria-expanded", "false")
    await expect(projectPanel).toBeHidden()
    await expect(filePanel).toBeHidden()

    if (direction === "ltr") {
      await navigation.click()
      await expect(projectPanel).toBeVisible()
      await expect(filePanel).toBeHidden()
      await expect
        .poll(() =>
          page.evaluate(() => JSON.parse(localStorage.getItem("omnixa.global.dat:layout") ?? "{}").sidebar?.opened),
        )
        .toBe(true)
      await page.reload()
      await expectSessionTitle(page, fixture.expected.targetTitle)
      await expect(navigation).toHaveAttribute("aria-expanded", "true")
      await expect(projectPanel).toBeVisible()
      await expect(filePanel).toBeHidden()
      await expect(review).toHaveAttribute("aria-expanded", "false")
      await expect(sidePanel).toBeHidden()
      await expect(exposedSide).toHaveCount(0)
      await navigation.click()
      await expect(navigation).toHaveAttribute("aria-expanded", "false")
      await expect(projectPanel).toBeHidden()
      await expect(filePanel).toBeHidden()
      await expect
        .poll(() =>
          page.evaluate(() => JSON.parse(localStorage.getItem("omnixa.global.dat:layout") ?? "{}").sidebar?.opened),
        )
        .toBe(false)
    }

    await expect
      .poll(() =>
        page.evaluate(() => JSON.parse(localStorage.getItem("omnixa.global.dat:layout") ?? "{}").fileTree?.opened),
      )
      .toBe(false)
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("settings.v3") ?? "{}")))
      .toEqual(preferences)

    await more.click()
    const options = page.getByRole("menu")
    await expect(options.locator('[data-slot="menu-v2-item-content"]')).toHaveText([
      "Rename",
      "Fork from message",
      "Copy Session ID",
      "Export…",
      "Delete…",
    ])
    await expect(options.getByRole("menuitem", { name: "Fork from message", exact: true })).toBeEnabled()
    await expect(options.getByRole("menuitem", { name: "Copy Session ID", exact: true })).toBeEnabled()

    if (direction === "ltr") {
      await expect
        .poll(async () => {
          const [button, menu] = await Promise.all([
            header.getByRole("button", { name: "More options", exact: true, includeHidden: true }).boundingBox(),
            options.boundingBox(),
          ])

          return button && menu ? Math.abs(button.x - menu.x) : Infinity
        })
        .toBeLessThanOrEqual(1)
    }

    await expect
      .poll(() =>
        options.evaluate((element) => {
          const menu = element.getBoundingClientRect()
          const rtl = getComputedStyle(element).direction === "rtl"

          return Math.min(
            ...Array.from(element.querySelectorAll('[role="menuitem"]'), (row) => {
              const label =
                row.querySelector('[data-slot="menu-v2-item-shortcut"]') ??
                row.querySelector('[data-slot="menu-v2-item-content"]')

              if (!label) throw new Error("Session menu item has no content")

              const range = document.createRange()
              range.selectNodeContents(label)
              const text = range.getBoundingClientRect()

              return rtl ? text.left - menu.left : menu.right - text.right
            }),
          )
        }),
      )
      .toBeCloseTo(32, 0)
    await expect
      .poll(() =>
        options.evaluate((element) => {
          const menu = element.getBoundingClientRect()
          const divider = element.querySelector('[data-slot="menu-v2-separator"]')?.getBoundingClientRect()
          const rows = Array.from(element.querySelectorAll('[role="menuitem"]'), (row) => row.getBoundingClientRect())

          return (
            !!divider &&
            Math.abs(divider.left - menu.left) <= 0.5 &&
            Math.abs(divider.right - menu.right) <= 0.5 &&
            rows.every(
              (row) => Math.abs(row.left - menu.left - 2) <= 0.5 && Math.abs(menu.right - row.right - 2) <= 0.5,
            )
          )
        }),
      )
      .toBe(true)
    await expect(page.getByRole("menuitem", { name: "Server status", exact: true })).toHaveCount(0)
    await page.keyboard.press("Escape")
    await details.click()
    const summary = page
      .getByRole("dialog", { name: "Main session location" })
      .getByRole("region", { name: "Session details", exact: true })
    const mcp = summary.getByRole("button", { name: "MCP", exact: true })
    await expect(mcp).toBeVisible()
    await expect(summary.getByRole("button", { name: "Plugins", exact: true })).toBeVisible()
    const projectDisclosure = summary.getByRole("button", { name: fixture.project.name, exact: true })
    const serverDisclosure = summary.getByRole("button", { name: "Extensions", exact: true })

    await expect(projectDisclosure).toHaveAttribute("aria-expanded", "true")
    await projectDisclosure.click()
    await expect(projectDisclosure).toHaveAttribute("aria-expanded", "false")
    await projectDisclosure.click()
    await expect(projectDisclosure).toHaveAttribute("aria-expanded", "true")
    await serverDisclosure.click()
    await expect(serverDisclosure).toHaveAttribute("aria-expanded", "false")
    await expect(mcp).toBeHidden()
    await serverDisclosure.click()
    await expect(serverDisclosure).toHaveAttribute("aria-expanded", "true")
    await expect(mcp).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(mcp).toBeHidden()
  })
}

test.describe("session menu commands", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] })

  test("binds menu commands to cached main sessions and the remote embedded session", async ({ page }) => {
    const sourceID = "ses_menu_source"
    const targetID = "ses_menu_target"
    const remoteDirectory = "/remote/session-menus"
    await mockWorkspace(page, {
      name: "Session menus",
      sessions: [
        { id: sourceID, title: "Empty menu source" },
        { id: targetID, title: "Local empty target" },
      ],
    })
    await mockRemoteServer(page, {
      directory: remoteDirectory,
      sessions: [session({ id: targetID, directory: remoteDirectory, title: "Remote fork source", mode: "assistant" })],
      pageMessages: () => ({
        items: [{ id: "msg_remote_menu_prompt", type: "user", text: "Fork this remote prompt", time: { created: 1 } }],
      }),
    })
    await seed(page, { tabs: [sourceID, targetID, { session: targetID, server: REMOTE_SERVER }] })
    await page.goto(sessionHref(targetID, REMOTE_SERVER))
    await expectSessionTitle(page, "Remote fork source")

    const main = page.locator('[data-slot="session-chat-panel"]')
    const more = main.getByRole("button", { name: "More options", exact: true })
    const options = page.getByRole("menu")

    for (const current of [
      { id: sourceID, title: "Empty menu source" },
      { id: targetID, title: "Local empty target" },
      { id: sourceID, title: "Empty menu source" },
    ]) {
      await tabs(page).filter({ hasText: current.title }).click()
      await expectSessionTitle(page, current.title)
      await more.click()
      await expect(options.getByRole("menuitem", { name: "Fork from message", exact: true })).toBeDisabled()
      await options.getByRole("menuitem", { name: "Copy Session ID", exact: true }).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(current.id)
    }

    await attachSession(page, { server: REMOTE_SERVER, sessionID: targetID, title: "Remote fork source" })
    const embedded = page.locator('[data-component="session-content-panel"]:visible')
    const embeddedMore = embedded.getByRole("button", { name: "More options", exact: true })
    await expect(embedded.getByRole("heading", { name: "Remote fork source", exact: true, level: 1 })).toBeVisible()
    await embeddedMore.click()
    await expect(options.getByRole("menuitem", { name: "Fork from message", exact: true })).toBeEnabled()
    await options.getByRole("menuitem", { name: "Copy Session ID", exact: true }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(targetID)
    await expect(page).toHaveURL(sessionHref(sourceID))

    await embeddedMore.click()
    await options.getByRole("menuitem", { name: "Fork from message", exact: true }).click()

    const fork = page.getByRole("dialog", { name: "Fork from message", exact: true })

    const preview = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        new URL(response.url()).origin === REMOTE_SERVER &&
        new URL(response.url()).pathname === `/api/session/${targetID}`,
    )

    await fork.getByRole("button", { name: /Fork this remote prompt/ }).click()
    expect((await preview).ok()).toBe(true)
    await expect(fork.getByText("Remote fork source", { exact: true })).toBeVisible()
    await expect(page).toHaveURL(sessionHref(sourceID))
    const confirm = fork.getByRole("button", { name: "Confirm fork", exact: true })
    await expect(confirm).toBeEnabled()
    await confirm.focus()
    await expect(confirm).toBeFocused()
    await confirm.press("Escape")
    await expect(fork).toBeHidden()
  })

  for (const server of [SERVER, REMOTE_SERVER]) {
    test(`sidebar copy and fork target the selected row on ${server}`, async ({ page }, testInfo) => {
      const sourceID = "ses_sidebar_menu_source"
      const targetID = "ses_sidebar_menu_target"
      const promptID = "msg_sidebar_menu_prompt"
      const remote = server === REMOTE_SERVER
      const text = remote ? "Selected remote row prompt" : "Selected local row prompt"
      const forks: string[] = []
      const prompts: unknown[] = []
      await mockWorkspace(page, {
        name: "Sidebar menus",
        sessions: [
          { id: sourceID, title: "Local main source", mode: "coding" },
          { id: targetID, title: "Local row target", mode: "coding" },
        ],
        pageMessages: (id) => ({
          items:
            id === targetID
              ? [{ id: promptID, type: "user", text: "Selected local row prompt", time: { created: 1 } }]
              : [],
        }),
        onSessionFork: () => {
          forks.push(SERVER)
        },
        onPrompt: (body) => {
          prompts.push(body)
        },
      })
      await mockRemoteServer(page, {
        directory: "/remote/sidebar-menus",
        sessions: [
          session({ id: sourceID, directory: "/remote/sidebar-menus", title: "Remote main source", mode: "coding" }),
          session({ id: targetID, directory: "/remote/sidebar-menus", title: "Remote row target", mode: "coding" }),
        ],
        pageMessages: (id) => ({
          items:
            id === targetID
              ? [{ id: promptID, type: "user", text: "Selected remote row prompt", time: { created: 1 } }]
              : [],
        }),
        onSessionFork: () => {
          forks.push(REMOTE_SERVER)
        },
        onPrompt: (body) => {
          prompts.push(body)
        },
      })
      await seed(page, {
        projects: { [REMOTE_SERVER]: [{ worktree: "/remote/sidebar-menus", expanded: true }] },
        tabs: [sourceID, targetID, { session: sourceID, server: REMOTE_SERVER }],
      })
      await page.goto(sessionHref(sourceID, server))
      await expectSessionTitle(page, remote ? "Remote main source" : "Local main source")
      const main = page.locator('[data-slot="session-chat-panel"]')
      const editor = main.locator('[data-component="composer-editor"]')
      await expect(editor).toBeEditable()
      await editor.fill("Retain the main session draft")
      await page
        .locator('[data-slot="session-review-toggle"]')
        .getByRole("button", { name: "Projects", exact: true })
        .click()
      const sidebar = page.locator("#shell-project-sidebar")
      const row = sidebar.locator(
        `[data-component="home-session-row-container"][data-session-id="${targetID}"][data-session-server="${server}"]`,
      )
      await expect(
        row.getByRole("button", { name: remote ? "Remote row target" : "Local row target", exact: true }),
      ).toBeVisible()
      const more = row.getByRole("button", { name: "More options", exact: true })
      await row.hover()
      await expect(more).toHaveCSS("opacity", "1")
      const bounds = await row.boundingBox()
      await more.click()
      const options = page.getByRole("menu")
      await expect(options.getByRole("menuitem")).toHaveText([
        "Rename",
        "Fork from message",
        "Copy Session ID",
        "Export…",
        "Delete…",
      ])
      await page.screenshot({ path: testInfo.outputPath("sidebar-session-menu.png") })
      await options.getByRole("menuitem", { name: "Copy Session ID", exact: true }).click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(targetID)
      await expect(page).toHaveURL(sessionHref(sourceID, server))
      expect(await row.boundingBox()).toEqual(bounds)
      await more.click()
      await options.getByRole("menuitem", { name: "Fork from message", exact: true }).click()
      const fork = page.getByRole("dialog", { name: "Fork from message", exact: true })
      await expect(fork.getByRole("button", { name: new RegExp(text) })).toBeVisible()
      await expect(fork.getByText(remote ? "Selected local row prompt" : "Selected remote row prompt")).toHaveCount(0)
      await fork.getByRole("button", { name: new RegExp(text) }).click()
      await expect(fork).toContainText(targetID)
      await expect(fork.getByText(remote ? "Remote row target" : "Local row target", { exact: true })).toBeVisible()
      const response = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).origin === server &&
          new URL(response.url()).pathname === `/api/session/${targetID}/fork`,
      )
      await fork.getByRole("button", { name: "Confirm fork", exact: true }).click()
      const result = await response
      expect(result.ok()).toBe(true)
      const created = (await result.json()).data
      await expect(page).toHaveURL(sessionHref(created.id, server))
      await expect(editor).toHaveText(text)
      expect(result.request().postDataJSON()).toEqual({
        before: promptID,
        expectedSource: {
          sourceSessionID: targetID,
          mode: "coding",
          agent: "build",
          model: { providerID: "mock-provider", id: "mock-model" },
        },
      })
      expect(forks).toEqual([server])
      expect(prompts).toEqual([])
      await tabs(page)
        .filter({ hasText: remote ? "Remote main source" : "Local main source" })
        .click()
      await expectSessionTitle(page, remote ? "Remote main source" : "Local main source")
      await expect(editor).toHaveText("Retain the main session draft")
    })
  }

  for (const item of [
    { id: "session.undo", key: "U", menu: undefined },
    { id: "session.redo", key: "R", menu: undefined },
    { id: "session.compact", key: "K", menu: undefined },
    { id: "session.fork", key: "F", menu: "Fork from message" },
    { id: "session.export", key: "X", menu: "Export…" },
    { id: "session.copyID", key: "I", menu: "Copy Session ID" },
    { id: "project.copyID", key: "D", menu: undefined },
  ] as const) {
    test(`keyboard shortcut ${item.id} uses its existing session action`, async ({ page }, testInfo) => {
      const sessionID = `ses_shortcut_${item.key.toLowerCase()}`
      const title = `Session shortcut ${item.key}`
      const model = { providerID: "omnixa", id: "shortcut-model" }
      const staged: { sessionID: string; messageID: string }[] = []
      const compactions: { sessionID: string; body: Schema.JsonObject }[] = []

      const messages = [
        { id: "msg_shortcut_first", type: "user", text: "First shortcut prompt", time: { created: 1 } },
        {
          id: "msg_shortcut_reply",
          type: "assistant",
          agent: "build",
          model,
          content: [{ type: "text", text: "Saved shortcut reply" }],
          time: { created: 2, completed: 3 },
        },
        { id: "msg_shortcut_second", type: "user", text: "Latest shortcut prompt", time: { created: 4 } },
      ] satisfies SessionMessageInfo[]

      const workspace = await openSession(page, {
        name: `SessionShortcut${item.key}`,
        sessions: [
          {
            id: sessionID,
            title,
            mode: "coding",
            model,
            revert: item.id === "session.redo" ? { messageID: "msg_shortcut_second" } : undefined,
          },
        ],
        provider: provider({ id: model.id, name: "Shortcut model" }),
        pageMessages: () => ({ items: messages }),
        onRevertStage: (input) => staged.push(input),
        onCompact: (input) => compactions.push(input),
      })

      const main = page.locator('[data-slot="session-chat-panel"]')
      const draft = "Keep this draft while using the session action shortcut."
      const shortcut = `Control+Alt+Shift+${item.key}`
      await expect(main.getByText("First shortcut prompt", { exact: true })).toBeVisible()
      await workspace.editor.fill(draft)

      if (item.menu) {
        await main.getByRole("button", { name: "More options", exact: true }).click()
        const menu = page.getByRole("menu")
        const action = menu.getByRole("menuitem", { name: item.menu, exact: true })
        await expect(action).toBeEnabled()
        await expect(action.locator('[data-slot="menu-v2-item-shortcut"]')).toHaveText(`Ctrl+Alt+Shift+${item.key}`)

        if (item.id === "session.copyID")
          await page.screenshot({ path: testInfo.outputPath("session-menu-shortcuts.png") })

        await page.keyboard.press("Escape")
        await expect(menu).toHaveCount(0)
      }

      if (item.id === "session.undo") {
        await workspace.editor.press("Control+z")
        await expect(main.getByText("Latest shortcut prompt", { exact: true })).toBeVisible()
        expect(staged).toEqual([])
        await workspace.editor.fill(draft)

        const response = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === `/api/session/${sessionID}/revert/stage`,
        )

        await workspace.editor.press(shortcut)
        expect((await response).ok()).toBe(true)
        expect(staged).toEqual([{ sessionID, messageID: "msg_shortcut_second" }])
        await expect(workspace.editor).toHaveText("Latest shortcut prompt")

        return
      }

      if (item.id === "session.redo") {
        const response = page.waitForResponse(
          (response) =>
            response.request().method() === "DELETE" &&
            new URL(response.url()).pathname === `/api/session/${sessionID}/revert`,
        )

        await workspace.editor.press(shortcut)
        expect((await response).ok()).toBe(true)
        expect(staged).toEqual([])
        await expect(workspace.editor).toHaveText(draft)

        return
      }

      if (item.id === "session.compact") {
        const response = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === `/api/session/${sessionID}/compact`,
        )

        await workspace.editor.press(shortcut)

        const admitted = await response
        expect(admitted.ok()).toBe(true)
        expect(compactions).toEqual([{ sessionID, body: { id: expect.any(String) } }])
        await expect(admitted.json()).resolves.toMatchObject({
          data: { id: compactions[0]?.body.id, sessionID, type: "compaction", delivery: "steer" },
        })
        await expect(workspace.editor).toHaveText(draft)

        return
      }

      if (item.id === "session.fork") {
        await workspace.editor.press(shortcut)
        const fork = page.getByRole("dialog", { name: "Fork from message", exact: true })
        await expect(fork.getByRole("button", { name: /Latest shortcut prompt/ })).toBeEnabled()
        await expect(workspace.editor).toHaveText(draft)
        await page.keyboard.press("Escape")
        await expect(fork).toHaveCount(0)

        return
      }

      if (item.id === "session.export") {
        const ready = page.waitForEvent("download")
        await workspace.editor.press(shortcut)
        const download = await ready
        expect(download.suggestedFilename()).toBe("session-shortcut-x.json")
        const file = await download.path()

        if (!file) throw new Error("The session export was not saved")

        expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ info: { id: sessionID, title }, messages })
        await expect(workspace.editor).toHaveText(draft)

        return
      }

      await workspace.editor.press(shortcut)
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(item.id === "project.copyID" ? workspace.projectID : sessionID)
      await expect(workspace.editor).toHaveText(draft)
    })
  }
})

test("a confirmed heading survives old reads and a failed refresh without a rename event", async ({ page }) => {
  const id = fixture.targetID
  const sessions = fixture.sessions.map((item) => ({ ...item }))
  const target = sessions.find((item) => item.id === id)!
  const original = { id, title: target.title, time: { updated: target.time.updated } }
  const saved = "Saved offline title"
  const release = Promise.withResolvers<void>()
  const idle = { ...target.time, idle: target.time.updated }
  target.time = idle
  const viewed = { ...idle, viewed: idle.idle }
  let held = false
  const mock = await mockStressTimeline(page, {
    sessions,
    beforeSessionReadResponse: async (info) => {
      if (info.id !== id) return undefined
      if (info.title === saved) return { status: 503, body: "Readback unavailable" }
      if (held || info.time.viewed !== viewed.idle) return undefined
      held = true

      return release.promise
    },
  })

  const path = `/api/session/${id}`
  const matches = (response: Response, method: string) => {
    const url = new URL(response.url())
    return response.request().method() === method && url.origin === SERVER && url.pathname === path
  }
  const preload = page.waitForResponse((response) => matches(response, "GET"))
  await page.goto("/")
  const row = page.locator(`[data-component="home-session-row-container"][data-session-id="${id}"]`)
  await expect(row.getByText(original.title, { exact: true })).toBeVisible()
  const initial = await preload
  expect(await initial.json()).toMatchObject({ data: original })

  const writes: { url: string; body: unknown }[] = []
  page.on("request", (request) => {
    if (request.method() !== "PATCH") return
    const url = new URL(request.url())
    if (url.pathname.startsWith("/api/session/"))
      writes.push({ url: url.origin + url.pathname, body: request.postDataJSON() })
  })
  const heading = page.locator("[data-session-title]").getByRole("heading", { level: 1 })
  const edit = page.locator('input[data-slot="session-title-child"]')
  const tab = page.locator(`[data-titlebar-tab-link][href="${sessionHref(id)}"] [data-titlebar-tab-title]`)
  try {
    await row.getByText(original.title, { exact: true }).click()
    await expect(heading).toHaveText(original.title)
    await heading.click()
    await expect(edit).toBeFocused()
    await expect(edit).toHaveValue(original.title)
    await edit.fill(saved)

    // Start a real refresh after the editor is ready. The view changes no title or sort time.
    target.time = viewed
    await mock.push([
      {
        id: "evt_view_before_edit",
        type: "session.viewed",
        created: viewed.idle + 1,
        durable: { aggregateID: id, seq: 1, version: 1 },
        location: { directory: fixture.directory },
        data: { sessionID: id, idle: viewed.idle },
      },
    ])
    await expect.poll(() => held).toBe(true)
    await expect(edit).toHaveValue(saved)
    const patch = page.waitForResponse((response) => matches(response, "PATCH"))
    const failed = page.waitForResponse((response) => matches(response, "GET") && response.status() === 503)
    await edit.press("Enter")
    expect((await patch).status()).toBe(204)
    await expect(edit).toBeHidden()
    await expect(heading).toHaveText(saved)
    expect(target).toMatchObject({ title: saved, time: original.time })

    // The failed refresh may be queued behind the old GET, so let the old body through first.
    const old = page.waitForResponse((response) => matches(response, "GET") && response.status() === 200)
    release.resolve()
    await expect((await old).json()).resolves.toMatchObject({ data: { ...original, time: viewed } })
    expect((await failed).status()).toBe(503)

    await heading.click()
    await expect(edit).toBeFocused()
    await expect(edit).toHaveValue(saved)
    await edit.press("Escape")
    await expect(heading).toHaveText(saved)
    await expect(tab).toHaveText(saved)
    await page.getByRole("button", { name: "Home", exact: true }).click()
    await expect(row.locator('[data-component="home-session-title"]')).toHaveText(saved)
    expect(writes).toEqual([{ url: SERVER + path, body: { title: saved } }])
  } finally {
    release.resolve()
  }
})

for (const surface of ["heading", "Home"] as const) {
  test(`a late ${surface} rename reply preserves the newer session title`, async ({ page }) => {
    const sessionID = fixture.targetID
    const sessions = fixture.sessions.map((item) => ({ ...item }))
    const target = sessions.find((item) => item.id === sessionID)!
    const committed = Promise.withResolvers<string>()
    const reply = Promise.withResolvers<void>()
    const mock = await mockStressTimeline(page, {
      sessions,
      beforeSessionRenameResponse: async (id) => {
        committed.resolve(id)
        await reply.promise
      },
    })
    const row = page.locator(`[data-component="home-session-row-container"][data-session-id="${sessionID}"]`)
    const heading = page.locator("[data-session-title]").getByRole("heading", { level: 1 })
    await page.goto("/")
    await row.getByText(fixture.expected.targetTitle, { exact: true }).click()
    await expectSessionTitle(page, fixture.expected.targetTitle)
    if (surface === "heading") await heading.click()
    if (surface === "Home") {
      await page.getByRole("button", { name: "Home", exact: true }).click()
      await row.getByRole("button", { name: "More options", exact: true }).click()
      await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
    }
    const input = page.locator(
      surface === "heading" ? 'input[data-slot="session-title-child"]' : '[data-component="home-session-rename"]',
    )
    await expect(input).toBeFocused()
    await input.fill("First edit")
    await input.press("Enter")
    expect(await committed.promise).toBe(sessionID)
    expect(target.title).toBe("First edit")
    const newer = "Changed on another client"
    const created = Date.now()
    target.title = newer
    target.time = { ...target.time, updated: created }
    const latest = tabs(page).filter({ hasText: newer })
    const sync = await holdRoute(page, (url) => url.pathname === `/api/session/${sessionID}`, { method: "GET" })
    try {
      await mock.push([
        {
          id: "evt_other_title",
          type: "session.renamed",
          created,
          location: { directory: fixture.directory },
          durable: { aggregateID: sessionID, seq: 2, version: 1 },
          data: { sessionID, title: newer },
        },
      ])
      await expect(latest).toBeVisible()
      reply.resolve()
      await expect(input).toBeHidden()
      await expect(latest).toBeVisible()
      if (surface === "Home") await expect(row).toContainText(newer)
      if (surface === "heading") await expect(heading).toHaveText(newer)
    } finally {
      reply.resolve()
      sync.release()
    }
  })
}

test.describe("rename", () => {
  const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true })
  // Rename requests (`PATCH /api/session/:id`); the mock stores the new title for later reads.
  const renames: { sessionID: string; body: unknown }[] = []

  test.beforeEach(async ({ page }) => {
    renames.length = 0
    page.on("request", (request) => {
      const match = new URL(request.url()).pathname.match(/^\/api\/session\/([^/]+)$/)

      if (request.method() === "PATCH" && match) renames.push({ sessionID: match[1]!, body: request.postDataJSON() })
    })
    await mockStressTimeline(page)
    await page.goto("/")
    await page.locator('[data-component="home-session-row"]').filter({ hasText: fixture.expected.targetTitle }).click()
    await expect(heading(page, fixture.expected.targetTitle)).toBeVisible()
  })

  for (const commit of ["Enter", "blur", "click outside"]) {
    test(`saves the session heading on ${commit}`, async ({ page }) => {
      await heading(page, fixture.expected.targetTitle).click()
      const input = page.locator('input[data-slot="session-title-child"]')
      await expect(input).toBeFocused()
      await input.fill("Renamed session")

      if (commit === "Enter") await input.press("Enter")

      if (commit === "blur") await input.press("Tab")

      if (commit === "click outside") await page.locator('[data-component="composer-editor"]').click()
      await expect(heading(page, "Renamed session")).toBeVisible()
      await expect(tabs(page).filter({ hasText: "Renamed session" })).toBeVisible()
      await expect.poll(() => renames).toEqual([{ sessionID: fixture.targetID, body: { title: "Renamed session" } }])
      await page.reload()
      await expect(heading(page, "Renamed session")).toBeVisible()
    })
  }

  for (const edit of [
    { name: "cancelled with Escape", value: "Discard this title", key: "Escape" },
    { name: "left empty", value: "   ", key: "Tab" },
  ]) {
    test(`keeps the session heading when the edit is ${edit.name}`, async ({ page }) => {
      await heading(page, fixture.expected.targetTitle).click()
      const input = page.locator('input[data-slot="session-title-child"]')
      await input.fill(edit.value)
      await input.press(edit.key)
      await expect(heading(page, fixture.expected.targetTitle)).toBeVisible()
      await page.reload()
      await expect(heading(page, fixture.expected.targetTitle)).toBeVisible()
      expect(renames).toEqual([])
    })
  }

  test("keeps the saved title when renaming a session tab fails", async ({ page }) => {
    await rejectSessionRename(page, fixture.targetID)
    await tabs(page).filter({ hasText: fixture.expected.targetTitle }).click({ button: "right" })
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
    const editor = page.locator('[data-slot="tab-title"][contenteditable="true"]')
    await expect(editor).toBeFocused()
    await editor.fill("Unconfirmed tab edit")
    await editor.press("Enter")
    await expect(page.getByText("Request failed", { exact: true })).toBeVisible()
    await expect(heading(page, fixture.expected.targetTitle)).toBeVisible()
    await expect(tabs(page).filter({ hasText: fixture.expected.targetTitle })).toBeVisible()
    expect(renames).toEqual([{ sessionID: fixture.targetID, body: { title: "Unconfirmed tab edit" } }])
  })

  test("keeps the draft when saving the session heading fails", async ({ page }) => {
    await rejectSessionRename(page, fixture.targetID)
    await heading(page, fixture.expected.targetTitle).click()
    const input = page.locator('input[data-slot="session-title-child"]')
    await input.fill("Retry this title")
    await input.press("Tab")
    await expect(page.getByText("Request failed", { exact: true })).toBeVisible()
    await expect(input).toBeEnabled()
    await expect(input).toHaveValue("Retry this title")
    expect(renames).toEqual([{ sessionID: fixture.targetID, body: { title: "Retry this title" } }])
    await expect(tabs(page).filter({ hasText: fixture.expected.targetTitle })).toBeVisible()
  })

  test("renames and closes the session tab from its context menu", async ({ page }) => {
    const tab = tabs(page).filter({ hasText: fixture.expected.targetTitle })
    await tab.click({ button: "right" })
    await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeHidden()
    await expect(tab).toBeFocused()
    await tab.press("Shift+F10")
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
    const input = page.locator('[data-slot="tab-title"][contenteditable="true"]')
    await expect(input).toBeFocused()
    await input.fill("Renamed from tab")
    await input.press("Enter")
    await expect(heading(page, "Renamed from tab")).toBeVisible()
    await expect.poll(() => renames).toEqual([{ sessionID: fixture.targetID, body: { title: "Renamed from tab" } }])
    await page.reload()
    await expect(heading(page, "Renamed from tab")).toBeVisible()
    const renamed = tabs(page).filter({ hasText: "Renamed from tab" })
    await renamed.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Close tab", exact: true }).click()
    await expect(renamed).toBeHidden()
    await page.getByRole("button", { name: "Home", exact: true }).click()
    await expect(
      page.locator('[data-component="home-session-row"]').filter({ hasText: "Renamed from tab" }),
    ).toBeVisible()
  })

  test("renames an inactive tab without switching sessions", async ({ page }) => {
    await page.getByRole("button", { name: "Home", exact: true }).click()
    await page.locator('[data-component="home-session-row"]').filter({ hasText: fixture.expected.sourceTitle }).click()
    await expect(heading(page, fixture.expected.sourceTitle)).toBeVisible()
    await tabs(page).filter({ hasText: fixture.expected.targetTitle }).click({ button: "right" })
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
    const input = page.locator('[data-slot="tab-title"][contenteditable="true"]')
    await expect(input).toBeFocused()
    await input.fill("Inactive tab renamed")
    await input.press("Tab")
    await expect(heading(page, fixture.expected.sourceTitle)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/session/${fixture.sourceID}$`))
    await tabs(page).filter({ hasText: "Inactive tab renamed" }).click()
    await expect(heading(page, "Inactive tab renamed")).toBeVisible()
    expect(renames).toEqual([{ sessionID: fixture.targetID, body: { title: "Inactive tab renamed" } }])
    await page.reload()
    await expect(heading(page, "Inactive tab renamed")).toBeVisible()
  })
})

test.describe("revert", () => {
  const messages = [
    { id: "msg_first", type: "user", text: "First prompt", time: { created: 1 } },
    {
      id: "msg_first_reply",
      type: "assistant",
      agent: "build",
      model: { id: "test", providerID: "omnixa" },
      content: [{ type: "text", text: "First reply" }],
      time: { created: 2, completed: 3 },
    },
    { id: "msg_second", type: "user", text: "Second prompt", time: { created: 4 } },
  ] satisfies SessionMessageInfo[]

  const workspace = {
    name: "SessionMessageRevert",
    pageMessages: () => ({ items: messages }),
  }

  test("reverts directly to the selected user message", async ({ page }) => {
    const staged: { sessionID: string; messageID: string }[] = []
    const { session } = await openSession(page, { ...workspace, onRevertStage: (input) => staged.push(input) })
    const settles: string[] = []
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname
      const step = ["/interrupt", "/wait", "/revert/stage"].find((suffix) => path.endsWith(`/${session.id}${suffix}`))

      if (step) settles.push(step)
    })
    const message = page.locator('[data-message-id="msg_second"]')
    await message.hover()

    const response = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/session/${session.id}/revert/stage`,
    )

    await message.getByRole("button", { name: "Revert message" }).click()
    expect((await response).ok()).toBe(true)

    await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveText("Second prompt")
    expect(staged).toEqual([{ sessionID: session.id, messageID: "msg_second" }])
    // Interrupt acknowledges before the run settles, and the server refuses to stage while it is active.
    expect(settles).toEqual(["/interrupt", "/wait", "/revert/stage"])
  })

  test("redo restores every reverted message at once, as in the TUI", async ({ page }) => {
    const staged: { sessionID: string; messageID: string }[] = []

    const { editor } = await openSession(page, {
      ...workspace,
      sessions: [{ id: "ses_revert_redo", title: "Session message revert", revert: { messageID: "msg_first" } }],
      onRevertStage: (input) => staged.push(input),
    })

    const cleared = page.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" &&
        new URL(response.url()).pathname === "/api/session/ses_revert_redo/revert",
    )

    await editor.pressSequentially("/redo")
    await expect(
      page.locator('[data-component="composer-suggestions"] [data-suggestion-id][data-active]'),
    ).toContainText("/redo")
    await editor.press("Enter")

    expect((await cleared).ok()).toBe(true)
    expect(staged).toEqual([])
  })

  test("hides revert actions in a child session", async ({ page }) => {
    await mockWorkspace(page, {
      ...workspace,
      sessions: [
        { id: "ses_parent", title: "Parent session" },
        { id: "ses_child", title: "Session message revert", parentID: "ses_parent" },
      ],
    })
    await page.goto(sessionHref("ses_child"))
    await expectSessionTitle(page, "Session message revert")
    const message = page.locator('[data-message-id="msg_second"]')
    await message.hover()
    await expect(message.getByRole("button", { name: "Revert message" })).toHaveCount(0)
  })
})

test.describe("session management", () => {
  async function openSavedDelegation(page: Page, status: "running" | "completed") {
    const sessionID = "ses_collaboration"
    const fullResult = "Original worker evidence: first line\nLast line retained from the actual Tool result."
    const previousResult = "Previous attempt error: first line\n\nRetained full error details."
    const externalResult = "EXTERNAL_FULL_BEGIN\n" + "x".repeat(60_000) + "\nEXTERNAL_FULL_TAIL"

    const value: DelegationLegacyState = {
      delegation: {
        id: "dlg_ui",
        parentSessionID: sessionID,
        title: "Review the complete recovered collaboration 中文长标题",
        status,
        rejectionBlocked: true,
        rejectionReason: "Saved reviewer rejection",
        rejectionParticipantID: "par_two",
        latestRevisionDigest: `rev_${"a".repeat(64)}`,
        lastActivityAt: 2,
        createdAt: 1,
        updatedAt: 2,
      },
      participants: ["par_one", "par_two", "par_external"].map((id) => ({
        id,
        delegationID: "dlg_ui",
        provider: id === "par_external" ? "codex" : "internal",
        target: "build",
        role: id === "par_two" ? ("reviewer" as const) : ("implementer" as const),
        context: "fresh" as const,
        phase: "active" as const,
        runtimeStatus: "idle" as const,
        ...(id === "par_external" ? { externalThreadID: "external-thread-saved" } : { childSessionID: `ses_${id}` }),
        lastActivityAt: 2,
        createdAt: 1,
        updatedAt: 2,
      })),
      turns: [
        {
          id: "trn_saved",
          delegationID: "dlg_ui",
          seq: 1,
          kind: "task",
          status: "completed",
          participantIDs: ["par_one"],
          delivery: "steer",
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      deliveries: [
        {
          delegationID: "dlg_ui",
          turnID: "trn_saved",
          participantID: "par_one",
          deliveryOrigin: "human",
          senderParticipantID: "par_one",
          attempt: 1,
          provider: "internal",
          status: "failed",
          current: false,
          updatedAt: 1,
          receipt: {
            delegationID: "dlg_ui",
            turnID: "trn_saved",
            participantID: "par_one",
            deliveryOrigin: "human",
            senderParticipantID: "par_one",
            attempt: 1,
            childSessionID: "ses_par_one",
            inputID: "msg_previous_input",
          },
          source: { type: "tool", messageID: "msg_previous_tool", id: "call_previous" },
          parentTaskID: "tsk_previous",
          summary: "Previous failure digest",
        },
        {
          delegationID: "dlg_ui",
          turnID: "trn_saved",
          participantID: "par_one",
          deliveryOrigin: "human",
          senderParticipantID: "par_one",
          attempt: 2,
          provider: "internal",
          status: "completed",
          current: true,
          updatedAt: 2,
          receipt: {
            delegationID: "dlg_ui",
            turnID: "trn_saved",
            participantID: "par_one",
            deliveryOrigin: "human",
            senderParticipantID: "par_one",
            attempt: 2,
            childSessionID: "ses_par_one",
            inputID: "msg_child_input",
          },
        },
        {
          delegationID: "dlg_ui",
          turnID: "trn_external",
          participantID: "par_external",
          deliveryOrigin: "meta",
          senderParticipantID: "par_external",
          attempt: 1,
          provider: "codex",
          status: "completed",
          current: true,
          updatedAt: 2,
          externalThreadID: "external-thread-saved",
          externalTurnID: "external-turn-saved",
          source: { type: "tool", messageID: "msg_external_tool", id: "call_external" },
          parentTaskID: "tsk_external",
          summary: "External result digest",
        },
      ],
      reviews: [
        {
          participantID: "par_two",
          reviewedRevisionDigest: `rev_${"a".repeat(64)}`,
          verdict: "rejected",
          findings: [],
          summary: "Original retained review",
        },
      ],
      barrier: { passed: false, reason: "Pending reviewer evidence", completionEligible: false },
      softExpired: false,
    }

    if (status === "completed") value.participants[0].runtimeStatus = "running"

    const messages: SessionMessageInfo[] = [
      { id: "msg_collaboration_prompt", type: "user", text: "Review the recovered work", time: { created: 1 } },
      {
        id: "msg_previous_tool",
        type: "assistant",
        agent: "meta",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 1, completed: 2 },
        content: [
          {
            id: "call_previous",
            type: "tool",
            name: "task",
            time: { created: 1, ran: 1, completed: 2 },
            state: {
              status: "error",
              input: {
                description: "Previous failed worker",
                subagent_type: "build",
                prompt: "Review the recovered work",
              },
              error: { type: "TaskFailed", message: "Previous failed attempt" },
              metadata: {
                status: "failed",
                receipt: {
                  delegationID: "dlg_ui",
                  turnID: "trn_saved",
                  participantID: "par_one",
                  childSessionID: "ses_par_one",
                  inputID: "msg_previous_input",
                  deliveryOrigin: "human",
                  senderParticipantID: "par_one",
                  attempt: 1,
                },
              },
            },
          },
        ],
      },
      {
        id: "msg_collaboration_result",
        type: "assistant",
        agent: "meta",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 2, completed: 3 },
        content: [
          {
            id: "call_collaboration",
            type: "tool",
            name: "task",
            time: { created: 2, ran: 2, completed: 3 },
            state: {
              status: "completed",
              input: {
                description: "Saved worker result",
                subagent_type: "build",
                prompt: "Review the recovered work",
              },
              content: [{ type: "text", text: "Background delivery admitted" }],
              metadata: {
                status: "running",
                truncated: true,
                sessionID: "ses_par_one",
                delegationID: "dlg_ui",
                participantID: "par_one",
                turnID: "trn_saved",
                receipt: {
                  delegationID: "dlg_ui",
                  turnID: "trn_saved",
                  participantID: "par_one",
                  childSessionID: "ses_par_one",
                  inputID: "msg_child_input",
                  deliveryOrigin: "human",
                  senderParticipantID: "par_one",
                  attempt: 2,
                },
              },
            },
          },
        ],
      },
    ]

    const state = { unreadable: false, actionCount: 0 }
    const calls: unknown[] = []
    const resultReads: DelegationResultInput[] = []
    const workspace = await openSession(page, {
      name: "Delegation consumer",
      sessions: [
        {
          id: sessionID,
          title: "Delegation consumer",
          agent: "meta",
          controller: { kind: "root", metaAgentID: "mag_ui", rootSessionID: sessionID },
        },
        { id: "ses_par_one", parentID: sessionID, title: "First build worker" },
        { id: "ses_par_two", parentID: sessionID, title: "Second build worker" },
      ],
      pageMessages: (id) => ({ items: id === sessionID ? messages : [] }),
      delegations: [value],
      seed: {
        theme: { id: "oc-2", scheme: "dark" },
        settings: { timelineDetail: timelinePresets[2].value },
      },
      onDelegationResult(input) {
        resultReads.push(input)

        const delivery = value.deliveries?.find(
          (delivery) =>
            delivery.delegationID === input.delegationID &&
            delivery.turnID === input.turnID &&
            delivery.participantID === input.participantID &&
            delivery.attempt === input.attempt,
        )

        if (!delivery) return new InvalidRequestError({ message: "Original result not found" })

        return {
          delivery,
          available: true,
          text: delivery.provider === "codex" ? externalResult : delivery.attempt === 2 ? fullResult : previousResult,
        }
      },
      onDelegationRead: () =>
        state.unreadable
          ? new InvalidRequestError({ message: "Saved collaboration is temporarily unavailable" })
          : undefined,
      onDelegationAction(input) {
        calls.push(input)
        state.actionCount++
        state.unreadable = true

        return value
      },
    })
    await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "dark")

    const read = page.waitForResponse(
      (answer) => new URL(answer.url()).pathname === "/delegation" && answer.request().method() === "GET",
    )

    await openSidePanel(page, "Task delegation")
    const answer = await read
    expect(answer.status(), await answer.text()).toBe(200)
    const collaboration = page.getByRole("region", { name: "Task delegation", exact: true })
    const technical = collaboration.getByRole("button", { name: "Technical details", exact: true })
    const openTechnical = async () => {
      await expect(technical).toBeVisible()
      if ((await technical.getAttribute("aria-expanded")) !== "true") await technical.click()
      await expect(technical).toHaveAttribute("aria-expanded", "true")
    }

    const showTopology = async () => {
      const toggle = collaboration
        .getByRole("group", { name: "Monitor view", exact: true })
        .getByRole("button", { name: "Topology", exact: true })

      if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click()

      await expect(toggle).toHaveAttribute("aria-pressed", "true")
    }

    await openTechnical()
    await showTopology()
    const node = collaboration.locator('[data-slot="monitor-diagram"] [data-slot="dag-node-button"]')
    const runningTab = page.getByRole("tab", { name: "Task delegation", exact: true })
    await expect(node).toHaveCount(1)
    await expect(node).toHaveAttribute("data-running", "false")

    return {
      workspace,
      value,
      collaboration,
      openTechnical,
      showTopology,
      node,
      runningTab,
      resultReads,
      fullResult,
      previousResult,
      externalResult,
      calls,
      state,
    }
  }

  test("updates Delegation running indicators on permission changes and completion across reloads", async ({
    page,
  }) => {
    const fixture = await openSavedDelegation(page, "running")
    const node = fixture.node
    const runningTab = fixture.runningTab
    const indicator = fixture.collaboration.locator('[data-slot="delegation-row"] [data-slot="task-running-indicator"]')
    fixture.value.participants[0].runtimeStatus = "running"
    await page.reload()
    await fixture.openTechnical()
    await fixture.showTopology()
    await expect(node).toHaveAttribute("data-running", "true")
    await expect(runningTab.locator('[data-slot="session-management-tab-status"]')).toHaveText("1")
    await expect
      .poll(() => indicator.evaluate((element) => getComputedStyle(element).animationName))
      .toBe("delegation-orbit")
    await page.emulateMedia({ reducedMotion: "reduce" })
    await expect.poll(() => indicator.evaluate((element) => getComputedStyle(element).animationName)).toBe("none")
    await page.emulateMedia({ reducedMotion: "no-preference" })
    await fixture.workspace.push([
      {
        id: "evt_icon_permission_waiting",
        type: "permission.asked",
        created: 10,
        location: { directory: fixture.workspace.directory },
        data: {
          id: "per_icon_waiting",
          sessionID: "ses_par_one",
          action: "read",
          resources: ["src/**"],
          source: { type: "tool", messageID: "msg_worker_read", id: "call_worker_read" },
        },
      },
    ])
    await expect(node).toHaveAttribute("data-running", "false")
    await expect(runningTab.locator('[data-slot="session-management-tab-status"]')).toHaveCount(0)
    await fixture.workspace.push([
      {
        id: "evt_icon_permission_resumed",
        type: "permission.replied",
        created: 11,
        location: { directory: fixture.workspace.directory },
        data: { sessionID: "ses_par_one", requestID: "per_icon_waiting", reply: "once" },
      },
    ])
    await expect(node).toHaveAttribute("data-running", "true")
    await expect(runningTab.locator('[data-slot="session-management-tab-status"]')).toHaveText("1")
    // Completed ownership wins even if the participant's last runtime observation is still running.
    fixture.value.delegation.status = "completed"
    await page.reload()
    await fixture.showTopology()
    await expect(node).toHaveAttribute("data-running", "false")
    await expect(runningTab.locator('[data-slot="session-management-tab-status"]')).toHaveCount(0)
    expect(fixture.resultReads).toEqual([])
    expect(fixture.calls).toEqual([])
  })

  test("shows saved Delegation identities, original results, and an acknowledged control across reload", async ({
    page,
  }, testInfo) => {
    const fixture = await openSavedDelegation(page, "completed")
    const collaboration = fixture.collaboration
    const value = fixture.value

    await expect(fixture.runningTab.locator('[data-slot="session-management-tab-status"]')).toHaveCount(0)
    value.participants[0].runtimeStatus = "idle"
    value.delegation.status = "running"
    await page.reload()
    await fixture.openTechnical()
    await expect(collaboration.getByRole("heading", { name: value.delegation.title, exact: true })).toBeVisible()
    await expect(collaboration.getByText("Saved reviewer rejection", { exact: true })).toBeVisible()
    const first = collaboration.getByRole("listitem", { name: "Participant: build · par_one", exact: true })
    const second = collaboration.getByRole("listitem", { name: "Participant: build · par_two", exact: true })
    const external = collaboration.getByRole("listitem", { name: "Participant: build · par_external", exact: true })
    await expect(first).toBeVisible()
    await expect(second).toBeVisible()

    const externalDetails = external
      .locator(':scope > [data-slot="task-row-content"] [data-slot="task-disclosure"]')
      .getByRole("button", { name: "Execution details", exact: true })

    await expect(externalDetails).toHaveCount(1)
    await expect(externalDetails).toHaveAttribute("aria-expanded", "false")
    await externalDetails.click()
    await expect(externalDetails).toHaveAttribute("aria-expanded", "true")
    await expect(external.getByText("external-thread-saved", { exact: true })).toBeVisible()
    await expect(external.getByRole("button", { name: "Open as main session", exact: true })).toHaveCount(0)
    await expect(first.getByRole("button", { name: "Retry delivery", exact: true })).toHaveCount(0)
    await expect(first.getByText("Attempt 2 · Completed", { exact: true })).toBeVisible()
    const reviews = collaboration.getByRole("button", { name: "Review records", exact: true })
    await expect(reviews).toHaveAttribute("aria-expanded", "false")
    await reviews.click()
    await expect(reviews).toHaveAttribute("aria-expanded", "true")
    await expect(collaboration).toContainText("Original retained review")
    await expect(collaboration).toContainText("Recorded reviews require attention")
    const previous = first.locator('[data-slot="delegation-receipt"]').filter({ hasText: "Previous attempt" })
    await expect(previous.getByRole("button", { name: "Retry delivery", exact: true })).toHaveCount(0)
    await previous.getByRole("button", { name: "Open full result", exact: true }).click()
    await expect(previous.locator("pre")).toHaveText(fixture.previousResult)
    const previousDetails = previous.getByRole("button", { name: "Execution details", exact: true })
    await expect(previousDetails).toHaveAttribute("aria-expanded", "false")
    await previousDetails.click()
    await expect(previousDetails).toHaveAttribute("aria-expanded", "true")
    await expect(previous.locator("code")).toHaveText("tsk_previous")
    await external.getByRole("button", { name: "Open full result", exact: true }).click()
    await expect(external.locator("pre")).toHaveText(fixture.externalResult)
    const completed = first.locator('[data-slot="delegation-receipt"]').filter({ hasText: "Attempt 2 · Completed" })
    await completed.getByRole("button", { name: "Open full result", exact: true }).click()
    await expect(completed.locator("pre")).toHaveText(fixture.fullResult)
    expect(fixture.resultReads).toEqual([
      {
        delegationID: "dlg_ui",
        turnID: "trn_saved",
        participantID: "par_one",
        deliveryOrigin: "human",
        senderParticipantID: "par_one",
        attempt: 1,
        directory: "C:/Omnixa/Delegation consumer",
      },
      {
        delegationID: "dlg_ui",
        turnID: "trn_external",
        participantID: "par_external",
        deliveryOrigin: "meta",
        senderParticipantID: "par_external",
        attempt: 1,
        directory: "C:/Omnixa/Delegation consumer",
      },
      {
        delegationID: "dlg_ui",
        turnID: "trn_saved",
        participantID: "par_one",
        deliveryOrigin: "human",
        senderParticipantID: "par_one",
        attempt: 2,
        directory: "C:/Omnixa/Delegation consumer",
      },
    ])
    await page.screenshot({ path: testInfo.outputPath("collaboration-desktop.png") })
    await collaboration.getByRole("button", { name: "Interrupt delegation", exact: true }).click()
    await expect(collaboration.getByRole("status")).toHaveText("Interrupt requested.")
    await expect(collaboration.getByRole("alert")).toContainText("Saved collaboration is temporarily unavailable")
    expect(fixture.state.actionCount).toBe(1)
    expect(fixture.calls).toEqual([
      { action: "interrupt", delegationID: "dlg_ui", directory: "C:/Omnixa/Delegation consumer", body: {} },
    ])
    fixture.state.unreadable = false
    await collaboration.getByRole("button", { name: "Reload collaborations", exact: true }).click()
    await expect(collaboration.getByRole("alert")).toHaveCount(0)

    const original = first
      .locator('[data-slot="delegation-receipt"]')
      .filter({ has: page.getByText(fixture.fullResult, { exact: true }) })

    await original.getByText("Open full result", { exact: true }).click()
    await expect(page.getByText(fixture.fullResult, { exact: true })).toBeVisible()

    const group = page.locator('[data-component="collapsed-tool-group"][data-timeline-part-ids*="call_collaboration"]')

    const groupTrigger = group.locator(':scope > [data-component="collapsible"] > [data-slot="collapsible-trigger"]')

    const originalTool = group.locator('[data-timeline-part-id="call_collaboration"]')

    await expect(group).toHaveAttribute("data-timeline-part-ids", "call_previous,call_collaboration")
    await expect(groupTrigger).toHaveAttribute("aria-expanded", "false")
    await expect(originalTool).toHaveCount(0)
    await original.getByRole("button", { name: "Open original tool", exact: true }).click()
    await expect(page).toHaveURL(/\/session\/ses_collaboration$/)
    await expect(originalTool).toBeVisible()
    await expect(groupTrigger).toHaveAttribute("aria-expanded", "true")
    await expect(originalTool.getByText("Saved worker result", { exact: true })).toBeVisible()
    await expect(originalTool.getByText("subagent_type=build", { exact: true })).toBeVisible()
    await expect(originalTool.getByText("prompt=Review the recovered work", { exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("collaboration-original-tool.png") })
    await openSidePanel(page, "Task delegation")
    await fixture.openTechnical()
    await first.getByRole("button", { name: "Open as main session", exact: true }).click()
    await expect(page).toHaveURL(/\/session\/ses_par_one$/)
    await expectSessionTitle(page, "Saved worker result")
    await page.goBack()
    await expectSessionTitle(page, "Delegation consumer")
    await page.reload()
    await expectSessionTitle(page, "Delegation consumer")
    await page.setViewportSize({ width: 390, height: 844 })
    await openSidePanel(page, "Task delegation")
    await fixture.openTechnical()
    await expect(collaboration.getByRole("heading", { name: value.delegation.title, exact: true })).toBeVisible()
    await expect(second).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("collaboration-narrow.png") })
    expect(fixture.state.actionCount).toBe(1)
  })

  test("SC02 ordinary subagents keep sources, live state, and Related sessions beside Delegations", async ({
    page,
  }, testInfo) => {
    const ids = {
      parent: "ses_sc02_collaboration",
      first: "ses_sc02_first",
      second: "ses_sc02_second",
      missing: "ses_sc02_readback",
      linked: "ses_sc02_linked",
      workflow: "ses_sc02_workflow",
      formal: "ses_sc02_formal",
      foreign: "ses_sc02_foreign",
    }

    const foregroundMessageID = "msg_sc02_foreground"
    const backgroundMessageID = "msg_sc02_background"
    const runningMessageID = "msg_sc02_running"
    const foregroundResult = "Foreground result first line\nComplete original foreground result tail."
    const backgroundResult = "Background admission first line\nThe child Session is still running."
    const cancelledResult = "Original subagent failure: cancelled by the parent\nRetained cancellation details."
    const startupError = "Original startup error before a child was created\nRetained startup failure details."
    const readbackStarted = Promise.withResolvers<void>()
    const releaseReadback = Promise.withResolvers<void>()
    const readback = { sessions: Array<ReturnType<typeof session>>(), requests: Array<string>() }

    const activity = {
      [ids.first]: { type: "busy" },
      [ids.second]: { type: "busy" },
    } satisfies Record<string, { type: string }>

    const delegations = { [ids.parent]: Array<DelegationLegacyState>() }

    const backgroundInput = {
      description: "Background continuation",
      agent: "build",
      prompt: "Continue the same child in the background",
    }

    const backgroundTool: Extract<SessionMessageInfo, { type: "assistant" }>["content"][number] = {
      id: "call_sc02_background",
      type: "tool",
      name: "subagent",
      time: { created: 4, ran: 4 },
      state: { status: "running", input: backgroundInput, metadata: { sessionID: ids.first } },
    }

    const messages: SessionMessageInfo[] = [
      { id: "msg_sc02_prompt", type: "user", text: "Inspect the saved worker sources", time: { created: 1 } },
      {
        id: foregroundMessageID,
        type: "assistant",
        agent: "build",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 2, completed: 3 },
        content: [
          {
            id: "call_sc02_foreground",
            type: "tool",
            name: "subagent",
            time: { created: 2, ran: 2, completed: 3 },
            state: {
              status: "completed",
              input: { description: "Completed foreground call", agent: "build", prompt: "Inspect the first child" },
              content: [{ type: "text", text: foregroundResult }],
              metadata: { sessionID: ids.first, status: "completed" },
            },
          },
        ],
      },
      {
        id: backgroundMessageID,
        type: "assistant",
        agent: "build",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 4 },
        content: [backgroundTool],
      },
      {
        id: runningMessageID,
        type: "assistant",
        agent: "build",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 5 },
        content: [
          {
            id: "call_sc02_running",
            type: "tool",
            name: "subagent",
            time: { created: 5, ran: 5 },
            state: {
              status: "running",
              input: { description: "Current second worker", agent: "build", prompt: "Inspect the second child" },
              metadata: { sessionID: ids.second },
            },
          },
          {
            id: "call_sc02_cancelled",
            type: "tool",
            name: "subagent",
            time: { created: 5, ran: 5, completed: 6 },
            state: {
              status: "error",
              input: { description: "Earlier cancelled call", agent: "build", prompt: "Saved cancelled input" },
              error: { type: "TaskFailed", message: cancelledResult },
              metadata: { sessionID: ids.second },
            },
          },
          {
            id: "call_sc02_readback",
            type: "tool",
            name: "subagent",
            time: { created: 5, ran: 5 },
            state: {
              status: "running",
              input: { description: "Child metadata readback", agent: "build", prompt: "Wait for the actual child" },
              metadata: { sessionID: ids.missing },
            },
          },
          {
            id: "call_sc02_starting",
            type: "tool",
            name: "subagent",
            time: { created: 5 },
            state: { status: "streaming", input: '{"description":"Still preparing the child"}' },
          },
          {
            id: "call_sc02_startup_error",
            type: "tool",
            name: "subagent",
            time: { created: 5, completed: 6 },
            state: {
              status: "error",
              input: { description: "Failed before child creation", agent: "build", prompt: "Saved startup input" },
              error: { type: "TaskFailed", message: startupError },
            },
          },
          {
            id: "call_sc02_wrong_parent",
            type: "tool",
            name: "subagent",
            time: { created: 5, ran: 5 },
            state: {
              status: "running",
              input: { description: "Reference with another saved parent", agent: "build", prompt: "Keep the source" },
              metadata: { sessionID: ids.foreign },
            },
          },
          {
            id: "call_sc02_linked_task",
            type: "tool",
            name: "task",
            time: { created: 5, ran: 5, completed: 6 },
            state: {
              status: "completed",
              input: { description: "Linked Task child", subagent_type: "build", prompt: "Saved Task source" },
              content: [{ type: "text", text: "A Task reference is not a subagent Tool call." }],
              metadata: { sessionID: ids.linked, status: "completed" },
            },
          },
        ],
      },
    ]

    const workspace = await mockWorkspace(page, {
      name: "SC02 collaboration sources",
      sessions: [
        {
          id: ids.parent,
          title: "SC02 collaboration sources",
          agent: "meta",
          controller: { kind: "root", metaAgentID: "mag_sc02", rootSessionID: ids.parent },
        },
        {
          id: ids.first,
          title: "Shared worker name",
          parentID: ids.parent,
          controller: {
            kind: "child",
            metaAgentID: "mag_sc02",
            rootSessionID: ids.parent,
            executor: { agent: "build", model: { providerID: "fixture", id: "fixture" }, source: "tool" },
            source: { kind: "subagent", assistantMessageID: foregroundMessageID, toolCallID: "call_sc02_foreground" },
          },
        },
        { id: ids.second, title: "Shared worker name", parentID: ids.parent },
        { id: ids.linked, title: "Shared worker name", parentID: ids.parent },
        {
          id: ids.workflow,
          title: "Related run",
          parentID: ids.parent,
          controller: {
            kind: "child",
            metaAgentID: "mag_sc02",
            rootSessionID: ids.parent,
            executor: { agent: "build", model: { providerID: "fixture", id: "fixture" }, source: "tool" },
            source: { kind: "workflow", runID: "wfr_sc02", stepRunID: "wsr_sc02", inputID: "msg_sc02_workflow" },
          },
        },
        {
          id: ids.formal,
          title: "Formal participant child",
          parentID: ids.parent,
          controller: {
            kind: "child",
            metaAgentID: "mag_sc02",
            rootSessionID: ids.parent,
            executor: { agent: "build", model: { providerID: "fixture", id: "fixture" }, source: "tool" },
            source: { kind: "task", delegationID: "dlg_sc02", participantID: "par_sc02" },
          },
        },
        { id: ids.foreign, title: "Shared worker name", parentID: "ses_sc02_another_parent" },
      ],
      pageMessages: (id) => ({ items: id === ids.parent ? messages : [] }),
      sessionStatus: () => activity,
      meta: {
        [ids.parent]: {
          owner: {
            id: "mag_sc02",
            title: "SC02 actual Meta owner",
            agent: "meta",
            model: { providerID: "fixture", id: "fixture" },
            time: { created: 1, updated: 12 },
          },
          controller: { kind: "root", metaAgentID: "mag_sc02", rootSessionID: ids.parent },
          sessions: [
            { sessionID: ids.parent, role: "orchestrator" },
            { sessionID: ids.first, role: "worker" },
            { sessionID: ids.formal, role: "worker" },
            { sessionID: ids.linked, role: "worker" },
            { sessionID: ids.workflow, role: "worker" },
          ],
        },
      },
      delegations: () => delegations[ids.parent],
      seed: { tabs: [ids.parent], settings: { timelineDetail: timelinePresets[2].value } },
      async onSession(id) {
        if (id !== ids.missing) return
        readback.requests.push(id)
        readbackStarted.resolve()
        await releaseReadback.promise

        if (readback.sessions.some((item) => item.id === id)) return
        readback.sessions.push(
          session({
            id,
            title: "Readback worker",
            parentID: ids.parent,
            directory: "C:/Omnixa/SC02 collaboration sources",
            projectID: "proj_sc02_collaboration_sources",
          }),
        )
      },
    })

    readback.sessions = workspace.sessions
    await page.goto(sessionHref(ids.parent))
    await expectSessionTitle(page, "SC02 collaboration sources")
    await openSidePanel(page, "Subagents")
    const subagentPanel = page.getByRole("region", { name: "Subagents", exact: true })
    const panel = page.getByRole("region", { name: "Task delegation", exact: true })
    const openTechnical = async () => {
      const trigger = panel.getByRole("button", { name: "Technical details", exact: true })
      await expect(trigger).toBeVisible()
      if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click()
      await expect(trigger).toHaveAttribute("aria-expanded", "true")
    }
    const ordinary = subagentPanel.locator('[data-slot="subagent-group"]')
    const child = (id: string) => ordinary.getByRole("article", { name: `Subagent: ${id}`, exact: true })

    const related = subagentPanel.locator('[data-slot="collaboration-related-group"]')

    const relatedChild = (title: string) =>
      related
        .locator('[data-slot="collaboration-related-session"]')
        .filter({ has: page.getByRole("button", { name: title, exact: true }) })

    await expect(subagentPanel.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
    await expect(subagentPanel.locator('[data-slot="task-empty"]')).toHaveCount(0)
    await expect(subagentPanel.getByText("No child sessions yet.", { exact: true })).toHaveCount(0)
    await expect(ordinary.locator('[data-slot="subagent-call-records"]')).toHaveCount(0)
    await expect(child(ids.first).getByRole("button", { name: "Shared worker name", exact: true })).toBeEnabled()
    await expect(child(ids.second).getByRole("button", { name: "Shared worker name", exact: true })).toBeEnabled()
    await expect(child(ids.first).locator('[data-slot="subagent-session-status"]')).toHaveText("Running")
    await expect(child(ids.second).locator('[data-slot="subagent-session-status"]')).toHaveText("Running")
    await expect(child(ids.foreign).locator('[data-slot="subagent-row"]')).toBeDisabled()
    await expect(related.locator('[data-slot="collaboration-related-session"]')).toHaveCount(3)
    await expect(relatedChild("Shared worker name")).toHaveCount(1)
    await expect(relatedChild("Related run")).toHaveCount(1)
    await expect(relatedChild("Formal participant child")).toHaveCount(1)
    await expect(child(ids.linked)).toHaveCount(0)
    await expect(child(ids.workflow)).toHaveCount(0)
    await expect(ordinary.getByRole("button", { name: /^(Stop|Interrupt|Retry)(?: session| worker)?$/ })).toHaveCount(0)
    await readbackStarted.promise
    await expect(child(ids.missing).getByText("Loading child session…", { exact: true })).toBeVisible()

    const metadata = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" && new URL(response.url()).pathname === `/api/session/${ids.missing}`,
    )

    releaseReadback.resolve()
    expect((await metadata).ok()).toBe(true)
    await expect(child(ids.missing).getByRole("button", { name: "Readback worker", exact: true })).toBeEnabled()
    expect(readback.requests).toContain(ids.missing)

    for (const target of [
      { id: ids.linked, title: "Shared worker name" },
      { id: ids.workflow, title: "Related run" },
      { id: ids.formal, title: "Formal participant child" },
    ]) {
      await relatedChild(target.title).getByRole("button", { name: target.title, exact: true }).click()
      const view = page
        .locator("#session-side-panel-subagents-tabpanel")
        .locator('[data-component="session-content-panel"]')
      await expect(
        view.locator('[data-slot="session-content-heading"]').getByRole("heading", { name: target.title, exact: true }),
      ).toBeVisible()
      const details = view
        .locator('[data-slot="session-content-heading"] [data-slot="session-content-metadata"]')
        .getByRole("button", { name: "Execution details", exact: true })
      await expect(details).toHaveAttribute("aria-expanded", "false")
      await details.click()
      await expect(details).toHaveAttribute("aria-expanded", "true")
      await expect(view.getByText(target.id, { exact: true })).toBeVisible()
      await expect(page).toHaveURL(new URL(sessionHref(ids.parent), page.url()).href)
      await view.getByRole("button", { name: "Back to subagents", exact: true }).click()
      await expect(view).toHaveCount(0)
      await expect(subagentPanel.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
    }

    backgroundTool.state = {
      status: "completed",
      input: backgroundInput,
      content: [{ type: "text", text: backgroundResult }],
      metadata: { sessionID: ids.first, status: "running" },
    }
    await workspace.push([
      {
        id: "evt_sc02_background_ack",
        type: SessionEvent.Tool.Success.type,
        created: 8,
        durable: { aggregateID: ids.parent, seq: 8, version: 2 },
        data: {
          sessionID: ids.parent,
          assistantMessageID: backgroundMessageID,
          id: "call_sc02_background",
          content: [{ type: "text", text: backgroundResult }],
          metadata: { sessionID: ids.first, status: "running" },
          executed: false,
        },
      },
    ])
    await expect(child(ids.first).locator('[data-slot="subagent-session-status"]')).toHaveText("Running")
    await workspace.push([
      {
        id: "evt_sc02_permission",
        type: "permission.asked",
        created: 9,
        location: { directory: workspace.directory },
        data: {
          id: "per_sc02",
          sessionID: ids.second,
          action: "read",
          resources: ["src/**"],
          source: { type: "tool", messageID: "msg_sc02_child_read", id: "call_sc02_child_read" },
        },
      },
    ])
    await expect(child(ids.second).locator('[data-slot="subagent-session-status"]')).toHaveText("Waiting for input")
    await workspace.push([
      {
        id: "evt_sc02_permission_done",
        type: "permission.replied",
        created: 10,
        location: { directory: workspace.directory },
        data: { sessionID: ids.second, requestID: "per_sc02", reply: "once" },
      },
    ])
    await expect(child(ids.second).locator('[data-slot="subagent-session-status"]')).toHaveText("Running")
    delete activity[ids.first]
    await workspace.push([
      {
        id: "evt_sc02_idle",
        type: SessionEvent.Execution.Succeeded.type,
        created: 11,
        durable: { aggregateID: ids.first, seq: 1, version: 1 },
        data: { sessionID: ids.first },
      },
    ])
    await expect(child(ids.first).locator('[data-slot="subagent-session-status"]')).toHaveText("Idle")
    activity[ids.first] = { type: "busy" }
    await workspace.push([
      {
        id: "evt_sc02_running",
        type: SessionEvent.Execution.Started.type,
        created: 12,
        durable: { aggregateID: ids.first, seq: 2, version: 1 },
        data: { sessionID: ids.first },
      },
    ])
    await expect(child(ids.first).locator('[data-slot="subagent-session-status"]')).toHaveText("Running")
    delegations[ids.parent] = [
      {
        delegation: {
          id: "dlg_sc02",
          parentSessionID: ids.parent,
          title: "Saved formal collaboration",
          status: "running",
          rejectionBlocked: false,
          lastActivityAt: 12,
          createdAt: 1,
          updatedAt: 12,
        },
        participants: [
          {
            id: "par_sc02",
            delegationID: "dlg_sc02",
            provider: "internal",
            target: "build",
            role: "implementer",
            context: "fresh",
            phase: "active",
            runtimeStatus: "idle",
            childSessionID: ids.formal,
            lastActivityAt: 12,
            createdAt: 1,
            updatedAt: 12,
          },
        ],
        turns: [],
        deliveries: [],
        reviews: [],
        barrier: { passed: false, completionEligible: false },
        softExpired: false,
      },
    ]
    await subagentPanel.getByRole("button", { name: "Reload collaborations", exact: true }).click()
    await expect(subagentPanel.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
    await expect(relatedChild("Formal participant child")).toHaveCount(0)
    await expect(related.locator('[data-slot="collaboration-related-session"]')).toHaveCount(2)
    await expect(relatedChild("Shared worker name")).toBeVisible()
    await expect(relatedChild("Related run")).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("sc02-subagents-normal.png") })
    await openSidePanel(page, "Task delegation")
    await openTechnical()
    await expect(panel.getByRole("heading", { name: "Delegations", exact: true })).toBeVisible()
    await expect(panel.getByRole("heading", { name: "Saved formal collaboration", exact: true })).toBeVisible()
    await expect(panel.getByRole("listitem", { name: "Participant: build · par_sc02", exact: true })).toBeVisible()
    await expect(panel.locator('[data-slot="subagent-group"]')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath("sc02-collaborations-normal.png") })

    await openAdvanced(page)
    const meta = page.getByRole("region", { name: "Advanced management", exact: true })
    const metaDetails = meta
      .locator('[data-slot="meta-recorded-details"]')
      .getByRole("button", { name: "Execution details", exact: true })
    await expect(metaDetails).toHaveAttribute("aria-expanded", "false")
    await metaDetails.click()
    await expect(metaDetails).toHaveAttribute("aria-expanded", "true")
    const attached = meta.getByRole("listitem", { name: `Session: ${ids.first}`, exact: true })
    await expect(attached.getByText("Session: Running", { exact: true })).toBeVisible()
    await expect(attached.getByText(foregroundMessageID, { exact: true })).toBeVisible()
    await expect(attached.getByText("call_sc02_foreground", { exact: true })).toBeVisible()
    const linked = meta.getByRole("listitem", { name: `Session: ${ids.linked}`, exact: true })
    await expect(linked.getByText(ids.linked, { exact: true })).toBeVisible()
    await expect(linked.getByRole("button", { name: /^Open (Subagent|Task|Workflow) source$/ })).toHaveCount(0)
    const workflow = meta.getByRole("listitem", { name: `Session: ${ids.workflow}`, exact: true })
    await expect(workflow.getByText("Workflow", { exact: true })).toBeVisible()
    await expect(workflow.getByText("wfr_sc02", { exact: true })).toBeVisible()
    await expect(workflow.getByText("wsr_sc02", { exact: true })).toBeVisible()
    await expect(workflow.getByText("msg_sc02_workflow", { exact: true })).toBeVisible()
    await attached.getByRole("button", { name: "Open Subagent source", exact: true }).click()
    const selectedSubagentSource = subagentPanel.getByRole("region", {
      name: "Selected collaboration source",
      exact: true,
    })
    await expect(page.locator("#review-panel").getByRole("tab", { name: "Subagents", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    )
    await expect(selectedSubagentSource.getByText(ids.parent, { exact: true })).toBeVisible()
    await expect(selectedSubagentSource.getByText(foregroundMessageID, { exact: true })).toBeVisible()
    await expect(selectedSubagentSource.getByText("call_sc02_foreground", { exact: true })).toBeVisible()
    await expect(child(ids.first)).toHaveCount(1)
    await page.reload()
    await expectSessionTitle(page, "SC02 collaboration sources")
    await openSidePanel(page, "Subagents")
    await expect(selectedSubagentSource.getByText(ids.parent, { exact: true })).toBeVisible()
    await expect(selectedSubagentSource.getByText(foregroundMessageID, { exact: true })).toBeVisible()
    await expect(selectedSubagentSource.getByText("call_sc02_foreground", { exact: true })).toBeVisible()
    await subagentPanel.getByRole("button", { name: "Show all collaborations", exact: true }).click()
    await expect(selectedSubagentSource).toHaveCount(0)

    await openAdvanced(page)
    await expect(metaDetails).toHaveAttribute("aria-expanded", "false")
    await metaDetails.click()
    await expect(metaDetails).toHaveAttribute("aria-expanded", "true")
    const formal = meta.getByRole("listitem", { name: `Session: ${ids.formal}`, exact: true })
    await expect(formal.getByText("Session: Idle", { exact: true })).toBeVisible()
    await formal.getByRole("button", { name: "Open Task source", exact: true }).click()
    await openTechnical()
    const selected = panel.getByRole("region", { name: "Selected collaboration source", exact: true })
    await expect(selected.getByText("dlg_sc02", { exact: true })).toBeVisible()
    await expect(selected.getByText("par_sc02", { exact: true })).toBeVisible()
    await expect(panel.getByRole("listitem", { name: "Participant: build · par_sc02", exact: true })).toHaveAttribute(
      "aria-current",
      "true",
    )
    await expect(panel.locator('[data-slot="subagent-group"]')).toHaveCount(0)
    await panel.getByRole("button", { name: "Show all collaborations", exact: true }).click()
    await expect(selected).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await openSidePanel(page, "Task delegation")
    await openTechnical()
    await expect(panel.getByRole("heading", { name: "Saved formal collaboration", exact: true })).toBeVisible()
    await openSidePanel(page, "Subagents")
    await expect(subagentPanel.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
    await expect(child(ids.first)).toHaveCount(1)
    await page.screenshot({ path: testInfo.outputPath("sc02-collaborations-narrow.png") })
  })

  for (const pendingInput of [false, true] as const) {
    test(`MC09 Workflow and Meta keep actual sources, revisions, recorded usage, and child navigation${pendingInput ? " with a pending source input" : ""}`, async ({
      page,
    }, testInfo) => {
      const sessionID = "ses_workflow_ui"
      const historicalChildID = "ses_workflow_history_child"
      const stream = await installSseTransport(page, { server: SERVER })

      const savedInput: SessionMessageInfo = {
        id: "msg_workflow_saved_input",
        type: "user",
        text: "Actual historical worker input中文\nSecond line retained from the original child.",
        time: { created: 100 },
      }

      const fact = {
        id: "mem_project_ui",
        projectID: "proj_workflow_consumer",
        metaAgentID: "mag_workflow_ui",
        factCategory: "api",
        content: "Saved project API fact",
        sourceSessionID: sessionID,
        timeCreated: 1,
        timeUpdated: 2,
      } satisfies MetaAgentMemoryRecord

      const run: WorkflowAssetWorkflowStatusResponse = {
        run: {
          id: "wfr_ui",
          sessionID,
          snapshotDigest: "a".repeat(64),
          workflowName: "Release workflow 中文",
          workflowRevision: "b".repeat(64),
          status: "running",
          revision: 7,
          source: { type: "tool", messageID: "msg_workflow_tool", id: "call_workflow" },
          parentTaskID: "tsk_workflow_ui",
          timeCreated: 1000,
          timeUpdated: 2000,
        },
        steps: [
          {
            id: "swr_failed",
            runId: "wfr_ui",
            stepId: "build",
            stepName: "Build the frozen release",
            agentId: "builder",
            status: "failed",
            attempt: 1,
            revision: 3,
            childSessionId: "ses_workflow_child",
            outputDigest: "Actual saved step result",
            errorCategory: "step_failed",
            timeCreated: 1000,
            timeStarted: 1100,
            timeCompleted: 1800,
          },
          {
            id: "swr_running",
            runId: "wfr_ui",
            stepId: "publish",
            agentId: "publisher",
            status: "running",
            attempt: 1,
            revision: 4,
            timeCreated: 1000,
            timeStarted: 1900,
          },
          {
            id: "swr_skipped",
            runId: "wfr_ui",
            stepId: "optional",
            agentId: "publisher",
            status: "skipped",
            attempt: 1,
            revision: 1,
            timeCreated: 1000,
            timeCompleted: 2000,
          },
        ],
      }

      const calls: { action: string; body: unknown }[] = []
      const inputReads: string[] = []
      const sourceReads: { sessionID: string; runID?: string }[] = []

      const historical: WorkflowAssetWorkflowStatusResponse = {
        run: {
          id: "wfr_historical_ui",
          sessionID,
          snapshotDigest: "c".repeat(64),
          workflowName: "Release workflow 中文",
          workflowRevision: "d".repeat(64),
          status: "failed",
          revision: 5,
          source: { type: "tool", messageID: "msg_workflow_tool", id: "call_workflow" },
          parentTaskID: "tsk_saved_ui",
          parentRunID: "wfr_saved_root",
          rootRunID: "wfr_saved_root",
          retryOfStepRunID: "swr_saved_root",
          timeCreated: 100,
          timeUpdated: 200,
          timeCompleted: 200,
        },
        steps: [
          {
            id: "swr_historical_ui",
            runId: "wfr_historical_ui",
            stepId: "build",
            agentId: "builder",
            status: "failed",
            attempt: 1,
            revision: 2,
            childSessionId: historicalChildID,
            outputDigest: "Actual historical step result",
            timeCreated: 100,
            timeStarted: 120,
            timeCompleted: 200,
          },
        ],
      }

      const parentRun: WorkflowAssetWorkflowStatusResponse = {
        run: {
          id: "wfr_saved_root",
          sessionID,
          snapshotDigest: "e".repeat(64),
          workflowName: "Release workflow 中文",
          workflowRevision: "f".repeat(64),
          status: "failed",
          revision: 3,
          timeCreated: 50,
          timeUpdated: 100,
          timeCompleted: 100,
        },
        steps: [
          {
            id: "swr_saved_root",
            runId: "wfr_saved_root",
            stepId: "build",
            agentId: "builder",
            status: "failed",
            attempt: 1,
            revision: 2,
            timeCreated: 50,
            timeCompleted: 100,
          },
        ],
      }

      const messages: SessionMessageInfo[] = [
        { id: "msg_workflow_prompt", type: "user", text: "Run the accepted Work workflow", time: { created: 900 } },
        {
          id: "msg_workflow_tool",
          type: "assistant",
          agent: "meta",
          model: { providerID: "fixture", id: "fixture" },
          time: { created: 1000, completed: 4000 },
          tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 300, write: 40 } },
          content: [
            {
              id: "call_workflow",
              type: "tool",
              name: "task",
              time: { created: 1000, ran: 1100, completed: 4000 },
              state: {
                status: "completed",
                input: {
                  description: "Original workflow Task",
                  prompt: "Run the accepted Work workflow",
                  subagent_type: "builder",
                },
                content: [{ type: "text", text: "Original workflow evidence" }],
                metadata: { status: "completed" },
              },
            },
          ],
        },
      ]

      await openSession(page, {
        name: "Workflow Consumer",
        sessions: [
          {
            id: sessionID,
            title: "Workflow Consumer",
            mode: "work",
            agent: "meta",
            controller: { kind: "root", metaAgentID: "mag_workflow_ui", rootSessionID: sessionID },
          },
          { id: "ses_workflow_child", title: "Workflow child", parentID: sessionID },
          {
            id: historicalChildID,
            title: "Workflow child",
            mode: "assistant",
            parentID: sessionID,
            outcome: "failed",
            controller: {
              kind: "child",
              metaAgentID: "mag_workflow_ui",
              rootSessionID: sessionID,
              executor: { agent: "builder", model: { providerID: "fixture", id: "fixture" }, source: "tool" },
              source: {
                kind: "workflow",
                runID: "wfr_historical_ui",
                stepRunID: "swr_historical_ui",
                inputID: savedInput.id,
              },
            },
          },
        ],
        pageMessages: (id) => ({
          items: id === sessionID ? messages : id === historicalChildID && !pendingInput ? [savedInput] : [],
        }),
        message: (id, messageID) =>
          id === historicalChildID && messageID === savedInput.id
            ? pendingInput
              ? undefined
              : savedInput
            : messages.find((message) => message.id === messageID),
        inbox: pendingInput
          ? [
              {
                id: savedInput.id,
                sessionID: historicalChildID,
                type: "user",
                payload: { text: savedInput.text },
                delivery: "steer",
                time: savedInput.time,
              },
            ]
          : [],
        onMessage(input) {
          if (input.messageID === savedInput.id) inputReads.push(input.messageID)
        },
        workflows: { [sessionID]: run },
        workflowHistory: [historical, parentRun],
        onWorkflowRead(input) {
          if (input.runID) sourceReads.push(input)

          return undefined
        },
        meta: {
          [sessionID]: {
            owner: {
              id: "mag_workflow_ui",
              title: "Current Meta owner",
              agent: "meta",
              model: { providerID: "cpu", id: "cpu" },
              time: { created: 1, updated: 2 },
            },
            controller: { kind: "root", metaAgentID: "mag_workflow_ui", rootSessionID: sessionID },
            sessions: [
              { sessionID, role: "orchestrator" },
              { sessionID: "ses_workflow_child", role: "worker" },
              { sessionID: historicalChildID, role: "worker" },
            ],
            stats: {
              totalSessions: 3,
              recordedTokens: 320,
              unknownTokenSessionCount: 1,
              stepCount: 2,
              unknownStepCount: 0,
              recordedOnly: true,
              physicalAttemptCoverage: "unknown",
            },
          },
        },
        projectMemory: { [sessionID]: [fact] },
        cacheDiagnostics: {
          [sessionID]: {
            sessionHitRate: 75,
            sessionCacheRead: 300,
            sessionCacheWrite: 40,
            sessionTotalInput: 100,
            confidence: "high",
            perStep: [{ assistantMessageID: "msg_workflow_tool", hitRate: 75, cacheRead: 300, cacheWrite: 40 }],
          },
        },
        onWorkflowAction(action, input) {
          calls.push({ action, body: input.body })

          if (action === "cancelStep") {
            if (run.run) run.run = { ...run.run, revision: 8 }

            return new ConflictError({ message: "Run revision changed", resource: "workflow" })
          }

          if (run.run) run.run = { ...run.run, status: "cancelled", revision: 9, timeCompleted: 5000 }

          return run
        },
      })
      await openSidePanel(page, "Workflow run")
      const workflow = page.getByRole("region", { name: "Workflow run", exact: true })
      const failed = workflow.getByRole("listitem", { name: "Step Build the frozen release · attempt 1", exact: true })
      await expect(failed.getByRole("heading", { name: "Build the frozen release", exact: true })).toBeVisible()
      await expect(failed.locator(".workflow-step-meta").getByText("build", { exact: true })).toBeVisible()
      await failed.getByText("Recorded step details", { exact: true }).click()
      await expect(failed.getByText("Actual saved step result", { exact: true })).toBeVisible()
      await workflow.getByRole("button", { name: "Cancel step", exact: true }).click()
      await expect(workflow.getByRole("alert")).toContainText("Run revision changed")
      await workflow.getByRole("button", { name: "Cancel workflow", exact: true }).click()
      await expect(workflow.getByRole("status")).toContainText("Workflow cancellation acknowledged.")
      expect(calls).toEqual([
        { action: "cancelStep", body: { expectedRunRevision: 7, expectedStepRevision: 4 } },
        { action: "cancelRun", body: { expectedRunRevision: 8 } },
      ])
      await openAdvanced(page)
      const meta = page.getByRole("region", { name: "Advanced management", exact: true })
      const metaDetails = meta
        .locator('[data-slot="meta-recorded-details"]')
        .getByRole("button", { name: "Execution details", exact: true })
      await expect(metaDetails).toHaveAttribute("aria-expanded", "false")
      await metaDetails.click()
      await expect(metaDetails).toHaveAttribute("aria-expanded", "true")
      await expect(meta.getByText("Current Meta owner", { exact: true })).toBeVisible()
      await expect(meta.getByText("Saved project API fact", { exact: true })).toBeVisible()
      await expect(meta.getByText("Meta total tokens", { exact: true }).locator("..")).toContainText("Unknown")
      await expect(
        meta
          .locator(':scope > [data-slot="task-toolbar"]')
          .getByRole("button", { name: "Refresh Meta state", exact: true }),
      ).toBeEnabled()
      fact.content = "Project API fact after reconnect"
      const connection = await stream.waitForConnection()
      await stream.disconnect()
      await stream.waitForConnection({ after: connection.id })
      await expect(meta.getByText(fact.content, { exact: true })).toBeVisible()
      await meta
        .getByRole("listitem")
        .filter({ hasText: fact.content })
        .getByRole("button", { name: "Delete", exact: true })
        .click()
      await meta.getByRole("button", { name: "Delete project fact", exact: true }).click()
      await expect(meta.getByText(fact.content, { exact: true })).toHaveCount(0)
      const history = meta.getByRole("listitem", { name: `Session: ${historicalChildID}`, exact: true })
      await expect(history.getByText("Session: Failed", { exact: true })).toBeVisible()
      await expect(history.getByText("wfr_historical_ui", { exact: true })).toBeVisible()
      await history.getByRole("button", { name: "Open Workflow source", exact: true }).click()
      const selectedSource = workflow.getByRole("region", { name: "Selected workflow source", exact: true })
      await expect(selectedSource.getByText("wfr_historical_ui", { exact: true })).toBeVisible()
      const selectedStep = workflow.getByRole("listitem", { name: "Step build · attempt 1", exact: true })
      await expect(selectedStep.getByRole("heading", { name: "build", exact: true })).toBeVisible()
      await expect(selectedStep).toHaveAttribute("aria-current", "step")
      await expect(selectedStep.getByText("Actual historical step result", { exact: true })).toBeVisible()
      await expect(workflow.getByRole("region", { name: "Source input", exact: true }).locator("pre")).toHaveText(
        savedInput.text,
      )
      await expect(
        workflow.getByRole("button", { name: pendingInput ? "Open pending input" : "Open input message", exact: true }),
      ).toBeVisible()

      if (pendingInput) {
        await expect(
          workflow.getByRole("region", { name: "Source input", exact: true }).getByRole("status"),
        ).toHaveText("Pending input")
        expect(inputReads).toEqual([])
      }

      if (!pendingInput) expect(inputReads).toEqual([savedInput.id])
      await page.screenshot({
        path: testInfo.outputPath(`workflow-source-${pendingInput ? "pending" : "promoted"}.png`),
      })
      await expect(workflow.getByRole("button", { name: "Cancel workflow", exact: true })).toHaveCount(0)
      expect(sourceReads).toContainEqual({ sessionID, runID: "wfr_historical_ui" })
      // Work keeps run identifiers inside the technical details until the user opens them.
      const runDetails = workflow.getByRole("button", { name: "Recorded run details", exact: true })
      await expect(runDetails).toBeVisible()
      if ((await runDetails.getAttribute("aria-expanded")) !== "true") await runDetails.click()
      await expect(runDetails).toHaveAttribute("aria-expanded", "true")
      await workflow.getByRole("button", { name: "Open retried step", exact: true }).click()
      await expect(selectedSource.getByText("wfr_saved_root", { exact: true })).toBeVisible()
      await expect(workflow.getByRole("listitem", { name: "Step build · attempt 1", exact: true })).toHaveAttribute(
        "aria-current",
        "step",
      )
      expect(sourceReads).toContainEqual({ sessionID, runID: "wfr_saved_root" })
      await workflow.getByRole("button", { name: "Show current run", exact: true }).click()
      await expect(selectedSource).toHaveCount(0)
      if ((await runDetails.getAttribute("aria-expanded")) !== "true") await runDetails.click()
      await expect(runDetails).toHaveAttribute("aria-expanded", "true")
      await expect(workflow.getByText("wfr_ui", { exact: true })).toBeVisible()
      expect(calls).toHaveLength(2)
      await page.getByRole("button", { name: "View context usage", exact: true }).click()
      const usage = page.getByRole("region", { name: "Recorded usage", exact: true })
      const recorded = usage.getByRole("button", { name: "Recorded usage", exact: true })
      await expect(recorded).toHaveAttribute("aria-expanded", "false")
      await expect(usage.getByRole("button", { name: /Open recorded step:/ })).toHaveCount(0)
      await recorded.click()
      await expect(recorded).toHaveAttribute("aria-expanded", "true")
      await expect(usage.getByText("Session cache hit rate", { exact: true }).locator("..")).toContainText("75%")
      await usage.getByRole("button", { name: /Open recorded step: msg_workflow_tool/ }).click()
      await expect(usage).toContainText("Original workflow evidence")
      await page.screenshot({ path: testInfo.outputPath("workflow-meta-cache.png") })
      await openSidePanel(page, "Workflow run")
      await workflow.getByRole("button", { name: "Open worker session", exact: true }).click()
      await expectSessionTitle(page, "Workflow child")
      await page.goBack()
      await page.reload()
      await openSidePanel(page, "Workflow run")
      await expect(workflow.getByText("Release workflow 中文", { exact: true }).locator("..")).toContainText(
        "Cancelled",
      )
      expect(calls).toHaveLength(2)
    })
  }

  for (const pendingInput of [false, true] as const) {
    test(`MC09 Workflow keeps its remote source through reload, retry selection, late reads, and navigation${pendingInput ? " with pending input" : ""}`, async ({
      page,
    }, testInfo) => {
      const directory = "/workflow/shared"
      const viewID = "ses_workflow_source_view"
      const parentID = "ses_workflow_remote_parent"
      const childID = "ses_workflow_remote_child"
      const runID = "wfr_same_on_both_servers"
      const stepID = "swr_same_on_both_servers"
      const inputID = "msg_same_on_both_servers"
      const rootID = "wfr_remote_retry_parent"
      const localActions: string[] = []
      const remoteActions: string[] = []
      const reads: { server: string; sessionID: string; runID?: string }[] = []

      const current: WorkflowAssetWorkflowStatusResponse = {
        run: {
          id: "wfr_local_view_current",
          sessionID: viewID,
          snapshotDigest: "a".repeat(64),
          workflowName: "Local current workflow",
          workflowRevision: "b".repeat(64),
          status: "running",
          revision: 7,
          timeCreated: 1,
          timeUpdated: 2,
        },
        steps: [],
      }

      const config = (label: string): MockServerConfig => {
        const input: SessionMessageInfo = {
          id: inputID,
          type: "user",
          text: `${label} exact worker input中文\nOriginal second line.`,
          time: { created: 10 },
        }

        const historical: WorkflowAssetWorkflowStatusResponse = {
          run: {
            id: runID,
            sessionID: parentID,
            snapshotDigest: "c".repeat(64),
            workflowName: `${label} historical workflow`,
            workflowRevision: "d".repeat(64),
            status: "failed",
            revision: 3,
            parentRunID: rootID,
            rootRunID: rootID,
            retryOfStepRunID: "swr_remote_retry_parent",
            source: { type: "tool", messageID: "msg_workflow_source_tool", id: "call_workflow_source" },
            timeCreated: 10,
            timeUpdated: 20,
            timeCompleted: 20,
          },
          steps: [
            {
              id: stepID,
              runId: runID,
              stepId: "build",
              agentId: "builder",
              status: "failed",
              attempt: 1,
              revision: 2,
              childSessionId: childID,
              outputDigest: `${label} historical step result`,
              timeCreated: 10,
              timeCompleted: 20,
            },
          ],
        }

        return {
          directory,
          project: project({ id: "proj_workflow_source", directory }),
          provider: provider(),
          sessions: [
            session({ id: parentID, directory, title: `${label} Workflow parent`, mode: "work", agent: "meta" }),
            session({
              id: childID,
              directory,
              title: `${label} Workflow worker`,
              parentID,
              controller: {
                kind: "child",
                metaAgentID: "mag_workflow_source",
                rootSessionID: parentID,
                executor: { agent: "builder", model: { providerID: "fixture", id: "fixture" }, source: "tool" },
                source: { kind: "workflow", runID, stepRunID: stepID, inputID },
              },
            }),
          ],
          pageMessages: (id) => ({ items: id === childID && !pendingInput ? [input] : [] }),
          message: (id, messageID) => (id === childID && messageID === inputID && !pendingInput ? input : undefined),
          inbox: pendingInput
            ? [
                {
                  id: inputID,
                  sessionID: childID,
                  type: "user",
                  payload: { text: input.text },
                  delivery: "steer",
                  time: input.time,
                },
              ]
            : [],
          workflowHistory: [
            historical,
            {
              run: {
                ...historical.run!,
                id: rootID,
                parentRunID: undefined,
                rootRunID: undefined,
                retryOfStepRunID: undefined,
              },
              steps: [
                {
                  ...historical.steps[0],
                  id: "swr_remote_retry_parent",
                  runId: rootID,
                  outputDigest: `${label} retry parent result`,
                },
              ],
            },
          ],
          meta: {
            [parentID]: {
              owner: {
                id: "mag_workflow_source",
                title: `${label} Meta owner`,
                agent: "meta",
                model: { providerID: "fixture", id: "fixture" },
                time: { created: 1, updated: 2 },
              },
              sessions: [
                { sessionID: parentID, role: "orchestrator" },
                { sessionID: childID, role: "worker" },
              ],
            },
          },
          onWorkflowRead(input) {
            reads.push({ server: label, ...input })

            return undefined
          },
        }
      }

      const local = config("Local")
      const remote = config("Remote")

      const servers = await mockServers(page, {
        [SERVER]: {
          ...local,
          sessions: [
            session({ id: viewID, directory, title: "Workflow source workspace", mode: "work", agent: "meta" }),
            ...local.sessions,
          ],
          workflows: { [viewID]: current },
          onWorkflowAction(action, input) {
            localActions.push(action)
            expect(input).toMatchObject({
              sessionID: viewID,
              runID: "wfr_local_view_current",
              body: { expectedRunRevision: 7 },
            })

            if (current.run) current.run = { ...current.run, status: "cancelled", revision: 8, timeCompleted: 30 }

            return current
          },
        },
        [REMOTE_SERVER]: {
          ...remote,
          onWorkflowAction(action) {
            remoteActions.push(action)

            return new InvalidRequestError({ message: "The remote source is read-only" })
          },
        },
      })

      await seed(page, {
        servers: [REMOTE_SERVER],
        tabs: [viewID],
        panes: { [viewID]: { review: true } },
        storage: {
          "omnixa.global.dat:layout": {
            sessionTabs: {
              [`local\u0000${base64Encode(directory)}/${viewID}`]: {
                all: ["session-management:collaborations"],
                active: "session-management:collaborations",
              },
            },
          },
          [sessionKey(directory, viewID, "extension.session-management.collaboration")]: { section: "assets" },
          [sessionKey(directory, viewID, "extension.session-management.meta")]: {
            keyword: "",
            target: { serverID: REMOTE_SERVER, sessionID: parentID },
          },
        },
      })
      const meta = page.getByRole("region", { name: "Advanced management", exact: true })

      const details = meta
        .locator('[data-slot="meta-recorded-details"]')
        .getByRole("button", { name: "Execution details", exact: true })

      const inventory = await holdRoute(
        page,
        (url) => url.origin === REMOTE_SERVER && url.pathname === "/api/session",
        {
          method: "GET",
        },
      )

      const identity = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).origin === REMOTE_SERVER &&
          new URL(response.url()).pathname.endsWith(`/session/${parentID}/identity`),
      )

      try {
        await page.goto(sessionHref(viewID))
        await expectSessionTitle(page, "Workflow source workspace")
        await expect(meta).toBeVisible()
        await details.click()
        await expect(details).toHaveAttribute("aria-expanded", "true")
        await expect(meta.getByRole("heading", { name: "Remote Meta owner", exact: true })).toBeVisible()
        const response = await identity
        expect(new URL(response.url()).searchParams.get("directory")).toBe(directory)
        expect(response.ok()).toBe(true)
      } finally {
        inventory.release()
      }

      const sourceAction = meta
        .getByRole("listitem", { name: `Session: ${childID}`, exact: true })
        .getByRole("button", { name: "Open Workflow source", exact: true })

      await expect(sourceAction).toBeEnabled()
      await sourceAction.click()
      const workflow = page.getByRole("region", { name: "Workflow run", exact: true })
      const selected = workflow.getByRole("region", { name: "Selected workflow source", exact: true })
      const sourceInput = workflow.getByRole("region", { name: "Source input", exact: true })
      const step = workflow.getByRole("listitem", { name: "Step build · attempt 1", exact: true })
      await expect(workflow.getByText("Remote historical workflow", { exact: true })).toBeVisible()

      for (const id of [parentID, runID, stepID, inputID])
        await expect(selected.getByText(id, { exact: true })).toBeVisible()
      await expect(step).toHaveAttribute("aria-current", "step")
      await expect(sourceInput.locator("pre")).toHaveText("Remote exact worker input中文\nOriginal second line.")
      await expect(workflow.getByRole("button", { name: "Cancel workflow", exact: true })).toHaveCount(0)
      expect(reads.filter((read) => read.runID)).toEqual([{ server: "Remote", sessionID: parentID, runID }])
      await page.screenshot({ path: testInfo.outputPath("workflow-remote-source.png") })

      await page.reload()
      await expectSessionTitle(page, "Workflow source workspace")
      await openSidePanel(page, "Workflow run")
      await expect(sourceInput.locator("pre")).toHaveText("Remote exact worker input中文\nOriginal second line.")
      const updated = remote.workflowHistory?.find((status) => status.run?.id === runID)

      if (!updated?.run || !updated.steps[0]) throw new Error("The remote workflow fixture is missing its source")
      await servers[REMOTE_SERVER].transport.waitForConnection()
      updated.steps[0].outputDigest = "Remote historical result after event"
      updated.run = { ...updated.run, revision: 4, timeUpdated: 21 }
      await servers[REMOTE_SERVER].transport.send({
        id: "evt_remote_workflow_source",
        type: "workflow.run.updated",
        created: 21,
        durable: { aggregateID: runID, seq: 1, version: 1 },
        location: { directory },
        data: { runID, sessionID: parentID, status: "failed", revision: 4, timeUpdated: 21 },
      })
      await expect(step.getByText("Remote historical result after event", { exact: true })).toBeVisible()
      const runDetails = workflow.getByRole("button", { name: "Recorded run details", exact: true })
      await runDetails.click()
      await expect(runDetails).toHaveAttribute("aria-expanded", "true")

      const isHistoricalRead = (url: URL) =>
        url.origin === REMOTE_SERVER &&
        url.pathname.endsWith(`/session/${parentID}/workflow`) &&
        url.searchParams.get("runID") === runID

      const held = await holdRoute(page, isHistoricalRead, { method: "GET" })

      const late = page.waitForResponse(
        (response) => response.request().method() === "GET" && isHistoricalRead(new URL(response.url())),
      )

      await workflow.getByRole("button", { name: "Reload workflow", exact: true }).click()
      await held.arrived

      try {
        await workflow.getByRole("button", { name: "Open retried step", exact: true }).click()
        await expect(selected.getByText(rootID, { exact: true })).toBeVisible()
        await expect(step).toHaveAttribute("aria-current", "step")
        await expect(step.getByText("Remote retry parent result", { exact: true })).toBeVisible()
      } finally {
        held.release()
      }

      await (await late).finished()
      await expect(step.getByText("Remote retry parent result", { exact: true })).toBeVisible()
      await expect(sourceInput).toHaveCount(0)
      await openSidePanel(page, "Task delegation")
      await expect(meta).toBeVisible()

      if ((await details.getAttribute("aria-expanded")) !== "true") await details.click()
      await expect(details).toHaveAttribute("aria-expanded", "true")
      await sourceAction.click()
      await expect(sourceInput.locator("pre")).toHaveText("Remote exact worker input中文\nOriginal second line.")
      await workflow
        .getByRole("button", { name: pendingInput ? "Open pending input" : "Open input message", exact: true })
        .click()
      await expect(page).toHaveURL(sessionHref(childID, REMOTE_SERVER))
      await expectSessionTitle(page, "Remote Workflow worker")
      await page.goBack()
      await expectSessionTitle(page, "Workflow source workspace")
      await openSidePanel(page, "Workflow run")
      await expect(workflow.getByText("Remote historical workflow", { exact: true })).toBeVisible()
      await workflow.getByRole("button", { name: "View session", exact: true }).click()
      await expect(
        page
          .getByRole("region", { name: "Session views", exact: true })
          .getByRole("heading", { name: "Remote Workflow worker", exact: true }),
      ).toBeVisible()
      await expect(page).toHaveURL(sessionHref(viewID))
      await openSidePanel(page, "Workflow run")
      await workflow.getByRole("button", { name: "Open worker session", exact: true }).click()
      await expect(page).toHaveURL(sessionHref(childID, REMOTE_SERVER))
      await expectSessionTitle(page, "Remote Workflow worker")
      await page.goBack()
      await expectSessionTitle(page, "Workflow source workspace")
      await openSidePanel(page, "Workflow run")
      await workflow.getByRole("button", { name: "Show current run", exact: true }).click()
      await expect(workflow.getByText("Local current workflow", { exact: true })).toBeVisible()

      const cancelling = page.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname.endsWith("/workflow/wfr_local_view_current/cancel"),
      )

      await workflow.getByRole("button", { name: "Cancel workflow", exact: true }).click()
      await expect(workflow.getByRole("status")).toContainText("Workflow cancellation acknowledged.")
      const cancellation = new URL((await cancelling).url())
      expect(cancellation.origin).toBe(SERVER)
      expect(cancellation.searchParams.get("directory")).toBe(directory)
      expect(localActions).toEqual(["cancelRun"])
      expect(remoteActions).toEqual([])
      expect(
        reads.filter((read) => read.runID).every((read) => read.server === "Remote" && read.sessionID === parentID),
      ).toBe(true)
    })
  }

  for (const restored of [
    { serverID: undefined, desktop: false },
    { serverID: "http://127.0.0.1:4098", desktop: false },
    { serverID: "http://127.0.0.1:4098", desktop: true },
  ]) {
    test(`MC09 Workflow restores ${restored.serverID ? "an unavailable server without reading the local source" : "a legacy source without a server ID"}${restored.desktop ? " with delayed desktop storage" : ""}`, async ({
      page,
    }) => {
      const directory = "/workflow/restored"
      const sessionID = "ses_workflow_restored"
      const runID = "wfr_workflow_restored"
      const reads: (string | undefined)[] = []
      await mockWorkspace(page, {
        name: "Restored Workflow source",
        directory,
        sessions: [
          {
            id: sessionID,
            title: "Restored Workflow source",
            mode: "work",
            agent: "meta",
            controller: { kind: "root", metaAgentID: "mag_workflow_restored", rootSessionID: sessionID },
          },
        ],
        seed: {
          panes: { [sessionID]: { review: true } },
          storage: {
            [sessionKey(directory, sessionID, "extension.session-management.workflow")]: {
              source: { serverID: restored.serverID, sessionID, runID },
            },
          },
        },
        workflowHistory: [
          {
            run: {
              id: runID,
              sessionID,
              snapshotDigest: "a".repeat(64),
              workflowName: "Saved local workflow",
              workflowRevision: "b".repeat(64),
              status: "failed",
              revision: 1,
              timeCreated: 1,
              timeUpdated: 2,
              timeCompleted: 2,
            },
            steps: [],
          },
        ],
        onWorkflowRead(input) {
          reads.push(input.runID)

          return undefined
        },
      })
      await page.goto(
        restored.desktop
          ? `/e2e/utils/settings-wsl.html?${new URLSearchParams({
              server: SERVER,
              mode: "stopped",
              storage: "async",
              hold: "extension.session-management.workflow",
              path: sessionHref(sessionID, "sidecar"),
            })}`
          : sessionHref(sessionID),
      )
      await expectSessionTitle(page, "Restored Workflow source")
      await openSidePanel(page, "Workflow run")
      const panel = page.locator("#session-side-panel-workflow-tabpanel")

      if (restored.desktop) {
        await expect(panel.getByRole("status")).toHaveText("Loading workflow…")
        expect(reads).toEqual([])
        await page.getByRole("button", { name: "Load held storage", exact: true }).click()
      }

      if (restored.serverID) {
        await expect(panel.getByRole("status")).toHaveText("The selected workflow run is unavailable.")
        await expect(panel.getByText("Saved local workflow", { exact: true })).toHaveCount(0)
        expect(reads).toEqual([])
        await panel.getByRole("button", { name: "Show current run", exact: true }).click()
        await expect(panel.getByRole("region", { name: "Workflow run", exact: true })).toHaveAttribute(
          "aria-busy",
          "false",
        )
        await expect(panel.getByText("The selected workflow run is unavailable.", { exact: true })).toHaveCount(0)

        return
      }

      await expect(panel.getByText("Saved local workflow", { exact: true })).toBeVisible()
      await expect(
        panel.getByRole("region", { name: "Selected workflow source", exact: true }).getByText(runID, { exact: true }),
      ).toBeVisible()
      expect(reads).toEqual([runID])
    })
  }

  for (const scenario of ["metrics", "step", "step-error"] as const) {
    test(`MC09 Context keeps the newest same-session ${scenario} response`, async ({ page }, testInfo) => {
      const sessionID = "ses_context_requests"
      const started = Promise.withResolvers<void>()
      const released = Promise.withResolvers<void>()
      const state = { armed: false, cacheReads: 0 }

      const cache = {
        [sessionID]: {
          sessionHitRate: 75,
          sessionCacheRead: 300,
          sessionCacheWrite: 40,
          sessionTotalInput: 100,
          confidence: "high",
          perStep: [
            { assistantMessageID: "msg_context_a", hitRate: 75, cacheRead: 300, cacheWrite: 40 },
            { assistantMessageID: "msg_context_b", hitRate: 75, cacheRead: 300, cacheWrite: 40 },
          ],
        },
      } satisfies Record<string, SessionInstanceCacheDiagnostics>

      const retained: SessionMessageInfo[] = ["a", "b"].map((id) => ({
        id: `msg_context_${id}`,
        type: "assistant",
        agent: "build",
        model: { providerID: "fixture", id: "fixture" },
        time: { created: 1000, completed: 2000 },
        content: [{ type: "text", text: id === "a" ? "Older recorded A" : "Latest recorded B" }],
      }))

      const priorAttempt: SessionAttemptInfo = {
        ordinal: 0,
        attemptID: "attempt_context_prior",
        agent: "build",
        selection: { type: "group", groupID: "context-balanced" },
        model: { providerID: "context-provider", id: "prior" },
        apiModelID: "prior",
        quote: { status: "unknown" },
        goalRefs: [],
        transition: "initial",
        started: 1000,
        observations: [],
        terminal: {
          status: "failed",
          ended: 1200,
          outputStarted: true,
          usage: { input: 200, output: 20, reasoning: 10, cache: { read: 100, write: 20 } },
        },
      }

      const currentAttempt: SessionAttemptInfo = {
        ...priorAttempt,
        ordinal: 1,
        attemptID: "attempt_context_current",
        model: { providerID: "context-provider", id: "current" },
        apiModelID: "current",
        transition: "continuation",
        started: 1300,
        terminal: undefined,
      }

      const currentUsage: NonNullable<SessionAttemptInfo["terminal"]> = {
        status: "completed",
        ended: 1800,
        outputStarted: true,
        usage: { input: 100, output: 30, reasoning: 10, cache: { read: 100, write: 10 } },
        window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
      }

      const latest: SessionMessageAssistant = {
        id: "msg_context_current",
        type: "assistant",
        agent: "build",
        model: priorAttempt.model,
        attempts: [priorAttempt, currentAttempt],
        time: { created: 1000 },
        tokens: { input: 300, output: 50, reasoning: 20, cache: { read: 200, write: 30 } },
        cost: 0.37,
        content: [{ type: "text", text: "Current physical request result" }],
      }

      const workspace = await openSession(page, {
        name: "Context requests",
        sessions: [
          {
            id: sessionID,
            title: "Context requests",
            cost: 0.37,
            tokens: { input: 1000, output: 250, reasoning: 50, cache: { read: 2000, write: 100 } },
            missingUsageAttempts: scenario === "metrics" ? 2 : undefined,
            unknownPriceAttempts: scenario === "metrics" ? 1 : undefined,
          },
        ],
        pageMessages: () => ({ items: scenario === "metrics" ? [latest] : [] }),
        provider: {
          all: [
            {
              id: "context-provider",
              name: "Context provider",
              models: {
                prior: { id: "prior", name: "Prior physical model", limit: { context: 2000, output: 500 } },
                current: { id: "current", name: "Current physical model", limit: { context: 1000, output: 500 } },
              },
            },
          ],
          connected: ["context-provider"],
          default: { providerID: "context-provider", modelID: "current" },
        },
        cacheDiagnostics: cache,
        message: (_sessionID, messageID) =>
          scenario === "step-error" && messageID === "msg_context_b"
            ? undefined
            : retained.find((message) => message.id === messageID),
        async onCacheRead() {
          if (scenario === "step" || !state.armed || ++state.cacheReads !== 1) return
          started.resolve()
          await released.promise

          if (scenario === "metrics") return new InvalidRequestError({ message: "Older metrics request failed" })
        },
        async onMessage(input) {
          if (scenario !== "step" || !state.armed || input.messageID !== "msg_context_a") return
          started.resolve()
          await released.promise
        },
      })

      await page.getByRole("button", { name: "View context usage", exact: true }).click()
      if (scenario !== "metrics") {
        await page.getByRole("tab", { name: "Session Stats", exact: true }).click()
        const totals = page.getByRole("region", { name: "Session totals", exact: true })
        await expect(totals.getByText("Requests Without Usage", { exact: true }).locator("..")).toHaveText(
          "Requests Without Usage—",
        )
        await expect(totals).toContainText("Historical records do not report request coverage.")
        await page.getByRole("tab", { name: "Context Composition", exact: true }).click()
      }
      const usage = page.getByRole("region", { name: "Recorded usage", exact: true })
      const recorded = usage.getByRole("button", { name: "Recorded usage", exact: true })
      await expect(recorded).toHaveAttribute("aria-expanded", "false")
      await expect(usage.getByRole("button", { name: /Open recorded step:/ })).toHaveCount(0)
      await recorded.click()
      await expect(recorded).toHaveAttribute("aria-expanded", "true")
      const refresh = usage.getByRole("button", { name: "Refresh usage", exact: true })
      const hitRate = usage.getByText("Session cache hit rate", { exact: true }).locator("..")
      await expect(hitRate).toContainText("75%")
      await expect(refresh).toBeEnabled()
      state.armed = true

      if (scenario === "step-error") {
        await usage.getByRole("button", { name: "Open recorded step: msg_context_a", exact: true }).click()
        await expect(usage).toContainText("Older recorded A")

        const refreshed = page.waitForResponse(
          (response) => new URL(response.url()).pathname === `/session/${sessionID}/cache-diagnostics`,
        )

        await refresh.click()
        await started.promise

        const missing = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === `/api/session/${sessionID}/message/msg_context_b` &&
            response.status() === 404,
        )

        await usage.getByRole("button", { name: "Open recorded step: msg_context_b", exact: true }).click()
        await (await missing).finished()
        await expect(usage.getByRole("alert")).toContainText("Message not found")
        cache[sessionID] = { ...cache[sessionID]!, sessionHitRate: 90 }
        released.resolve()
        await (await refreshed).finished()
        await expect(hitRate).toContainText("90%")
        await expect(refresh).toBeEnabled()
        await expect(usage.getByRole("alert")).toContainText("Message not found")
        await expect(usage).toContainText("Older recorded A")

        return
      }

      if (scenario === "metrics") {
        const context = page.locator('[data-slot="session-usage-content"]')
        const compositionTab = context.getByRole("tab", { name: "Context Composition", exact: true })
        const statsTab = context.getByRole("tab", { name: "Session Stats", exact: true })
        const latestUsage = context.getByRole("region", { name: "Latest model request", exact: true })
        const sessionUsage = context.getByRole("region", { name: "Session totals", exact: true })
        const stat = (label: string) => latestUsage.getByText(label, { exact: true }).locator("..")
        const total = (label: string) => sessionUsage.getByText(label, { exact: true }).locator("..")

        await statsTab.click()
        await expect(total("Total Tokens")).toHaveText("Total Tokens3,400")
        await expect(total("Input Tokens")).toHaveText("Input Tokens1,000")
        await expect(total("Output Tokens")).toHaveText("Output Tokens250")
        await expect(total("Reasoning Tokens")).toHaveText("Reasoning Tokens50")
        await expect(total("Cache Read Tokens")).toHaveText("Cache Read Tokens2,000")
        await expect(total("Cache Write Tokens")).toHaveText("Cache Write Tokens100")
        await expect(total("Requests Without Usage")).toHaveText("Requests Without Usage2")
        await expect(sessionUsage).toContainText("Some requests have no recorded token usage.")
        await expect(sessionUsage).toContainText("Some requests have no recorded price.")
        await expect(total("Total Cost")).toHaveText("Total Cost$0.37")
        await compositionTab.click()

        const rawMessages = context.getByRole("region", { name: "Raw messages", exact: true })
        const rawToggle = rawMessages.getByRole("button", { name: "Raw messages", exact: true })
        const rawID = context.getByText(`• ${latest.id}`, { exact: true })
        await expect(rawID).toHaveCount(0)
        await expect(rawToggle).toHaveAttribute("aria-expanded", "false")
        await expect(rawMessages.getByRole("button", { name: "Export session", exact: true })).toBeEnabled()
        await rawToggle.click()
        await expect(rawToggle).toHaveAttribute("aria-expanded", "true")
        await expect(rawID).toBeVisible()
        await rawToggle.click()
        await expect(rawToggle).toHaveAttribute("aria-expanded", "false")
        await expect(rawID).toHaveCount(0)
        await expect(rawMessages.getByRole("button", { name: "Export session", exact: true })).toBeEnabled()

        await expect(stat("Provider")).toHaveText("ProviderContext provider")
        await expect(stat("Model")).toHaveText("ModelCurrent physical model")
        await expect(stat("Context Limit")).toHaveText("Context Limit1,000")
        await expect(stat("Total Tokens")).toHaveText("Total Tokens—")
        await expect(stat("Usage")).toHaveText("Usage—")
        await expect(page.getByText("Current physical request result", { exact: true })).toHaveCount(1)

        await workspace.push([
          {
            id: "evt_context_attempt_usage",
            type: SessionEvent.Attempt.Ended.type,
            created: 1800,
            durable: { aggregateID: sessionID, seq: 1, version: 1 },
            location: { directory: workspace.directory },
            data: { sessionID, assistantMessageID: latest.id, ordinal: currentAttempt.ordinal, terminal: currentUsage },
          },
        ])
        await expect(stat("Total Tokens")).toHaveText("Total Tokens250")
        await expect(stat("Usage")).toHaveText("Usage25%")
        await expect(stat("Input Tokens")).toHaveText("Input Tokens100")
        await expect(stat("Output Tokens")).toHaveText("Output Tokens30")
        await expect(stat("Reasoning Tokens")).toHaveText("Reasoning Tokens10")
        await expect(stat("Cache Read Tokens")).toHaveText("Cache Read Tokens100")
        await expect(stat("Cache Write Tokens")).toHaveText("Cache Write Tokens10")
        await expect(stat("Remaining Context")).toHaveText("Remaining Context750")
        await statsTab.click()
        await expect(total("Total Tokens")).toHaveText("Total Tokens3,400")
        await expect(total("Total Cost")).toHaveText("Total Cost$0.37")
        await workspace.push([
          {
            id: "evt_context_session_usage",
            type: SessionEvent.UsageUpdated.type,
            created: 1900,
            location: { directory: workspace.directory },
            data: {
              sessionID,
              tokens: { input: 1500, output: 400, reasoning: 80, cache: { read: 2600, write: 120 } },
              cost: 1.25,
              missingUsageAttempts: 0,
              unknownPriceAttempts: 0,
            },
          },
        ])
        await expect(total("Total Tokens")).toHaveText("Total Tokens4,700")
        await expect(total("Total Cost")).toHaveText("Total Cost$1.25")
        await expect(total("Requests Without Usage")).toHaveText("Requests Without Usage0")
        await expect(sessionUsage).not.toContainText("Some requests have no recorded token usage.")
        await expect(sessionUsage).not.toContainText("Some requests have no recorded price.")
        await compositionTab.click()
        await expect(stat("Total Tokens")).toHaveText("Total Tokens250")
        await expect(page.getByText("Current physical request result", { exact: true })).toHaveCount(1)

        const ended = (seq: number) =>
          ({
            id: `evt_context_${seq}`,
            type: SessionEvent.Step.Ended.type,
            created: 3000 + seq,
            durable: { aggregateID: sessionID, seq, version: 1 },
            location: { directory: workspace.directory },
            data: {
              sessionID,
              assistantMessageID: latest.id,
              finish: "stop",
              cost: 0,
              tokens: latest.tokens!,
            },
          }) satisfies Parameters<typeof workspace.push>[0][number]

        const firstMeta = page.waitForResponse(
          (response) => new URL(response.url()).pathname === `/session/${sessionID}/meta`,
        )

        await workspace.push([ended(2)])
        await started.promise
        await (await firstMeta).finished()
        cache[sessionID] = { ...cache[sessionID]!, sessionHitRate: 90 }

        const nextMeta = page.waitForRequest(
          (request) => new URL(request.url()).pathname === `/session/${sessionID}/meta`,
        )

        await workspace.push([ended(3)])
        await nextMeta

        const rejected = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === `/session/${sessionID}/cache-diagnostics` && response.status() === 400,
        )

        released.resolve()
        await (await rejected).finished()
        await expect(hitRate).toContainText("90%")
        await expect(refresh).toBeEnabled()
        await expect(usage.getByRole("alert")).toHaveCount(0)
        await expect(stat("Total Tokens")).toHaveText("Total Tokens250")
        await expect(stat("Model")).toHaveText("ModelCurrent physical model")
        await statsTab.click()
        await expect(total("Total Cost")).toHaveText("Total Cost$1.25")
        await compositionTab.click()
        await expect(page.getByText("Current physical request result", { exact: true })).toHaveCount(1)

        await page.screenshot({ path: testInfo.outputPath("session-token-usage-desktop.png") })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.getByRole("tab", { name: "Session", exact: true }).click()
        const viewUsage = page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true })
        await expect(viewUsage).toBeVisible()
        await viewUsage.click()
        await expect(latestUsage).toBeVisible()
        await statsTab.click()
        await expect(sessionUsage).toBeVisible()
        await expect(total("Total Tokens")).toHaveText("Total Tokens4,700")
        await compositionTab.click()
        await expect
          .poll(() =>
            latestUsage.evaluate((element) => {
              const bounds = element.getBoundingClientRect()

              return element.scrollWidth <= element.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth
            }),
          )
          .toBe(true)
        await page.screenshot({ path: testInfo.outputPath("session-token-usage-mobile.png") })

        return
      }

      await usage.getByRole("button", { name: "Open recorded step: msg_context_a", exact: true }).click()
      await started.promise
      await usage.getByRole("button", { name: "Open recorded step: msg_context_b", exact: true }).click()
      await expect(usage).toContainText("Latest recorded B")

      const older = page.waitForResponse(
        (response) => new URL(response.url()).pathname === `/api/session/${sessionID}/message/msg_context_a`,
      )

      released.resolve()
      await (await older).finished()
      await expect(usage).toContainText("Latest recorded B")
      await expect(usage).not.toContainText("Older recorded A")
    })
  }

  test("MC09 Work Workflow run and retry submit Meta requests before recorded execution changes", async ({
    page,
  }, testInfo) => {
    const sessionID = "ses_workflow_requests"

    const asset: WorkflowAssetInfo = {
      kind: "workflow",
      name: "Published release 中文",
      description: "Release using the published worker",
      relativePath: "releases/published.yaml",
      revision: "a".repeat(64),
      content: "Published workflow content",
      version: "1",
      triggers: [],
      steps: [
        { id: "build", name: "Build release", agent: "release-worker", input: { prompt: "Published step input" } },
      ],
    }

    const status: WorkflowAssetWorkflowStatusResponse = { steps: [] }
    const requests: { sessionID: string; body: unknown }[] = []
    const direct: string[] = []

    const workspace = await openSession(page, {
      name: "Workflow requests",
      sessions: [
        {
          id: sessionID,
          title: "Workflow requests",
          mode: "work",
          agent: "meta",
          controller: { kind: "root", metaAgentID: "mag_requests", rootSessionID: sessionID },
        },
      ],
      workflows: { [sessionID]: status },
      workflowAssets: [asset],
      agentAssets: [
        {
          kind: "agent",
          name: "release-worker",
          description: "Published release worker",
          relativePath: "workers/release.md",
          revision: "b".repeat(64),
          config: "mode: subagent\n",
          source: "Published release worker\n",
          handoffs: [],
        },
      ],
      onPrompt(input) {
        requests.push(input)
      },
      onWorkflowAction(action) {
        direct.push(action)

        return new InvalidRequestError({ message: "Work execution belongs to Meta Task" })
      },
      strictDirectory: true,
    })

    await openSidePanel(page, "Workflow run")
    const workflow = page.getByRole("region", { name: "Workflow run", exact: true })
    const selection = workflow.getByRole("group", { name: "Workflow definition", exact: true }).getByRole("button")
    await expect(selection).toBeEnabled()
    await selection.click()
    await page.getByRole("option", { name: asset.name, exact: true }).click()
    const run = workflow.getByRole("button", { name: "Run workflow", exact: true })
    await expect(run).toBeEnabled()

    const admitted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/session/${sessionID}/prompt`,
    )

    await run.press("Enter")
    expect((await admitted).ok()).toBe(true)
    await expect(workflow.getByRole("status")).toHaveText("Workflow run request submitted to Meta.")
    await expect(workflow.getByText("No recorded workflow run for this session.", { exact: true })).toBeVisible()
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      sessionID,
      body: {
        id: expect.stringMatching(/^msg_/),
        text: `Run the published workflow ${asset.name} now.`,
        workWorkflow: {
          kind: "run",
          workflow: { kind: "workflow", relativePath: asset.relativePath, revision: asset.revision },
          description: `Run ${asset.name}`,
        },
      },
    })
    status.run = {
      id: "wfr_request_original",
      sessionID,
      snapshotDigest: "c".repeat(64),
      workflowName: asset.name,
      workflowRevision: asset.revision,
      status: "failed",
      revision: 5,
      source: { type: "tool", messageID: "msg_actual_task", id: "call_actual_task" },
      parentTaskID: "tsk_actual_task",
      timeCreated: 1000,
      timeUpdated: 2000,
      timeCompleted: 2000,
    }
    status.steps = [
      {
        id: "swr_request_original",
        runId: status.run.id,
        stepId: "build",
        agentId: "release-worker",
        status: "failed",
        attempt: 1,
        revision: 4,
        timeCreated: 1000,
        timeCompleted: 2000,
        outputDigest: "Owner retained failed result",
      },
    ]
    await workspace.push([
      {
        ...Schema.encodeSync(WorkflowEvent.Updated)(
          Schema.decodeUnknownSync(WorkflowEvent.Updated)({
            id: "evt_workflow_request",
            type: WorkflowEvent.Updated.type,
            created: 2000,
            durable: { aggregateID: status.run.id, seq: 1, version: 1 },
            location: { directory: workspace.directory },
            data: {
              runID: status.run.id,
              sessionID,
              status: status.run.status,
              revision: status.run.revision,
              timeUpdated: 2000,
            },
          }),
        ),
        durable: { aggregateID: status.run.id, seq: 1, version: 1 },
      },
    ])
    // Work keeps run identifiers inside the technical details until the user opens them.
    const openRunDetails = async () => {
      const details = workflow.getByRole("button", { name: "Recorded run details", exact: true })
      await expect(details).toBeVisible()
      if ((await details.getAttribute("aria-expanded")) !== "true") await details.click()
      await expect(details).toHaveAttribute("aria-expanded", "true")
    }
    await openRunDetails()
    await expect(workflow.getByText("call_actual_task", { exact: true })).toBeVisible()
    const step = workflow.getByRole("listitem", { name: "Step build · attempt 1", exact: true })
    const retry = step.getByRole("button", { name: "Retry step", exact: true })
    await expect(retry).toBeEnabled()

    const retryAdmitted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/session/${sessionID}/prompt`,
    )

    await retry.click()
    expect((await retryAdmitted).ok()).toBe(true)
    await expect(workflow.getByRole("status")).toHaveText("Workflow retry request submitted to Meta.")
    await expect(workflow.getByText("call_actual_task", { exact: true })).toBeVisible()
    expect(requests).toHaveLength(2)

    const [firstRequest, secondRequest] = requests
    const second = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(secondRequest?.body)

    expect(second.id).not.toBe(Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(firstRequest?.body).id)
    expect(secondRequest?.sessionID).toBe(sessionID)
    expect(requests[1]?.body).toMatchObject({
      text: `Retry the recorded build step of ${asset.name} now.`,
      workWorkflow: {
        kind: "retry",
        runID: status.run.id,
        stepRunID: "swr_request_original",
        expectedRunRevision: 5,
        expectedStepRevision: 4,
        description: "Retry build",
      },
    })
    expect(direct).toEqual([])
    await page.screenshot({ path: testInfo.outputPath("work-workflow-admission.png") })
    status.run = {
      ...status.run,
      id: "wfr_request_retry",
      source: { type: "tool", messageID: "msg_retry_task", id: "call_retry_task" },
      parentTaskID: "tsk_retry_task",
      parentRunID: "wfr_request_original",
      retryOfStepRunID: "swr_request_original",
      revision: 1,
      status: "completed",
    }
    status.steps = []
    await workflow.getByRole("button", { name: "Reload workflow", exact: true }).click()
    await openRunDetails()
    await expect(workflow.getByText("call_retry_task", { exact: true })).toBeVisible()
    await page.reload()
    await openSidePanel(page, "Workflow run")
    await openRunDetails()
    await expect(workflow.getByText("call_retry_task", { exact: true })).toBeVisible()
    expect(requests).toHaveLength(2)
  })

  test("WK15 bound Work runs the adopted workflow after a newer publication", async ({ page }) => {
    const sessionID = "ses_adopted_workflow"
    const adopted = {
      name: "Release review",
      relativePath: "review/Release review.yaml",
      revision: "a".repeat(64),
      steps: [{ id: "draft", name: "Adopted first step", agent: "release-worker" }],
    }
    const requests: unknown[] = []
    await openSession(page, {
      name: "Adopted workflow",
      sessions: [
        {
          id: sessionID,
          title: "Adopted workflow",
          mode: "work",
          agent: "meta",
          controller: { kind: "root", metaAgentID: "mag_adopted", rootSessionID: sessionID },
          workContract: {
            source: "workflow",
            contractVersion: 1,
            workflowID: adopted.name,
            revision: adopted.revision,
          },
        },
      ],
      workflows: { [sessionID]: { steps: [], adoptedWorkflow: adopted } },
      workflowAssets: [
        {
          ...adopted,
          kind: "workflow",
          description: "Published replacement",
          revision: "b".repeat(64),
          content: "Version 2",
          version: "2",
          triggers: [],
          steps: [{ id: "draft", name: "New published step", agent: "new-worker", input: {} }],
        },
      ],
      onPrompt(input) {
        requests.push(input)
      },
      strictDirectory: true,
    })

    await openSidePanel(page, "Workflow run")
    const panel = page.getByRole("region", { name: "Workflow run", exact: true })
    await panel.getByRole("button", { name: `Adopted definition: ${adopted.name}`, exact: true }).click()
    await expect(panel.getByText("Adopted first step", { exact: true })).toBeVisible()
    await expect(panel.getByRole("group", { name: "Workflow definition", exact: true })).toHaveCount(0)

    const admitted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/session/${sessionID}/prompt`,
    )
    await panel.getByRole("button", { name: "Run workflow", exact: true }).click()
    expect((await admitted).ok()).toBe(true)
    await expect(panel.getByRole("status")).toHaveText("Workflow run request submitted to Meta.")
    expect(requests).toMatchObject([
      {
        sessionID,
        body: {
          workWorkflow: {
            kind: "run",
            workflow: { kind: "workflow", relativePath: adopted.relativePath, revision: adopted.revision },
          },
        },
      },
    ])
  })

  for (const retained of [true, false]) {
    test(`MC09 Custom Workflow ${retained ? "runs and retries from its saved composition despite an ACK read failure" : "keeps retained-events refusal separate from history and cancellation"}`, async ({
      page,
    }, testInfo) => {
      const sessionID = "ses_custom_workflow"

      const snapshot = Schema.decodeUnknownSync(Composition.Snapshot)({
        version: 2,
        digest: "d".repeat(64),
        sessionID,
        createdAt: 1,
        data: {
          agents: [
            {
              id: "worker",
              name: "worker",
              description: "Saved worker",
              relativePath: "worker.md",
              revision: "a".repeat(64),
            },
          ],
          workflow: {
            name: "Saved Custom workflow",
            description: "Saved release steps",
            relativePath: "saved.yaml",
            revision: "b".repeat(64),
            steps: [{ id: "build", name: "Build the saved release", agent: "worker" }],
          },
          instructions: [],
          prompts: [],
          skills: [],
          tools: { fingerprints: [], catalogDigest: "c".repeat(64), catalog: [] },
        },
      })

      const status: WorkflowAssetWorkflowStatusResponse = { steps: [] }
      const state = { unreadable: false }
      const calls: { action: string; sessionID: string; runID?: string; stepRunID?: string; body: unknown }[] = []

      const history: NonNullable<WorkflowAssetWorkflowStatusResponse["run"]> = {
        id: "wfr_custom_saved",
        sessionID,
        snapshotDigest: snapshot.digest,
        workflowName: "Saved Custom workflow",
        workflowRevision: "b".repeat(64),
        status: "failed",
        revision: 5,
        timeCreated: 1000,
        timeUpdated: 2000,
        timeCompleted: 2000,
      }

      const failed = {
        id: "swr_custom_saved",
        runId: history.id,
        stepId: "build",
        agentId: "worker",
        status: "failed" as const,
        attempt: 1,
        revision: 3,
        timeCreated: 1000,
        timeCompleted: 2000,
        outputDigest: "Saved failed step",
      }

      await openSession(page, {
        name: "Custom Workflow",
        sessions: [{ id: sessionID, title: "Custom Workflow", mode: "custom" }],
        compositions: { [sessionID]: snapshot },
        workflows: { [sessionID]: status },
        onWorkflowRead: () =>
          state.unreadable
            ? new InvalidRequestError({ message: "Workflow refresh temporarily unavailable" })
            : undefined,
        onWorkflowAction(action, input) {
          calls.push({ action, ...input })

          if (action !== "cancelRun" && !retained)
            return new InvalidRequestError({
              message: "Retained events are disabled",
              kind: "workflow_requires_retained_events",
            })

          if (action === "run") {
            status.run = history
            status.steps = [failed]
            state.unreadable = true

            return status
          }

          if (action === "retryStep") {
            status.run = {
              ...history,
              id: "wfr_custom_retry",
              status: "running",
              revision: 1,
              parentRunID: history.id,
              retryOfStepRunID: failed.id,
            }
            status.steps = []

            return status
          }

          if (status.run) status.run = { ...status.run, status: "cancelled", revision: status.run.revision + 1 }

          return status
        },
        strictDirectory: true,
      })
      await openSidePanel(page, "Workflow run")
      const workflow = page.getByRole("region", { name: "Workflow run", exact: true })
      const run = workflow.getByRole("button", { name: "Run workflow", exact: true })
      await expect(run).toBeEnabled()
      await run.click()

      if (retained) {
        await expect(workflow.getByRole("status")).toHaveText("Workflow run accepted.")
        await expect(workflow.getByRole("alert")).toContainText("Workflow refresh temporarily unavailable")
        await expect(workflow.getByText(history.id, { exact: true })).toBeVisible()
        state.unreadable = false
      }

      if (!retained) {
        await expect(workflow.getByRole("alert")).toContainText("Workflow execution requires retained events.")
        await expect(workflow.getByText("No recorded workflow run for this session.", { exact: true })).toBeVisible()
        status.run = history
        status.steps = [failed]
      }

      await workflow.getByRole("button", { name: "Reload workflow", exact: true }).click()
      const step = workflow.getByRole("listitem", { name: "Step build · attempt 1", exact: true })
      await step.getByText("Recorded step details", { exact: true }).click()
      await expect(step.getByText("Saved failed step", { exact: true })).toBeVisible()
      await step.getByRole("button", { name: "Retry step", exact: true }).click()

      if (retained) await expect(workflow.getByRole("status")).toHaveText("Step retry accepted as a new workflow run.")

      if (!retained) {
        await expect(workflow.getByRole("alert")).toContainText("Workflow execution requires retained events.")
        status.run = { ...history, status: "running", revision: 6 }
        await workflow.getByRole("button", { name: "Reload workflow", exact: true }).click()
      }

      await workflow.getByRole("button", { name: "Cancel workflow", exact: true }).click()
      await expect(workflow.getByRole("status")).toHaveText("Workflow cancellation acknowledged.")

      const start = Schema.decodeUnknownSync(
        Schema.Struct({ requestID: Schema.String, expectedSnapshotDigest: Schema.String }),
      )(calls[0]?.body)

      expect(start.expectedSnapshotDigest).toBe(snapshot.digest)
      expect(calls[1]).toMatchObject({
        action: "retryStep",
        sessionID,
        runID: history.id,
        stepRunID: failed.id,
        body: { expectedRunRevision: 5, expectedStepRevision: 3 },
      })
      expect(calls[2]).toMatchObject({ action: "cancelRun", body: { expectedRunRevision: retained ? 1 : 6 } })
      await page.screenshot({ path: testInfo.outputPath(`custom-workflow-${retained ? "running" : "events-off"}.png`) })
      await page.reload()
      await openSidePanel(page, "Workflow run")
      await expect(workflow.getByText("Saved Custom workflow", { exact: true }).locator("..")).toContainText(
        "Cancelled",
      )
      expect(calls).toHaveLength(3)
    })
  }
})

// A cold start can stall before the first title. The retry has a fresh browser context.
const traced = test.extend({ trace: "retain-on-failure-and-retries" })

traced("project sessions follow message activity and remain stable while viewed", async ({ page }) => {
  const latest = {
    id: "ses_sidebar_message_latest",
    title: "Latest message session",
    mode: "coding",
    time: { created: 1000, updated: 2000, message: 2000 },
  }

  const older = {
    id: "ses_sidebar_message_older",
    title: "Older message renamed session",
    mode: "coding",
    time: { created: 1000, updated: 9000, message: 1500 },
  }

  const copied = {
    id: "ses_sidebar_copied_history",
    title: "New fork with older messages",
    mode: "coding",
    time: { created: 6000, updated: 6000, message: 1250 },
  }

  const empty = {
    id: "ses_sidebar_empty_session",
    title: "Empty session",
    mode: "coding",
    time: { created: 1750, updated: 1750 },
  }

  const legacy = {
    id: "ses_sidebar_legacy_copied_history",
    title: "Legacy fork with older messages",
    mode: "coding",
    time: { created: 7000, updated: 7000 },
  }

  const workspace = await mockWorkspace(page, {
    name: "Message order",
    seed: { tabs: [latest.id] },
    sessions: [legacy, copied, older, empty, latest],
    pageMessages: (id) => ({
      items:
        id === legacy.id
          ? [{ id: "msg_sidebar_legacy_copy", type: "user", text: "Copied earlier prompt", time: { created: 1100 } }]
          : [],
    }),
  })

  await page.goto(sessionHref(latest.id))
  await expectSessionTitle(page, latest.title)

  const toggle = page.getByRole("button", { name: "Projects", exact: true })
  await expect(toggle).toBeEnabled()
  await toggle.click()
  const projects = page.locator("#shell-project-sidebar")
  const titles = projects.locator('[data-component="home-session-title"]')
  await expect(titles).toHaveText([latest.title, empty.title, older.title, copied.title, legacy.title])
  await projects.getByRole("button", { name: older.title, exact: true }).click()
  await expectSessionTitle(page, older.title)
  await expect(titles).toHaveText([latest.title, empty.title, older.title, copied.title, legacy.title])
  await projects.getByRole("button", { name: latest.title, exact: true }).click()
  await expectSessionTitle(page, latest.title)
  await expect(titles).toHaveText([latest.title, empty.title, older.title, copied.title, legacy.title])
  await workspace.push([
    {
      id: "evt_sidebar_new_message",
      type: "session.step.started",
      created: 10000,
      durable: { aggregateID: older.id, seq: 1, version: 1 },
      data: {
        sessionID: older.id,
        assistantMessageID: "msg_sidebar_new_message",
        agent: "build",
        model: { providerID: "omnixa", id: "test" },
        started: 10000,
      },
    },
  ])
  await expect(titles).toHaveText([older.title, latest.title, empty.title, copied.title, legacy.title])
})

test("Context panel enforces hidden zero-requests, dual-view 9-row accordion, child tool summary, and 80% one-click V2 compact", async ({
  page,
}, testInfo) => {
  const sessionID = "ses_context_dual_view"
  const childID = "ses_context_child_worker"
  const panelExclusiveRequests: string[] = []
  const compactRequests: string[] = []

  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith("/cache-diagnostics") || pathname.endsWith("/meta") || pathname.endsWith("/tool-summary")) {
      panelExclusiveRequests.push(pathname)
    }
    if (pathname.endsWith("/compact") || pathname.endsWith("/summarize")) {
      compactRequests.push(pathname)
    }
  })

  const userMessage: SessionMessageInfo = {
    id: "msg_dual_user",
    type: "user",
    text: "Audit the context panel breakdown",
    time: { created: 100 },
  }

  const provenHighAssistant: SessionMessageAssistant = {
    id: "msg_dual_asst",
    type: "assistant",
    agent: "build",
    model: { providerID: "context-provider", id: "window-1000" },
    attempts: [
      {
        ordinal: 0,
        attemptID: "att_dual_80",
        agent: "build",
        selection: { type: "group", groupID: "context-balanced" },
        model: { providerID: "context-provider", id: "window-1000" },
        apiModelID: "window-1000",
        quote: { status: "unknown" },
        goalRefs: [],
        transition: "initial",
        started: 1100,
        observations: [],
        terminal: {
          status: "completed",
          ended: 1600,
          outputStarted: true,
          usage: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
          window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
        },
      },
    ],
    time: { created: 1100, completed: 1600 },
    tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
    cost: 0.42,
    content: [{ type: "text", text: "Breakdown ready" }],
  }

  const workspace = await mockWorkspace(page, {
    name: "Dual View Session",
    seed: { tabs: [sessionID] },
    sessions: [
      {
        id: sessionID,
        title: "Dual View Session",
        cost: 0.42,
        tokens: { input: 390, output: 130, reasoning: 0, cache: { read: 1050, write: 100 } },
        missingUsageAttempts: 0,
        unknownPriceAttempts: 0,
      },
      {
        id: childID,
        parentID: sessionID,
        title: "Worker Subagent",
        agent: "explore",
        cost: 0.05,
        tokens: { input: 120, output: 30, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      { id: "ses_cold_grandchild", parentID: childID, title: "Unlisted grandchild" },
    ],
    pageMessages: () => ({ items: [userMessage, provenHighAssistant] }),
    provider: {
      all: [
        {
          id: "context-provider",
          name: "Context Provider",
          models: {
            "window-1000": { id: "window-1000", name: "Window 1000", limit: { context: 1000, output: 500 } },
          },
        },
      ],
      connected: ["context-provider"],
      default: { providerID: "context-provider", modelID: "window-1000" },
    },
    cacheDiagnostics: {
      [sessionID]: {
        sessionHitRate: 72.92,
        sessionCacheRead: 1050,
        sessionCacheWrite: 100,
        sessionTotalInput: 390,
        confidence: "high",
        perStep: [],
        breakdown: {
          assistantMessageID: "msg_dual_asst",
          attemptID: "att_dual_80",
          ordinal: 0,
          status: "completed",
          model: { providerID: "context-provider", id: "window-1000" },
          apiModelID: "window-1000",
          deploymentObserved: true,
          window: {
            scope: "single-iteration",
            inputMeasured: true,
            outputMeasured: true,
            inputTokens: 700,
            outputTokens: 100,
            totalTokens: 800,
          },
          billed: {
            input: 200,
            output: 100,
            reasoning: 0,
            cacheRead: 450,
            cacheWrite: 50,
            totalInput: 700,
            total: 800,
            reuseRate: 64.29,
          },
          calibration: "calibrated",
          categories: [
            {
              category: "messages",
              estimatedTokens: 600,
              calibratedTokens: 300,
              share: 37.5,
              itemCount: 3,
              truncated: true,
              items: [
                { label: "user: Audit the context panel", estimatedTokens: 300 },
                { label: "assistant: Checking context", estimatedTokens: 180 },
              ],
            },
            {
              category: "system",
              estimatedTokens: 240,
              calibratedTokens: 120,
              share: 15,
              itemCount: 1,
              items: [{ label: "System prompt", estimatedTokens: 240 }],
            },
            {
              category: "builtinTools",
              estimatedTokens: 160,
              calibratedTokens: 80,
              share: 10,
              itemCount: 2,
              items: [
                { label: "read", estimatedTokens: 80 },
                { label: "edit", estimatedTokens: 80 },
              ],
            },
            {
              category: "skills",
              estimatedTokens: 100,
              calibratedTokens: 50,
              share: 6.25,
              itemCount: 1,
              items: [{ label: "skill-audit", estimatedTokens: 100 }],
            },
            {
              category: "rules",
              estimatedTokens: 80,
              calibratedTokens: 40,
              share: 5,
              itemCount: 1,
              items: [{ label: "AGENTS.md", estimatedTokens: 80 }],
            },
            {
              category: "subagents",
              estimatedTokens: 80,
              calibratedTokens: 40,
              share: 5,
              itemCount: 1,
              items: [{ label: "Worker subtask summary", estimatedTokens: 80 }],
            },
            {
              category: "plugins",
              estimatedTokens: 60,
              calibratedTokens: 30,
              share: 3.75,
              itemCount: 1,
              items: [{ label: "plugin-a", estimatedTokens: 60 }],
            },
            {
              category: "mcpTools",
              estimatedTokens: 40,
              calibratedTokens: 20,
              share: 2.5,
              itemCount: 1,
              items: [{ label: "docs_search", estimatedTokens: 40 }],
            },
            { category: "other", estimatedTokens: 40, calibratedTokens: 20, share: 2.5, itemCount: 0 },
          ],
          rawEstimatedTotal: 1400,
        },
        telemetry: {
          source: "messages",
          counts: {
            userInputs: 1,
            logicalSteps: 3,
            logicalStepCoverage: "complete",
            physicalAttempts: 3,
            completedAttempts: 3,
            failedAttempts: 0,
            cancelledAttempts: 0,
            interruptedAttempts: 0,
            runningAttempts: 0,
            toolCalls: 2,
            completedToolCalls: 2,
            failedToolCalls: 0,
            historicalMessages: 0,
          },
          cache: {
            normalizedInput: 1540,
            cacheRead: 1050,
            cacheWrite: 100,
            freshInput: 490,
            reuseRate: 68.18,
            newRate: 31.82,
            validSampleCount: 3,
            totalSampleCount: 3,
          },
          tokens: {
            input: 390,
            output: 130,
            reasoning: 0,
            cacheRead: 1050,
            cacheWrite: 100,
            total: 1670,
            thinkingShare: 0,
            costUSD: 0.42,
            unknownPriceAttempts: 0,
            missingUsageAttempts: 0,
          },
          speed: {
            latestTtftMs: 200,
            ttftSampleCount: 1,
            avgTps: 40,
            peakTps: 40,
            latestTps: 40,
            tpsSampleCount: 1,
            modelElapsedMs: 500,
            modelElapsedSampleCount: 1,
            toolDurationMs: 120,
            toolDurationSampleCount: 1,
          },
          recentAttempts: [
            {
              assistantMessageID: "msg_dual_first",
              attemptID: "att_dual_first",
              ordinal: 0,
              status: "completed",
              transition: "initial",
              model: provenHighAssistant.model,
              apiModelID: "window-1000",
              started: 200,
              ended: 500,
              inputTokens: 330,
              cacheRead: 200,
              cacheWrite: 10,
              outputTokens: 10,
              reuseRate: 60.61,
            },
            {
              assistantMessageID: "msg_dual_second",
              attemptID: "att_dual_second",
              ordinal: 0,
              status: "completed",
              transition: "initial",
              model: provenHighAssistant.model,
              apiModelID: "window-1000",
              started: 600,
              ended: 1000,
              inputTokens: 510,
              cacheRead: 400,
              cacheWrite: 40,
              outputTokens: 20,
              reuseRate: 78.43,
            },
            {
              assistantMessageID: "msg_dual_asst",
              attemptID: "att_dual_80",
              ordinal: 0,
              status: "completed",
              transition: "initial",
              model: { providerID: "context-provider", id: "window-1000" },
              apiModelID: "window-1000",
              transport: "http",
              started: 1100,
              ended: 1600,
              ttftMs: 200,
              providerElapsedMs: 500,
              tps: 40,
              inputTokens: 700,
              cacheRead: 450,
              cacheWrite: 50,
              outputTokens: 100,
              reuseRate: 64.29,
              windowScope: "single-iteration",
            },
          ],
          activity: {
            totalCalls: 2,
            completedCalls: 2,
            failedCalls: 0,
            runningCalls: 0,
            totalDurationMs: 120,
            files: [{ path: "src/app.ts", operations: ["read"], status: "completed", count: 1 }],
            commands: [{ label: "bun", status: "completed", count: 1 }],
            tools: [{ tool: "read", count: 1, completed: 1, failed: 0, running: 0 }],
          },
        },
      },
    },
    meta: {
      [sessionID]: {
        sessions: [
          {
            sessionID: childID,
            role: "worker",
            title: "Worker Subagent",
            agent: "explore",
            recordedTokensTotal: 150,
            cost: 0.05,
            latestWindow: {
              scope: "single-iteration",
              inputMeasured: true,
              outputMeasured: true,
              inputTokens: 120,
              outputTokens: 30,
              totalTokens: 150,
            },
          },
        ],
      },
    },
    toolSummary: {
      [childID]: [
        {
          agent: "explore",
          engine: "subagent",
          totalDuration: 85,
          totalCalls: 1,
          tools: [{ tool: "read", file: "src/worker.ts", count: 1, duration: 85, status: "completed", kind: "read" }],
        },
      ],
    },
  })

  const direct = workspace.sessions
    .filter((entry) => entry.id === childID)
    .map((entry) => currentSession(entry, workspace.directory))
  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const cursors: string[] = []
  const queriedParents: string[] = []
  let holdNext = false
  await page.route(
    (url) => url.pathname === "/api/session" && url.searchParams.has("parentID"),
    async (route) => {
      const request = route.request()
      if (request.method() !== "GET") return route.fallback()
      const query = new URL(request.url()).searchParams
      const parent = query.get("parentID")
      if (parent === "null" || !parent) return route.fallback()
      queriedParents.push(parent)
      if (parent !== sessionID) return route.fallback()
      const cursor = query.get("cursor")
      if (cursor) {
        cursors.push(cursor)
        return route.fulfill({ json: { data: [], cursor: {} } })
      }
      if (!holdNext) return route.fulfill({ json: { data: direct, cursor: { next: "visible-next" } } })
      holdNext = false
      held.resolve()
      await release.promise
      return route.fulfill({ json: { data: direct, cursor: { next: "obsolete-next" } } })
    },
  )
  await page.goto(sessionHref(sessionID))
  await expectSessionTitle(page, "Dual View Session")

  // Hidden Context panel makes ZERO panel-exclusive requests and zero compact requests.
  await expect(page.getByText("Breakdown ready", { exact: true })).toBeVisible()
  expect(panelExclusiveRequests).toEqual([])
  expect(compactRequests).toEqual([])

  // Open Context panel: default view is Context Composition.
  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await expect(context.getByRole("tab", { name: "Context Composition", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(context).toContainText("800 / 1,000 (80%)")

  // 8 expandable rows + non-expandable Other & Remaining; single-open accordion.
  const messagesTrigger = context.locator('[data-category="messages"] [data-slot="context-row-trigger"]')
  const subagentsTrigger = context.locator('[data-category="subagents"] [data-slot="context-row-trigger"]')
  await expect(context.locator('[data-slot="context-row-trigger"]')).toHaveCount(8)
  await expect(context.locator('[data-category="other"] [data-slot="context-row-trigger"]')).toHaveCount(0)
  await expect(context.locator('[data-category="remaining"] [data-slot="context-row-trigger"]')).toHaveCount(0)
  await expect(context.locator('[data-category="remaining"]')).toContainText("20%")

  const tree = context.getByRole("region", { name: "Context used", exact: true })
  const map = tree.getByRole("group", { name: "Context composition breakdown", exact: true })
  const messagesTile = map.getByRole("button", { name: "Messages · Tokens 300 · 42.9% of context used", exact: true })
  const back = tree.getByRole("button", { name: "All context", exact: true })
  const sessionGroup = context.getByRole("button", { name: /^Session\s*340$/ })
  await expect(sessionGroup).toHaveAttribute("aria-expanded", "true")
  await expect(context.getByRole("button", { name: /^Setup & rules\s*360$/ })).toHaveAttribute("aria-expanded", "true")
  await expect(map.getByRole("button")).toHaveCount(8)
  await expect(map.getByRole("img", { name: /^Other \/ unattributed/ })).toBeVisible()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: testInfo.outputPath("context-treemap-desktop.png"), animations: "disabled" })

  await test.step("Drill down with the keyboard and preserve the unlisted share of the estimate", async () => {
    await messagesTile.focus()
    await expect(context.locator('[data-category="messages"]')).toHaveAttribute("data-highlighted", "true")
    await messagesTile.press("Enter")
    await expect(back).toBeFocused()
    await expect(messagesTrigger).toHaveAttribute("aria-expanded", "true")
    await expect(tree).toContainText("Showing top items (2 of 3).")
    const omitted = map.locator('[data-slot="context-tile"]').filter({
      has: page.getByRole("img", {
        name: "Other items · Estimated tokens 120 · 20% of category estimate",
        exact: true,
      }),
    })
    await expect(omitted).toBeVisible()
    await expect
      .poll(async () => {
        const [tile, bounds] = await Promise.all([omitted.boundingBox(), map.boundingBox()])
        if (!tile || !bounds) return 0
        return (tile.width * tile.height) / (bounds.width * bounds.height)
      })
      .toBeCloseTo(0.2, 2)
    await page.keyboard.press("Escape")
    await expect(messagesTile).toBeFocused()
    await expect(messagesTrigger).toHaveAttribute("aria-expanded", "false")
  })

  await test.step("Keep the treemap, collapsed group, selected row and hovered item in sync", async () => {
    await sessionGroup.click()
    await expect(messagesTrigger).toBeHidden()
    await messagesTile.click()
    await expect(sessionGroup).toHaveAttribute("aria-expanded", "true")
    await expect(messagesTrigger).toHaveAttribute("aria-expanded", "true")
    await map.getByRole("img", { name: /^user: Audit the context panel · Estimated tokens 300 · 50%/ }).hover()
    await expect(context.locator('[data-slot="context-item"][data-highlighted="true"]')).toContainText(
      "user: Audit the context panel",
    )
    await context.locator('[data-slot="context-item"]').filter({ hasText: "assistant: Checking context" }).hover()
    await expect(
      map.locator('[data-slot="context-tile"][data-highlighted="true"]').getByRole("img"),
    ).toHaveAccessibleName("assistant: Checking context · Estimated tokens 180 · 30% of category estimate")
    await sessionGroup.click()
    await expect(messagesTrigger).toBeHidden()
    await expect(messagesTile).toBeVisible()
    await sessionGroup.click()
    await messagesTrigger.press("Space")
    await expect(back).toBeVisible()
    await back.click()
    await expect(messagesTile).toBeFocused()
    await expect(messagesTrigger).toHaveAttribute("aria-expanded", "false")
  })

  await test.step("Switch metrics without refetching or using the session average for the latest attempt", async () => {
    const timeline = context.getByRole("region", { name: "Context over time", exact: true })
    const controls = timeline.getByRole("group", { name: "Context metric", exact: true })
    await expect(controls.getByRole("button", { name: "Added", exact: true })).toHaveAttribute("aria-pressed", "true")
    await expect(timeline.getByRole("img", { name: "Added over time", exact: true })).toBeVisible()
    await timeline.getByLabel("Recent attempt values", { exact: true }).press("Enter")
    await expect(timeline.getByRole("listitem")).toHaveText([
      "Sample 1 · Baseline 330",
      "Sample 2 · 180",
      "Sample 3 · 190",
    ])
    await expect(timeline.getByText("Peak +190", { exact: true })).toBeVisible()
    await controls.getByRole("button", { name: "Total", exact: true }).click()
    await expect(timeline.getByRole("img", { name: "Input tokens over time", exact: true })).toBeVisible()
    await expect(timeline.getByText("Latest 700", { exact: true })).toBeVisible()
    await controls.getByRole("button", { name: "Cache", exact: true }).click()
    await expect(timeline.getByRole("img", { name: "Cache reuse rate", exact: true })).toBeVisible()
    await expect(timeline.getByText("Latest 64.29%", { exact: true })).toBeVisible()
    expect(panelExclusiveRequests.filter((path) => path.endsWith("/cache-diagnostics"))).toHaveLength(1)
    expect(panelExclusiveRequests.filter((path) => path.endsWith("/meta"))).toHaveLength(1)
  })

  await messagesTrigger.click()
  await expect(messagesTrigger).toHaveAttribute("aria-expanded", "true")
  await expect(context).toContainText("src/app.ts")
  await expect(context).toContainText("bun")

  // Opening Subagents closes Messages (single-open) and exposes child tool summary on demand.
  holdNext = true
  await subagentsTrigger.click()
  await held.promise
  // A page already dispatched can finish after switching to Stats, but it cannot trigger a continuation.
  const pendingPage = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      url.pathname === "/api/session" &&
      url.searchParams.get("parentID") === sessionID &&
      !url.searchParams.has("cursor")
    )
  })
  try {
    await context.getByRole("tab", { name: "Session Stats", exact: true }).click()
  } finally {
    release.resolve()
  }
  await (await pendingPage).finished()
  const finishedDrain = page.waitForResponse(
    (response) => new URL(response.url()).searchParams.get("cursor") === "visible-next",
  )
  await context.getByRole("tab", { name: "Context Composition", exact: true }).click()
  await (await finishedDrain).finished()
  expect(cursors).not.toContain("obsolete-next")
  expect(new Set(queriedParents)).toEqual(new Set([sessionID]))
  await expect(messagesTrigger).toHaveAttribute("aria-expanded", "false")
  await expect(subagentsTrigger).toHaveAttribute("aria-expanded", "true")
  await expect(context).toContainText("Worker Subagent")
  await expect(context.getByText("Discovered", { exact: true })).toBeVisible()
  await expect(context.getByText("Unlisted grandchild", { exact: true })).toHaveCount(0)
  expect(panelExclusiveRequests.some((p) => p.endsWith("/tool-summary"))).toBe(false)

  await context.getByRole("button", { name: "Inspect tool summary", exact: true }).click()
  await expect(context).toContainText("src/worker.ts")
  expect(panelExclusiveRequests.filter((p) => p.endsWith("/tool-summary"))).toHaveLength(1)

  // Displaying/expanding never triggered compaction; explicit click dispatches V2 /compact only.
  expect(compactRequests).toEqual([])
  const compactButton = context.getByRole("button", { name: "Compact context", exact: true })
  await expect(compactButton).toBeEnabled()
  await compactButton.click()
  await expect.poll(() => compactRequests.length).toBe(1)
  expect(compactRequests[0]).toMatch(/\/api\/session\/ses_context_dual_view\/compact$/)
  expect(compactRequests.some((p) => p.endsWith("/summarize"))).toBe(false)

  await page.screenshot({ path: testInfo.outputPath("context-composition-desktop.png"), animations: "disabled" })

  // Switch to Session Stats view and verify normalized cache reuse, speed, and dual SVG charts + numeric table.
  await context.getByRole("tab", { name: "Session Stats", exact: true }).click()
  await expect(context).toContainText("68.18%")
  await expect(context).toContainText("200 ms")
  await expect(context).toContainText("40 tok/s")
  await expect(context.getByRole("img", { name: "Cache reuse (%)", exact: true })).toBeVisible()
  await expect(context.getByRole("img", { name: "Output throughput (tok/s)", exact: true })).toBeVisible()
  await expect(context.getByRole("table", { name: "Recent attempt values", exact: true })).toBeVisible()

  await page.screenshot({ path: testInfo.outputPath("context-stats-desktop.png"), animations: "disabled" })
})

test("uses the actual attempt account for context capacity while the session default uses another account", async ({
  page,
}) => {
  const sessionID = "ses_context_account_scope"
  const accountA = { type: "credential" as const, id: "cred_context_a" }
  const accountB = { type: "credential" as const, id: "cred_context_b" }
  const model = { providerID: "context-provider", id: "shared" }
  const scoped: string[] = []
  const source = { revision: "context-b-v1" }
  const catalog = (limit: number, sourceRevision = "context-a-v1") => ({
    all: [
      {
        id: model.providerID,
        name: "Context Provider",
        models: {
          shared: { id: model.id, name: "Shared model", sourceRevision, limit: { context: limit, output: 500 } },
        },
      },
    ],
    connected: [model.providerID],
    default: { providerID: model.providerID, modelID: model.id },
  })
  const workspace = await openSession(page, {
    name: "Context account scope",
    sessions: [{ id: sessionID, title: "Context account scope", model: { ...model, connection: accountA } }],
    provider: catalog(1000),
    modelCatalog: (scope) => {
      scoped.push(JSON.stringify(scope))
      return scope.connection.type === "credential" && scope.connection.id === accountB.id
        ? catalog(10000, source.revision)
        : catalog(1000)
    },
    pageMessages: () => ({
      items: [
        {
          id: "msg_context_account_b",
          type: "assistant",
          agent: "build",
          model,
          content: [{ type: "text", text: "Account B completed this request" }],
          time: { created: 1000, completed: 1500 },
          attempts: [
            {
              ordinal: 0,
              attemptID: "attempt_context_account_b",
              agent: "build",
              selection: { ...model, connection: accountB },
              model,
              connection: accountB,
              sourceRevision: "context-b-v1",
              apiModelID: model.id,
              quote: { status: "unknown" },
              goalRefs: [],
              transition: "initial",
              started: 1000,
              observations: [],
              terminal: {
                status: "completed",
                ended: 1500,
                outputStarted: true,
                usage: { input: 700, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
                window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
              },
            },
          ],
        },
      ],
    }),
  })
  await expect(page.getByText("Account B completed this request", { exact: true })).toBeVisible()
  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await expect(context).toContainText("800 / 10,000 (8%)")
  await expect(context).not.toContainText("800 / 1,000 (80%)")
  await expect(context.getByRole("button", { name: "Compact context", exact: true })).toHaveCount(0)
  expect(scoped).toContain(JSON.stringify({ providerID: model.providerID, connection: accountB }))

  source.revision = "context-b-v2"
  const refreshed = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.pathname === "/api/model" && url.searchParams.get("scope[connection][id]") === accountB.id
  })
  await workspace.push([
    {
      id: "evt_context_source_changed",
      type: "model.updated",
      created: 2000,
      location: { directory: workspace.directory },
      data: {},
    },
  ])
  expect((await (await refreshed).json()).data[0].sourceRevision).toBe("context-b-v2")
  await expect(context).not.toContainText("800 / 10,000 (8%)")
  await expect(context).not.toContainText("800 / 1,000 (80%)")
  await expect(context).toContainText("Context Limit—")
  await expect(context).toContainText("Usage—")
  await expect(context.getByRole("button", { name: "Compact context", exact: true })).toHaveCount(0)

  const history = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/session/${sessionID}/message`,
  )
  await page.reload()
  const recorded: { data: SessionMessageInfo[] } = await (await history).json()
  expect(recorded.data.find((message) => message.id === "msg_context_account_b")).toMatchObject({
    attempts: [{ connection: accountB, sourceRevision: "context-b-v1" }],
  })
  await expect(page.getByText("Account B completed this request", { exact: true })).toBeVisible()
})

async function expectContextIndicator(page: Page, percent: number | undefined) {
  const tab = page.getByRole("tab", { name: "Context", exact: true })
  const ring = tab.locator('[data-appearance="indicator"] [data-slot="progress-circle-progress"]')
  const usage = page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true })
  await expect(tab).toBeVisible()
  if (percent === undefined) {
    await expect(usage).toContainText("Context —")
    await expect(ring).toHaveCount(0)
    return
  }

  await expect(usage).toContainText(`Context ${percent}%`)
  await expect(ring).toBeVisible()
  // The tab has no text percentage. Measure the arc actually displayed after the transition.
  await expect
    .poll(() =>
      ring.evaluate((node) => {
        const style = getComputedStyle(node)
        const remaining = Number.parseFloat(style.strokeDashoffset) / Number.parseFloat(style.strokeDasharray)
        return Math.round(100 * (1 - remaining))
      }),
    )
    .toBe(percent)
}

test("revokes 80% compact button when a newer unmeasured attempt starts after an 80% request", async ({ page }) => {
  const sessionID = "ses_stale_window_guard"
  const compactRequests: string[] = []
  const stream = await installSseTransport(page, { server: SERVER })

  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith("/compact") || pathname.endsWith("/summarize")) compactRequests.push(pathname)
  })

  const messageA: SessionMessageAssistant = {
    id: "msg_req_a",
    type: "assistant",
    agent: "build",
    model: { providerID: "context-provider", id: "window-1000" },
    attempts: [
      {
        ordinal: 0,
        attemptID: "att_req_a",
        agent: "build",
        selection: { type: "group", groupID: "context-balanced" },
        model: { providerID: "context-provider", id: "window-1000" },
        apiModelID: "window-1000",
        quote: { status: "unknown" },
        goalRefs: [],
        transition: "initial",
        started: 1000,
        observations: [],
        terminal: {
          status: "completed",
          ended: 1500,
          outputStarted: true,
          usage: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
          window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
        },
      },
    ],
    time: { created: 1000, completed: 1500 },
    tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
    cost: 0.42,
    content: [{ type: "text", text: "Request A finished at 80%" }],
  }

  await openSession(page, {
    name: "Stale Window Guard",
    sessions: [
      {
        id: sessionID,
        title: "Stale Window Guard",
        cost: 0.42,
        tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
      },
    ],
    pageMessages: () => ({
      items: [
        { id: "msg_u1", type: "user", text: "Start request A", time: { created: 900 } },
        messageA,
        { id: "msg_u2", type: "user", text: "Start request B", time: { created: 1900 } },
      ],
    }),
    provider: {
      all: [
        {
          id: "context-provider",
          name: "Context Provider",
          models: {
            "window-1000": { id: "window-1000", name: "Window 1000", limit: { context: 1000, output: 500 } },
          },
        },
      ],
      connected: ["context-provider"],
      default: { providerID: "context-provider", modelID: "window-1000" },
    },
    cacheDiagnostics: {
      [sessionID]: {
        sessionHitRate: 64.29,
        sessionCacheRead: 450,
        sessionCacheWrite: 50,
        sessionTotalInput: 200,
        confidence: "high",
        perStep: [],
        breakdown: {
          assistantMessageID: "msg_req_a",
          attemptID: "att_req_a",
          ordinal: 0,
          status: "completed",
          model: { providerID: "context-provider", id: "window-1000" },
          apiModelID: "window-1000",
          deploymentObserved: true,
          window: {
            scope: "single-iteration",
            inputMeasured: true,
            outputMeasured: true,
            inputTokens: 700,
            outputTokens: 100,
            totalTokens: 800,
          },
          calibration: "calibrated",
          categories: [{ category: "messages", estimatedTokens: 700, calibratedTokens: 700, share: 100, itemCount: 1 }],
          rawEstimatedTotal: 700,
        },
      },
    },
  })

  await stream.waitForConnection()
  await expect(page.getByText("Request A finished at 80%", { exact: true })).toBeVisible()
  const usage = page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true })
  await usage.click()
  const context = page.locator('[data-slot="session-usage-content"]')
  const compact = context.getByRole("button", { name: "Compact context", exact: true })
  await expect(context.getByRole("tab", { name: "Context Composition", exact: true })).toBeVisible()
  await expect(context).toContainText("800 / 1,000 (80%)")
  await expect(context).toContainText("Calibrated to provider input")
  await expect(compact).toBeEnabled()
  await expectContextIndicator(page, 80)

  // The indicators can retain A's measurement while B is running. Compaction requires B's own measurement.
  await stream.send({
    id: "evt_req_b_started",
    type: SessionEvent.Attempt.Started.type,
    created: 2000,
    durable: { aggregateID: sessionID, seq: 2, version: 1 },
    data: {
      sessionID,
      assistantMessageID: "msg_req_b",
      ordinal: 0,
      attemptID: "att_req_b",
      agent: "build",
      selection: { type: "group", groupID: "context-balanced" },
      model: messageA.model,
      apiModelID: "window-1000",
      quote: { status: "unknown" },
      goalRefs: [],
      transition: "initial",
      started: 2000,
    },
  })
  await expect(compact).toHaveCount(0)
  await expect(context).not.toContainText("800 / 1,000 (80%)")
  await expect(usage).toHaveAccessibleDescription(/Updating/)
  await expectContextIndicator(page, 80)

  await stream.send({
    id: "evt_req_b_ended",
    type: SessionEvent.Attempt.Ended.type,
    created: 2300,
    durable: { aggregateID: sessionID, seq: 3, version: 1 },
    data: {
      sessionID,
      assistantMessageID: "msg_req_b",
      ordinal: 0,
      terminal: {
        status: "completed",
        ended: 2300,
        outputStarted: true,
        usage: { input: 100, output: 30, reasoning: 10, cache: { read: 100, write: 10 } },
        window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
      },
    },
  })
  await expect(context).toContainText("250 / 1,000 (25%)")
  await expect(compact).toHaveCount(0)
  await expectContextIndicator(page, 25)
  await expect(usage).not.toHaveAccessibleDescription(/Updating/)
  expect(compactRequests).toEqual([])
})

test("keeps Session details in mobile location popover after switching from timeline to Context view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const sessionID = "ses_mobile_env_context"
  await openSession(page, {
    name: "Mobile Env Context",
    sessions: [{ id: sessionID, title: "Mobile Env Context" }],
    pageMessages: () => ({
      items: [{ id: "msg_mob_u1", type: "user", text: "Inspect mobile footer", time: { created: 1000 } }],
    }),
  })

  const footer = page.getByRole("contentinfo")
  const locationButton = footer.getByRole("button", { name: "Main session location", exact: true })
  await expect(locationButton).toBeVisible()

  // On Timeline view, location popover shows Session details.
  await locationButton.click()
  await expect(page.getByRole("region", { name: "Session details", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Session details", exact: true })).toHaveCount(0)

  // Switch to Context view on mobile: location popover must STILL show Session details.
  await footer.getByRole("button", { name: "View context usage", exact: true }).click()
  await expect(page.locator('[data-slot="session-usage-content"]')).toBeVisible()
  await locationButton.click()
  await expect(page.getByRole("region", { name: "Session details", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Session details", exact: true })).toHaveCount(0)
  await expect(locationButton).toBeFocused()
})

test("revokes 80% compact button immediately when revert removes the latest assistant while diagnostics refresh is in flight", async ({
  page,
}) => {
  const sessionID = "ses_revert_revokes_compact"
  const compactRequests: string[] = []
  let cacheReads = 0
  const holdRefresh = Promise.withResolvers<void>()
  const stream = await installSseTransport(page, { server: SERVER })

  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith("/compact") || pathname.endsWith("/summarize")) compactRequests.push(pathname)
  })

  const messageA: SessionMessageAssistant = {
    id: "msg_rev_a",
    type: "assistant",
    agent: "build",
    model: { providerID: "context-provider", id: "window-1000" },
    attempts: [
      {
        ordinal: 0,
        attemptID: "att_rev_a",
        agent: "build",
        selection: { type: "group", groupID: "context-balanced" },
        model: { providerID: "context-provider", id: "window-1000" },
        apiModelID: "window-1000",
        quote: { status: "unknown" },
        goalRefs: [],
        transition: "initial",
        started: 1000,
        observations: [],
        terminal: {
          status: "completed",
          ended: 1500,
          outputStarted: true,
          usage: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
          window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
        },
      },
    ],
    time: { created: 1000, completed: 1500 },
    tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
    cost: 0.42,
    content: [{ type: "text", text: "Reversible 80% answer" }],
  }

  let reverted = false
  await openSession(page, {
    name: "Revert Window Guard",
    sessions: [
      {
        id: sessionID,
        title: "Revert Window Guard",
        cost: 0.42,
        tokens: { input: 200, output: 100, reasoning: 0, cache: { read: 450, write: 50 } },
      },
    ],
    pageMessages: () => ({
      items: reverted
        ? [{ id: "msg_rev_u0", type: "user", text: "Earlier prompt kept after revert", time: { created: 500 } }]
        : [
            { id: "msg_rev_u0", type: "user", text: "Earlier prompt kept after revert", time: { created: 500 } },
            { id: "msg_rev_u1", type: "user", text: "Prompt triggering A", time: { created: 900 } },
            messageA,
          ],
    }),
    provider: {
      all: [
        {
          id: "context-provider",
          name: "Context Provider",
          models: {
            "window-1000": { id: "window-1000", name: "Window 1000", limit: { context: 1000, output: 500 } },
          },
        },
      ],
      connected: ["context-provider"],
      default: { providerID: "context-provider", modelID: "window-1000" },
    },
    cacheDiagnostics: {
      [sessionID]: {
        sessionHitRate: 64.29,
        sessionCacheRead: 450,
        sessionCacheWrite: 50,
        sessionTotalInput: 200,
        confidence: "high",
        perStep: [],
        breakdown: {
          assistantMessageID: "msg_rev_a",
          attemptID: "att_rev_a",
          ordinal: 0,
          status: "completed",
          model: { providerID: "context-provider", id: "window-1000" },
          apiModelID: "window-1000",
          deploymentObserved: true,
          window: {
            scope: "single-iteration",
            inputMeasured: true,
            outputMeasured: true,
            inputTokens: 700,
            outputTokens: 100,
            totalTokens: 800,
          },
          calibration: "calibrated",
          categories: [{ category: "messages", estimatedTokens: 700, calibratedTokens: 700, share: 100, itemCount: 1 }],
          rawEstimatedTotal: 700,
        },
      },
    },
    async onCacheRead() {
      cacheReads += 1
      if (cacheReads >= 2) await holdRefresh.promise
    },
  })

  await stream.waitForConnection()
  await expect(page.getByText("Reversible 80% answer", { exact: true })).toBeVisible()
  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await expect(context).toContainText("800 / 1,000 (80%)")
  await expect(context.getByRole("button", { name: "Compact context", exact: true })).toBeEnabled()
  await expectContextIndicator(page, 80)

  // Commit revert deleting msg_rev_u1 and msg_rev_a while the diagnostics refresh stays in flight.
  reverted = true
  await stream.send({
    id: "evt_revert_commit_1",
    created: 2000,
    durable: { aggregateID: sessionID, seq: 2, version: 1 },
    type: "session.revert.committed",
    data: { sessionID, to: "msg_rev_u1" },
  })

  await expect(context.getByRole("button", { name: "Compact context", exact: true })).toHaveCount(0)
  await expect(context).not.toContainText("800 / 1,000 (80%)")
  await expectContextIndicator(page, undefined)
  expect(compactRequests).toEqual([])
  holdRefresh.resolve()
})

test("leaf child session footer does not count an active sibling as an active subagent", async ({ page }) => {
  const rootID = "ses_leaf_root"
  const leafID = "ses_leaf_self"
  const siblingID = "ses_leaf_sibling"

  await openSession(page, {
    name: "Leaf Sibling Scope",
    sessionID: rootID,
    seed: { tabs: [rootID] },
    sessions: [
      { id: rootID, title: "Parent Root" },
      { id: leafID, parentID: rootID, title: "Leaf Worker" },
      { id: siblingID, parentID: rootID, title: "Active Sibling" },
    ],
    sessionStatus: { [siblingID]: { type: "running" } },
    cacheDiagnostics: {
      [leafID]: {
        sessionHitRate: 0,
        sessionCacheRead: 0,
        sessionCacheWrite: 0,
        sessionTotalInput: 100,
        confidence: "high",
        perStep: [],
        breakdown: {
          assistantMessageID: "msg_leaf_a1",
          attemptID: "att_leaf_a1",
          ordinal: 0,
          status: "completed",
          model: { providerID: "fixture", id: "fixture" },
          apiModelID: "fixture",
          deploymentObserved: true,
          window: {
            scope: "single-iteration",
            inputMeasured: true,
            outputMeasured: true,
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
          },
          calibration: "calibrated",
          categories: [
            { category: "messages", estimatedTokens: 100, calibratedTokens: 100, share: 100, itemCount: 1 },
            { category: "subagents", estimatedTokens: 0, calibratedTokens: 0, share: 0, itemCount: 0 },
          ],
          rawEstimatedTotal: 100,
        },
      },
    },
    pageMessages: (id) => ({
      items:
        id === leafID
          ? [
              { id: "msg_leaf_u1", type: "user", text: "Leaf task", time: { created: 1000 } },
              {
                id: "msg_leaf_a1",
                type: "assistant",
                agent: "explore",
                model: { providerID: "fixture", id: "fixture" },
                attempts: [
                  {
                    ordinal: 0,
                    attemptID: "att_leaf_a1",
                    agent: "explore",
                    selection: { type: "group", groupID: "default" },
                    model: { providerID: "fixture", id: "fixture" },
                    apiModelID: "fixture",
                    quote: { status: "unknown" },
                    goalRefs: [],
                    transition: "initial",
                    started: 1001,
                    observations: [],
                    terminal: {
                      status: "completed",
                      ended: 1002,
                      outputStarted: true,
                      usage: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
                      window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
                    },
                  },
                ],
                time: { created: 1001, completed: 1002 },
                tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
                cost: 0,
                content: [{ type: "text", text: "Leaf answer" }],
              },
            ]
          : [{ id: "msg_root_u1", type: "user", text: "Root task", time: { created: 900 } }],
    }),
  })

  const footer = page.getByRole("contentinfo")
  // Positive control: the running sibling IS counted when viewing the shared root session.
  await expect(footer.getByRole("button", { name: /1 known active subagent/i })).toBeVisible()

  // Navigate to the leaf child session (no editable composer); active sibling must NOT be counted as its subagent.
  await page.goto(sessionHref(leafID))
  await expectSessionTitle(page, "Leaf Worker")
  await expect(page.getByText("Leaf task", { exact: true })).toBeVisible()
  await expect(footer.getByRole("button", { name: /active subagent/i })).toHaveCount(0)
  await footer.getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await context.locator('[data-category="subagents"] [data-slot="context-row-trigger"]').click()
  await expect(context).toContainText("No child sessions recorded.")
})

test("forked session ignores copied historical parent receipts for window occupancy and 80% compact", async ({
  page,
}) => {
  const forkID = "ses_fork_none"
  const compactRequests: unknown[] = []

  await openSession(page, {
    name: "Fork Historical Guard",
    sessionID: forkID,
    sessions: [
      {
        id: forkID,
        title: "Forked Session",
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    ],
    onCompact: (input) => {
      compactRequests.push(input)
    },
    provider: {
      all: [
        {
          id: "context-provider",
          name: "Context Provider",
          models: {
            "window-5000": { id: "window-5000", name: "Window 5000", limit: { context: 5000, output: 1000 } },
          },
        },
      ],
      connected: ["context-provider"],
      default: { providerID: "context-provider", modelID: "window-5000" },
    },
    pageMessages: () => ({
      items: [
        {
          id: "msg_fork_u1",
          type: "user",
          origin: { kind: "historical" },
          text: "Inherited parent prompt",
          time: { created: 900 },
        },
        {
          id: "msg_fork_a1",
          type: "assistant",
          origin: { kind: "historical" },
          agent: "build",
          model: { providerID: "context-provider", id: "window-5000" },
          attempts: [
            {
              ordinal: 0,
              attemptID: "att_parent_copied",
              agent: "build",
              selection: { type: "group", groupID: "default" },
              model: { providerID: "context-provider", id: "window-5000" },
              apiModelID: "window-5000",
              quote: { status: "unknown" },
              goalRefs: [],
              transition: "initial",
              started: 1000,
              observations: [],
              terminal: {
                status: "completed",
                ended: 1500,
                outputStarted: true,
                usage: { input: 4000, output: 97, reasoning: 0, cache: { read: 0, write: 0 } },
                window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
              },
            },
          ],
          time: { created: 1000, completed: 1500 },
          tokens: { input: 4000, output: 97, reasoning: 0, cache: { read: 0, write: 0 } },
          cost: 0.1,
          content: [{ type: "text", text: "Copied historical parent reply" }],
        },
      ],
    }),
    cacheDiagnostics: {
      [forkID]: {
        sessionHitRate: 0,
        sessionCacheRead: 0,
        sessionCacheWrite: 0,
        sessionTotalInput: 0,
        confidence: "unavailable",
        perStep: [],
      },
    },
  })

  // Historical reply stays visible in the timeline for inspection.
  await expect(page.getByText("Copied historical parent reply", { exact: true })).toBeVisible()
  // Context must NOT present the parent's 4,097 / 5,000 (82%) window or expose Compact context.
  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await expect(context).toContainText("Latest context window unavailable")
  await expect(context).not.toContainText("4,097")
  await expect(context.getByRole("button", { name: "Compact context", exact: true })).toHaveCount(0)
  expect(compactRequests).toEqual([])
})

test("Context panel distinguishes calibrated-partial HTTP body attribution from complete calibrated attribution", async ({
  page,
}) => {
  const cleanID = "ses_cal_clean"
  const partialID = "ses_cal_partial"
  const replacedID = "ses_cal_replaced"
  const grownID = "ses_cal_grown"

  const makeAssistant = (sessionID: string): SessionMessageAssistant => ({
    id: `msg_${sessionID}_a`,
    type: "assistant",
    agent: "build",
    model: { providerID: "context-provider", id: "window-8000" },
    attempts: [
      {
        ordinal: 0,
        attemptID: `att_${sessionID}`,
        agent: "build",
        selection: { type: "group", groupID: "default" },
        model: { providerID: "context-provider", id: "window-8000" },
        apiModelID: "window-8000",
        quote: { status: "unknown" },
        goalRefs: [],
        transition: "initial",
        started: 1000,
        observations:
          sessionID === cleanID
            ? []
            : [
                {
                  observedAt: 1100,
                  transport: "http",
                  delivery: "unknown",
                  event: { id: `evt_${sessionID}`, seq: 1 },
                  requestBodyModified: true,
                  ...(sessionID === partialID ? { requestBodyPreservesInput: true as const } : {}),
                },
              ],
        terminal: {
          status: "completed",
          ended: 1500,
          outputStarted: true,
          usage: { input: 4096, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
          window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
        },
      },
    ],
    time: { created: 1000, completed: 1500 },
    tokens: { input: 4096, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0,
    content: [{ type: "text", text: "Calibrated answer" }],
  })

  const diagnostics = (
    assistantMessageID: string,
    attemptID: string,
    attribution: Pick<
      NonNullable<SessionInstanceCacheDiagnostics["breakdown"]>,
      "calibration" | "categories" | "rawEstimatedTotal"
    >,
  ): SessionInstanceCacheDiagnostics => ({
    sessionHitRate: 0,
    sessionCacheRead: 0,
    sessionCacheWrite: 0,
    sessionTotalInput: 4096,
    confidence: "high",
    perStep: [],
    breakdown: {
      assistantMessageID,
      attemptID,
      ordinal: 0,
      status: "completed",
      model: { providerID: "context-provider", id: "window-8000" },
      apiModelID: "window-8000",
      deploymentObserved: true,
      window: {
        scope: "single-iteration",
        inputMeasured: true,
        outputMeasured: true,
        inputTokens: 4096,
        outputTokens: 100,
        totalTokens: 4196,
      },
      ...attribution,
      ...(attribution.calibration === "calibrated-partial" ? { hookModified: true, hasOpaqueWindow: true } : {}),
    },
  })

  await openSession(page, {
    name: "Calibration Disclosure",
    sessionID: cleanID,
    sessions: [
      { id: cleanID, title: "Clean Calibrated" },
      { id: partialID, title: "Partial Calibrated" },
      { id: replacedID, title: "Replaced input" },
      { id: grownID, title: "Replaced smaller input" },
    ],
    provider: {
      all: [
        {
          id: "context-provider",
          name: "Context Provider",
          models: {
            "window-8000": { id: "window-8000", name: "Window 8000", limit: { context: 8000, output: 1000 } },
          },
        },
      ],
      connected: ["context-provider"],
      default: { providerID: "context-provider", modelID: "window-8000" },
    },
    pageMessages: (id) => ({
      items: [{ id: `msg_${id}_u`, type: "user", text: "Hi", time: { created: 900 } }, makeAssistant(id)],
    }),
    cacheDiagnostics: {
      [cleanID]: diagnostics(`msg_${cleanID}_a`, `att_${cleanID}`, {
        calibration: "calibrated",
        rawEstimatedTotal: 4096,
        categories: [
          { category: "messages", estimatedTokens: 4096, calibratedTokens: 4096, share: 100, itemCount: 1 },
          { category: "other", estimatedTokens: 0, calibratedTokens: 0, share: 0, itemCount: 0 },
        ],
      }),
      [partialID]: diagnostics(`msg_${partialID}_a`, `att_${partialID}`, {
        calibration: "calibrated-partial",
        rawEstimatedTotal: 8,
        categories: [
          { category: "messages", estimatedTokens: 8, calibratedTokens: 8, share: 0.2, itemCount: 1 },
          { category: "other", estimatedTokens: 0, calibratedTokens: 4088, share: 99.8, itemCount: 0 },
        ],
      }),
      // Older servers could also label removed pre-hook weights as calibrated when the bill grew.
      [grownID]: diagnostics(`msg_${grownID}_a`, `att_${grownID}`, {
        calibration: "calibrated-partial",
        rawEstimatedTotal: 3004,
        categories: [
          {
            category: "system",
            estimatedTokens: 3000,
            calibratedTokens: 3000,
            itemCount: 1,
            items: [{ label: "Removed prompt", estimatedTokens: 3000 }],
          },
          { category: "messages", estimatedTokens: 4, calibratedTokens: 4, itemCount: 1 },
          { category: "other", estimatedTokens: 0, calibratedTokens: 1092, itemCount: 0 },
        ],
      }),
      // Older servers may send pre-hook estimates alongside unallocated calibrated rows.
      [replacedID]: diagnostics(`msg_${replacedID}_a`, `att_${replacedID}`, {
        calibration: "calibrated-partial",
        rawEstimatedTotal: 12000,
        categories: [
          {
            category: "system",
            estimatedTokens: 12000,
            itemCount: 1,
            items: [{ label: "Removed prompt", estimatedTokens: 12000 }],
          },
          { category: "other", calibratedTokens: 4096, share: 100, itemCount: 0 },
        ],
      }),
    },
  })

  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  const context = page.locator('[data-slot="session-usage-content"]')
  await expect(context).toContainText("Calibrated to provider input")
  await expect(context).toContainText("4,196 / 8,000")
  await expect(context.getByRole("region", { name: "Context over time", exact: true })).toContainText(
    "No finalized attempt metrics recorded yet.",
  )
  const tree = context.getByRole("region", { name: "Context used", exact: true })
  const messagesTile = tree.getByRole("button", { name: "Messages · Tokens 4,096 · 100% of context used", exact: true })
  await messagesTile.press("Enter")
  const back = tree.getByRole("button", { name: "All context", exact: true })
  await expect(back).toBeFocused()
  await expect(tree).toContainText("No itemized sources were recorded for this category.")
  await back.click()
  await expect(messagesTile).toBeFocused()

  await page.goto(sessionHref(partialID))
  await expectSessionTitle(page, "Partial Calibrated")
  await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
  await expect(context).toContainText("Calibrated total · partial attribution")
  await expect(context).not.toContainText("Calibrated to provider input")
  await expect(context).toContainText("4,196 / 8,000")
  await expect(context.locator('[data-category="other"]')).toContainText("4,088")
  await expect(tree).toContainText("Click a category to inspect its items")
  for (const [id, title, obsolete] of [
    [grownID, "Replaced smaller input", "3,000"],
    [replacedID, "Replaced input", "12,000"],
  ] as const) {
    await page.goto(sessionHref(id))
    await expectSessionTitle(page, title)
    await page.getByRole("contentinfo").getByRole("button", { name: "View context usage", exact: true }).click()
    await expect(context).toContainText("Calibrated total · partial attribution")
    await expect(context.locator('[data-category="other"]')).toContainText("4,096")
    await expect(tree.getByRole("img", { name: /^Other \/ unattributed · Tokens 4,096 · 100%/ })).toBeVisible()
    await expect(tree.getByRole("button")).toHaveCount(0)
    await expect(tree).not.toContainText("Click a category to inspect its items")
    const system = context.locator('[data-category="system"]')
    await expect(system).toContainText("—")
    await expect(system).not.toContainText(obsolete)
    await system.locator('[data-slot="context-row-trigger"]').click()
    await expect(system).not.toContainText("Removed prompt")
    await expect(tree).toContainText("No itemized sources were recorded for this category.")
    await expect(tree).not.toContainText("Removed prompt")
  }
})
