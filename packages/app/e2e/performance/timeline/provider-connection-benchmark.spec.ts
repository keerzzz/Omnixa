import { benchmark, expect } from "../benchmark"
import { mockOmnixaServer } from "../../utils/mock-server"
import { expectSessionTitle } from "../../utils/waits"
import { fixture, installStressSessionTabs, installTimelineSettings, pageMessages } from "../../utils/session-fixture"
import { sessionHref } from "../../utils/app"
import { waitForStableTimeline } from "./session-tab-switch-probe"

benchmark("measures observed connection catalogs through repeated session switches", async ({ page, report }) => {
  benchmark.setTimeout(120_000)
  const count = Number(process.env.PROVIDER_MEMORY_MODELS ?? 1200)
  const switches = Number(process.env.PROVIDER_MEMORY_SWITCHES ?? 10)
  const provider = fixture.provider.all[0]
  const selected = provider.models["claude-opus-4-6"]
  const accountA = { type: "credential" as const, id: "performance-account-a" }
  const accountB = { type: "credential" as const, id: "performance-account-b" }
  const requests = { default: 0, A: 0, B: 0, discovery: 0, writes: [] as string[] }
  const revision = { B: 0 }
  const catalog = (account: "A" | "B") => ({
    ...fixture.provider,
    all: [
      {
        ...provider,
        models: {
          [selected.id]: {
            ...selected,
            sourceRevision: `${account}-${account === "B" ? revision.B : 0}`,
            name: account === "B" && revision.B ? "Updated shared model" : selected.name,
          },
          ...Object.fromEntries(
            Array.from({ length: count - 1 }, (_, index) => [
              `catalog-model-${index}`,
              {
                id: `catalog-model-${index}`,
                name: `Catalog model ${index}`,
                limit: { context: 200_000, output: 8192 },
              },
            ]),
          ),
        },
      },
    ],
  })
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith("/api/")) return
    if (request.method() === "GET") {
      if (url.pathname === "/api/model") {
        const account = url.searchParams.get("scope[connection][id]")
        requests[account === accountA.id ? "A" : account === accountB.id ? "B" : "default"]++
      }
      if (url.pathname.startsWith("/api/provider/discovery")) requests.discovery++
      return
    }
    if (request.method() === "POST" && url.pathname === "/api/worktree/refresh") return
    requests.writes.push(`${request.method()} ${url.pathname}`)
  })
  const mock = await mockOmnixaServer(page, {
    directory: fixture.directory,
    project: fixture.project,
    pageMessages,
    provider: catalog("A"),
    modelCatalog: (scope) =>
      catalog(scope.connection.type === "credential" && scope.connection.id === accountB.id ? "B" : "A"),
    sessions: fixture.sessions.map((session) => {
      const connection = session.id === fixture.targetID ? accountB : accountA
      return {
        ...session,
        selectionRevision: 0,
        model: { providerID: provider.id, id: selected.id, connection },
        modelBindings: { [provider.id]: connection },
      }
    }),
    integrations: [
      {
        id: provider.id,
        name: provider.name,
        methods: [],
        connections: [
          { ...accountA, label: "Account A", method: "key", active: true },
          { ...accountB, label: "Account B", method: "key", active: false },
        ],
      },
    ],
  })
  await installTimelineSettings(page)
  await installStressSessionTabs(page)
  await page.addInitScript(
    ({ providerID, modelID }) => {
      localStorage.setItem(
        "omnixa.global.dat:model",
        JSON.stringify({
          user: [{ providerID, modelID, visibility: "show" }],
          recent: [],
          variant: {},
        }),
      )
    },
    { providerID: provider.id, modelID: selected.id },
  )
  const start = Date.now()
  await page.goto(sessionHref(fixture.sourceID))
  await expectSessionTitle(page, fixture.expected.sourceTitle)
  const trigger = page.locator('[data-action="composer-model"]')
  await expect(trigger).toContainText(selected.name)
  const firstReadyMs = Date.now() - start
  const cdp = await page.context().newCDPSession(page)
  const samples = []
  const switchReadyMs = []
  for (let index = 0; index <= switches; index++) {
    if (index > 0) {
      const target = index % 2 === 1
      const id = target ? fixture.targetID : fixture.sourceID
      const started = Date.now()
      await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(id)}"]`).click()
      await expectSessionTitle(page, target ? fixture.expected.targetTitle : fixture.expected.sourceTitle)
      await waitForStableTimeline(
        page,
        (target ? fixture.expected.targetMessageIDs : fixture.expected.sourceMessageIDs).at(-1)!,
      )
      await expect(trigger).toContainText(selected.name)
      switchReadyMs.push(Date.now() - started)
    }
    await cdp.send("HeapProfiler.collectGarbage")
    samples.push({
      switches: index,
      heap: await cdp.send("Runtime.getHeapUsage"),
      dom: await cdp.send("Memory.getDOMCounters"),
    })
  }
  const beforeRefresh = { ...requests, writes: [...requests.writes] }
  revision.B++
  await mock.push([
    {
      id: "evt_connection_catalog_refresh",
      created: Date.now(),
      type: "provider.discovery.updated",
      location: { directory: fixture.directory },
      data: { providerID: provider.id, connection: accountB },
    },
  ])
  await page.locator(`[data-slot="titlebar-tabs"] a[href="${sessionHref(fixture.targetID)}"]`).click()
  await expectSessionTitle(page, fixture.expected.targetTitle)
  await expect(trigger).toContainText("Updated shared model")
  expect(samples).toHaveLength(switches + 1)
  expect(samples.every((sample) => sample.heap.usedSize > 0)).toBe(true)
  expect(requests.discovery).toBe(0)
  expect(requests.writes).toEqual([])
  report(
    { firstReadyMs, switchReadyMs, samples, requestsBeforeRefresh: beforeRefresh, requestsAfterRefresh: requests },
    { modelsPerConnection: count, connections: 2, switches, gc: "explicit", scope: "renderer main isolate" },
  )
  await cdp.detach()
})
