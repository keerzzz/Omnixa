import type { Definition } from "@omnixa/gui-extensions/sdk"
import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

const modules = {
  fixture: source("./extension-host.fixture.tsx"),
  builtins: source("../../gui-extensions/src/renderer.ts"),
}

story.beforeEach(async ({ page }) => {
  await page.goto(source("./assistant-host.html"), { waitUntil: "commit" })
  await page.locator('html[data-host-ready="true"]').waitFor({ state: "attached" })
})

story(
  "assistant response actions: pluggable disable/re-enable, preview cancel, and late-reply isolation",
  async ({ page }) => {
    const result = await page.evaluate(async (modules) => {
      const [{ mountExtensions, until, createSignal }, { builtins }] = await Promise.all([
        import(modules.fixture),
        import(modules.builtins),
      ])

      const list: readonly Definition[] = builtins
      const ids = list.map((d) => d.id)
      const hasAllThree =
        ids.includes("assistant-kb") && ids.includes("assistant-memory") && ids.includes("assistant-reminder")
      if (!hasAllThree) {
        return { hasAllThree, ids }
      }

      const kbCalls: unknown[] = []
      const memoryCalls: unknown[] = []
      const scheduleCalls: Array<{ clientIntentID: string; content: string; dueAt: number; timezone: string }> = []
      let deferredKbResolve: (() => void) | undefined

      const makeSession = (sessionID: string, attempt = 1, mode: string = "assistant") => ({
        key: `local\n${sessionID}`,
        id: sessionID,
        tab: `tab:${sessionID}`,
        pending: false,
        location: { directory: "/assistant-fixture" },
        server: {
          id: "local",
          name: "local",
          url: "http://127.0.0.1:4096",
          local: true,
          builtin: true,
          compatible: true,
          connected: true,
          attempt,
          data: {
            session: {
              get: () => ({ id: sessionID, mode }),
              status: () => "idle",
            },
          },
          client: {
            kb: {
              create: async (input: unknown) => {
                kbCalls.push(input)
                if (deferredKbResolve) {
                  await new Promise<void>((resolve) => {
                    deferredKbResolve = resolve
                  })
                }
                return { id: "kb_1" }
              },
            },
            memory: {
              propose: async (input: unknown) => {
                memoryCalls.push(input)
                return { id: "pm_1", status: "pending" }
              },
            },
            schedule: {
              create: async (input: { payload: (typeof scheduleCalls)[number] }) => {
                scheduleCalls.push(input.payload)
                if (scheduleCalls.length === 2) throw new TypeError("Response lost after creation")
                return { id: "sch_1", ...input.payload }
              },
            },
          },
        },
      })

      const defs = list.filter((d) => ["assistant-kb", "assistant-memory", "assistant-reminder"].includes(d.id))

      const [activeSession, setActiveSession] = createSignal(makeSession("ses_a"))

      // 1. Disabling assistant-reminder still allows assistant-kb and assistant-memory.
      const host = mountExtensions({
        definitions: defs,
        disabled: ["assistant-reminder"],
        responseActions: () => ({
          screen: {},
          get source() {
            return activeSession()
          },
          get session() {
            return activeSession()
          },
          active: true,
          userMessageID: "msg_u1",
          assistantMessageID: "msg_a1",
          contentID: "part_1",
          canonicalLocal: true,
          contentIndex: 0,
          text: "Every Friday review roadmap; user prefers concise answers.",
          completed: true,
          latest: true,
        }),
      })
      host.release()
      await until(() => host.ready())

      const waitStep = (name: string, fn: () => boolean) =>
        until(fn).catch((err: unknown) => {
          throw new Error(`Step failed [${name}]: ${String(err)}`)
        })
      const slotContainer = document.querySelector<HTMLDivElement>("[data-fixture-response-actions]")
      if (!slotContainer) throw new Error("Response actions fixture was not mounted")
      await waitStep("2 buttons", () => slotContainer.querySelectorAll("button").length >= 2)
      const labelsWhenReminderDisabled = Array.from(slotContainer.querySelectorAll("button")).map(
        (b) => b.getAttribute("aria-label") ?? "",
      )
      const pureIconButtons = Array.from(slotContainer.querySelectorAll("button")).every(
        (b) => (b.textContent?.trim() ?? "") === "",
      )

      // 2. Preview + Cancel on KB opens side-region panel (zero dialogs) and produces zero writes.
      const kbBtn = () => slotContainer.querySelector<HTMLButtonElement>('[data-assistant-action="kb"]')
      kbBtn()?.click()
      await waitStep(
        "kb side panel open",
        () =>
          document.querySelector('[data-assistant-action-panel="kb"]') !== null &&
          document.querySelector('[data-assistant-action-dialog="kb"]') === null,
      )
      const cancelKb = document.querySelector<HTMLButtonElement>('[data-assistant-action-cancel="kb"]')
      cancelKb?.click()
      await waitStep(
        "kb side panel cancel close",
        () => document.querySelector('[data-assistant-action-panel="kb"]') === null,
      )
      const writesAfterCancel = kbCalls.length + memoryCalls.length + scheduleCalls.length

      // Disabling an extension while its side panel is open immediately withdraws the panel.
      kbBtn()?.click()
      await waitStep(
        "kb panel open before disable",
        () => document.querySelector('[data-assistant-action-panel="kb"]') !== null,
      )
      host.disable(["assistant-reminder", "assistant-kb"])
      await waitStep(
        "kb panel withdrawn on disable",
        () => document.querySelector('[data-assistant-action-panel="kb"]') === null,
      )
      host.disable(["assistant-reminder"])
      await waitStep("kb re-enabled", () => host.status("assistant-kb") === "active" && Boolean(kbBtn()))

      // 3. Confirm KB + Memory while reminder is disabled.
      kbBtn()?.click()
      await waitStep(
        "kb panel confirm open",
        () => document.querySelector('[data-assistant-action-confirm="kb"]') !== null,
      )
      document.querySelector<HTMLButtonElement>('[data-assistant-action-confirm="kb"]')!.click()
      await waitStep(
        "kb confirm close",
        () => kbCalls.length === 1 && document.querySelector('[data-assistant-action-panel="kb"]') === null,
      )

      const memBtn = () => slotContainer.querySelector<HTMLButtonElement>('[data-assistant-action="memory"]')
      memBtn()?.click()
      await waitStep(
        "mem panel open",
        () => document.querySelector('[data-assistant-action-confirm="memory"]') !== null,
      )
      document.querySelector<HTMLButtonElement>('[data-assistant-action-confirm="memory"]')!.click()
      await waitStep(
        "mem confirm close",
        () => memoryCalls.length === 1 && document.querySelector('[data-assistant-action-panel="memory"]') === null,
      )

      // The first success and a new confirmation are separate, even for the same content and time.
      host.disable([])
      await waitStep("reminder active", () => host.status("assistant-reminder") === "active")
      const reminder = () => slotContainer.querySelector<HTMLButtonElement>('[data-assistant-action="reminder"]')
      await waitStep("reminder action", () => Boolean(reminder()))
      const panel = () => document.querySelector<HTMLElement>('[data-assistant-action-panel="reminder"]')
      const confirm = () => panel()?.querySelector<HTMLButtonElement>('[data-assistant-action-confirm="reminder"]')
      const open = async () => {
        reminder()!.click()
        await waitStep("reminder form", () => Boolean(confirm() && !confirm()!.disabled))
      }
      const fill = (selector: string, value: string) => {
        const field = panel()?.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)
        if (!field) throw new Error(`Reminder preview is missing ${selector}`)
        field.value = value
        field.dispatchEvent(new Event("input", { bubbles: true }))
      }
      const review = async () => {
        await open()
        fill('input[type="datetime-local"]', "2098-05-14T09:30")
        fill('input[type="text"]', "Asia/Shanghai")
        fill("textarea", "Review the roadmap")
        confirm()!.click()
      }
      await review()
      await waitStep("first reminder confirmed", () => scheduleCalls.length === 1 && !panel())
      await review()
      await waitStep("lost acknowledgement", () => scheduleCalls.length === 2 && confirm()?.disabled === false)
      panel()!.querySelector<HTMLButtonElement>('[data-assistant-action-cancel="reminder"]')!.click()
      await waitStep("dismiss unresolved confirmation", () => !panel())
      await open()
      const restored = panel()!.querySelector("textarea")!.value
      confirm()!.click()
      await waitStep("retried acknowledgement", () => scheduleCalls.length === 3 && !panel())

      // 5. Late reply after switching session does not mark session B's status.
      deferredKbResolve = () => {}
      kbBtn()?.click()
      await waitStep(
        "late kb panel open",
        () => document.querySelector('[data-assistant-action-confirm="kb"]') !== null,
      )
      document.querySelector<HTMLButtonElement>('[data-assistant-action-confirm="kb"]')!.click()
      setActiveSession(makeSession("ses_b"))
      deferredKbResolve?.()
      await new Promise((r) => setTimeout(r, 20))
      const staleBannerInSessionB = slotContainer.querySelector('[data-assistant-action-saved="kb"]') !== null

      // 6. Non-assistant session modes render zero assistant action buttons.
      setActiveSession(makeSession("ses_coding", 1, "coding"))
      await waitStep("zero buttons in coding mode", () => slotContainer.querySelectorAll("button").length === 0)
      const countInCodingMode = slotContainer.querySelectorAll("button").length

      host.unmount()

      return {
        hasAllThree,
        labelsWhenReminderDisabled,
        pureIconButtons,
        writesAfterCancel,
        kbCount: kbCalls.length,
        memoryCount: memoryCalls.length,
        scheduleCalls,
        restored,
        staleBannerInSessionB,
        countInCodingMode,
      }
    }, modules)

    expect(result.hasAllThree).toBe(true)
    expect(result.pureIconButtons).toBe(true)
    expect(result.labelsWhenReminderDisabled).toEqual(["Save to Knowledge", "Save to Memory"])
    expect(result.countInCodingMode).toBe(0)
    expect(result.writesAfterCancel).toBe(0)
    expect(result.kbCount).toBe(2)
    expect(result.memoryCount).toBe(1)
    expect(result.scheduleCalls).toHaveLength(3)
    const calls = result.scheduleCalls!
    expect(calls[0]).toMatchObject({
      content: "Review the roadmap",
      dueAt: Date.UTC(2098, 4, 14, 1, 30),
      timezone: "Asia/Shanghai",
    })
    expect(calls[0].clientIntentID).toBeTruthy()
    expect(calls[1].clientIntentID).toBeTruthy()
    expect(calls[1].clientIntentID).not.toBe(calls[0].clientIntentID)
    expect(calls[1]).toEqual({ ...calls[0], clientIntentID: calls[1].clientIntentID })
    expect(calls[2]).toEqual(calls[1])
    expect(result.restored).toBe("Review the roadmap")
    expect(result.staleBannerInSessionB).toBe(false)
  },
)
