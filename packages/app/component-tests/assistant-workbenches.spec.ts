import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

const modules = {
  language: source("../src/runtime/i18n/language.tsx"),
  fixture: source("./extension-host.fixture.tsx"),
  notebook: source("../src/home/notebook-workbench.tsx"),
  kb: source("../src/home/kb-workbench.tsx"),
  schedule: source("../src/home/schedule-workbench.tsx"),
}

story.beforeEach(async ({ mount }) => {
  await mount("ui-line-comment--editor")
})

story(
  "assistant workbenches: Notebook, KB, and Schedule panels load their inventories only while active",
  async ({ page }) => {
    const result = await page.evaluate(async (modules) => {
      const [{ render, createComponent, until }, { LanguageProvider }] = await Promise.all([
        import(modules.fixture),
        import(modules.language),
      ])
      const [nbMod, kbMod, schMod] = await Promise.all([
        import(modules.notebook).catch(() => null),
        import(modules.kb).catch(() => null),
        import(modules.schedule).catch(() => null),
      ])

      if (!nbMod || !kbMod || !schMod) {
        return { loaded: false }
      }

      const calls: string[] = []
      const api = {
        notebook: {
          list: async () => {
            calls.push("notebook.list")
            return [{ id: "nb_1", title: "Research NB", createdAt: 1, updatedAt: 1 }]
          },
          sources: async () => {
            calls.push("notebook.sources")
            return [
              {
                id: "nbs_1",
                notebookID: "nb_1",
                title: "Source 1",
                currentVersionID: "nbv_1",
                currentVersion: 1,
                createdAt: 1,
                updatedAt: 1,
              },
            ]
          },
          getSource: async () => ({
            source: {
              id: "nbs_1",
              notebookID: "nb_1",
              title: "Source 1",
              currentVersionID: "nbv_1",
              currentVersion: 1,
              createdAt: 1,
              updatedAt: 1,
            },
            version: {
              id: "nbv_1",
              sourceID: "nbs_1",
              notebookID: "nb_1",
              version: 1,
              content: "Seg 1\n\nSeg 2",
              segments: [
                { id: "nbseg_1", versionID: "nbv_1", sourceID: "nbs_1", ordinal: 0, text: "Seg 1" },
                { id: "nbseg_2", versionID: "nbv_1", sourceID: "nbs_1", ordinal: 1, text: "Seg 2" },
              ],
              createdAt: 1,
            },
          }),
          runs: async () => [],
        },
        kb: {
          list: async () => {
            calls.push("kb.list")
            return [
              {
                id: "kb_1",
                title: "Alpha",
                content: "Mentions [[Beta]] on line 1.\nSecond [[Beta#H]].",
                scope: "global",
                tags: [],
                format: "note",
                createdAt: 1,
                updatedAt: 1,
              },
              {
                id: "kb_2",
                title: "Beta",
                content: "Target note body",
                scope: "global",
                tags: [],
                format: "note",
                createdAt: 1,
                updatedAt: 1,
              },
            ]
          },
          search: async () => {
            calls.push("kb.search")
            return []
          },
          dangling: async () => {
            calls.push("kb.dangling")
            return [{ sourceNoteID: "kb_1", sourceTitle: "Alpha", targetTitle: "MissingTarget" }]
          },
          backlinks: async () => [
            {
              id: "kb_1",
              title: "Alpha",
              content: "Mentions [[Beta]] on line 1.\nSecond [[Beta#H]].",
              scope: "global",
              tags: [],
              format: "note",
              createdAt: 1,
              updatedAt: 1,
            },
          ],
          create: async () => ({}),
          update: async () => ({}),
        },
        schedule: {
          pending: async () => {
            calls.push("schedule.pending")
            return []
          },
          delivery: {
            recent: async () => {
              calls.push("schedule.delivery.recent")
              return [
                {
                  deliveryKey: "del_1",
                  scheduleID: "sch_1",
                  sessionID: "ses_1",
                  kind: "reminder",
                  content: "Weekly review",
                  deliveredAt: 1000,
                  caughtUp: false,
                  isRead: false,
                },
              ]
            },
            read: async () => {
              calls.push("schedule.delivery.read")
            },
          },
        },
      }

      const fakeContext = {
        sdk: {
          api,
          connection: { status: () => "connected", attempt: () => 1 },
        },
      }

      // AC15: When active=false (non-assistant page), ZERO assistant data requests are made.
      const container = document.createElement("div")
      document.body.appendChild(container)
      const disposeInactive = render(
        () =>
          createComponent(LanguageProvider, {
            locale: "en",
            get children() {
              return [
                nbMod.NotebookWorkbench({ context: fakeContext as never, active: false }),
                kbMod.KBWorkbench({ context: fakeContext as never, active: false }),
                schMod.ScheduleWorkbench({ context: fakeContext as never, active: false }),
              ]
            },
          }),
        container,
      )
      const inactiveCalls = [...calls]
      disposeInactive()

      // When active=true, all three workbenches load their data.
      const disposeActive = render(
        () =>
          createComponent(LanguageProvider, {
            locale: "en",
            get children() {
              return [
                nbMod.NotebookWorkbench({ context: fakeContext as never, active: true }),
                kbMod.KBWorkbench({ context: fakeContext as never, active: true }),
                schMod.ScheduleWorkbench({ context: fakeContext as never, active: true }),
              ]
            },
          }),
        container,
      )
      await until(() =>
        ["Research NB", "Alpha", "Weekly review"].every((text) => container.textContent?.includes(text)),
      )
      const activeText = container.textContent ?? ""
      disposeActive()
      container.remove()

      return {
        loaded: true,
        inactiveCalls,
        activeCalls: calls,
        hasResearchNB: activeText.includes("Research NB"),
        hasKBAlpha: activeText.includes("Alpha"),
        hasDelivery: activeText.includes("Weekly review"),
      }
    }, modules)

    expect(result.loaded).toBe(true)
    expect(result.inactiveCalls).toEqual([])
    expect(result.hasResearchNB).toBe(true)
    expect(result.hasKBAlpha).toBe(true)
    expect(result.hasDelivery).toBe(true)
  },
)
