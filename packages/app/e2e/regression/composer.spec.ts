import { expect, test, type Locator, type Page } from "@playwright/test"
import { Schema } from "effect"
import { NO_PROVIDER, SERVER, T0, holdRoute, provider, sessionHref } from "../utils/app"
import { mockWorkspace, openDraft, openSession } from "../utils/workspace"
import { attachSession } from "../utils/side-panel"
import { installSseTransport } from "../utils/sse-transport"
import { expectSessionTitle } from "../utils/waits"
import { sampleExecutionSources } from "../utils/execution-source"

test.use({ permissions: ["clipboard-read", "clipboard-write"] })

test("SC03 keeps a target draft and attachments after its Shell closes and restores its final released view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const sourceID = "ses_sc03_source"
  const targetID = "ses_sc03_target"
  const otherSourceID = "ses_sc03_other_source"
  const targetDirectory = "/home/sc03-target"

  const targetLocation = { directory: targetDirectory }

  const writes: { path: string; directory: string; body: string }[] = []
  const uploads: URL[] = []
  const prompts: { sessionID: string; body: unknown }[] = []
  const effects: string[] = []
  const transport = await installSseTransport(page, { server: SERVER })
  page.on("request", (request) => {
    if (request.method() !== "POST") return

    const url = new URL(request.url())
    const path = url.pathname

    if (path === "/api/session" || path.endsWith("/interrupt")) effects.push(path)

    if (path === "/api/experimental/fs/write") uploads.push(url)
  })

  const workspace = await openSession(page, {
    name: "SC03 target memory",
    sessions: [
      { id: sourceID, title: "Source A", model: { providerID: "omnixa", id: "source-model" } },
      {
        id: targetID,
        title: "Target B",
        directory: targetDirectory,
        location: targetLocation,
        model: { providerID: "omnixa", id: "target-model" },
      },
      { id: otherSourceID, title: "Source C", model: { providerID: "omnixa", id: "source-model" } },
    ],
    provider: provider({ id: "source-model", name: "Source model" }, { id: "target-model", name: "Target model" }),
    pageMessages: (id) => ({
      items: [{ id: `msg_${id}`, type: "user", text: `History ${id}`, time: { created: T0 } }],
    }),
    onFileWrite: (write) => void writes.push(write),
    onPrompt: (prompt) => void prompts.push(prompt),
  })

  await transport.waitForConnection()
  const main = page.locator('[data-slot="session-chat-panel"]')
  const side = page.locator('[data-component="session-content-panel"]')

  const sideTab = page.locator(
    `[id="session-side-panel-view-tab-${encodeURIComponent(`${SERVER}\n${sourceID}`)}-session-${encodeURIComponent(`${SERVER}\n${targetID}`)}"]`,
  )

  await main.locator('[data-component="composer-editor"]').fill("Source draft stays A")

  const attach = async () => {
    await attachSession(page, { server: SERVER, sessionID: targetID, title: "Target B" })
    await expect(side.locator('[data-component="composer-editor"]')).toBeEditable()
  }

  await attach()
  await expect(page).toHaveURL(sessionHref(sourceID))
  await expect(main).toContainText(`History ${sourceID}`)
  await expect(side).toContainText(`History ${targetID}`)
  await side.locator('[data-component="composer-editor"]').fill("Target draft B")

  const transfer = await page.evaluateHandle(() => {
    const value = new DataTransfer()
    value.items.add(new File(["Target attachment"], "target.txt", { type: "text/plain" }))

    return value
  })

  await side.dispatchEvent("drop", { dataTransfer: transfer })
  await expect(side.locator('[data-component="composer-attachments"]')).toContainText("target.txt")
  await expect
    .poll(() => writes)
    .toEqual([
      {
        path: expect.stringMatching(/\/uploads\/[0-9a-f-]{36}\/target\.txt$/),
        directory: targetDirectory,
        body: "Target attachment",
      },
    ])

  expect(uploads).toHaveLength(1)
  expect(uploads[0]?.searchParams.get("location[directory]")).toBe(targetLocation.directory)
  await expect(main.locator('[data-component="composer-attachments"]')).toHaveCount(0)

  await page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(otherSourceID)}"])`).click()
  await expectSessionTitle(page, "Source C")
  await attach()
  await expect(side.locator('[data-component="composer-editor"]')).toHaveText("Target draft B")
  await side.locator('[data-component="composer-editor"]').fill("Shared target draft B")
  await page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(sourceID)}"])`).click()
  await expect(main.locator('[data-component="composer-editor"]')).toHaveText("Source draft stays A")
  await expect(side.locator('[data-component="composer-editor"]')).toHaveText("Shared target draft B")
  await expect(side.locator('[data-component="composer-attachments"]')).toContainText("target.txt")

  await page
    .locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(targetID)}"])`)
    .getByRole("button", { name: "Close tab", exact: true })
    .click()
  await expect(page).toHaveURL(sessionHref(sourceID))
  await expect(side.locator('[data-component="composer-editor"]')).toBeEditable()
  await side.locator('[data-component="composer-editor"]').fill("Final target draft B")
  expect(prompts).toEqual([])
  expect(effects).toEqual([])
  await sideTab.locator("..").getByRole("button", { name: "Close tab", exact: true }).click()
  await page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(otherSourceID)}"])`).click()
  await expect(side.locator('[data-component="composer-editor"]')).toHaveText("Final target draft B")
  const otherTab = page.locator("#review-panel").getByRole("tab").filter({ hasText: "Target B" })
  await otherTab.locator("..").getByRole("button", { name: "Close tab", exact: true }).click()
  await expect(side).toHaveCount(0)
  expect((await transport.connections()).filter((connection) => connection.endedAt === undefined)).toHaveLength(1)

  await page.goto(sessionHref(targetID))
  await expectSessionTitle(page, "Target B")
  await expect(main.locator('[data-component="composer-editor"]')).toHaveText("Final target draft B")
  await expect(main.locator('[data-component="composer-attachments"]')).toContainText("target.txt")
  await expect(main.locator('[data-action="composer-model"]')).toHaveText("Target model")
  await expect(main.locator('[data-action="composer-submit"]')).toBeEnabled()
  await main.locator('[data-component="composer-editor"]').press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]).toMatchObject({
    sessionID: targetID,
    body: {
      text: `Final target draft B\nAttached file: \`${writes[0]?.path}\``,
      metadata: {
        displayText: "Final target draft B",
        model: { providerID: "omnixa", modelID: "target-model" },
      },
    },
  })
  expect(effects).toEqual([])
  expect(workspace.directory).not.toBe(targetDirectory)
})

for (const [scheme, width] of [
  ["light", 390],
  ["light", 1440],
  ["dark", 390],
  ["dark", 1440],
] as const) {
  test(`keeps a ${scheme} ${width}px draft editable and Send disabled until its model configuration is ready`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme })
    const started = Promise.withResolvers<void>()
    const configuration = Promise.withResolvers<void>()
    const creates: Schema.JsonObject[] = []
    const prompts: { sessionID: string; body: unknown }[] = []

    try {
      const view = await openDraft(page, {
        name: "Composer readiness",
        provider: provider({ id: "ready-model", name: "Ready model" }),
        beforeConfigResponse: () => {
          started.resolve()

          return configuration.promise
        },
        onSessionCreate: (body) => void creates.push(body),
        onPrompt: (prompt) => void prompts.push(prompt),
      })

      await started.promise
      await expect(page.locator("html")).toHaveAttribute("data-color-scheme", scheme)
      await view.editor.fill("Keep this draft while loading")
      await expect(page.locator('[data-action="composer-model"]')).toBeHidden()
      await expect(page.locator('[data-action="composer-submit"]')).toBeDisabled()
      await view.editor.press("Enter")
      await expect(view.editor).toHaveText("Keep this draft while loading")
      expect(creates).toEqual([])
      expect(prompts).toEqual([])
      await page.screenshot({ path: testInfo.outputPath("composer-loading.png") })
      configuration.resolve()
      await expect(page.locator('[data-action="composer-model"]')).toHaveText("Ready model")
      await expect(page.locator('[data-action="composer-submit"]')).toBeEnabled()
      await page.screenshot({ path: testInfo.outputPath("composer-ready.png") })
      await view.editor.press("Enter")
      await expect.poll(() => prompts.length).toBe(1)
      expect(creates).toHaveLength(1)
      expect(prompts[0]?.sessionID).toBe(creates[0]?.id)
      expect(prompts[0]).toMatchObject({
        body: {
          text: "Keep this draft while loading",
          metadata: { model: { providerID: "omnixa", modelID: "ready-model" } },
        },
      })
    } finally {
      configuration.resolve()
    }
  })
}

test("SC03 recovers target history and keeps source Find and root navigation isolated", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const sourceID = "ses_sc03_recovery_source"
  const failedID = "ses_sc03_recovery_a"
  const targetID = "ses_sc03_recovery_b"
  const sourceHistory = "sourceprobe stays in the source timeline"
  const failedHistory = "Recovered target A history"
  const targetHistory = "targetprobe stays in target B"
  const faults = { history: true }
  const failedReads: string[] = []
  await mockWorkspace(page, {
    name: "SC03 target recovery and search",
    sessions: [
      { id: sourceID, title: "Recovery source S" },
      { id: failedID, title: "Recovery target A" },
      { id: targetID, title: "Recovery target B" },
    ],
    pageMessages: (id) => ({
      items: [
        {
          id: `msg_${id}`,
          type: "user",
          text: id === sourceID ? sourceHistory : id === failedID ? failedHistory : targetHistory,
          time: { created: T0 },
        },
      ],
    }),
  })
  await page.route(`**/api/session/${failedID}/message?*`, async (route) => {
    if (faults.history) {
      failedReads.push(route.request().url())
      await route.fulfill({ status: 500, json: { message: "Target A history unavailable" } })

      return
    }

    await route.fallback()
  })
  await page.goto(sessionHref(sourceID))
  await expectSessionTitle(page, "Recovery source S")
  const main = page.locator('[data-slot="session-chat-panel"]')
  await expect(main).toContainText(sourceHistory)
  await expect(main.locator('[data-component="composer-editor"]')).toBeEditable()
  const sourceKey = encodeURIComponent(`${SERVER}\n${sourceID}`)
  const failedKey = `${sourceKey}-session-${encodeURIComponent(`${SERVER}\n${failedID}`)}`
  const targetKey = `${sourceKey}-session-${encodeURIComponent(`${SERVER}\n${targetID}`)}`
  const failedTab = page.locator(`[id="session-side-panel-view-tab-${failedKey}"]`)
  const targetTab = page.locator(`[id="session-side-panel-view-tab-${targetKey}"]`)

  const failed = page
    .locator(`[id="session-side-panel-view-tabpanel-${failedKey}"]`)
    .locator('[data-component="session-content-panel"]')

  const target = page
    .locator(`[id="session-side-panel-view-tabpanel-${targetKey}"]`)
    .locator('[data-component="session-content-panel"]')

  const mainSearch = main.locator('[data-component="timeline-search-bar"]').getByRole("searchbox")
  const targetSearch = target.locator('[data-component="timeline-search-bar"]').getByRole("searchbox")

  const mainHighlights = () =>
    main.evaluate((root) => {
      const hits = [
        ...Array.from(CSS.highlights.get("timeline-search-hit") ?? []),
        ...Array.from(CSS.highlights.get("timeline-search-hit-active") ?? []),
      ]

      return {
        count: hits.length,
        local: hits.every((range) => root.contains(range.startContainer) && root.contains(range.endContainer)),
      }
    })

  const targetHighlights = () =>
    target.evaluate((root) =>
      Array.from(CSS.highlights).some(
        ([name, hits]) =>
          name.startsWith("timeline-search-hit-") &&
          name !== "timeline-search-hit-active" &&
          hits.size === 1 &&
          Array.from(hits).every((range) => root.contains(range.startContainer) && root.contains(range.endContainer)),
      ),
    )

  const attach = async (sessionID: string) => {
    await attachSession(page, {
      server: SERVER,
      sessionID,
      title: sessionID === failedID ? "Recovery target A" : "Recovery target B",
    })
  }

  await page.keyboard.press("ControlOrMeta+f")
  await expect(mainSearch).toBeFocused()
  await mainSearch.fill("sourceprobe")
  await expect(main.locator('[data-slot="timeline-search-count"]')).toHaveText("1/1")
  await expect.poll(mainHighlights).toEqual({ count: 1, local: true })

  await attach(failedID)
  await expect.poll(() => failedReads.length).toBeGreaterThan(0)
  await expect(failed.getByRole("alert")).toBeVisible()
  await expect(failed.getByRole("button", { name: "Try again", exact: true })).toBeEnabled()
  await attach(targetID)
  await expect(targetTab).toHaveAttribute("aria-selected", "true")
  await expect(target).toContainText(targetHistory)
  await expect(target.getByRole("alert")).toHaveCount(0)
  await expect(target.getByRole("button", { name: "Find...", exact: true }).locator("svg")).toBeVisible()
  await expect(target.getByRole("button", { name: "Find...", exact: true })).toHaveText("")
  await page.screenshot({ path: testInfo.outputPath("sc03-target-search-ready.png") })
  await expect(page).toHaveURL(sessionHref(sourceID))
  await target.locator('[data-component="composer-editor"]').click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(mainSearch).toBeFocused()
  await expect(mainSearch).toHaveValue("sourceprobe")
  await expect(targetSearch).toHaveCount(0)
  await expect.poll(mainHighlights).toEqual({ count: 1, local: true })

  await failedTab.click()
  await expect(failed.getByRole("alert")).toBeVisible()

  const retried = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/session/${failedID}/message` && response.ok(),
  )

  faults.history = false
  await failed.getByRole("button", { name: "Try again", exact: true }).click()
  await retried
  await expect(failed).toContainText(failedHistory)
  await expect(failed.getByRole("alert")).toHaveCount(0)
  await targetTab.click()
  await expect(target).toContainText(targetHistory)
  await target.getByRole("button", { name: "Find...", exact: true }).click()
  await expect(targetSearch).toBeFocused()
  await targetSearch.fill("targetprobe")
  await expect(target.locator('[data-slot="timeline-search-count"]')).toHaveText("1/1")
  await expect(mainSearch).toHaveValue("sourceprobe")
  await expect.poll(mainHighlights).toEqual({ count: 1, local: true })
  await expect.poll(targetHighlights).toBe(true)

  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(target).toBeHidden()
  await main.locator('[data-component="composer-editor"]').click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(mainSearch).toBeFocused()
  await expect(mainSearch).toHaveValue("sourceprobe")
  await expect.poll(mainHighlights).toEqual({ count: 1, local: true })
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(target).toContainText(targetHistory)
  await target.getByRole("button", { name: "Find...", exact: true }).click()
  await expect(targetSearch).toBeFocused()
  await targetSearch.fill("targetprobe")
  await expect(target.locator('[data-slot="timeline-search-count"]')).toHaveText("1/1")
  await expect.poll(targetHighlights).toBe(true)

  await targetTab.hover()
  await targetTab.locator("..").getByRole("button", { name: "Close tab", exact: true }).click()
  await expect(target).toHaveCount(0)
  await expect.poll(mainHighlights).toEqual({ count: 1, local: true })
  await main.locator('[data-component="composer-editor"]').click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(mainSearch).toBeFocused()
  await expect(mainSearch).toHaveValue("sourceprobe")

  await attach(targetID)
  await expect(target).toContainText(targetHistory)
  await target.getByRole("button", { name: "Open as main session", exact: true }).click()
  await expect(page).toHaveURL(sessionHref(targetID))
  await expectSessionTitle(page, "Recovery target B")
  const sourceTab = page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(sourceID)}"])`)
  await expect(sourceTab).toHaveCount(1)
  await expect(sourceTab.locator("a")).toHaveAttribute("href", sessionHref(sourceID))
  await sourceTab.click()
  await expect(page).toHaveURL(sessionHref(sourceID))
  await expect(main).toContainText(sourceHistory)
})

async function draft(page: Page) {
  const { editor } = await openDraft(page, { name: "ComposerDraft", provider: NO_PROVIDER })
  await editor.click()

  return editor
}

async function expectCaretVisible(input: Locator) {
  await expect
    .poll(() =>
      input.evaluate((element) => {
        const selection = window.getSelection()

        if (!selection?.isCollapsed || !selection.rangeCount || !element.contains(selection.anchorNode)) return false
        const caret = selection.getRangeAt(0).getBoundingClientRect()
        const viewport = (element.closest("[data-scrollable]") ?? element).getBoundingClientRect()

        return caret.height > 0 && caret.top >= viewport.top - 1 && caret.bottom <= viewport.bottom + 1
      }),
    )
    .toBe(true)
}

test("MP03 Session chips preserve mixed drafts and follow rename, deletion and connection state after typing", async ({
  page,
}) => {
  const sourceID = "ses_mp03_chip_source"
  const targetID = "ses_mp03_chip_target"
  const cachedID = "ses_mp03_chip_cached"
  const directory = "C:/Omnixa/MP03SessionChips"
  const reads: string[] = []
  const writes: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const path = new URL(request.url()).pathname

    if (path === "/api/session" || /\/(prompt|interrupt|communication)$/.test(path)) writes.push(path)
  })
  const transport = await installSseTransport(page, { server: SERVER, retry: 60_000 })

  const workspace = await openSession(page, {
    name: "MP03 Session chips",
    directory,
    sessions: [
      { id: sourceID, title: "Session chip source", mode: "coding", agent: "build" },
      { id: targetID, title: "Original target", mode: "coding", agent: "build" },
      { id: cachedID, title: "Cached target", mode: "coding", agent: "build" },
    ],
    pageMessages(id) {
      reads.push(id)

      return { items: [] }
    },
  })

  await transport.waitForConnection()
  const editor = page.locator('[data-slot="session-chat-panel"] [data-component="composer-editor"]')
  const text = `Ask ${targetID} with ${cachedID} while keeping this text.`
  await page.evaluate((text) => navigator.clipboard.writeText(text), text)
  await editor.press("ControlOrMeta+v")
  const target = editor.getByTitle(new RegExp(`^${targetID} ·`))
  const cached = editor.getByTitle(new RegExp(`^${cachedID} ·`))
  await expect(editor.getByRole("link")).toHaveCount(2)
  await expect(target).toHaveText("Original target")
  await expect(cached).toHaveText("Cached target")
  await expect(editor).toHaveText("Ask Original target with Cached target while keeping this text.")
  expect(reads).not.toContain(targetID)
  expect(reads).not.toContain(cachedID)
  await expect
    .poll(async () => {
      const values = await page.evaluate(async () => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("omnixa-drafts", 1)
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })

        try {
          const transaction = database.transaction("documents", "readonly")
          const request = transaction.objectStore("documents").getAll()

          const values = await new Promise<unknown[]>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })

          return values
        } finally {
          database.close()
        }
      })

      return Schema.decodeUnknownSync(Schema.Array(Schema.String))(values).some(
        (value) => value.includes(targetID) && value.includes('"type":"session"'),
      )
    })
    .toBe(true)
  await page.reload()
  await expectSessionTitle(page, "Session chip source")
  await transport.waitForConnection()
  await expect(editor.getByRole("link")).toHaveCount(2)
  await expect(target).toHaveText("Original target")
  await expect(cached).toHaveText("Cached target")
  await editor.press("ControlOrMeta+End")
  await editor.pressSequentially(" Extra draft")
  await expect(editor).toHaveText("Ask Original target with Cached target while keeping this text. Extra draft")
  await transport.send({
    id: "evt_mp03_chip_renamed",
    type: "session.renamed",
    created: T0 + 1,
    location: { directory },
    durable: { aggregateID: targetID, seq: 1, version: 1 },
    data: { sessionID: targetID, title: "Renamed target" },
  })
  await expect(target).toHaveText("Renamed target")
  await expect(target).toHaveAttribute("data-reference-status", "ready")
  await expect(editor).toBeFocused()
  await editor.pressSequentially(" Still at the end.")
  await expect(editor).toHaveText(
    "Ask Renamed target with Cached target while keeping this text. Extra draft Still at the end.",
  )
  workspace.sessions.splice(
    0,
    workspace.sessions.length,
    ...workspace.sessions.filter((session) => session.id !== targetID),
  )
  await transport.send({
    id: "evt_mp03_chip_deleted",
    type: "session.deleted",
    created: T0 + 2,
    location: { directory },
    durable: { aggregateID: targetID, seq: 2, version: 2 },
    data: { sessionID: targetID },
  })
  await expect(target).toHaveAttribute("data-reference-status", "missing")
  await expect(target).toHaveAttribute("title", /Session unavailable$/)
  await transport.disconnect()
  await expect(cached).toHaveAttribute("data-reference-status", "offline")
  await expect(cached).toHaveText("Cached target")
  await expect(cached).toHaveAttribute("title", /Server unavailable$/)
  await expect(target).toHaveAttribute("data-reference-status", "missing")
  expect(writes).toEqual([])
})

test("keeps a 25000-line crash report editable in a new session", async ({ page }) => {
  const input = await draft(page)
  const text = "Thread 0 Crashed:\n" + "0   Example  0x0000000100000000 frame + 32\n".repeat(25000) + "End of report"
  await page.evaluate((text) => navigator.clipboard.writeText(text), text)

  const events = await input.evaluateHandle((element) => {
    const events = { count: 0 }
    element.addEventListener("input", () => events.count++)

    return events
  })

  await page.keyboard.press("ControlOrMeta+V")
  await expect.poll(async () => (await input.innerText()) === text).toBe(true)
  expect(await events.evaluate((events) => events.count)).toBe(1)
  await expect(input).toBeFocused()
  await expectCaretVisible(input)
  const scroll = page.locator('[data-component="composer-scroll"]')
  await expect(scroll.locator(".scroll-view__viewport")).toHaveCSS("scrollbar-width", "none")
  await expect(scroll.locator(".scroll-view__thumb")).toBeVisible()
  await page.keyboard.type("!")
  await expect.poll(async () => (await input.innerText()) === text + "!").toBe(true)
  await expectCaretVisible(input)
  const thumb = await scroll.locator(".scroll-view__thumb").boundingBox()
  const bounds = await scroll.boundingBox()

  if (!thumb || !bounds) throw new Error("Missing composer scrollbar bounds")
  await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2)
  await page.mouse.down()
  await page.mouse.move(thumb.x + thumb.width / 2, bounds.y + 8 + thumb.height / 2)
  await page.mouse.up()
  await expect(scroll.locator(".scroll-view__viewport")).toHaveJSProperty("scrollTop", 0)
  await expect(input).toBeFocused()
  await page.keyboard.press("ControlOrMeta+Home")
  await page.keyboard.press("ControlOrMeta+End")
  await expectCaretVisible(input)
})

test("a key-up never moves the caret back after later navigation", async ({ page }) => {
  const input = await draft(page)
  await input.pressSequentially("first line")
  await expect(input).toHaveText("first line")

  // Navigation can land before the next frame; the cursor a key-up recorded must not overwrite it there.
  const offset = await input.evaluate(async (element) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!
    const selection = window.getSelection()!
    selection.collapse(text, 0)
    element.dispatchEvent(new KeyboardEvent("keyup", { key: "Home", bubbles: true }))
    selection.collapse(text, text.textContent!.length)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    return selection.anchorOffset
  })

  expect(offset).toBe("first line".length)
})

for (const [width, direction] of [
  [390, "rtl"],
  [1280, "ltr"],
] as const) {
  test(`reveals a multiline paste in the middle at ${width}px in ${direction}`, async ({ page }) => {
    const input = await draft(page)
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate((direction) => (document.documentElement.dir = direction), direction)
    const suffix = "\nExisting trailing content".repeat(100)
    await input.fill("Before " + suffix)
    await input.press("ControlOrMeta+Home")
    await input.press("ArrowRight")
    const text = "Pasted line /tmp/example.ts 123 \u0645\u0631\u062d\u0628\u0627\n".repeat(100) + "End of paste"
    await page.evaluate((text) => navigator.clipboard.writeText(text), text)
    await page.keyboard.press("ControlOrMeta+V")
    await expect.poll(() => input.innerText()).toBe("B" + text + "efore " + suffix)
    await expectCaretVisible(input)
    await page.keyboard.type("!")
    await expect.poll(() => input.innerText()).toBe("B" + text + "!efore " + suffix)
    await expectCaretVisible(input)
  })
}

test("pastes plain text without markup and keeps native undo", async ({ page }) => {
  const input = await draft(page)

  for (const text of [
    "single line <b> &amp;",
    "first\nsecond",
    "\n\n  indented\ttext  \n\nlast\n\n",
    'literal <b>bold</b> &amp; & < > "quotes"\n<script>not code</script>\n<img src="example">',
    "first\r\nsecond\rthird",
  ]) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), text)
    await page.keyboard.press("ControlOrMeta+V")
    const expected = text.replace(/\r\n?/g, "\n")
    await expect.poll(() => input.innerText()).toBe(expected)
    await expect(input.locator("b, script, img")).toHaveCount(0)
    await page.keyboard.press("ControlOrMeta+Z")
    await expect(input).toBeEmpty()
    await page.keyboard.press("ControlOrMeta+Shift+Z")
    await expect.poll(() => input.innerText()).toBe(expected)
    await page.keyboard.press("ControlOrMeta+Z")
    await expect(input).toBeEmpty()
  }
})

test("replaces only the selected text and leaves the caret after the paste", async ({ page }) => {
  const input = await draft(page)
  await page.evaluate(() => navigator.clipboard.writeText("one\ntwo"))
  await page.keyboard.type("before replace after")
  await expect(input).toHaveText("before replace after")
  await page.evaluate(() => document.fonts.ready)

  const word = await input.evaluate((element) => {
    const range = document.createRange()
    range.setStart(element.firstChild!, 7)
    range.setEnd(element.firstChild!, 14)
    const rect = range.getBoundingClientRect()

    return { x: rect.x, y: rect.y + rect.height / 2, width: rect.width }
  })

  await page.mouse.move(word.x, word.y)
  await page.mouse.down()
  await page.mouse.move(word.x + word.width, word.y, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("replace")
  await page.keyboard.press("ControlOrMeta+V")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo after")
  await page.keyboard.press("ControlOrMeta+Z")
  await expect(input).toHaveText("before replace after")
  await page.keyboard.press("ControlOrMeta+Shift+Z")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo after")
  await page.keyboard.type("!")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo! after")
})

test("shows the dropzone and attaches a dropped file", async ({ page }) => {
  const writes: { path: string; directory: string; body: string }[] = []

  const workspace = await openDraft(page, {
    name: "ComposerDraft",
    provider: NO_PROVIDER,
    onFileWrite: (write) => void writes.push(write),
  })

  const surface = page.locator('[data-component="new-session"]')
  const dropzone = page.locator('[data-component="session-dropzone"]')

  const transfer = await page.evaluateHandle(() => {
    const value = new DataTransfer()
    value.items.add(new File(["Dropzone fixture"], "dropzone.txt", { type: "text/plain" }))

    return value
  })

  const upload = await holdRoute(
    page,
    (url) => url.origin === SERVER && url.pathname === "/api/experimental/fs/write",
    {
      method: "POST",
    },
  )

  await workspace.editor.fill("body")
  await expect(dropzone).toHaveCount(0)
  await surface.dispatchEvent("dragover", { dataTransfer: transfer })
  await expect(dropzone).toHaveAttribute("data-visible", "true")
  await expect(dropzone).toContainText("Drop files to add")

  await surface.dispatchEvent("drop", { dataTransfer: transfer })
  await expect(page.locator('[data-component="composer-attachments"]')).toContainText("dropzone.txt")
  await expect(dropzone).toHaveCount(0)
  // Complete the upload after the browser moves the caret, before keyup records its new position.
  await upload.arrived
  await expect(workspace.editor).toBeFocused()
  await page.keyboard.down("Home")
  upload.release()
  await expect(page.getByRole("button", { name: "Remove attachment", exact: true })).toBeVisible()
  await page.keyboard.up("Home")
  await page.keyboard.type("first ")
  await expect(workspace.editor).toHaveText("first body")
  // The file is uploaded to its own directory in the server's temporary directory, then attached by path.
  await expect
    .poll(() => writes)
    .toEqual([
      {
        path: expect.stringMatching(/\/uploads\/[0-9a-f-]{36}\/dropzone\.txt$/),
        directory: "C:/Omnixa/ComposerDraft",
        body: "Dropzone fixture",
      },
    ])
  await expect(page.locator('[data-component="upload-progress"]')).toHaveCount(0)
  await expect(page.locator('[data-component="composer-attachments"]')).toContainText("dropzone.txt")
})

test("keeps a narrow session composer contained when invoking a built-in", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  const { editor } = await openSession(page, { name: "ComposerCommand", provider: NO_PROVIDER })
  const composer = page.locator('[data-component="composer"]')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await editor.fill("keep me")
  await composer.getByRole("button", { name: "Add images and files" }).click()
  await page.getByRole("menuitem", { name: "Commands" }).click()
  await page.locator('[data-suggestion-id="model.choose"]').click()

  const dialog = page.getByRole("dialog", { name: "Select model", exact: true })
  const search = dialog.getByRole("searchbox", { name: "Search models", exact: true })
  await expect(search).toBeFocused()
  await expect(editor).toHaveText("keep me")
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()

  await editor.fill("/model")
  await expect(page.locator('[data-suggestion-id="model.choose"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")
  await expect(search).toBeFocused()
  await expect(editor).toBeEmpty()
})

test("keeps an IME composition from submitting the prompt", async ({ page }) => {
  const { editor } = await openSession(page, { name: "ComposerIme", provider: NO_PROVIDER })

  await editor.fill("ni")
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled()
  await expect(editor).toBeFocused()

  // A composition Enter arrives while `isComposing` is true; the Composer must not treat it as a submit.
  const composing = await editor.evaluate((element) => {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })

    Object.defineProperty(event, "isComposing", { value: true })
    element.dispatchEvent(event)

    return event.defaultPrevented
  })

  expect(composing).toBe(false)
  await expect(editor).toHaveText("ni")

  // The same key without a composition submits.
  await page.keyboard.press("Enter")
  await expect(editor).toBeEmpty()
})

test("lists slash commands in their built-in order", async ({ page }) => {
  const { editor } = await openSession(page, {
    name: "ComposerSlash",
    provider: NO_PROVIDER,
    commands: [
      { name: "init", description: "Create AGENTS.md" },
      { name: "review", description: "Review changes" },
    ],
    // A sent message enables /undo, /compact and /fork.
    pageMessages: () => ({ items: [{ id: "msg_slash", type: "user", text: "Hello", time: { created: T0 } }] }),
  })

  await editor.fill("/")
  await expect(page.locator('[data-component="composer-suggestions"] [data-suggestion-id] bdi')).toHaveText([
    "/init",
    "/review",
    "/new",
    "/undo",
    "/compact",
    "/fork",
    "/export",
    "/open",
    "/terminal",
    "/mcp",
    "/model",
    "/connect",
    "/agent",
    "/btw",
  ])
})

const followUp = "Add follow-up, / for commands, @ for context…"

for (const row of [
  { state: "an idle", copy: "Ask anything, / for commands, @ for context…" },
  { state: "a running", copy: followUp, sessionStatus: { ses_placeholder: { type: "running" } } },
  {
    state: "an idle queued",
    copy: followUp,
    inbox: [
      {
        id: "inb_placeholder",
        sessionID: "ses_placeholder",
        time: { created: T0 },
        type: "user",
        payload: { text: "Queued follow-up" },
        delivery: "queue",
      },
    ],
  },
]) {
  test(`shows the placeholder for ${row.state} session and the shell example in shell mode`, async ({ page }) => {
    const { editor } = await openSession(page, {
      name: "ComposerPlaceholder",
      sessions: [{ id: "ses_placeholder", title: "Placeholder" }],
      sessionStatus: row.sessionStatus,
      inbox: row.inbox,
    })

    const scroll = page.locator('[data-component="composer-scroll"]')
    await expect(scroll).toHaveText(row.copy)
    await editor.pressSequentially("!")
    await expect(scroll).toHaveText("Enter shell command… git status")
  })
}

test("shows thinking on hover or a non-default selection while preserving keyboard access", async ({ page }) => {
  const { editor: input } = await openSession(page, {
    name: "ComposerThinking",
    provider: provider({ id: "thinking-model", name: "Thinking Model", variants: { high: {} } }),
    sessions: [
      {
        id: "ses_composerthinking",
        title: "ComposerThinking",
        model: { id: "thinking-model", providerID: "omnixa" },
      },
    ],
  })

  const composer = page.locator('[data-component="composer"]')
  const control = composer.getByRole("button", { name: "Choose model variant" })
  const option = (name: string) => page.getByRole("menuitemradio", { name, exact: true })

  await expect(composer.locator('[data-action="composer-model"]')).toHaveText("Thinking Model")
  await page.mouse.move(0, 0)
  await expect(control).toHaveText("Default")
  await expect(control).toHaveCSS("opacity", "0")
  await expect(control).toHaveCSS("pointer-events", "none")

  await input.hover()
  await expect(control).toHaveCSS("opacity", "1")

  // The menu keeps the control visible after the pointer leaves.
  await control.click()
  await expect(option("high")).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(control).toHaveAttribute("aria-expanded", "true")
  await expect(control).toHaveCSS("opacity", "1")
  await option("high").click()

  await input.click()
  await page.mouse.move(0, 0)
  await expect(control).toHaveText("high")
  await expect(control).toHaveCSS("opacity", "1")

  await control.click()
  await option("Default").click()
  await input.click()
  await page.mouse.move(0, 0)
  await expect(control).toHaveText("Default")
  await expect(control).toHaveCSS("opacity", "0")

  // The agent control stays between Add and Model in the composer toolbar.
  await page.keyboard.press("Tab")
  await expect(composer.getByRole("button", { name: "Add images and files" })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(composer.getByRole("button", { name: "Choose agent", exact: true })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(composer.getByRole("button", { name: "Thinking Model" })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(control).toBeFocused()
  await expect(control).toHaveCSS("opacity", "1")
  await page.keyboard.press("Enter")
  await expect(option("Default")).toBeFocused()
  await expect(control).toHaveCSS("opacity", "1")
  await page.keyboard.press("Escape")
  await expect(control).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(control).toHaveCSS("opacity", "0")
})

test("an inline image draft stays intact when its connection loses vision while another connection can send", async ({
  page,
}) => {
  const accountA = { type: "credential", id: "vision-a" } as const
  const accountB = { type: "credential", id: "vision-b" } as const
  const state = { vision: true }
  const prompts: { sessionID: string; body: unknown }[] = []
  const catalog = (vision: boolean) =>
    provider({
      id: "shared",
      name: vision ? "Vision" : "Text only",
      capabilities: { input: vision ? ["text", "image"] : ["text"], output: ["text"], tools: true },
    })
  const workspace = await openSession(page, {
    name: "ImageConnection",
    sessions: [accountA, accountB].map((connection) => ({
      id: "ses_" + connection.id,
      title: connection.id,
      model: { id: "shared", providerID: "omnixa", connection },
      modelBindings: { omnixa: connection },
      selectionRevision: 1,
    })),
    provider: catalog(true),
    modelCatalog: (scope) =>
      catalog(state.vision || (scope.connection.type === "credential" && scope.connection.id === accountB.id)),
    onPrompt: (input) => void prompts.push(input),
  })
  const composer = page.locator('[data-component="composer"]')
  const model = composer.locator('[data-action="composer-model"]')
  const picture = composer.getByRole("img", { name: "draft.png" })
  const attach = async () => {
    await expect(model).toHaveText("Vision")
    await workspace.editor.fill("Inspect this picture")
    await page.locator('input[type="file"]').setInputFiles({
      name: "draft.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    })
    await expect(picture).toBeVisible()
  }
  await attach()
  state.vision = false
  await workspace.push([
    {
      id: "evt_vision_removed",
      type: "model.updated",
      created: T0 + 1,
      location: { directory: workspace.directory },
      data: {},
    },
  ])
  await expect(model).toHaveText("Text only")
  await workspace.editor.press("Enter")
  await expect(
    page.getByText(
      "This model cannot read images on the current connection. Choose a model that supports images or remove the image.",
    ),
  ).toBeVisible()
  await expect(workspace.editor).toHaveText("Inspect this picture")
  await expect(picture).toBeVisible()
  expect(prompts).toEqual([])
  await page.goto(sessionHref("ses_vision-b"))
  await expectSessionTitle(page, accountB.id)
  await attach()

  // Navigating while the reply is in flight can abort it and trigger a transport retry.
  const accepted = page.waitForResponse((response) => {
    const url = new URL(response.url())

    return (
      response.request().method() === "POST" &&
      url.origin === SERVER &&
      url.pathname === "/api/session/ses_vision-b/prompt"
    )
  })

  await workspace.editor.press("Enter")
  const response = await accepted

  expect(response.status()).toBe(200)
  expect(await response.finished()).toBeNull()
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatchObject({
    sessionID: "ses_vision-b",
    body: {
      selection: { model: { id: "shared", providerID: "omnixa", connection: accountB } },
      files: [{ name: "draft.png", uri: expect.stringMatching(/^data:image\/png;base64,/) }],
    },
  })
  await page.goto(sessionHref("ses_vision-a"))
  await expectSessionTitle(page, accountA.id)
  await expect(workspace.editor).toHaveText("Inspect this picture")
  await expect(picture).toBeVisible()
  expect(prompts).toHaveLength(1)
})

test("a deleted final thinking level offers automatic recovery without changing the draft or account", async ({
  page,
}) => {
  const accountA = { type: "credential", id: "thinking-account-a" } as const
  const accountB = { type: "credential", id: "thinking-account-b" } as const
  const state: { levels: Record<string, unknown> } = { levels: { high: {} } }
  const prompts: { sessionID: string; body: unknown }[] = []
  const modelWrites: string[] = []
  const uploads: string[] = []
  const discoveryReads: unknown[] = []
  const target = {
    scope: "project",
    path: "/home/deleted-thinking/omnixa.jsonc",
    digest: "thinking-revision",
    preferred: true,
    writable: true,
  } as const
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/model")) modelWrites.push(request.url())
  })
  const workspace = await openSession(page, {
    name: "DeletedThinkingLevel",
    provider: provider({
      id: "thinking-model",
      name: "Thinking Model",
      variants: { high: {} },
      capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
    }),
    modelCatalog: (scope) =>
      provider({
        id: "thinking-model",
        name: "Thinking Model",
        variants:
          scope.connection.type === "credential" && scope.connection.id === accountA.id ? state.levels : { high: {} },
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
      }),
    providerDefinitions: {
      targets: [target],
      definitions: [
        {
          providerID: "omnixa",
          source: { scope: "project", path: target.path },
          target,
          definition: {
            models: { "thinking-model": { name: "Unrelated shared model" } },
            connections: {
              "credential:thinking-account-a": {
                modelsMode: "explicit",
                models: { "thinking-model": { name: "Account A thinking", variants: [], variantsMode: "replace" } },
              },
              "credential:thinking-account-b": {
                modelsMode: "explicit",
                models: { "thinking-model": { name: "Account B thinking", variants: [{ id: "high", settings: {} }] } },
              },
            },
          },
          redactedPaths: [],
          inherited: [],
          connections: [
            { ...accountA, label: "Thinking account A", method: "key", active: false },
            { ...accountB, label: "Thinking account B", method: "key", active: true },
          ],
          activeConnection: { ...accountB, label: "Thinking account B", method: "key", active: true },
        },
      ],
    },
    providerDiscovery: (input) => {
      discoveryReads.push(input.connection)
      return {
        status: { providerID: "omnixa", phase: "idle", cachePersisted: false, generation: 0 },
        candidates: [],
        managed: [],
      }
    },
    sessions: [
      {
        id: "ses_deleted_thinking_a",
        title: "Thinking account A",
        model: { id: "thinking-model", providerID: "omnixa", variant: "high", connection: accountA },
        modelBindings: { omnixa: accountA },
        selectionRevision: 2,
      },
      {
        id: "ses_deleted_thinking_b",
        title: "Thinking account B",
        model: { id: "thinking-model", providerID: "omnixa", variant: "high", connection: accountB },
        modelBindings: { omnixa: accountB },
        selectionRevision: 2,
      },
    ],
    onPrompt: (prompt) => void prompts.push(prompt),
    onFileWrite: ({ path }) => void uploads.push(path),
  })
  const composer = page.locator('[data-component="composer"]')
  const editor = workspace.editor
  await expect(composer.getByRole("button", { name: "Choose model variant", exact: true })).toHaveText("high")
  await editor.fill("Keep this unfinished question")
  await expect(editor).toHaveText("Keep this unfinished question")
  await page.locator('input[type="file"]').setInputFiles([
    {
      name: "level.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE/QAAAAASUVORK5CYII=",
        "base64",
      ),
    },
    { name: "level.txt", mimeType: "text/plain", buffer: Buffer.from("preserve this file") },
  ])
  const attachments = composer.locator('[data-component="composer-attachments"]')
  await expect(attachments.getByRole("button", { name: "Remove attachment" })).toHaveCount(2)
  await expect.poll(() => uploads.length).toBe(1)
  state.levels = {}
  await workspace.push([
    {
      id: "evt_deleted_thinking_level",
      type: "model.updated",
      created: T0 + 1,
      location: { directory: workspace.directory },
      data: {},
    },
  ])
  const warning = page
    .getByRole("alert")
    .filter({ hasText: "The selected thinking level “high” is no longer available." })
  await expect(warning).toBeVisible()
  await expect(composer.getByRole("button", { name: "Choose model variant", exact: true })).toHaveCount(0)
  await expect(composer.locator('[data-action="composer-submit"]')).toBeDisabled()
  await editor.press("Enter")
  await expect(editor).toHaveText("Keep this unfinished question")
  expect(prompts).toEqual([])
  await warning.getByRole("button", { name: "Manage model", exact: true }).click()
  const management = page.getByRole("dialog", { name: "Edit Thinking Model", exact: true })
  await expect(management.getByLabel("Name", { exact: true })).toHaveValue("Account A thinking")
  await expect(management).toContainText("Thinking account A")
  await expect.poll(() => discoveryReads).toContainEqual(accountA)
  await management.getByRole("button", { name: "Close", exact: true }).click()
  await expect(editor).toHaveText("Keep this unfinished question")
  await warning.getByRole("button", { name: "Use automatic", exact: true }).click()
  await expect(warning).toHaveCount(0)
  await expect(editor).toHaveText("Keep this unfinished question")
  await expect(attachments.getByRole("button", { name: "Remove attachment" })).toHaveCount(2)
  await expect(composer.getByRole("img", { name: "level.png" })).toBeVisible()
  await expect(attachments).toContainText("level.txt")
  expect(prompts).toEqual([])
  expect(modelWrites).toEqual([])
  await page.goto(sessionHref("ses_deleted_thinking_b"))
  await expectSessionTitle(page, "Thinking account B")
  await expect(composer.getByRole("button", { name: "Choose model variant", exact: true })).toHaveText("high")
  await page.goto(sessionHref("ses_deleted_thinking_a"))
  await expectSessionTitle(page, "Thinking account A")
  await expect(editor).toHaveText("Keep this unfinished question")
  await expect(warning).toHaveCount(0)
  await expect(attachments.getByRole("button", { name: "Remove attachment" })).toHaveCount(2)
  await expect(composer.locator('[data-action="composer-submit"]')).toBeEnabled()
  await editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]).toEqual({
    sessionID: "ses_deleted_thinking_a",
    body: expect.objectContaining({
      selection: expect.objectContaining({
        model: { id: "thinking-model", providerID: "omnixa", connection: accountA },
      }),
      files: [expect.objectContaining({ name: "level.png" })],
      metadata: expect.objectContaining({
        displayText: "Keep this unfinished question",
        attachments: [expect.objectContaining({ name: "level.txt" })],
      }),
    }),
  })
  expect(modelWrites).toEqual([])
})

/**
 * A side chat selects its own model through the host's real chooser. The main session and the side chat start on
 * different models, so a control that reached a window-level command, or a chooser bound to the wrong selection,
 * would change the main session here.
 */
test("a side chat selects its own model and keeps the main session and focus separate", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const sourceID = "ses_contrib_main"
  const sideID = "ses_contrib_side"

  await mockWorkspace(page, {
    name: "Contributions side chat",
    sessions: [
      { id: sourceID, title: "Main session", model: { providerID: "omnixa", id: "main-model" } },
      { id: sideID, title: "Side chat", model: { providerID: "omnixa", id: "side-model" } },
    ],
    provider: {
      all: [
        {
          id: "omnixa",
          name: "Omnixa",
          models: {
            "main-model": { id: "main-model", name: "Main model", limit: { context: 200_000 } },
            "side-model": { id: "side-model", name: "Side model", limit: { context: 200_000 } },
            "third-model": { id: "third-model", name: "Third model", limit: { context: 200_000 } },
          },
        },
      ],
      connected: ["omnixa"],
      default: { providerID: "omnixa", modelID: "main-model" },
    },
    pageMessages: () => ({ items: [] }),
  })

  // The chooser lists models the user has made visible, so seed that preference before the app loads.
  await page.addInitScript(() => {
    localStorage.setItem(
      "omnixa.global.dat:model",
      JSON.stringify({
        user: ["main-model", "side-model", "third-model"].map((modelID) => ({
          providerID: "omnixa",
          modelID,
          visibility: "show",
        })),
        recent: [],
        variant: {},
      }),
    )
  })

  await page.goto(sessionHref(sourceID))
  await expectSessionTitle(page, "Main session")

  const main = page.locator('[data-slot="session-chat-panel"]')
  const mainModel = main.locator('[data-action="composer-model"]')

  await expect(mainModel).toHaveText("Main model")
  await attachSession(page, { server: SERVER, sessionID: sideID, title: "Side chat" })

  const side = page.locator('[data-component="session-content-panel"]')
  const sideEditor = side.locator('[data-component="composer-editor"]')

  await expect(sideEditor).toBeEditable()

  const sideModel = side.locator('[data-action="composer-model"]')

  await expect(sideModel).toHaveText("Side model")

  // The side chat opens its own chooser and takes the third model.
  await sideModel.click()
  const search = page.getByPlaceholder("Search models", { exact: true })

  await expect(search).toBeFocused()

  // Model rows carry the option key the chooser selects by.
  await page.locator("[data-option-key]").filter({ hasText: "Third model" }).click()

  await expect(sideModel).toHaveText("Third model")
  // The host restores focus to the editor the chooser belongs to, not to the button.
  await expect(sideEditor).toBeFocused()
  // The main session kept its own model.
  await expect(mainModel).toHaveText("Main model")
})

test("unified Composer execution source popover shares selected connection across click/Enter/custom ID, clears Max effort back to Default, and exits open external panel when showInComposer turns off", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const prompts: Array<{ sessionID: string; body: unknown }> = []
  const switchModelCalls: string[] = []
  let showInComposer = true
  const transport = await installSseTransport(page, { server: SERVER })

  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/model")) {
      switchModelCalls.push(request.url())
    }
  })

  await page.addInitScript(() => {
    localStorage.setItem(
      "omnixa.global.dat:model",
      JSON.stringify({
        user: [{ providerID: "omnixa", modelID: "omnixa-default", visibility: "show" }],
        recent: [],
        variant: {},
      }),
    )
  })

  const workspace = await openSession(page, {
    name: "Execution Source Unified Popover",
    sessions: [
      {
        id: "ses_exec_unified",
        title: "Execution Source Unified Popover",
        model: { providerID: "omnixa", id: "omnixa-default" },
      },
    ],
    provider: provider({ id: "omnixa-default", name: "Omnixa Default" }),
    executionSources: () => sampleExecutionSources(),
    executionSourcePreferences: () => ({ showInComposer }),
    onPrompt: (prompt) => void prompts.push(prompt),
  })
  await transport.waitForConnection()

  const modelTrigger = page.locator('[data-action="composer-model"]')
  await expect(modelTrigger).toHaveCount(1)
  await expect(modelTrigger).toContainText("Omnixa Default")

  // Browse Tabs + Escape performs zero writes and leaves selection unchanged
  await modelTrigger.click()
  const claudeTab = page.locator('[data-execution-source-tab="claude-code"]')
  const codexTab = page.locator('[data-execution-source-tab="codex"]')
  await expect(claudeTab).toBeVisible()
  await codexTab.click()
  await expect(page.locator('[data-execution-source-model="gpt-5.3-codex"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(codexTab).toBeHidden()
  await expect(modelTrigger).toContainText("Omnixa Default")
  expect(prompts).toEqual([])

  // Select second profile (work-profile) on Claude, then commit via Enter -> submits exact work-profile connection!
  await modelTrigger.click()
  await claudeTab.click()
  await page.locator('[data-execution-source-instance="work-profile"]').click()
  const search = page.locator('input[placeholder*="Search models"]')
  await search.fill("claude-opus-4-6")
  await search.press("Enter")
  await expect(search).toBeHidden()
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")

  // Pick Max effort -> submit -> verify work-profile connection + effort "max" without built-in switchModel
  await page.locator('[data-component="composer"]').hover()
  const effortButton = page.getByRole("button", { name: "Choose model variant", exact: true })
  await effortButton.click()
  await page.getByRole("menuitemradio", { name: "Max", exact: true }).click()
  await expect(effortButton).toContainText("Max")

  const editor = page.locator('[data-component="composer-editor"]')
  await editor.click()
  await editor.fill("First prompt on work profile with max effort")
  await editor.press("Enter")

  await expect.poll(() => prompts.length).toBe(1)
  expect(switchModelCalls).toEqual([])
  expect(prompts[0]?.body).toMatchObject({
    text: "First prompt on work profile with max effort",
    executionSource: {
      source: "claude-code",
      model: "claude-opus-4-6",
      connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
      options: { effort: "max" },
    },
  })

  // Switch effort Max -> Default -> submit -> outbound executionSource MUST NOT carry effort
  await effortButton.click()
  await page.getByRole("menuitemradio", { name: "Default", exact: true }).click()
  await expect(effortButton).toContainText("Default")

  await editor.click()
  await editor.fill("Second prompt after clearing effort")
  await editor.press("Enter")

  await expect.poll(() => prompts.length).toBe(2)
  const secondBody = Schema.decodeUnknownSync(
    Schema.Struct({
      executionSource: Schema.optional(
        Schema.Struct({
          connection: Schema.optional(Schema.Unknown),
          options: Schema.optional(Schema.Unknown),
        }),
      ),
    }),
  )(prompts[1]?.body)
  expect(secondBody.executionSource?.connection).toEqual({
    mode: "native_default",
    instanceID: "work-profile",
    configProfile: "work",
  })
  expect(secondBody.executionSource?.options).toBeUndefined()

  // Custom model ID + Enter preserves selected work-profile and does NOT submit prompt
  await modelTrigger.click()
  await page.locator('[data-execution-source-instance="work-profile"]').click()
  await search.fill("my-custom-claude")
  await expect(page.locator('[data-execution-source-custom-model="my-custom-claude"]')).toBeVisible()
  await search.press("Enter")
  await expect(search).toBeHidden()
  await expect(modelTrigger).toContainText("Claude · my-custom-claude")
  expect(prompts).toHaveLength(2)

  // Open Claude tab -> another client turns showInComposer off via SSE -> open panel exits external view immediately while keeping selection
  await modelTrigger.click()
  await expect(page.locator('[data-slot="execution-source-panel"]')).toBeVisible()
  showInComposer = false
  await workspace.push([
    {
      id: "evt_pref_hide_1",
      created: Date.now(),
      type: "execution_source.settings.changed",
      data: { scope: "preferences" },
    },
  ])
  await expect(page.locator('[data-slot="execution-source-panel"]')).toHaveCount(0)
  await expect(page.locator('[data-execution-source-tab="claude-code"]')).toHaveCount(0)
  await expect(page.locator('[data-action="return-to-omnixa"]')).toBeVisible()
  await expect(modelTrigger).toContainText("Claude · my-custom-claude")

  // Switching back to Omnixa model restores built-in trigger label
  await page.locator('[data-action="return-to-omnixa"]').click()
  await expect(modelTrigger).toContainText("Omnixa Default")
})

test("protected Coding root session with adopted composition snapshot keeps external source and effort read-only in Composer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const transport = await installSseTransport(page, { server: SERVER })
  let bindingsRequests = 0
  page.on("request", (req) => {
    if (/\/api\/session\/[^/]+\/bindings(?:\?|$)/.test(req.url())) bindingsRequests += 1
  })

  await openSession(page, {
    name: "Protected Adopted Coding Root",
    sessions: [
      {
        id: "ses_exec_protected_coding",
        title: "Protected Adopted Coding Root",
        mode: "coding",
        requiresAdoptionConfirmation: true,
        model: { providerID: "omnixa", id: "omnixa-default" },
        executionSource: {
          source: "claude-code",
          contributionID: "builtin:claude-code",
          connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
          model: "claude-opus-4-6",
          options: { effort: "max" },
        },
      },
    ],
    provider: provider({ id: "omnixa-default", name: "Omnixa Default" }),
    executionSources: () => sampleExecutionSources(),
    executionSourcePreferences: () => ({ showInComposer: true }),
  })
  await transport.waitForConnection()

  const modelTrigger = page.locator('[data-action="composer-model"]')
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")

  // Effort button displays bound "Max" but is read-only (disabled) because Composer has no adoption confirmation flow
  const effortButton = page.getByRole("button", { name: "Choose model variant", exact: true })
  await expect(effortButton).toContainText("Max")
  await expect(effortButton).toBeDisabled()

  // Opening model popover hides external candidate tabs while retaining bound status and never queries /bindings history
  await modelTrigger.click()
  await expect(page.locator('[data-execution-source-tab="claude-code"]')).toHaveCount(0)
  await expect(page.locator('[data-execution-source-tab="codex"]')).toHaveCount(0)
  expect(bindingsRequests).toBe(0)
})

test("pure built-in session with showInComposer off does not query /bindings history on first paint", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const prompts: Array<{ sessionID: string; body: unknown }> = []
  const transport = await installSseTransport(page, { server: SERVER })
  let bindingsRequests = 0
  page.on("request", (req) => {
    if (/\/api\/session\/[^/]+\/bindings(?:\?|$)/.test(req.url())) bindingsRequests += 1
  })

  await openSession(page, {
    name: "Pure Builtin First Paint",
    sessions: [
      {
        id: "ses_exec_builtin_only",
        title: "Pure Builtin First Paint",
        mode: "coding",
        model: { providerID: "omnixa", id: "omnixa-default" },
      },
    ],
    provider: provider({ id: "omnixa-default", name: "Omnixa Default" }),
    executionSources: () => sampleExecutionSources().slice(0, 1),
    executionSourcePreferences: () => ({ showInComposer: false }),
    onPrompt: (prompt) => void prompts.push(prompt),
  })
  await transport.waitForConnection()

  const modelTrigger = page.locator('[data-action="composer-model"]')
  await expect(modelTrigger).toContainText("Omnixa Default")
  expect(bindingsRequests).toBe(0)

  const editor = page.locator('[data-component="composer-editor"]')
  await editor.click()
  await editor.fill("Pure builtin send")
  await editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  expect(bindingsRequests).toBe(0)
})

test("failed protection verification preserves selected external source, blocks silent fallback, and recovers on Retry or explicit return to Omnixa", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const prompts: Array<{ sessionID: string; body: unknown }> = []
  const transport = await installSseTransport(page, { server: SERVER })
  const PromptPayload = Schema.Struct({
    executionSource: Schema.optional(
      Schema.Struct({
        source: Schema.String,
        model: Schema.optional(Schema.String),
      }),
    ),
  })

  let failVerifyMode = false
  let servedInitialOnReload = false
  let bindingsRequests = 0
  const shellRequests: string[] = []
  page.on("request", (req) => {
    if (/\/api\/session\/[^/]+\/bindings(?:\?|$)/.test(req.url())) bindingsRequests += 1
    if (req.method() === "POST" && /\/api\/session\/ses_exec_verify_fail\/shell(?:\?|$)/.test(req.url())) {
      shellRequests.push(req.postData() ?? "")
    }
  })

  const workspace = await openSession(page, {
    name: "Protection Verify Failure Recovery",
    sessions: [
      {
        id: "ses_exec_verify_fail",
        title: "Protection Verify Failure Recovery",
        mode: "coding",
        requiresAdoptionConfirmation: false,
        model: { providerID: "omnixa", id: "omnixa-default" },
      },
    ],
    provider: provider({ id: "omnixa-default", name: "Omnixa Default" }),
    executionSources: () => sampleExecutionSources(),
    executionSourcePreferences: () => ({ showInComposer: true }),
    onPrompt: (prompt) => void prompts.push(prompt),
  })
  await transport.waitForConnection()

  const partialSessionPayload = {
    id: "ses_exec_verify_fail",
    projectID: "project",
    mode: "coding",
    agent: "build",
    model: { id: "omnixa-default", providerID: "omnixa" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
    title: "Protection Verify Failure Recovery",
    location: { directory: workspace.directory },
  }

  // Registered after openSession so Playwright's LIFO routing runs these handlers before mockWorkspace.
  await page.route(
    (url) => url.pathname === "/api/session",
    async (route) => {
      if (route.request().method() === "GET" && failVerifyMode) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: [partialSessionPayload] }),
        })
        return
      }
      await route.fallback()
    },
  )

  await page.route(
    (url) => url.pathname === "/api/session/ses_exec_verify_fail",
    async (route) => {
      if (route.request().method() === "GET" && failVerifyMode) {
        if (!servedInitialOnReload) {
          servedInitialOnReload = true
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ data: partialSessionPayload }),
          })
          return
        }
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "Service unavailable" }),
        })
        return
      }
      await route.fallback()
    },
  )

  const modelTrigger = page.locator('[data-action="composer-model"]')
  await modelTrigger.click()
  await page.locator('[data-execution-source-tab="claude-code"]').click()
  await page.locator('[data-execution-source-model="claude-opus-4-6"]').click()
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")

  // Reload where initial route hydration returns SessionInfo without `requiresAdoptionConfirmation`
  // and follow-up protection verification GET /api/session/:id returns 503:
  // Claude selection must be preserved (never silently reverted to Omnixa) and sending must be blocked.
  failVerifyMode = true
  servedInitialOnReload = false
  await page.reload()
  await transport.waitForConnection()

  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")
  await expect(modelTrigger).toContainText("Verify failed")
  expect(bindingsRequests).toBe(0)

  const editor = page.locator('[data-component="composer-editor"]')
  await editor.click()
  await editor.fill("Must not silently fall back")
  await editor.press("Enter")
  await expect(page.getByText(/Could not verify session execution-source protection/)).toBeVisible()
  expect(prompts.length).toBe(0)
  await expect(editor).toContainText("Must not silently fall back")

  // Direct Shell must remain unblocked even while model execution-source protection verification is in 503 error state
  await editor.fill("")
  await editor.pressSequentially("!")
  await editor.pressSequentially("git status")
  await editor.press("Enter")
  await expect.poll(() => shellRequests.length).toBe(1)
  expect(shellRequests[0]).toContain("git status")
  expect(prompts.length).toBe(0)

  // Restore draft text before Retry recovery
  await editor.click()
  await editor.fill("Must not silently fall back")

  // Recover GET /api/session/:id and click Retry -> prompt now submits with preserved Claude selection
  failVerifyMode = false
  await modelTrigger.click()
  await expect(page.locator('[data-action="retry-execution-source-protection"]')).toBeVisible()
  await expect(page.locator('[data-action="return-to-omnixa"]')).toBeVisible()
  await page.locator('[data-action="retry-execution-source-protection"]').click()
  await expect(page.locator('[data-action="retry-execution-source-protection"]')).toHaveCount(0)
  await page.keyboard.press("Escape")

  await editor.click()
  await editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  await expect(page.getByText("Must not silently fall back")).toBeVisible()
  expect(Schema.decodeUnknownSync(PromptPayload)(prompts[0]?.body).executionSource).toMatchObject({
    source: "claude-code",
    model: "claude-opus-4-6",
  })

  // Reload again with verification 503 and explicitly click "Switch back to Omnixa" -> now intentionally submits built-in
  failVerifyMode = true
  servedInitialOnReload = false
  await page.reload()
  await transport.waitForConnection()
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")
  await expect(modelTrigger).toContainText("Verify failed")

  prompts.length = 0
  await modelTrigger.click()
  await page.locator('[data-action="return-to-omnixa"]').click()
  await expect(modelTrigger).toContainText("Omnixa Default")

  await editor.click()
  await editor.fill("Explicitly returned to Omnixa")
  await editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  expect(Schema.decodeUnknownSync(PromptPayload)(prompts[0]?.body).executionSource).toEqual({
    source: "builtin",
  })
  expect(bindingsRequests).toBe(0)
})
