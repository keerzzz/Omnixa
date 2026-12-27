import { benchmark, expect } from "../benchmark"
import { count, installCatalog } from "./provider-catalog"
import { expectSessionTitle } from "../../utils/waits"
import { fixture } from "../../utils/session-fixture"
import { sessionHref } from "../../utils/app"
import { waitForStableTimeline } from "./session-tab-switch-probe"
import type { OmnixaEvent } from "@omnixa/client/promise"

benchmark("measures retained renderer memory with a large model catalog", async ({ page, report }) => {
  benchmark.setTimeout(120_000)
  const switches = Number(process.env.PROVIDER_MEMORY_SWITCHES ?? 10)
  const requests = {
    modelList: 0,
    providerList: 0,
    discovery: 0,
    writes: [] as string[],
    inventoryRefreshes: 0,
  }

  page.on("request", (request) => {
    const url = new URL(request.url())

    if (!url.pathname.startsWith("/api/")) return

    if (request.method() === "GET") {
      if (url.pathname === "/api/model") requests.modelList++
      if (url.pathname === "/api/provider") requests.providerList++
      if (url.pathname.startsWith("/api/provider/discovery")) requests.discovery++

      return
    }

    // Project/Location demand refreshes the existing inventory; not a model or provider write.
    if (request.method() === "POST" && url.pathname === "/api/worktree/refresh") {
      requests.inventoryRefreshes++

      return
    }

    requests.writes.push(`${request.method()} ${url.pathname}`)
  })

  const catalog = await installCatalog(page)
  const startedAt = Date.now()
  await page.goto(sessionHref(fixture.sourceID))
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  await waitForStableTimeline(page, fixture.expected.sourceMessageIDs.at(-1)!)
  await expect(page.locator('[data-action="composer-model"]')).toContainText("Claude Opus 4.6")
  const firstSelectableModelMs = Date.now() - startedAt
  const initialCatalogRequests = {
    modelList: requests.modelList,
    providerList: requests.providerList,
    discovery: requests.discovery,
  }
  const cdp = await page.context().newCDPSession(page)
  const samples = []
  const switchModelReadyMs: number[] = []

  for (let index = 0; index <= switches; index++) {
    if (index > 0) {
      const target = index % 2 === 1
      const id = target ? fixture.targetID : fixture.sourceID
      const switchStartedAt = Date.now()
      await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(id)}"]`).click()
      await expectSessionTitle(page, target ? fixture.expected.targetTitle : fixture.expected.sourceTitle)
      await waitForStableTimeline(
        page,
        (target ? fixture.expected.targetMessageIDs : fixture.expected.sourceMessageIDs).at(-1)!,
      )
      await expect(page.locator('[data-action="composer-model"]')).toContainText("Claude Opus 4.6")
      switchModelReadyMs.push(Date.now() - switchStartedAt)
    }

    // GC is an explicit retained-heap measurement, not an application optimization or readiness wait.
    await cdp.send("HeapProfiler.collectGarbage")
    samples.push({
      switches: index,
      heap: await cdp.send("Runtime.getHeapUsage"),
      dom: await cdp.send("Memory.getDOMCounters"),
    })
  }

  expect(samples).toHaveLength(switches + 1)
  expect(samples.every((sample) => sample.heap.usedSize > 0)).toBe(true)
  const catalogRequestsBeforeRefresh = requests.modelList
  catalog.selected.name = "Updated catalog model"
  await catalog.mock.push([
    {
      id: "evt_model_refresh",
      created: Date.now(),
      type: "model.updated",
      location: { directory: fixture.directory },
      data: {},
    } satisfies Extract<OmnixaEvent, { type: "model.updated" }>,
  ])
  await expect(page.locator('[data-action="composer-model"]')).toContainText(catalog.selected.name)
  const refreshCatalogRequests = requests.modelList - catalogRequestsBeforeRefresh

  // Long catalog interaction: open the picker, search the last generated catalog model, then close without writing.
  const lastCatalogIndex = count - 2
  const lastCatalogName = `Catalog model ${lastCatalogIndex}`
  const modelOption = page.locator('[data-option-key]:not([data-option-key="action:manage"])')
  const manageOption = page.locator('[data-option-key="action:manage"]')
  const pickerTrigger = page.locator('[data-action="composer-model"]')
  const openStartedAt = await page.evaluate(() => performance.now())
  await pickerTrigger.click()
  const search = page.getByPlaceholder("Search models", { exact: true })
  await expect(search).toBeFocused()
  await expect(modelOption.first()).toBeVisible()
  const openObservedAt = await page.evaluate(() => performance.now())
  const renderedOptions = await modelOption.count()
  const manageEntries = await manageOption.count()
  const searchStartedAt = await page.evaluate(() => performance.now())
  await search.fill(lastCatalogName)
  await expect(modelOption.filter({ hasText: lastCatalogName })).toBeVisible()
  const searchObservedAt = await page.evaluate(() => performance.now())
  const filteredOptions = await modelOption.count()
  const manageEntriesAfterSearch = await manageOption.count()
  await page.keyboard.press("Escape")
  await expect(search).toBeHidden()

  expect(requests.discovery).toBe(0)
  expect(requests.writes).toEqual([])
  expect(refreshCatalogRequests).toBe(1)
  expect(renderedOptions).toBe(count)
  expect(manageEntries).toBe(1)
  expect(filteredOptions).toBe(1)
  expect(manageEntriesAfterSearch).toBe(1)
  report(
    {
      samples,
      firstSelectableModelMs,
      switchModelReadyMs,
      catalog: {
        models: count,
        initialRequests: initialCatalogRequests,
        requestsAfterRefreshEvent: refreshCatalogRequests,
        totalModelListRequests: requests.modelList,
        totalProviderListRequests: requests.providerList,
        discoveryRequests: requests.discovery,
        inventoryRefreshes: requests.inventoryRefreshes,
        writes: requests.writes,
      },
      longList: {
        renderedOptions,
        manageEntries,
        filteredOptions,
        manageEntriesAfterSearch,
        searchTarget: { modelID: `catalog-model-${lastCatalogIndex}`, name: lastCatalogName },
        openMs: openObservedAt - openStartedAt,
        searchMs: searchObservedAt - searchStartedAt,
      },
    },
    { models: count, switches, gc: "explicit", scope: "renderer main isolate; not total desktop RAM" },
  )
  await cdp.detach()
})
