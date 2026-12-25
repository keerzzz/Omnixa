import { benchmark, expect } from "../benchmark"
import { count, installCatalog } from "./provider-catalog"
import { expectSessionTitle } from "../../utils/waits"
import { fixture } from "../../utils/session-fixture"
import { sessionHref } from "../../utils/app"
import { waitForStableTimeline } from "./session-tab-switch-probe"

benchmark("cold start reaches an operable real model option", async ({ page, report }) => {
  benchmark.setTimeout(120_000)
  const catalog = await installCatalog(page)

  const startedAt = Date.now()
  await page.goto(sessionHref(fixture.sourceID))
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  await waitForStableTimeline(page, fixture.expected.sourceMessageIDs.at(-1)!)
  const composerTrigger = page.locator('[data-action="composer-model"]')
  await expect(composerTrigger).toContainText("Claude Opus 4.6")
  const composerReadyAt = Date.now()

  const pickerOpenStartedAt = Date.now()
  await composerTrigger.click()
  const search = page.getByPlaceholder("Search models", { exact: true })
  await expect(search).toBeFocused()
  const realModelOption = page.locator('[data-option-key]:not([data-option-key="action:manage"])').first()
  await expect(realModelOption).toBeVisible()
  await expect(realModelOption).toBeEnabled()
  const optionOperableAt = Date.now()

  // Clicking proves the option is actually operable, not merely rendered.
  const optionKey = await realModelOption.getAttribute("data-option-key")
  const parsed: unknown = optionKey && JSON.parse(optionKey)
  const modelID =
    Array.isArray(parsed) && parsed[0] === "model" && typeof parsed[2] === "string" ? parsed[2] : undefined
  if (!modelID) throw new Error("The first real model option did not expose a model identity")
  const targetName =
    modelID === catalog.selected.id ? "Claude Opus 4.6" : modelID.replace(/^catalog-model-/, "Catalog model ")
  const selectionStartedAt = Date.now()
  await realModelOption.click()
  await expect(search).toBeHidden()
  await expect(composerTrigger).toContainText(targetName)
  const selectionAppliedAt = Date.now()

  report(
    {
      coldStartToComposerMs: composerReadyAt - startedAt,
      coldStartToOperableModelOptionMs: optionOperableAt - startedAt,
      pickerOpenToOperableMs: optionOperableAt - pickerOpenStartedAt,
      coldStartToSelectedModelMs: selectionAppliedAt - startedAt,
      selectionAppliedMs: selectionAppliedAt - selectionStartedAt,
      target: { modelID, name: targetName },
    },
    { models: count, data: "fixture", scope: "renderer; production build; serial" },
  )
})

benchmark("selecting a model applies to the composer and is admitted with the prompt", async ({ page, report }) => {
  benchmark.setTimeout(120_000)
  const catalog = await installCatalog(page)
  await page.goto(sessionHref(fixture.sourceID))
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  await waitForStableTimeline(page, fixture.expected.sourceMessageIDs.at(-1)!)

  const lastCatalogIndex = count - 2
  const targetName = `Catalog model ${lastCatalogIndex}`
  const targetModelID = `catalog-model-${lastCatalogIndex}`
  const composerTrigger = page.locator('[data-action="composer-model"]')
  await expect(composerTrigger).toContainText("Claude Opus 4.6")

  await composerTrigger.click()
  const search = page.getByPlaceholder("Search models", { exact: true })
  await expect(search).toBeFocused()
  await search.fill(targetName)
  const targetOption = page
    .locator('[data-option-key]:not([data-option-key="action:manage"])')
    .filter({ hasText: targetName })
  await expect(targetOption).toBeVisible()
  await expect(targetOption).toBeEnabled()
  const selectionStartedAt = Date.now()
  await targetOption.click()
  await expect(search).toBeHidden()
  await expect(composerTrigger).toContainText(targetName)
  const selectionAppliedAt = Date.now()

  const modelSwitches: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === `/api/session/${fixture.sourceID}/model`)
      modelSwitches.push(request.url())
  })
  const promptRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === `/api/session/${fixture.sourceID}/prompt`,
  )
  const promptResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/session/${fixture.sourceID}/prompt`,
  )
  const editor = page.locator('[data-component="composer-editor"]')
  await editor.fill("Benchmark model selection")
  const submitStartedAt = Date.now()
  await editor.press("Enter")
  const requested = await promptRequest
  const requestedAt = Date.now()
  const submitted = await promptResponse
  const submittedAt = Date.now()
  expect(submitted.status()).toBe(200)
  expect(modelSwitches).toEqual([])
  expect(requested.postDataJSON()).toMatchObject({
    selection: { model: { id: targetModelID, providerID: catalog.provider.id }, selectionRevision: 0 },
  })
  expect(await submitted.json()).toMatchObject({
    data: {
      payload: { selection: { model: { id: targetModelID, providerID: catalog.provider.id }, selectionRevision: 0 } },
    },
  })

  report(
    {
      selectionAppliedMs: selectionAppliedAt - selectionStartedAt,
      submitToPromptRequestMs: requestedAt - submitStartedAt,
      promptRequestToAckMs: submittedAt - requestedAt,
      submitToPromptResponseMs: submittedAt - submitStartedAt,
      promptRequest: { method: requested.method(), path: new URL(requested.url()).pathname },
      modelSwitchRequests: modelSwitches.length,
      promptStatus: submitted.status(),
      admittedSelection: requested.postDataJSON().selection,
      target: { modelID: targetModelID, name: targetName },
    },
    { models: count, data: "fixture", scope: "renderer + mock server; production build; serial" },
  )
})
