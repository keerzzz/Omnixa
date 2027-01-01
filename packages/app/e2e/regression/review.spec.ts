import { createHash } from "node:crypto"
import type { OmnixaEvent, SessionMessageInfo, WorkReviewReview } from "@omnixa/client/promise"
import { expect, test, type Locator, type Page } from "@playwright/test"
import { base64Encode } from "@omnixa/util/encode"
import { SERVER, holdRoute, project, provider, session, sessionHref, workspaceKey } from "../utils/app"
import { mockOmnixaServer } from "../utils/mock-server"
import { installSseTransport } from "../utils/sse-transport"
import { fileDiff, fileNode, openSession } from "../utils/workspace"
import { expectSessionTitle } from "../utils/waits"
import { openSidePanel } from "../utils/side-panel"
import { assistantMessage, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { ConflictError, FileNotFoundError, UnknownError } from "@omnixa/protocol/errors"
import { Schema } from "effect"

function sha256Hex(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

test.use({ viewport: { width: 1440, height: 900 } })

for (const stored of [
  { all: [], active: "review" },
  { all: ["context:main"], active: "review:changes" },
]) {
  test(`restores an active-only Review beside ${stored.all.length ? "Context" : "an empty strip"}`, async ({
    page,
  }) => {
    const directory = "C:/Omnixa/ReviewActiveOnly"
    const id = "ses_review_active_only"
    const target = "ses_review_restored_target"
    const key = `local\u0000${base64Encode(directory)}/${id}`
    await openSession(page, {
      name: "ReviewActiveOnly",
      directory,
      sessions: [
        { id, title: "Active Review" },
        { id: target, title: "Restored Review target" },
      ],
      vcsDiff: [fileDiff("alpha.ts")],
      seed: {
        panes: { [id]: { review: true }, [target]: { review: true } },
        storage: {
          "omnixa.global.dat:layout": {
            sessionTabs: {
              [key]: stored,
              [`local\u0000${base64Encode(directory)}/${target}`]: stored,
            },
          },
        },
      },
    })
    const tab = page.locator("#session-side-panel-review-tab")
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await expect(page.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("alpha.ts")

    const state = () =>
      page.evaluate((key) => JSON.parse(localStorage.getItem("omnixa.global.dat:layout") ?? "{}").sessionTabs[key], key)

    await expect.poll(state).toEqual({ all: [...stored.all, "review:changes"], active: "review:changes" })
    await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(target)}"]`).click()
    await expectSessionTitle(page, "Restored Review target")
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await expect(page.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("alpha.ts")
    await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(id)}"]`).click()
    await expectSessionTitle(page, "Active Review")
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await page.reload()
    await expectSessionTitle(page, "Active Review")
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await expect.poll(state).toEqual({ all: [...stored.all, "review:changes"], active: "review:changes" })
    await tab.hover()
    await tab.locator("..").getByRole("button", { name: "Close tab", exact: true }).click()
    await expect(tab).toHaveCount(0)
    await page.reload()
    await expectSessionTitle(page, "Active Review")
    await expect(tab).toHaveCount(0)
  })
}

test("MC09 Work artifact preserves write ACK, reads the real file, opens its viewer, and rebuilds after deletion", async ({
  page,
}, testInfo) => {
  const content = "# Owner document\n\nActual candidate body 中文.\n"
  const contentDigest = sha256Hex(content)
  // SAFETY: The file begins absent; the fixture only writes UTF-8 content into this slot.
  const state = { content: undefined as string | undefined, unreadable: false, writes: 0 }
  const writeStarted = Promise.withResolvers<void>()
  const writeReleased = Promise.withResolvers<void>()
  await openSession(page, {
    name: "Work Artifact Consumer",
    sessions: [
      {
        id: "ses_work_artifact",
        title: "Work Artifact Consumer",
        mode: "work",
        workContract: {
          source: "ad-hoc",
          contractVersion: 1,
          output: {
            outputType: "markdown",
            artifact: { title: "Owner document", filename: "brief.md", relativeDir: "reports" },
          },
        },
      },
    ],
    pageMessages: () => ({
      items: [
        { id: "msg_work_prompt", type: "user", text: "Prepare the document", time: { created: 1 } },
        {
          id: "msg_work_document",
          type: "assistant",
          agent: "meta",
          model: { providerID: "fixture", id: "fixture" },
          time: { created: 2, completed: 3 },
          content: [{ id: "part_work_document", type: "text", text: content, time: { created: 2, completed: 3 } }],
        },
      ],
    }),
    fileContent: () => state.content,
    fileReadAnswer: (path) =>
      state.unreadable
        ? { status: 503, body: { message: "File read temporarily unavailable" } }
        : state.content === undefined
          ? {
              status: 404,
              body: Schema.encodeSync(FileNotFoundError)(new FileNotFoundError({ path, message: "File is missing" })),
            }
          : undefined,
    async onArtifactApply(input) {
      expect(input.messageID).toBe("msg_work_document")
      expect(input.expectedContentDigest).toBe(contentDigest)
      expect(input.clientIntentID.length).toBeGreaterThan(0)

      if (!input.overwrite && state.content !== undefined)
        return new ConflictError({ resource: input.relativePath, message: "File exists" })
      state.content = content
      state.writes++
      state.unreadable = state.writes === 1

      if (state.writes === 1) {
        writeStarted.resolve()
        await writeReleased.promise
      }

      return {
        id: `art_write_${state.writes}`,
        sessionID: input.sessionID,
        messageID: input.messageID,
        contentDigest,
        fileDigest: contentDigest,
        kind: "document",
        title: input.title,
        mediaType: "text/markdown",
        relativePath: input.relativePath,
        status: "available",
        createdAt: 1,
        updatedAt: state.writes,
      }
    },
  })
  await openSidePanel(page, "Artifacts")
  const artifact = page.getByRole("region", { name: "Work artifact", exact: true })
  await expect(artifact.getByRole("textbox", { name: "Relative file path", exact: true })).toHaveValue(
    "reports/brief.md",
  )

  try {
    await artifact.getByRole("button", { name: "Apply", exact: true }).click()
    await writeStarted.promise
    const artifactTab = page.locator("#review-panel").getByRole("tab", { name: "Artifacts", exact: true })
    await artifactTab.locator("..").getByRole("button", { name: "Close tab", exact: true }).click()
    await expect(artifactTab).toHaveCount(0)
    await openSidePanel(page, "Artifacts")
    await expect(artifact.getByRole("button", { name: "Apply", exact: true })).toBeDisabled()
    expect(state.writes).toBe(1)
  } finally {
    writeReleased.resolve()
  }

  await expect(artifact.getByRole("status")).toHaveText("File written. Could not verify its content; check again.")
  await expect(artifact.getByRole("button", { name: "Apply", exact: true })).toBeDisabled()
  expect(state.writes).toBe(1)
  state.unreadable = false
  await artifact.getByRole("button", { name: "Check file", exact: true }).click()
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
  await artifact.getByRole("button", { name: "Open file", exact: true }).click()
  await expect(page.locator("#review-panel").getByRole("tab", { name: "brief.md", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await page.screenshot({ path: testInfo.outputPath("artifact-viewer.png") })
  state.content = undefined
  await openSidePanel(page, "Artifacts")
  await artifact.getByRole("button", { name: "Check file", exact: true }).click()
  await expect(artifact.getByRole("status")).toHaveText("The written file is missing. Check the path.")
  await expect(artifact.getByRole("button", { name: "Apply", exact: true })).toBeEnabled()
  await artifact.getByRole("button", { name: "Apply", exact: true }).click()
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
  expect(state.writes).toBe(2)
  expect(state.content).toBe(content)
  await page.reload()
  await openSidePanel(page, "Artifacts")
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
  expect(state.writes).toBe(2)
})

for (const view of ["desktop", "mobile"] as const) {
  test(`offers Git initialization for a project without VCS (${view})`, async ({ page }) => {
    if (view === "mobile") await page.setViewportSize({ width: 390, height: 844 })
    const requests: { directory: string; provider?: string }[] = []

    const workspace = await openSession(page, {
      name: "ReviewWithoutGit",
      project: { vcs: undefined },
      onVcsInit: (input) => requests.push(input),
    })

    if (view === "desktop") await openSidePanel(page, "Review")
    else await page.getByRole("tablist", { name: "Session view" }).getByRole("tab", { name: "Changes" }).click()

    const panel = view === "desktop" ? page.locator("#review-panel") : page.locator('[data-component="session-review"]')
    await expect(panel.getByText("Track, review, and undo changes in this project")).toBeVisible()
    await expect(panel.getByRole("button", { name: "Git changes" })).toHaveCount(0)
    const init = panel.getByRole("button", { name: "Create Git repository" })
    await init.click()
    await expect.poll(() => requests).toEqual([{ directory: workspace.directory, provider: "git" }])
    await expect(panel.getByRole("button", { name: "Git changes" })).toBeVisible()
    await expect(init).toHaveCount(0)
  })
}

test("Git initialization belongs to its session and refreshes after a session switch", async ({ page }) => {
  const requests: { directory: string; provider?: string }[] = []

  const workspace = await openSession(page, {
    name: "ReviewInitSwitch",
    project: { vcs: undefined },
    onVcsInit: (input) => requests.push(input),
    sessions: [
      { id: "ses_init_a", title: "Initialize Alpha" },
      { id: "ses_init_b", title: "Initialize Beta" },
    ],
    seed: { panes: { ses_init_a: { review: true }, ses_init_b: { review: true } } },
  })

  // The successful init finishes while another session is routed.
  const request = await holdRoute(page, (url) => url.pathname === "/api/vcs/init", { method: "POST" })
  const panel = page.locator("#review-panel")
  const init = panel.getByRole("button", { name: "Create Git repository", exact: true })
  const pending = panel.getByRole("button", { name: "Creating Git repository…", exact: true })
  await openSidePanel(page, "Review")
  await expect(init).toBeEnabled()
  await init.click()
  await request.arrived
  await expect(pending).toBeDisabled()

  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Beta" }).click()
  await expectSessionTitle(page, "Initialize Beta")
  await openSidePanel(page, "Review")
  await expect(init).toBeEnabled()
  await expect(pending).toHaveCount(0)

  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Alpha" }).click()
  await expectSessionTitle(page, "Initialize Alpha")
  await expect(pending).toBeDisabled()
  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Beta" }).click()
  await expectSessionTitle(page, "Initialize Beta")
  await expect(init).toBeEnabled()

  const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/vcs/init")
  // The worktree event can refresh project-wide UI by itself; the completed action must also reload Alpha's cache.
  const refreshed = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/session/ses_init_a")
  request.release()
  expect((await response).status()).toBe(204)
  expect((await refreshed).status()).toBe(200)
  expect(requests).toEqual([{ directory: workspace.directory, provider: "git" }])
  await expect(panel.getByRole("button", { name: "Git changes", exact: true })).toBeVisible()
  await expect(init).toHaveCount(0)
  await expect(page.getByText("Request failed", { exact: true })).toHaveCount(0)

  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Alpha" }).click()
  await expectSessionTitle(page, "Initialize Alpha")
  await expect(panel.getByRole("button", { name: "Git changes", exact: true })).toBeVisible()
  await expect(pending).toHaveCount(0)
})

test("a rejected Git init releases its session's button without showing an error in another session", async ({
  page,
}) => {
  await openSession(page, {
    name: "ReviewInitFailure",
    project: { vcs: undefined },
    sessions: [
      { id: "ses_init_failure_a", title: "Initialize Alpha" },
      { id: "ses_init_failure_b", title: "Initialize Beta" },
    ],
    seed: { panes: { ses_init_failure_a: { review: true }, ses_init_failure_b: { review: true } } },
  })
  const request = await holdRoute(page, (url) => url.pathname === "/api/vcs/init", { method: "POST" })
  const init = page.locator("#review-panel").getByRole("button", { name: "Create Git repository", exact: true })
  await openSidePanel(page, "Review")
  await init.click()
  await request.arrived
  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Beta" }).click()
  await expectSessionTitle(page, "Initialize Beta")
  await openSidePanel(page, "Review")
  await expect(init).toBeEnabled()
  const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/vcs/init")
  request.release()
  expect((await response).status()).toBe(501)
  await expect(page.getByText("Request failed", { exact: true })).toHaveCount(0)
  await page.locator("[data-titlebar-tab-slot]", { hasText: "Initialize Alpha" }).click()
  await expectSessionTitle(page, "Initialize Alpha")
  await expect(init).toBeEnabled()
})

test("open file tab browses, searches, and tracks missing files", async ({ page }) => {
  const searches: { query: string; dirs?: string; limit?: number }[] = []
  const directory = "C:/Omnixa/ReviewOpenFile"
  const files = Array.from({ length: 80 }, (_, index) => `file-${String(index).padStart(2, "0")}.ts`)

  const workspace = await openSession(page, {
    name: "ReviewOpenFile",
    vcsDiff: [fileDiff("src/changed.ts")],
    fileList: (path) =>
      path
        ? []
        : [
            fileNode(directory, "README.md"),
            fileNode(directory, "src", "directory"),
            ...files.map((file) => fileNode(directory, file)),
          ],
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    findFiles: (input) => {
      searches.push(input)

      return input.query === "nested" ? [fileNode(directory, "src/nested.ts")] : []
    },
    seed: {
      panes: { ses_reviewopenfile: { review: true } },
      storage: { "omnixa.global.dat:review-panel-v2": { sidebarOpened: false } },
    },
  })

  const panel = page.locator("#review-panel")
  const sidebar = panel.locator('[data-slot="session-review-v2-sidebar"]')
  const sidebarToggle = panel.getByRole("button", { name: "Toggle file tree" })
  const contextButton = page.getByRole("button", { name: "View context usage" })
  const tab = (name: string) => panel.getByRole("tab", { name, exact: true })
  await contextButton.click()
  await expect(tab("Context")).toHaveAttribute("aria-selected", "true")
  await openSidePanel(page, "Open file")
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "true")
  await expect(sidebarToggle).toBeDisabled()
  await expect(sidebar).toBeVisible()
  await contextButton.click()
  await expect(tab("Context")).toHaveAttribute("aria-selected", "true")
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "false")
  await expect(sidebar).toBeHidden()
  await openSidePanel(page, "Open file")
  const filter = panel.getByRole("combobox", { name: "Filter files" })
  await expect(filter).toBeEditable()
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("ReviewOpenFile", { exact: true })).toBeVisible()
  await expect(panel.getByRole("switch", { name: "Preview files", exact: true })).toHaveCount(0)
  await page.locator('[data-component="composer-editor"]').click()
  await page.keyboard.press("Control+,")
  const preferences = page.getByTestId("settings-screen")
  const preview = preferences.getByRole("switch", { name: "Use temporary file tabs", exact: true })

  await expect(preview).not.toBeChecked()
  await preview.press("Space")
  await expect(preview).toBeChecked()
  await page.locator("[data-titlebar-tab-slot]", { hasText: "ReviewOpenFile" }).click()
  await expectSessionTitle(page, "ReviewOpenFile")

  await panel.getByRole("button", { name: "README.md" }).click()
  await expect(tab("README.md")).toHaveAttribute("aria-selected", "true")
  await expect(sidebarToggle).toBeEnabled()
  await expect(panel.getByText("contents:README.md", { exact: true })).toBeVisible()
  await expect(sidebar).toHaveCount(0)

  const missingRead = "**/api/fs/read/README.md*"
  await page.route(missingRead, (route) =>
    route.fulfill({
      status: 404,
      headers: { "access-control-allow-origin": "*" },
      // SAFETY: the server's wire body for a missing file, which the client decodes into its own error.
      // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- see SAFETY above
      json: { _tag: "FileNotFoundError", path: "README.md", message: "File not found: README.md" },
    }),
  )
  const missingResponse = page.waitForResponse((response) => response.url().includes("/api/fs/read/README.md"))
  await workspace.push([filesystemEvent(directory, "README.md", "unlink")])
  await missingResponse
  await expect(page.getByText("Failed to load file", { exact: true })).toBeVisible()
  await expect(tab("File not found: README.md")).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("File not found: README.md", { exact: true })).toBeVisible()

  await page.unroute(missingRead)
  await workspace.push([filesystemEvent(directory, "README.md", "add")])
  await expect(tab("README.md")).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:README.md", { exact: true })).toBeVisible()

  await openSidePanel(page, "Open file")
  await expect(tab("README.md")).toHaveCount(1)
  await expect(sidebar).toBeVisible()
  await filter.fill("nested")
  const result = panel.getByRole("option", { name: /nested\.ts/ })
  await expect(result).toBeVisible()
  await expect(filter).toHaveAttribute("aria-activedescendant", (await result.getAttribute("id"))!)
  await filter.press("Enter")
  await expect(tab("nested.ts")).toHaveAttribute("aria-selected", "true")
  await expect(sidebarToggle).toBeEnabled()
  await expect(panel.getByText("contents:src/nested.ts", { exact: true })).toBeVisible()
  expect(searches).toContainEqual({ query: "nested", dirs: "file", limit: 200 })

  await openSidePanel(page, "Open file")
  await expect(tab("nested.ts")).toHaveCount(1)
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "true")
  await expect(sidebarToggle).toBeDisabled()
  await openSidePanel(page, "Review")
  await expect(sidebarToggle).toBeEnabled()
  await tab("Open file").click()
  await page.keyboard.press("Control+w")
  await expect(tab("Open file")).toHaveCount(0)
  await tab("nested.ts").click()
  await expect(tab("nested.ts")).toHaveAttribute("aria-selected", "true")

  // The file browser beside file tabs keeps its DOM and scroll position across preview and pinned tab switches.
  await sidebarToggle.click()
  await filter.fill("")
  const root = panel.locator('[data-component="session-review-v2-sidebar-root"]')
  const viewport = root.locator('[data-slot="session-review-v2-sidebar-tree"] .scroll-view__viewport')
  await expect(root.getByRole("button", { name: "file-00.ts" })).toBeVisible()
  await viewport.hover()
  await page.mouse.wheel(0, 100_000)
  await expect
    .poll(() => viewport.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
    .toBeLessThanOrEqual(1)
  const scrolled = await viewport.evaluate((element) => element.scrollTop)
  expect(scrolled).toBeGreaterThan(0)
  await root.evaluate((element) => void (element.dataset.e2eProbe = "original"))

  const expectSidebarKept = async () => {
    expect(await root.evaluate((element) => element.dataset.e2eProbe)).toBe("original")
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBe(scrolled)
  }

  await root.getByRole("button", { name: "file-79.ts" }).click()
  await expect(tab("file-79.ts")).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:file-79.ts", { exact: true })).toBeVisible()
  await expectSidebarKept()
  await root.getByRole("button", { name: "file-78.ts" }).dblclick()
  await expect(tab("file-78.ts")).toHaveAttribute("aria-selected", "true")
  await root.getByRole("button", { name: "file-79.ts" }).click()
  await expect(tab("file-79.ts")).toHaveAttribute("aria-selected", "true")
  await tab("file-78.ts").click()
  await expect(tab("file-78.ts")).toHaveAttribute("aria-selected", "true")
  await expectSidebarKept()

  // Context opens in front and keeps the preview tab, so closing it selects the first remaining tab.
  await tab("Context").click({ button: "middle" })
  await expect(tab("Context")).toHaveCount(0)
  await contextButton.click()
  await expect(tab("Context")).toHaveAttribute("aria-selected", "true")
  await expect(tab("file-79.ts")).toHaveCount(1)
  await contextButton.click()
  await expect(tab("Context")).toHaveCount(0)
  await expect(tab("nested.ts")).toHaveAttribute("aria-selected", "true")
})

for (const listed of [false, true]) {
  test(`the open file heading names a subfolder session ${listed ? "after its sidebar project" : "after its folder"}`, async ({
    page,
  }) => {
    const root = "C:/Omnixa/BrowserRepo"
    const directory = `${root}/packages/app`
    await openSession(page, {
      name: "BrowserRepo",
      sessions: [{ id: "ses_browserrepo", title: "BrowserRepo", directory }],
      fileList: (path) => (path ? [] : [fileNode(directory, "README.md")]),
      seed: {
        panes: { ses_browserrepo: { review: true } },
        // The user also opened the subfolder as its own sidebar project and renamed it there.
        ...(listed && {
          projects: {
            local: [
              { worktree: root, expanded: true },
              { worktree: directory, expanded: true },
            ],
          },
          storage: { [workspaceKey(directory, "project")]: { value: { name: "Custom app" } } },
        }),
      },
    })
    const panel = page.locator("#review-panel")
    await openSidePanel(page, "Open file")
    await expect(panel.getByRole("button", { name: "README.md" })).toBeVisible()
    await expect(panel.locator('[data-slot="session-review-v2-sidebar-title"]')).toHaveText(
      listed ? "Custom app" : "app",
    )
  })
}

test("context closes the side region only when its button opened it", async ({ page }) => {
  // A /btw tab saved before extensions must not linger as a hidden tab that keeps the region open.
  await openSession(page, {
    name: "ReviewContextOpener",
    seed: {
      storage: {
        "omnixa.global.dat:layout": {
          sessionTabs: {
            [`local\u0000${base64Encode("C:/Omnixa/ReviewContextOpener")}/ses_reviewcontextopener`]: {
              all: ["btw"],
              active: "btw",
            },
          },
        },
      },
    },
  })
  const panel = page.locator("#review-panel")
  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
  const contextButton = page.getByRole("button", { name: "View context usage" })
  const context = panel.getByRole("tab", { name: "Context", exact: true })

  await contextButton.click()
  await expect(context).toHaveAttribute("aria-selected", "true")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await contextButton.click()
  await expect(context).toHaveCount(0)
  await expect(toggle).toHaveAttribute("aria-expanded", "false")

  // Reopening the region by hand makes it the user's, so closing Context leaves the region open.
  await contextButton.click()
  await expect(context).toHaveAttribute("aria-selected", "true")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(context).toHaveAttribute("aria-selected", "true")
  await contextButton.click()
  await expect(context).toHaveCount(0)
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(panel.locator("#session-side-panel-review-tab")).toHaveCount(0)
  await expect(panel.getByRole("button", { name: "Add tab", exact: true })).toBeEnabled()
  await openSidePanel(page, "Review")
  await expect(panel.locator("#session-side-panel-review-tab")).toHaveAttribute("aria-selected", "true")
})

test("file tree expands Windows paths and scrolls long names in both directions", async ({ page }) => {
  const directory = "C:/Omnixa/OpenFileExpand"
  const longFilename = "a-very-long-file-name-that-must-overflow-the-file-sidebar-instead-of-being-truncated.ts"
  const longPath = `frontend/${longFilename}`
  await openSession(page, {
    name: "OpenFileExpand",
    vcsDiff: [
      {
        file: longPath,
        additions: 1,
        deletions: 0,
        status: "added",
        patch: "@@ -0,0 +1 @@\n+export const added = true\n",
      },
    ],
    fileList: (path) => {
      if (path === "frontend\\" || path === "frontend") {
        return [
          { ...fileNode(directory, "frontend/app.ts"), path: "frontend\\app.ts" },
          { ...fileNode(directory, longPath), path: `frontend\\${longFilename}` },
        ]
      }

      if (path) return []

      return [
        { ...fileNode(directory, "frontend", "directory"), name: "", path: "frontend\\" },
        fileNode(directory, "README.md"),
      ]
    },
    findFiles: ({ query }) => (longPath.includes(query) ? [fileNode(directory, longPath)] : []),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_openfileexpand: { review: true } },
      storage: { "omnixa.global.dat:review-panel-v2": { sidebarOpened: true } },
    },
  })

  const panel = page.locator("#review-panel")
  await openSidePanel(page, "Open file")
  await expect(panel.getByRole("tab", { name: "Open file" })).toHaveAttribute("aria-selected", "true")
  const sidebar = panel.locator('[data-component="session-review-v2-sidebar-root"]')
  const frontend = panel.locator('[data-slot="file-tree-v2-row"][data-path="frontend"]')
  await expect(frontend.getByText("frontend", { exact: true })).toBeVisible()
  await expect(frontend).toHaveAttribute("aria-expanded", "false")
  await frontend.click()
  await expect(frontend).toHaveAttribute("aria-expanded", "true")

  const viewport = sidebar.locator('[data-slot="session-review-v2-sidebar-tree"] .scroll-view__viewport')
  const longRow = panel.getByRole("button", { name: longFilename })
  const status = longRow.locator('[data-slot="file-tree-v2-change"]')
  const thumb = sidebar.locator('.scroll-view__thumb[data-orientation="horizontal"]')
  await expect(longRow).toBeVisible()
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0)
  await expect(longRow.locator('[data-slot="file-tree-v2-label"]')).toHaveCSS("text-overflow", "clip")
  await expect(status).toHaveText("A")
  await expect.poll(() => statusInset(status, "right")).toBeLessThanOrEqual(24)
  const editor = page.locator('[data-component="composer-editor"]')
  await editor.focus()
  await editor.hover()
  await expect(thumb).toHaveCSS("opacity", "0")
  await viewport.focus()
  await expect(viewport).toBeFocused()
  await expect(thumb).toHaveCSS("opacity", "0")
  await editor.focus()
  await expect(thumb).toHaveCSS("opacity", "0")
  await viewport.hover()
  await expect(thumb).toHaveCSS("opacity", "0")
  await page.mouse.wheel(1_000, 0)
  await expect(thumb).toHaveCSS("opacity", "1")
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => statusInset(status, "right")).toBeLessThanOrEqual(24)
  const scrolled = await viewport.evaluate((element) => element.scrollLeft)
  await dragThumb(page, thumb, -40)
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeLessThan(scrolled)

  const filter = panel.getByRole("combobox", { name: "Filter files" })
  await filter.fill(longFilename)
  const filteredStatus = panel.getByRole("option", { name: longFilename }).locator('[data-slot="file-tree-v2-change"]')
  await expect(filteredStatus).toHaveText("A")
  await viewport.evaluate((element) => {
    element.setAttribute("dir", "rtl")
    element.scrollLeft = 0
    element.dispatchEvent(new Event("scroll"))
  })
  await viewport.hover()
  await dragThumb(page, thumb, -40)
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeLessThan(0)
  await expect.poll(() => statusInset(filteredStatus, "left")).toBeLessThanOrEqual(24)
  await viewport.evaluate((element) => {
    element.removeAttribute("dir")
    element.scrollLeft = 0
  })

  await filter.fill("")
  await panel.locator('[data-slot="file-tree-v2-row"][data-path="frontend/app.ts"]').click()
  await expect(panel.getByRole("tab", { name: "app.ts" })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:frontend/app.ts", { exact: true })).toBeVisible()
})

test("keeps a changed file focused when the directory listing replaces its placeholder", async ({ page }) => {
  const directory = "C:/Omnixa/TreeFocus"
  const listing = Promise.withResolvers<void>()
  const response = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/fs/list")

  await openSession(page, {
    name: "TreeFocus",
    directory,
    vcsDiff: [fileDiff("changed.ts")],
    fileList: async () => {
      await listing.promise

      return [fileNode(directory, "changed.ts")]
    },
    seed: {
      settings: { general: { showFileTree: true } },
      storage: { "omnixa.global.dat:layout": { fileTree: { opened: true, width: 240, tab: "changes" } } },
    },
  })

  const files = page.locator("#file-tree-panel")
  const changed = files.getByRole("button", { name: "changed.ts M", exact: true })
  const handle = files.getByRole("separator", { name: "Resize files sidebar", exact: true })

  try {
    await expect(changed).toBeVisible()
    await handle.focus()
    await page.keyboard.press("Shift+Tab")
    await expect(changed).toBeFocused()
  } finally {
    listing.resolve()
  }

  expect(await (await response).finished()).toBeNull()
  await expect(changed).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(handle).toBeFocused()
})

test("a restored file tab keeps the file tree on Files Changed", async ({ page }) => {
  const directory = "C:/Omnixa/TreeRestore"
  await openSession(page, {
    name: "TreeRestore",
    vcsDiff: [fileDiff("src/changed.ts")],
    fileList: (path) => (path ? [] : [fileNode(directory, "README.md")]),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_treerestore: { review: true } },
      settings: { general: { showFileTree: true } },
      storage: { "omnixa.global.dat:layout": { fileTree: { opened: true, width: 240, tab: "changes" } } },
    },
  })
  const panel = page.locator("#review-panel")
  const tree = page.locator("#file-tree-panel")
  const treeTab = (name: string) => tree.getByRole("tab", { name, exact: true })
  const readme = panel.getByRole("tab", { name: "README.md", exact: true })

  await treeTab("All files").click()
  await tree.getByRole("button", { name: "README.md" }).click()
  await expect(readme).toHaveAttribute("aria-selected", "true")
  await treeTab("Files Changed 1").click()
  await expect(treeTab("Files Changed 1")).toHaveAttribute("aria-selected", "true")

  await page.reload()
  await expect(readme).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:README.md", { exact: true })).toBeVisible()
  await expect(treeTab("Files Changed 1")).toHaveAttribute("aria-selected", "true")

  // Selecting a file tab after load still shows it among all files.
  await openSidePanel(page, "Review")
  await readme.click()
  await expect(treeTab("All files")).toHaveAttribute("aria-selected", "true")
})

test("rereads a file each time an artifact link opens it", async ({ page }) => {
  const file = { content: "first draft" }

  const messages = [
    { id: "msg_prompt", type: "user", text: "Write the shopping list", time: { created: 1 } },
    {
      id: "msg_reply",
      type: "assistant",
      agent: "build",
      model: { id: "test", providerID: "omnixa" },
      content: [{ type: "text", text: "Updated [shopping.txt](shopping.txt)." }],
      time: { created: 2, completed: 3 },
    },
  ] satisfies SessionMessageInfo[]

  await openSession(page, {
    name: "ArtifactReopen",
    fileList: () => [],
    fileContent: (path) => (path === "shopping.txt" ? file : ""),
    pageMessages: () => ({ items: messages }),
  })

  const link = page.getByRole("link", { name: "shopping.txt", exact: true })
  const panel = page.locator("#review-panel")
  const tab = panel.getByRole("tab", { name: "shopping.txt" })
  await link.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("first draft", { exact: true })).toBeVisible()

  file.content = "second draft"
  await tab.locator("..").getByRole("button", { name: "Close tab" }).click()
  await expect(tab).toHaveCount(0)
  await link.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("second draft", { exact: true })).toBeVisible()
  await expect(panel.getByText("first draft", { exact: true })).toHaveCount(0)
})

/** What the image case's frame probe records on the window. */
type ImageProbe = { problems: string[]; frames: number; running: boolean }

test("image files keep the review panel painted while loading", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 })
  const directory = "C:/Omnixa/ReviewImage"
  const image = "assets/preview.png"
  const read = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await openSession(page, {
    name: "ReviewImage",
    vcsDiff: [fileDiff("src/example.ts"), { file: image, patch: "", additions: 1, deletions: 0, status: "added" }],
    fileContent: async (path) => {
      if (path !== image) return undefined
      read.resolve()
      await release.promise

      return { type: "binary", content: "iVBORw0KGgo=", encoding: "base64", mimeType: "image/png" }
    },
    fileList: (path) => {
      if (!path) return [fileNode(directory, "assets", "directory"), fileNode(directory, "src", "directory")]

      if (path === "assets") return [fileNode(directory, image)]

      if (path === "src") return [fileNode(directory, "src/example.ts")]

      return []
    },
  })
  await openSidePanel(page, "Review")
  await expect(page.locator('#review-panel [data-component="session-review-v2"]')).toBeVisible()

  // Records every painted frame from before the click until after the image read completes.
  await page.evaluate(() => {
    const probe: ImageProbe = { problems: [], frames: 0, running: true }

    const sample = () => {
      const panel = document.querySelector<HTMLElement>('#review-panel [data-component="session-review-v2"]')
      const rect = panel?.getBoundingClientRect()

      const hit =
        rect?.width && rect.height ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : null

      const frame = [
        !panel?.checkVisibility() && "hidden",
        !panel?.textContent?.trim() && "blank",
        !(hit && document.querySelector("#review-panel")?.contains(hit)) && "outside the review panel",
        hit && getComputedStyle(hit).backgroundColor === "rgb(0, 0, 0)" && "black",
      ].filter((problem) => problem !== false && problem !== null)

      probe.problems.push(...frame)
      probe.frames += 1

      if (probe.running) requestAnimationFrame(sample)
    }

    // The evaluates below read it.
    Object.assign(window, { e2eImageProbe: probe })
    requestAnimationFrame(sample)
  })

  const frames = () =>
    // SAFETY: the evaluate above stored the probe on the window before any frame is counted.
    page.evaluate(() => (window as Window & { e2eImageProbe?: ImageProbe }).e2eImageProbe!.frames)

  const response = page.waitForResponse((item) => item.url().includes(`/api/fs/read/${image}`))
  await page.getByRole("button", { name: /preview\.png/ }).click()
  await read.promise
  const pending = await frames()
  await expect.poll(frames).toBeGreaterThan(pending)
  release.resolve()
  await response
  await expect(page.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("preview.png")
  const loaded = await frames()
  await expect.poll(frames).toBeGreaterThan(loaded)
  expect(
    await page.evaluate(() => {
      // SAFETY: the evaluate above stored the probe on the window.
      const probe = (window as Window & { e2eImageProbe?: ImageProbe }).e2eImageProbe!
      probe.running = false

      return probe.problems
    }),
  ).toEqual([])
})

test("restores review state and the side-panel tab per session", async ({ page }) => {
  const sessions = [
    { id: "ses_review_state_a", title: "Alpha review state" },
    { id: "ses_review_state_b", title: "Beta review state" },
    { id: "ses_review_state_c", title: "Gamma review state" },
  ]

  const directory = "C:/Omnixa/ReviewState"
  await openSession(page, {
    name: "ReviewState",
    sessions,
    vcs: { current: "feature", default: "dev" },
    vcsDiff: ({ mode }) =>
      mode === "branch"
        ? [fileDiff("src/alpha.ts"), fileDiff("src/beta.ts")]
        : [fileDiff("src/alpha.ts"), fileDiff("src/gamma.ts")],
    fileList: () => [fileNode(directory, "README.md")],
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
  })
  const panel = page.locator("#review-panel")
  const review = panel.locator("#session-side-panel-review-tab")
  const toggle = page.getByRole("button", { name: "Toggle review" })

  const selectedTab = (name: string) =>
    expect(panel.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true")

  const selectedFile = (file: string) =>
    expect(page.locator('[data-slot="session-review-v2-file-name"]')).toHaveText(file)

  const switchSession = async (title: string) => {
    await page.locator("[data-titlebar-tab-slot]", { hasText: title }).click()
    await expectSessionTitle(page, title)
  }

  // Each session selects a file other than the first, which the review would show without a stored selection.
  await openSidePanel(page, "Review")
  await page.getByRole("button", { name: "gamma.ts" }).click()
  await selectedFile("gamma.ts")
  await openSidePanel(page, "Open file")
  await panel.getByRole("button", { name: "README.md" }).click()
  await selectedTab("README.md")

  await switchSession("Beta review state")
  await openSidePanel(page, "Review")
  await expect(review).toHaveAttribute("aria-selected", "true")
  await page.getByRole("button", { name: "Git changes" }).click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  await page.getByRole("button", { name: "beta.ts" }).click()
  await selectedFile("beta.ts")
  await page.getByRole("button", { name: "View context usage" }).click()
  await selectedTab("Context")

  await switchSession("Gamma review state")
  await toggle.click()
  await openSidePanel(page, "Open file")
  await selectedTab("Open file")

  await switchSession("Alpha review state")
  await selectedTab("README.md")
  await review.click()
  await selectedFile("gamma.ts")
  await panel.getByRole("tab", { name: "README.md", exact: true }).click()
  await switchSession("Beta review state")
  await selectedTab("Context")
  await switchSession("Gamma review state")
  await selectedTab("Open file")

  await page.reload()
  await expectSessionTitle(page, "Gamma review state")
  await selectedTab("Open file")
  await switchSession("Beta review state")
  await selectedTab("Context")
  await review.click()
  await expect(page.getByRole("button", { name: "Branch changes" })).toBeVisible()
  await selectedFile("beta.ts")
  await switchSession("Alpha review state")
  await selectedTab("README.md")
  await panel.getByRole("tab", { name: "README.md", exact: true }).press("Home")
  await expect(review).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("button", { name: "Git changes" })).toBeVisible()
  await selectedFile("gamma.ts")
  await review.press("End")
  await selectedTab("README.md")
  await page.keyboard.press("Control+w")
  await expect(panel.getByRole("tab", { name: "README.md", exact: true })).toHaveCount(0)
  await selectedTab("Open file")
})

test("shows and restores last turn changes from the session diff", async ({ page }) => {
  const sessionID = "ses_reviewturn"
  await openSession(page, { name: "ReviewTurn", vcsDiff: [fileDiff("src/alpha.ts")] })
  await page.route(`**/api/session/${sessionID}/diff**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [fileDiff("src/delta.ts")] }),
    }),
  )
  const panel = page.locator("#review-panel")
  await openSidePanel(page, "Review")
  await page.getByRole("button", { name: "Git changes" }).click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(page.getByRole("button", { name: "Last turn changes" })).toBeVisible()
  await expect(panel.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("delta.ts")

  await page.reload()
  await expectSessionTitle(page, "ReviewTurn")
  await expect(page.getByRole("button", { name: "Last turn changes" })).toBeVisible()
  await expect(panel.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("delta.ts")
})

test("keeps the review state a session stored before extensions", async ({ page }) => {
  const directory = "C:/Omnixa/ReviewLegacy"
  await openSession(page, {
    name: "ReviewLegacy",
    vcs: { current: "feature", default: "dev" },
    vcsDiff: ({ mode }) =>
      mode === "branch" ? [fileDiff("alpha.ts"), fileDiff("beta.ts")] : [fileDiff("alpha.ts"), fileDiff("gamma.ts")],
    seed: {
      storage: {
        "omnixa.global.dat:layout": {
          sessionView: {
            [`local\u0000${base64Encode(directory)}/ses_reviewlegacy`]: {
              scroll: {},
              reviewMode: "branch",
              reviewFile: "beta.ts",
              reviewOpen: ["beta.ts"],
            },
          },
        },
      },
    },
  })
  const mode = (name: string) => page.getByRole("button", { name, exact: true })
  const changes = page.getByRole("tablist", { name: "Session view", exact: true }).getByRole("tab", { name: "Changes" })

  const trigger = (file: string) =>
    page
      .locator(`[data-component="session-review"] [data-file="${file}"]`)
      .getByRole("button", { name: file, exact: true })

  await openSidePanel(page, "Review")
  await expect(mode("Branch changes")).toBeVisible()
  await expect(page.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("beta.ts")
  // The narrow review lists every file and expands the ones left open.
  await page.setViewportSize({ width: 390, height: 844 })
  await changes.click()
  await expect(trigger("beta.ts")).toHaveAttribute("aria-expanded", "true")
  await expect(trigger("alpha.ts")).toHaveAttribute("aria-expanded", "false")

  // The copy happens once: a later change survives a reload, although the old state is still stored.
  await mode("Branch changes").click()
  await page.getByRole("option", { name: "Git changes" }).click()
  await expect(trigger("gamma.ts")).toBeVisible()
  await page.reload()
  await changes.click()
  await expect(mode("Git changes")).toBeVisible()
  await expect(trigger("gamma.ts")).toBeVisible()
})

test("desktop review waits for the session's stored mode before it loads changes", async ({ page }) => {
  const directory = "C:/Omnixa/ReviewDesktop"
  const id = "ses_review_desktop"
  const title = "Desktop review"
  await mockOmnixaServer(page, {
    directory,
    project: project({ id: "proj_review_desktop", directory }),
    provider: provider(),
    sessions: [session({ id, directory, title })],
    pageMessages: () => ({ items: [] }),
    vcs: { current: "feature", default: "dev" },
    vcsDiff: ({ mode }) => (mode === "branch" ? [fileDiff("beta.ts")] : [fileDiff("gamma.ts")]),
  })
  const working: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())

    if (url.pathname.endsWith("/vcs/diff") && url.searchParams.get("mode") === "working") working.push(request.url())
  })

  const desktop = (hold?: string) =>
    `/e2e/utils/settings-wsl.html?${new URLSearchParams({
      server: SERVER,
      mode: "stopped",
      storage: "async",
      path: `/server/${base64Encode("sidecar")}/session/${id}`,
      ...(hold && { hold }),
    })}`

  const mode = (name: string) => page.getByRole("button", { name, exact: true })
  const file = page.locator('[data-slot="session-review-v2-file-name"]')
  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })

  await page.goto(desktop())
  await expectSessionTitle(page, title)
  await openSidePanel(page, "Review")
  await mode("Git changes").click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  await expect(file).toHaveText("beta.ts")
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.entries(localStorage).some(
          ([key, value]) => key.includes("extension.review.session") && value.includes('"branch"'),
        ),
      ),
    )
    .toBe(true)

  // The reopened window's review mounts before its session store has loaded.
  working.length = 0
  await page.goto(desktop("extension.review.session"))
  await expectSessionTitle(page, title)
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator("#review-panel").getByText("Loading changes…", { exact: true })).toBeVisible()
  await expect(mode("Git changes")).toHaveCount(0)
  await page.getByRole("button", { name: "Load held storage" }).click()
  await expect(mode("Branch changes")).toBeVisible()
  await expect(file).toHaveText("beta.ts")
  expect(working).toEqual([])
})

test("a chosen mode the session stops offering shows as Git, and comes back when it is offered again", async ({
  page,
}) => {
  // The mock server reads the branches on each request, so a reload sees the session's branch change.
  const vcs = { current: "feature", default: "dev" }
  await openSession(page, {
    name: "ReviewModeBack",
    vcs,
    vcsDiff: ({ mode }) => (mode === "branch" ? [fileDiff("beta.ts")] : [fileDiff("gamma.ts")]),
  })
  const mode = (name: string) => page.getByRole("button", { name, exact: true })
  const file = page.locator('[data-slot="session-review-v2-file-name"]')

  await openSidePanel(page, "Review")
  await mode("Git changes").click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  await expect(file).toHaveText("beta.ts")

  // Back on the default branch, Branch is not offered.
  vcs.current = "dev"
  await page.reload()
  await expect(mode("Git changes")).toBeVisible()
  await expect(file).toHaveText("gamma.ts")

  vcs.current = "feature"
  await page.reload()
  await expect(mode("Branch changes")).toBeVisible()
  await expect(file).toHaveText("beta.ts")
})

test("review keeps its changed-file tree and filter usable while Files are hidden", async ({ page }, testInfo) => {
  const title = "Review without Files"
  const directory = "C:/Omnixa/ReviewWithoutFiles"
  await openSession(page, {
    name: title,
    directory,
    vcsDiff: [fileDiff("alpha.ts"), fileDiff("beta.ts")],
    fileList: () => [fileNode(directory, "alpha.ts"), fileNode(directory, "beta.ts")],
    fileContent: (path) => `contents:${path}`,
  })
  await openSidePanel(page, "Review")
  const panel = page.locator("#review-panel")
  const sidebar = panel.locator('[data-slot="session-review-v2-sidebar"]')
  const selected = panel.locator('[data-slot="session-review-v2-file-name"]')
  await expect(sidebar.getByRole("button", { name: "alpha.ts", exact: true })).toBeVisible()
  await expect(sidebar.getByRole("button", { name: "beta.ts", exact: true })).toBeVisible()

  await page.locator('[data-component="composer-editor"]').click()
  await page.keyboard.press("Control+,")
  const settings = page.getByTestId("settings-screen")
  const files = settings.getByRole("switch", { name: "Show Files", exact: true })
  await expect(files).toBeChecked()
  await expect(settings.getByRole("switch", { name: "Show Review", exact: true })).toBeChecked()
  await files.press("Space")
  await expect(files).not.toBeChecked()
  await page.locator("[data-titlebar-tab-slot]", { hasText: title }).click()
  await expectSessionTitle(page, title)

  await expect(page.locator("#session-side-panel-review-tab")).toHaveAttribute("aria-selected", "true")
  await expect(sidebar.getByRole("button", { name: "alpha.ts", exact: true })).toBeVisible()
  await sidebar.getByRole("button", { name: "beta.ts", exact: true }).click()
  await expect(selected).toHaveText("beta.ts")
  await page.screenshot({ path: testInfo.outputPath("review-tree-files-hidden.png") })

  const filter = sidebar.getByLabel("Filter files", { exact: true })
  await filter.fill("alpha")
  await expect(sidebar.getByRole("button", { name: "beta.ts", exact: true })).toHaveCount(0)
  await sidebar.getByRole("button", { name: "alpha.ts", exact: true }).click()
  await expect(selected).toHaveText("alpha.ts")
  await page.screenshot({ path: testInfo.outputPath("review-filter-files-hidden.png") })
  await filter.fill("")
  await sidebar.getByRole("button", { name: "beta.ts", exact: true }).click()
  await expect(selected).toHaveText("beta.ts")
  await page.reload()
  await expectSessionTitle(page, title)
  await expect(sidebar.getByRole("button", { name: "alpha.ts", exact: true })).toBeVisible()
  await expect(sidebar.getByRole("button", { name: "beta.ts", exact: true })).toBeVisible()
  await expect(selected).toHaveText("beta.ts")
})

test("withdraws each delivery summary, collapses the empty footer, and restores both", async ({ page }) => {
  const id = "ses_delivery_visibility"
  const userID = "msg_delivery_visibility_user"
  const candidateID = "msg_delivery_visibility_candidate"
  const title = "Delivery summary visibility"
  const candidate = "The revised document is ready for review."

  const { editor } = await openSession(page, {
    name: title,
    sessions: [
      { id, title, mode: "work", workSummary: { deliveryState: "review_pending", candidateMessageID: candidateID } },
    ],
    pageMessages: () => ({
      items: [
        userMessage([userText("Revise the document.")], { id: userID }),
        {
          ...assistantMessage(
            [
              toolPart("prt_delivery_visibility_edit", "edit", "completed", { filePath: "document.md" }),
              textPart("prt_delivery_visibility_text", candidate),
            ],
            { id: candidateID, parentID: userID },
          ),
          needsContinuation: false,
        },
      ],
    }),
  })

  const footer = page.locator(`[data-message-id="${userID}"] [data-slot="session-response-delivery"]`)
  const actions = footer.getByRole("button", { includeHidden: true })
  const settings = page.getByTestId("settings-screen")

  const setDisplay = async (checked: boolean, ...names: string[]) => {
    await editor.click()
    await page.keyboard.press("Control+,")

    for (const name of names) {
      const toggle = settings.getByRole("switch", { name, exact: true })
      await toggle.press("Space")
      await expect(toggle).toBeChecked({ checked })
    }

    await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(id)}"]`).click()
    await expectSessionTitle(page, title)
  }

  await expect(footer).toBeVisible()
  await expect(footer.locator('[data-slot="review-delivery-count"]')).toHaveText("1 file changed")
  await expect(actions).toHaveText(["document.md", "View diff", "Work artifact"])
  await setDisplay(false, "Show Review")
  await expect(footer).toBeVisible()
  await expect(actions).toHaveText(["Work artifact"])

  await setDisplay(false, "Show Artifacts")
  await expect(page.getByText(candidate, { exact: true })).toBeVisible()
  await expect(footer).toHaveCount(1)
  await expect(actions).toHaveCount(0)
  await expect.poll(() => footer.evaluate((element) => element.getClientRects().length)).toBe(0)

  await setDisplay(true, "Show Review", "Show Artifacts")
  await expect(footer).toBeVisible()
  await expect(footer.locator('[data-slot="review-delivery-count"]')).toHaveText("1 file changed")
  await expect(actions).toHaveText(["document.md", "View diff", "Work artifact"])
})

test("delivery summary focuses the exact file for both filename and View diff actions", async ({ page }) => {
  const userID = "msg_100_delivery_exact_user"

  await openSession(page, {
    name: "ReviewDeliveryExact",
    directory: "/changes/review",
    project: { id: "proj_delivery_exact", canonical: "/changes/review", worktree: "/changes/review", vcs: "git" },
    sessions: [{ id: "ses_delivery_exact", title: "ReviewDeliveryExact" }],
    vcsDiff: [fileDiff("aaa.ts"), fileDiff("src/target.ts")],
    pageMessages: () => ({
      items: [
        userMessage([userText("Update src/target.ts", { id: "prt_delivery_exact_user" })], { id: userID }),
        {
          ...assistantMessage(
            [
              toolPart(
                "prt_delivery_exact_edit",
                "edit",
                "completed",
                { path: "src/target.ts", oldString: "before", newString: "after" },
                { metadata: { files: [fileDiff("src/target.ts")] }, output: "Edited src/target.ts" },
              ),
              textPart("prt_delivery_exact_text", "Edited src/target.ts."),
            ],
            { id: "msg_101_delivery_exact_assistant", parentID: userID },
          ),
          needsContinuation: false,
        },
      ],
    }),
  })

  const summary = page.locator(`[data-message-id="${userID}"] [data-component="review-delivery-summary"]`)
  const activeName = page.locator('#review-panel [data-slot="session-review-v2-file-name"]')

  await expect(summary.locator('[data-slot="review-delivery-count"]')).toHaveText("1 file changed")
  await summary.getByRole("button", { name: "View diff", exact: true }).click()
  await expect(activeName).toHaveText("target.ts")

  await page.locator("#review-panel").getByRole("button", { name: "aaa.ts" }).click()
  await expect(activeName).toHaveText("aaa.ts")

  await summary.getByRole("button", { name: "src/target.ts", exact: true }).click()
  await expect(activeName).toHaveText("target.ts")
})

function completedDelivery(userID: string, created: number, files: readonly string[]): SessionMessageInfo[] {
  return [
    userMessage([userText(`Update ${files.join(", ")}`)], { id: userID, created }),
    {
      ...assistantMessage(
        [
          ...files.map((path, index) =>
            toolPart(
              `prt_${userID}_${index}`,
              "edit",
              "completed",
              { path },
              {
                metadata: { files: [fileDiff(path)] },
              },
            ),
          ),
          textPart(`prt_${userID}_text`, `Updated ${files.join(", ")}.`),
        ],
        { id: `${userID}_assistant`, parentID: userID, created: created + 1_000 },
      ),
      needsContinuation: false,
    },
  ]
}

function reviewDelivery(page: Page, userID: string) {
  return page.locator(`[data-message-id="${userID}"] [data-component="review-delivery-summary"]`)
}

for (const width of [1440, 390]) {
  test(`delivery summary scopes older changes and reports missing files at ${width}px`, async ({ page }) => {
    const sessionID = "ses_delivery_history"
    const past = "msg_100_delivery_past_user"
    const latest = "msg_200_delivery_now_user"
    const requests: (string | null)[] = []

    await page.setViewportSize({ width, height: 900 })
    await openSession(page, {
      name: "ReviewDeliveryHistory",
      sessions: [{ id: sessionID, title: "ReviewDeliveryHistory" }],
      vcsDiff: [fileDiff("working.ts")],
      pageMessages: () => ({
        items: [
          ...completedDelivery(past, 1_700_000_000_000, ["past.ts", "vanished.ts"]),
          ...completedDelivery(latest, 1_700_000_100_000, ["now.ts"]),
        ],
      }),
    })

    await page.route(
      (url) => url.pathname === `/api/session/${sessionID}/diff`,
      (route) => {
        const from = new URL(route.request().url()).searchParams.get("from")
        requests.push(from)

        return route.fulfill({ json: { data: [fileDiff(from === past ? "past.ts" : "now.ts")] } })
      },
    )

    const summary = reviewDelivery(page, past)
    const active = page.locator('#review-panel [data-slot="session-review-v2-file-name"]')
    const narrowFile = page.locator('[data-slot="session-review-list"] [data-file="past.ts"]')
    const notice = page.locator('[data-slot="review-delivery-missing"]')
    const views = page.getByRole("tablist", { name: "Session view", exact: true })
    const historical = page.getByRole("button", { name: "Selected response changes", exact: true })

    await summary.getByRole("button", { name: "Show modified files", exact: true }).click()
    await summary.getByRole("button", { name: "past.ts", exact: true }).click()

    if (width === 390) {
      await expect(views.getByRole("tab", { name: "Changes", exact: true })).toHaveAttribute("aria-selected", "true")
      await expect(narrowFile).toHaveAttribute("data-selected", "")
      await views.getByRole("tab", { name: "Session", exact: true }).click()
    } else {
      await expect(active).toHaveText("past.ts")
    }

    expect(requests).toContain(past)

    await summary.getByRole("button", { name: "vanished.ts", exact: true }).click()
    await expect(notice.getByRole("status")).toContainText("vanished.ts")
    await expect(active).toHaveCount(0)
    await expect(narrowFile).toHaveCount(0)
    await notice.getByRole("button", { name: "Show available changes", exact: true }).click()
    await expect(notice).toHaveCount(0)

    if (width === 390) {
      await expect(narrowFile).toBeVisible()

      return
    }

    await expect(active).toHaveText("past.ts")
    await expect(historical).toBeVisible()
    const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    await openSidePanel(page, "Review")
    await expect(historical).toBeVisible()
    await expect(active).toHaveText("past.ts")
    await historical.click()
    await page.getByRole("option", { name: "Last turn changes", exact: true }).click()
    await expect(active).toHaveText("now.ts")
    expect(requests.at(-1)).toBeNull()
  })
}

for (const action of ["target.ts", "View diff"]) {
  test(`delivery summary ${action} falls back to the response from a clean worktree`, async ({ page }) => {
    const sessionID = "ses_delivery_clean"
    const userID = "msg_100_delivery_clean_user"
    const requests: (string | null)[] = []

    await openSession(page, {
      name: "ReviewDeliveryClean",
      sessions: [{ id: sessionID, title: "ReviewDeliveryClean" }],
      vcsDiff: [],
      pageMessages: () => ({ items: completedDelivery(userID, 1_700_000_000_000, ["target.ts"]) }),
    })
    await page.route(
      (url) => url.pathname === `/api/session/${sessionID}/diff`,
      (route) => {
        requests.push(new URL(route.request().url()).searchParams.get("from"))

        return route.fulfill({ json: { data: [fileDiff("target.ts")] } })
      },
    )

    await reviewDelivery(page, userID).getByRole("button", { name: action, exact: true }).click()
    await expect(page.locator('#review-panel [data-slot="session-review-v2-file-name"]')).toHaveText("target.ts")
    expect(requests).toContain(userID)
  })
}

test("delivery summary only opens current changes for Mercurial history after explicit opt-in", async ({ page }) => {
  const a = "msg_100_delivery_hg_old"
  const b = "msg_200_delivery_hg_new"
  const working = fileDiff("shared.ts")

  await openSession(page, {
    name: "ReviewDeliveryMercurial",
    project: { vcs: "hg" },
    vcsDiff: [{ ...working, patch: working.patch.replace("'after'", "'WORKING_ONLY'") }],
    pageMessages: () => ({
      items: [
        ...completedDelivery(a, 1_700_000_000_000, ["shared.ts"]),
        ...completedDelivery(b, 1_700_000_100_000, ["shared.ts"]),
      ],
    }),
  })

  await reviewDelivery(page, a).getByRole("button", { name: "shared.ts", exact: true }).click()
  const panel = page.locator("#review-panel")
  const notice = panel.locator('[data-slot="review-delivery-missing"]')
  const bytes = panel.getByText("WORKING_ONLY", { exact: true })

  await expect(notice.getByRole("status")).toContainText("shared.ts")
  await expect(bytes).toHaveCount(0)
  await notice.getByRole("button", { name: "Show current changes", exact: true }).click()
  await expect(bytes).toBeVisible()
})

test("delivery summary retries a failed history read at the same user message", async ({ page }) => {
  const sessionID = "ses_delivery_retry"
  const a = "msg_100_delivery_retry_old"
  const b = "msg_200_delivery_retry_new"
  const requests: (string | null)[] = []
  const failure = Schema.encodeSync(UnknownError)(new UnknownError({ message: "Snapshot read failed" }))
  const state = { offline: true }

  await openSession(page, {
    name: "ReviewDeliveryRetry",
    sessions: [{ id: sessionID, title: "ReviewDeliveryRetry" }],
    vcsDiff: [fileDiff("current.ts")],
    pageMessages: () => ({
      items: [
        ...completedDelivery(a, 1_700_000_000_000, ["past.ts"]),
        ...completedDelivery(b, 1_700_000_100_000, ["current.ts"]),
      ],
    }),
  })
  await page.route(
    (url) => url.pathname === `/api/session/${sessionID}/diff`,
    (route) => {
      requests.push(new URL(route.request().url()).searchParams.get("from"))

      return state.offline
        ? route.fulfill({ status: 500, json: failure })
        : route.fulfill({ json: { data: [fileDiff("past.ts")] } })
    },
  )

  await reviewDelivery(page, a).getByRole("button", { name: "past.ts", exact: true }).click()
  const panel = page.locator("#review-panel")
  const alert = panel.getByRole("alert")

  await expect(alert).toContainText("Snapshot read failed")
  await expect(panel.locator('[data-slot="review-delivery-missing"]')).toHaveCount(0)
  state.offline = false
  await alert.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(alert).toHaveCount(0)
  await expect(panel.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("past.ts")
  expect(requests).toEqual([a, a])
})

test("delivery summary uses the original Location after moving before the next prompt", async ({ page }) => {
  const sessionID = "ses_delivery_moved"
  const userID = "msg_100_delivery_move_user"
  const root = "/changes/review"
  const original = `${root}/packages/a`
  const destination = `${root}/packages/b`
  const projectID = "proj_delivery_moved"
  const requests: (string | null)[] = []

  await openSession(page, {
    name: "ReviewDeliveryMoved",
    directory: destination,
    project: { id: projectID, worktree: root, canonical: root, vcs: "git" },
    sessions: [{ id: sessionID, title: "ReviewDeliveryMoved", subpath: "packages/b" }],
    vcsDiff: [fileDiff("packages/b/src/target.ts")],
    pageMessages: () => ({
      items: [
        ...completedDelivery(userID, 1_700_000_000_000, ["src/target.ts"]),
        { id: "msg_110_delivery_idle", type: "idle", outcome: "succeeded", time: { created: 1_700_000_010_000 } },
        {
          id: "msg_120_delivery_move",
          type: "location-switched",
          time: { created: 1_700_000_020_000 },
          location: { directory: destination },
          previous: { location: { directory: original }, projectID, subpath: "packages/a" },
          projectID,
          subpath: "packages/b",
        },
      ],
    }),
  })
  await page.route(
    (url) => url.pathname === `/api/session/${sessionID}/diff`,
    (route) => {
      requests.push(new URL(route.request().url()).searchParams.get("from"))

      return route.fulfill({
        json: { data: [fileDiff("packages/a/other/target.ts"), fileDiff("packages/a/src/target.ts")] },
      })
    },
  )

  await reviewDelivery(page, userID).getByRole("button", { name: "src/target.ts", exact: true }).click()
  const panel = page.locator("#review-panel")

  await expect(panel.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("target.ts")
  await expect(panel.locator('[data-slot="session-review-v2-file-path"]')).toContainText("packages/a/src")
  expect(requests).toContain(userID)
})

test("delivery summary maps subfolder session paths to repository Git diff keys directly", async ({ page }) => {
  const sessionID = "ses_delivery_subfolder"
  const userID = "msg_100_delivery_subfolder_user"
  const turnDiffRequests: string[] = []

  page.on("request", (request) => {
    const url = new URL(request.url())

    if (url.pathname === `/api/session/${sessionID}/diff`) turnDiffRequests.push(url.pathname + url.search)
  })

  await openSession(page, {
    name: "ReviewDeliverySubfolder",
    directory: "/changes/review/packages/app",
    project: { id: "proj_delivery_subfolder", canonical: "/changes/review", worktree: "/changes/review", vcs: "git" },
    sessions: [{ id: sessionID, title: "ReviewDeliverySubfolder" }],
    vcsDiff: [fileDiff("packages/app/aaa.ts"), fileDiff("packages/app/src/target.ts")],
    pageMessages: () => ({
      items: [
        userMessage([userText("Update src/target.ts in subfolder", { id: "prt_subfolder_user" })], { id: userID }),
        {
          ...assistantMessage(
            [
              toolPart(
                "prt_subfolder_edit",
                "edit",
                "completed",
                { path: "src/target.ts" },
                { metadata: { files: [fileDiff("src/target.ts")] } },
              ),
              textPart("prt_subfolder_text", "Edited src/target.ts."),
            ],
            { id: "msg_101_delivery_subfolder_assistant", parentID: userID },
          ),
          needsContinuation: false,
        },
      ],
    }),
  })

  const summary = page.locator(`[data-message-id="${userID}"] [data-component="review-delivery-summary"]`)
  const activeName = page.locator('#review-panel [data-slot="session-review-v2-file-name"]')

  await summary.getByRole("button", { name: "src/target.ts", exact: true }).click()
  await expect(activeName).toHaveText("target.ts")
  expect(turnDiffRequests).toEqual([])
})

test("delivery summary deduplicates aliased write paths to a single changed file", async ({ page }) => {
  const userID = "msg_100_delivery_alias_user"

  await openSession(page, {
    name: "ReviewDeliveryAlias",
    directory: "/changes/review",
    sessions: [{ id: "ses_delivery_alias", title: "ReviewDeliveryAlias" }],
    vcsDiff: [fileDiff("src/target.ts")],
    pageMessages: () => ({
      items: [
        userMessage([userText("Write the same file via aliased paths", { id: "prt_alias_user" })], { id: userID }),
        {
          ...assistantMessage(
            [
              toolPart(
                "prt_alias_write_1",
                "write",
                "completed",
                { path: "src/target.ts", content: "step 0" },
                { output: "Wrote file successfully: src/target.ts" },
              ),
              toolPart(
                "prt_alias_write_2",
                "write",
                "completed",
                { path: "src/../src/target.ts", content: "step 1" },
                { output: "Wrote file successfully: src/target.ts" },
              ),
              textPart("prt_alias_text", "Updated src/target.ts twice."),
            ],
            { id: "msg_101_delivery_alias_assistant", parentID: userID },
          ),
          needsContinuation: false,
        },
      ],
    }),
  })

  const summary = page.locator(`[data-message-id="${userID}"] [data-component="review-delivery-summary"]`)

  await expect(summary.locator('[data-slot="review-delivery-count"]')).toHaveText("1 file changed")
  await expect(summary.locator('[data-slot="review-delivery-file"]')).toHaveText("src/target.ts")
  await expect(summary.locator('[data-slot="review-delivery-toggle"]')).toHaveCount(0)
})

test("names a single change source and keeps the review header rows at 48px", async ({ page }) => {
  // Turn changes are offered only for Git, so another VCS offers one source.
  await openSession(page, { name: "ReviewHeader", project: { vcs: "hg" }, vcsDiff: [fileDiff("src/alpha.ts")] })
  await openSidePanel(page, "Review")
  const panel = page.locator("#review-panel")
  const toggle = panel.getByRole("button", { name: "Toggle file tree" })
  const header = panel.locator('[data-slot="session-review-v2-sidebar-header"]')
  const toolbar = panel.locator('[data-slot="session-review-v2-toolbar"]')

  await expect(header.getByText("Git changes", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Git changes" })).toHaveCount(0)
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(header).toHaveCSS("height", "48px")
  await expect(toolbar).toHaveCSS("height", "48px")

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(toolbar.getByText("Git changes", { exact: true })).toBeVisible()
  await expect(toolbar).toHaveCSS("height", "48px")

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(header).toHaveCSS("height", "48px")
  await expect(toolbar).toHaveCSS("height", "48px")
})

for (const direction of ["ltr", "rtl"] as const) {
  test(`review toggle stays at the header edge in ${direction}`, async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 })
    await openSession(page, { name: "ReviewToggle" })
    await page.locator("html").evaluate((element, dir) => element.setAttribute("dir", dir), direction)

    const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
    const panel = page.locator("#review-panel")
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    const closed = (await toggle.boundingBox())!
    const header = (await page.locator("[data-session-title]").boundingBox())!
    expect(closed.y).toBeGreaterThanOrEqual(header.y)
    expect(closed.y + closed.height).toBeLessThanOrEqual(header.y + header.height)

    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-expanded", "true")
    await expect(panel).toHaveAttribute("aria-hidden", "false")
    await expect(toggle).toHaveCount(1)
    await expect.poll(() => toggle.boundingBox()).toEqual(closed)
    await expect
      .poll(async () => {
        const box = (await panel.boundingBox())!

        return (
          closed.x >= box.x &&
          closed.x + closed.width <= box.x + box.width &&
          closed.y >= box.y &&
          closed.y + closed.height <= box.y + 52
        )
      })
      .toBe(true)

    for (const control of [
      panel.locator('[data-slot="session-side-panel-actions"]'),
      panel.getByRole("button", { name: "Add tab", exact: true }),
    ]) {
      await expect
        .poll(async () => {
          const box = await control.boundingBox()

          return box ? box.y + box.height / 2 : undefined
        })
        .toBe(closed.y + closed.height / 2)
    }

    await toggle.press("Enter")
    await expect(toggle).toHaveAttribute("aria-expanded", "false")
    await expect(toggle).toBeFocused()
    await expect.poll(() => toggle.boundingBox()).toEqual(closed)
    await expect(panel).toBeHidden()

    // Pause in the same task as each click so even the first painted state can be inspected.
    for (const opened of [true, false]) {
      await toggle.evaluate((element) => {
        // SAFETY: `toggle` is the review toggle, a button.
        const button = element as HTMLButtonElement
        button.click()
        document
          .getAnimations()
          .filter((animation) => animation.timeline instanceof DocumentTimeline)
          .forEach((animation) => animation.pause())
      })
      await expect(toggle).toHaveAttribute("aria-expanded", String(opened))
      await expect(panel).toHaveAttribute("aria-hidden", String(!opened))

      for (const progress of [0.25, 0.8]) await expectHeaderClearOfToggle(page, toggle, progress)
      await page.evaluate(() =>
        document
          .getAnimations()
          .filter((animation) => animation.timeline instanceof DocumentTimeline)
          .forEach((animation) => animation.finish()),
      )
    }

    await expect(panel).toBeHidden()
  })
}

async function dragThumb(page: Page, thumb: Locator, dx: number) {
  await expect(thumb).toBeVisible()
  const box = (await thumb.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2)
  await page.mouse.up()
}

async function statusInset(status: Locator, side: "left" | "right") {
  return status.evaluate((element, side) => {
    const viewport = element.closest<HTMLElement>(".scroll-view__viewport")!.getBoundingClientRect()
    const box = element.getBoundingClientRect()

    return side === "right" ? viewport.right - box.right : box.left - viewport.left
  }, side)
}

function filesystemEvent(directory: string, file: string, event: "add" | "change" | "unlink"): OmnixaEvent {
  return {
    id: `evt_${file}_${event}`,
    created: 1,
    type: "filesystem.changed",
    location: { directory },
    data: { file, event },
  }
}

async function expectHeaderClearOfToggle(page: Page, toggle: Locator, progress: number) {
  const geometry = await page.locator('[data-slot="session-chat-panel"]').evaluate((chat, progress) => {
    const row = chat.parentElement!

    const animations = row
      .getAnimations({ subtree: true })
      .filter((animation) => animation.timeline instanceof DocumentTimeline)

    const width = animations.find(
      (animation) => animation instanceof CSSTransition && animation.transitionProperty === "width",
    )!

    animations.forEach((animation) => {
      animation.pause()
      animation.currentTime = Number(width.effect!.getTiming().duration) * progress
    })
    const chatBounds = chat.getBoundingClientRect()
    const panelBounds = document.querySelector("#review-panel")!.getBoundingClientRect()

    return {
      row: row.getBoundingClientRect().width,
      panelWidth: panelBounds.width,
      gap:
        getComputedStyle(row).direction === "rtl"
          ? chatBounds.left - panelBounds.right
          : panelBounds.left - chatBounds.right,
      contentOpacity: Number(getComputedStyle(document.querySelector('[data-slot="session-review-content"]')!).opacity),
      panels: chatBounds.width + panelBounds.width + parseFloat(getComputedStyle(row).columnGap),
    }
  }, progress)

  expect(geometry.gap).toBeCloseTo(8, 1)

  if (geometry.panelWidth > 0) expect(Math.abs(geometry.row - geometry.panels)).toBeLessThanOrEqual(1)

  if (progress === 0.25) {
    expect(geometry.contentOpacity).toBeGreaterThan(0)
    expect(geometry.contentOpacity).toBeLessThan(1)
  }

  const clip = (await toggle.boundingBox())!
  // Header contents must make no difference to the pixels behind the fixed toggle.
  const visible = await page.screenshot({ clip })

  const hidden = await page.screenshot({
    clip,
    style: ".session-review-v2-tabs-bar { visibility: hidden !important; }",
  })

  await test.info().attach(`review-header-visible-${progress}.png`, { body: visible, contentType: "image/png" })
  await test.info().attach(`review-header-hidden-${progress}.png`, { body: hidden, contentType: "image/png" })
  expect(visible).toEqual(hidden)
}

test("WK07 WorkArtifactPanel renders Markdown table and Mermaid SVG, diffs with expectedFileDigest, and refreshes Diff on 409", async ({
  page,
}) => {
  const candidate = [
    "# Sync PRD",
    "",
    "| Metric | Target |",
    "| :--- | :--- |",
    "| Latency | < 50ms |",
    "",
    "```mermaid",
    "flowchart LR",
    "  Draft --> Review",
    "```",
    "",
  ].join("\n")

  const initialDisk = "# Existing PRD\n\nPrevious baseline.\n"
  const changedDisk = "# Existing PRD\n\nModified on disk externally.\n"
  const candidateDigest = sha256Hex(candidate)
  const appliedDigests: (string | undefined)[] = []
  const state = { disk: initialDisk, writes: 0 }

  await openSession(page, {
    name: "Work Three View Diff",
    sessions: [
      {
        id: "ses_wk07_diff",
        title: "Work Three View Diff",
        mode: "work",
        workContract: {
          source: "ad-hoc",
          contractVersion: 1,
          output: {
            outputType: "markdown",
            artifact: { title: "Sync PRD", filename: "prd.md", relativeDir: "docs" },
          },
        },
      },
    ],
    pageMessages: () => ({
      items: [
        { id: "msg_wk07_u1", type: "user", text: "Draft Sync PRD", time: { created: 1 } },
        {
          id: "msg_wk07_a1",
          type: "assistant",
          agent: "work-orchestrator",
          model: { providerID: "fixture", id: "fixture" },
          time: { created: 2, completed: 3 },
          content: [{ id: "part_wk07_a1", type: "text", text: candidate, time: { created: 2, completed: 3 } }],
        },
      ],
    }),
    fileContent: () => state.disk,
    onArtifactApply(input) {
      appliedDigests.push(input.expectedFileDigest)
      const currentDigest = sha256Hex(state.disk)

      if (!input.overwrite || input.expectedFileDigest !== currentDigest) {
        return new ConflictError({
          resource: input.relativePath,
          message: "Disk file changed before overwrite (expectedFileDigest mismatch)",
        })
      }

      state.disk = candidate
      state.writes++

      return {
        id: "art_wk07",
        sessionID: input.sessionID,
        messageID: input.messageID,
        contentDigest: candidateDigest,
        fileDigest: candidateDigest,
        kind: "document",
        title: input.title,
        mediaType: "text/markdown",
        relativePath: input.relativePath,
        status: "available",
        createdAt: 1,
        updatedAt: state.writes,
      }
    },
  })

  await openSidePanel(page, "Artifacts")
  const artifact = page.getByRole("region", { name: "Work artifact", exact: true })
  const viewTabs = artifact.getByRole("tablist", { name: "Artifact view mode", exact: true })
  await expect(viewTabs.getByRole("tab", { name: "Rendered", exact: true })).toHaveAttribute("aria-selected", "true")

  const preview = artifact.locator('[data-slot="artifact-preview"]')
  await expect(preview.locator("table")).toContainText("Latency")
  await expect(preview.locator("table")).toContainText("< 50ms")
  await expect(preview.locator('svg[id^="markdown-mermaid-"]').first()).toBeVisible()

  await viewTabs.getByRole("tab", { name: "Source", exact: true }).click()
  await expect(viewTabs.getByRole("tab", { name: "Source", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(preview.locator('[data-component="file"][data-mode="text"]')).toBeVisible()

  await viewTabs.getByRole("tab", { name: "Diff", exact: true }).click()
  await expect(viewTabs.getByRole("tab", { name: "Diff", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(preview.locator('[data-component="file"][data-mode="diff"]')).toBeVisible()
  await expect(artifact.getByRole("button", { name: "Overwrite file", exact: true })).toBeEnabled()

  // Simulate external disk change after user inspected Diff.
  state.disk = changedDisk
  await artifact.getByRole("button", { name: "Overwrite file", exact: true }).click()

  await expect.poll(() => appliedDigests.length).toBe(1)
  expect(appliedDigests[0]).toBe(sha256Hex(initialDisk))
  await expect(artifact.getByRole("button", { name: "Overwrite file", exact: true })).toBeEnabled()
  await expect(artifact.getByRole("status")).toHaveText("The file differs from this candidate.")

  // Second overwrite sends the refreshed expectedFileDigest and succeeds.
  await artifact.getByRole("button", { name: "Overwrite file", exact: true }).click()
  await expect.poll(() => appliedDigests.length).toBe(2)
  expect(appliedDigests[1]).toBe(sha256Hex(changedDisk))
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
  expect(state.writes).toBe(1)
})

test("WK08 S9A WorkReview gates requireReview apply, inserts change prompt, detects stale drafts, and persists across reload", async ({
  page,
}) => {
  const directory = "C:/Omnixa/WorkReviewFlow"
  const sessionID = "ses_wk08_review"
  const v1 = "# Official Notice v1\n\nFirst draft content.\n"
  const v2 = "# Official Notice v2\n\nRevised final notice.\n"
  const digest1 = sha256Hex(v1)
  const digest2 = sha256Hex(v2)
  const transport = await installSseTransport(page, { server: SERVER, retry: 20 })

  const messages: SessionMessageInfo[] = [
    { id: "msg_wk08_u1", type: "user", text: "Draft official notice", time: { created: 1 } },
    {
      id: "msg_wk08_a1",
      type: "assistant",
      agent: "work-orchestrator",
      model: { providerID: "fixture", id: "fixture" },
      time: { created: 2, completed: 3 },
      needsContinuation: false,
      content: [{ type: "text", text: v1 }],
    },
  ]

  type ReviewFlowState = {
    review: WorkReviewReview | undefined
    disk: string | undefined
    writes: number
  }

  const state: ReviewFlowState = {
    review: undefined,
    disk: undefined,
    writes: 0,
  }

  await openSession(page, {
    name: "Work Review Flow",
    directory,
    sessions: [
      {
        id: sessionID,
        title: "Work Review Flow",
        mode: "work",
        workContract: {
          source: "preset",
          contractVersion: 1,
          presetID: "preset_wk08_notice",
          revision: "a".repeat(64),
          requireReview: true,
          output: {
            outputType: "markdown",
            artifact: { title: "Official Notice", filename: "notice.md", relativeDir: "docs" },
          },
        },
      },
    ],
    pageMessages: () => ({ items: messages }),
    workArtifactStatus: { [sessionID]: { requireReview: true } },
    fileContent: () => state.disk,
    fileReadAnswer: (path) =>
      state.disk === undefined
        ? {
            status: 404,
            body: Schema.encodeSync(FileNotFoundError)(new FileNotFoundError({ path, message: "Missing" })),
          }
        : undefined,
    onWorkArtifactReview({ body }) {
      const digest = body.messageID === "msg_wk08_a2" ? digest2 : digest1
      const at = Date.now()

      if (body.action === "submit") {
        state.review = { contractVersion: 1, state: "open", artifactRevision: digest, updatedAt: at }

        return state.review
      }

      if (body.action === "request_changes" && state.review?.state === "open") {
        state.review = { contractVersion: 1, state: "fix_requested", artifactRevision: digest, updatedAt: at }

        return state.review
      }

      if (body.action === "respond" && state.review?.state === "fix_requested") {
        state.review = {
          contractVersion: 1,
          state: "responded",
          artifactRevision: state.review.artifactRevision,
          updatedAt: at,
        }

        return state.review
      }

      if (body.action === "re_review" && state.review?.state === "responded") {
        state.review = {
          contractVersion: 1,
          state: "open",
          artifactRevision: state.review.artifactRevision,
          updatedAt: at,
        }

        return state.review
      }

      if (body.action === "approve" && state.review?.state === "open") {
        state.review = { contractVersion: 1, state: "resolved", artifactRevision: digest, updatedAt: at }

        return state.review
      }

      if (body.action === "reopen" && state.review?.state === "resolved") {
        state.review = {
          contractVersion: 1,
          state: "open",
          artifactRevision: state.review.artifactRevision,
          reopenedFrom: "resolved",
          updatedAt: at,
        }

        return state.review
      }

      return new ConflictError({ resource: sessionID, message: `Unexpected transition ${body.action}` })
    },
    onArtifactApply(input) {
      if (state.review?.state !== "resolved" || state.review.artifactRevision !== input.expectedContentDigest) {
        return new ConflictError({ resource: sessionID, message: "Review must be resolved for current draft" })
      }

      state.disk = input.messageID === "msg_wk08_a2" ? v2 : v1
      state.writes++

      return {
        id: "art_wk08",
        sessionID: input.sessionID,
        messageID: input.messageID,
        contentDigest: input.expectedContentDigest,
        fileDigest: input.expectedContentDigest,
        kind: "document",
        title: input.title,
        mediaType: "text/markdown",
        relativePath: input.relativePath,
        status: "available",
        createdAt: 1,
        updatedAt: state.writes,
      }
    },
  })

  await transport.waitForConnection()
  await openSidePanel(page, "Artifacts")
  const artifact = page.getByRole("region", { name: "Work artifact", exact: true })
  const review = artifact.getByRole("group", { name: "Deliverable review", exact: true })
  const apply = artifact.getByRole("button", { name: "Apply", exact: true })

  await expect(review.getByText("Review required", { exact: true })).toBeVisible()
  await expect(review.getByText("None", { exact: true })).toBeVisible()
  await expect(apply).toBeDisabled()

  await review.getByRole("button", { name: "Submit for review", exact: true }).click()
  await expect(review.getByText("In review", { exact: true })).toBeVisible()
  await expect(apply).toBeDisabled()

  await review.getByRole("button", { name: "Request changes", exact: true }).click()
  await expect(review.getByText("Changes requested", { exact: true })).toBeVisible()
  await expect(page.locator('[data-component="composer-editor"]')).toContainText(
    'Please revise "Official Notice" based on the following review feedback:',
  )
  await expect(apply).toBeDisabled()

  // New assistant revision arrives and renders derived stale state while locking Apply.
  messages.push({
    id: "msg_wk08_a2",
    type: "assistant",
    agent: "work-orchestrator",
    model: { providerID: "fixture", id: "fixture" },
    time: { created: 4, completed: 5 },
    needsContinuation: false,
    content: [{ type: "text", text: v2 }],
  })

  for (const event of [
    {
      id: "evt_wk08_step_start",
      created: 4,
      type: "session.step.started",
      location: { directory },
      durable: { aggregateID: sessionID, seq: 10, version: 1 },
      data: {
        sessionID,
        assistantMessageID: "msg_wk08_a2",
        agent: "work-orchestrator",
        model: { providerID: "fixture", id: "fixture" },
        started: 4,
      },
    },
    {
      id: "evt_wk08_text_start",
      created: 4,
      type: "session.text.started",
      location: { directory },
      durable: { aggregateID: sessionID, seq: 11, version: 1 },
      data: { sessionID, assistantMessageID: "msg_wk08_a2", ordinal: 0 },
    },
    {
      id: "evt_wk08_text_end",
      created: 5,
      type: "session.text.ended",
      location: { directory },
      durable: { aggregateID: sessionID, seq: 12, version: 1 },
      data: { sessionID, assistantMessageID: "msg_wk08_a2", ordinal: 0, text: v2 },
    },
    {
      id: "evt_wk08_step_end",
      created: 5,
      type: "session.step.ended",
      location: { directory },
      durable: { aggregateID: sessionID, seq: 13, version: 1 },
      data: {
        sessionID,
        assistantMessageID: "msg_wk08_a2",
        finish: "stop",
        cost: 0,
        tokens: { input: 10, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
    {
      id: "evt_wk08_step_complete",
      created: 5,
      type: "session.step.completed",
      location: { directory },
      durable: { aggregateID: sessionID, seq: 14, version: 1 },
      data: { sessionID, assistantMessageID: "msg_wk08_a2" },
    },
  ] satisfies OmnixaEvent[]) {
    await transport.send(event)
  }

  await expect(review.locator('[data-slot="artifact-review-stale"]')).toHaveText("Stale — re-review required")
  await expect(apply).toBeDisabled()

  await review.getByRole("button", { name: "Respond & re-open review", exact: true }).click()
  await expect(review.getByRole("button", { name: "Approve", exact: true })).toBeVisible()

  await review.getByRole("button", { name: "Approve", exact: true }).click()
  await expect(review.getByText("Approved", { exact: true })).toBeVisible()
  await expect(review.locator('[data-slot="artifact-review-stale"]')).toHaveCount(0)
  await expect(apply).toBeEnabled()

  await apply.click()
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
  expect(state.writes).toBe(1)
  expect(state.disk).toBe(v2)

  // Persisted receipt & review state survive full reload.
  await page.reload()
  await openSidePanel(page, "Artifacts")
  await expect(review.getByText("Approved", { exact: true })).toBeVisible()
  await expect(artifact.getByRole("status")).toHaveText("Applied. The file matches this candidate.")
})

test("Review and Details retain diffs on refresh failure and expose an explicit retry", async ({ page }, testInfo) => {
  const state = { error: "Diff unavailable" }

  const workspace = await openSession(page, {
    name: "ReviewReadFailure",
    vcsDiff: [fileDiff("src/retained.ts")],
    vcsDiffError: () => state.error || undefined,
  })

  await openSidePanel(page, "Review")
  const review = page.locator("#review-panel")
  await expect(review.getByRole("alert")).toContainText("Diff unavailable")
  await expect(review.getByText("No changes", { exact: true })).toHaveCount(0)
  state.error = ""
  await review.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(review.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("retained.ts")
  await page
    .getByRole("contentinfo")
    .getByRole("button", { name: /^Main session location/ })
    .click()
  const details = page.locator('[data-component="session-summary-panel"]:visible')
  await expect(details).toContainText("1 Changed file")
  state.error = "Refresh failed"
  await workspace.push([filesystemEvent(workspace.directory, "src/retained.ts", "change")])
  await expect(review.getByRole("alert")).toContainText("Refresh failed")
  await expect(review.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("retained.ts")
  await expect(details.getByRole("alert")).toContainText("Refresh failed")
  await expect(details).toContainText("1 Changed file")
  await testInfo.attach("closure-visual-review-retained-diff-error.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-review-retained-diff-error.json", {
    body: JSON.stringify(
      await review.getByRole("alert").evaluate((element) => {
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
  state.error = ""
  await details.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(details.getByRole("alert")).toHaveCount(0)
  await expect(details).toContainText("1 Changed file")
  await expect(review.getByRole("alert")).toContainText("Refresh failed")
  await expect(review.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("retained.ts")
  await page.keyboard.press("Escape")
  await expect(details).toHaveCount(0)
  await review.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(review.getByRole("alert")).toHaveCount(0)
  await expect(review.locator('[data-slot="session-review-v2-file-name"]')).toHaveText("retained.ts")

  await page.setViewportSize({ width: 390, height: 844 })
  const views = page.getByRole("tablist", { name: "Session view", exact: true })
  await views.getByRole("tab", { name: "More...", exact: true }).click()
  await page
    .getByRole("dialog", { name: "More options", exact: true })
    .getByRole("button", { name: "Session details", exact: true })
    .click()
  const drawer = page.getByRole("dialog", { name: "Session details", exact: true })
  const panel = drawer.locator('[data-component="session-summary-panel"]')
  const changes = panel.getByRole("button", { name: /^1 Changed file/ })
  await expect(panel).toHaveAttribute("data-mobile", "true")
  await expect(changes).toBeVisible()
  state.error = "Drawer refresh failed"
  await workspace.push([
    { ...filesystemEvent(workspace.directory, "src/retained.ts", "change"), id: "evt_details_drawer_refresh_failure" },
  ])
  await expect(panel.getByRole("alert")).toContainText("Drawer refresh failed")
  await expect(changes).toBeVisible()
  state.error = ""
  await panel.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(panel.getByRole("alert")).toHaveCount(0)
  await expect(changes).toBeVisible()

  await changes.click()
  await expect(drawer).toBeHidden()
  await expect(views.getByRole("tab", { selected: true })).toHaveText("Changes")
  const mobileReview = page.locator('[data-slot="session-chat-panel"]')
  const mobileFile = mobileReview.locator('[data-slot="session-review-filename"]')
  await expect(mobileReview.locator('[data-component="session-review"]')).toBeVisible()
  await expect(mobileFile).toHaveText("retained.ts")
  state.error = "Narrow review refresh failed"
  await workspace.push([
    { ...filesystemEvent(workspace.directory, "src/retained.ts", "change"), id: "evt_narrow_review_refresh_failure" },
  ])
  await expect(mobileReview.getByRole("alert")).toContainText("Narrow review refresh failed")
  await expect(mobileFile).toHaveText("retained.ts")
  await testInfo.attach("closure-visual-review-narrow-error.png", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
  await testInfo.attach("closure-visual-review-narrow-error.json", {
    body: JSON.stringify(
      await mobileReview.getByRole("alert").evaluate((element) => {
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
  state.error = ""
  await mobileReview.getByRole("button", { name: "Retry", exact: true }).click()
  await expect(mobileReview.getByRole("alert")).toHaveCount(0)
  await expect(mobileFile).toHaveText("retained.ts")
})
