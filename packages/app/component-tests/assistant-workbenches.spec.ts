import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

const modules = {
  language: source("../src/runtime/i18n/language.tsx"),
  fixture: source("./extension-host.fixture.tsx"),
  notebook: source("../src/home/notebook-workbench.tsx"),
  kb: source("../src/home/kb-workbench.tsx"),
  schedule: source("../src/home/schedule-workbench.tsx"),
  presets: source("../src/home/assistant-presets.tsx"),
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
      const [nbMod, kbMod, schMod, preMod] = await Promise.all([
        import(modules.notebook).catch(() => null),
        import(modules.kb).catch(() => null),
        import(modules.schedule).catch(() => null),
        import(modules.presets).catch(() => null),
      ])

      if (!nbMod || !kbMod || !schMod || !preMod) {
        return { loaded: false }
      }

      const calls: string[] = []
      const kbNotes = [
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
      const api = {
        "assistant-preset": {
          list: async () => {
            calls.push("assistant-preset.list")
            return {
              presets: [
                {
                  id: "daily-assistant",
                  revision: "rev_1",
                  title: "Daily Assistant",
                  description: "General assistant",
                  guidance: "Be concise.",
                  origin: "builtin",
                },
              ],
              invalid: [],
            }
          },
        },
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
            return [...kbNotes]
          },
          get: async ({ id }: { id: string }) => kbNotes.find((n) => n.id === id) ?? kbNotes[0],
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
          create: async ({ title, content }: { title: string; content: string }) => {
            calls.push("kb.create")
            const created = {
              id: "kb_3",
              title,
              content,
              scope: "global",
              tags: [],
              format: "note",
              createdAt: 2,
              updatedAt: 2,
            }
            kbNotes.push(created)
            return created
          },
          update: async ({ id, title, content }: { id: string; title?: string; content: string }) => {
            calls.push("kb.update")
            const idx = kbNotes.findIndex((n) => n.id === id)
            const updated = { ...kbNotes[idx], ...(title ? { title } : {}), content, updatedAt: 3 }
            kbNotes[idx] = updated
            return updated
          },
          remove: async ({ id }: { id: string }) => {
            calls.push("kb.remove")
            const idx = kbNotes.findIndex((n) => n.id === id)
            if (idx >= 0) kbNotes.splice(idx, 1)
          },
        },
        schedule: {
          pending: async () => {
            calls.push("schedule.pending")
            return [
              {
                id: "sch_up_1",
                sessionID: "ses_1",
                kind: "reminder",
                content: "Upcoming team sync",
                dueAt: 1_900_000_000_000,
                timezone: "UTC",
                status: "pending",
                attempts: 0,
                deliveryKey: "sch_up_1:1900000000000",
                createdAt: 1000,
                updatedAt: 1000,
              },
            ]
          },
          cancel: async () => {
            calls.push("schedule.cancel")
            return {}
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
                nbMod.NotebookWorkbench({ context: fakeContext, active: false }),
                kbMod.KBWorkbench({ context: fakeContext, active: false }),
                schMod.ScheduleWorkbench({ context: fakeContext, active: false }),
                preMod.AssistantPresetsWorkbench({ context: fakeContext, active: false }),
              ]
            },
          }),
        container,
      )
      const inactiveCalls = [...calls]
      disposeInactive()

      // When active=true, all four workbenches load their data and render cards/CRUD controls.
      const disposeActive = render(
        () =>
          createComponent(LanguageProvider, {
            locale: "en",
            get children() {
              return [
                nbMod.NotebookWorkbench({ context: fakeContext, active: true }),
                kbMod.KBWorkbench({ context: fakeContext, active: true }),
                schMod.ScheduleWorkbench({ context: fakeContext, active: true }),
                preMod.AssistantPresetsWorkbench({ context: fakeContext, active: true }),
              ]
            },
          }),
        container,
      )
      await until(() =>
        ["Research NB", "Alpha", "Weekly review", "Upcoming team sync", "Daily Assistant"].every((text) =>
          container.textContent?.includes(text),
        ),
      )
      const hasScheduleCards =
        container.querySelectorAll('[data-slot="schedule-card"]').length === 1 &&
        container.querySelectorAll('[data-slot="delivery-card"]').length === 1 &&
        container.querySelectorAll('[data-slot="assistant-preset-card"]').length === 1

      // Exercise KB Create + Delete CRUD
      container.querySelector<HTMLButtonElement>('[data-action="kb-new-note"]')!.click()
      await until(() => container.querySelector('[data-slot="kb-create-form"]') !== null)
      const createInputs = container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        '[data-slot="kb-create-form"] input, [data-slot="kb-create-form"] textarea',
      )
      createInputs[0].value = "Gamma Note"
      createInputs[0].dispatchEvent(new Event("input", { bubbles: true }))
      createInputs[1].value = "Gamma body"
      createInputs[1].dispatchEvent(new Event("input", { bubbles: true }))
      container.querySelector<HTMLButtonElement>('[data-action="kb-confirm-create"]')!.click()
      await until(() => Boolean(container.textContent?.includes("Gamma Note")) && calls.includes("kb.create"))

      container.querySelector<HTMLButtonElement>('[data-action="kb-delete-note"]')!.click()
      await until(() => container.querySelector('[data-action="kb-confirm-delete"]') !== null)
      container.querySelector<HTMLButtonElement>('[data-action="kb-confirm-delete"]')!.click()
      await until(() => calls.includes("kb.remove"))

      const activeText = container.textContent ?? ""
      disposeActive()
      container.remove()

      return {
        loaded: true,
        inactiveCalls,
        activeCalls: calls,
        hasScheduleCards,
        hasResearchNB: activeText.includes("Research NB"),
        hasKBAlpha: activeText.includes("Alpha"),
        hasDelivery: activeText.includes("Weekly review"),
        hasPreset: activeText.includes("Daily Assistant"),
      }
    }, modules)

    expect(result.loaded).toBe(true)
    expect(result.inactiveCalls).toEqual([])
    expect(result.hasScheduleCards).toBe(true)
    expect(result.hasResearchNB).toBe(true)
    expect(result.hasKBAlpha).toBe(true)
    expect(result.hasDelivery).toBe(true)
    expect(result.hasPreset).toBe(true)
    expect(result.activeCalls).toContain("kb.create")
    expect(result.activeCalls).toContain("kb.remove")
  },
)
