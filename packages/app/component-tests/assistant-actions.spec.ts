import type { Definition } from "@omnixa/gui-extensions/sdk"
import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

const modules = {
  fixture: source("./extension-host.fixture.tsx"),
  builtins: source("../../gui-extensions/src/renderer.ts"),
}

story.beforeEach(async ({ mount }) => {
  await mount("ui-line-comment--editor")
})

story("assistant response actions: pluggable disable/re-enable, preview cancel, and late-reply isolation", async ({
  page,
}) => {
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
    const scheduleCalls: Array<{ clientIntentID?: string; content?: string }> = []
    let deferredKbResolve: (() => void) | undefined

    const makeSession = (sessionID: string, attempt = 1) => ({
      key: `local\n${sessionID}`,
      id: sessionID,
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
            get: () => ({ id: sessionID, mode: "assistant" }),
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
              return { id: "kb_1", ...((input as object) ?? {}) }
            },
          },
          memory: {
            propose: async (input: unknown) => {
              memoryCalls.push(input)
              return { id: "pm_1", status: "pending", ...((input as object) ?? {}) }
            },
          },
          schedule: {
            create: async (input: { payload: { clientIntentID?: string; content?: string } }) => {
              scheduleCalls.push(input.payload)
              return { id: "sch_1", ...input.payload }
            },
          },
        },
      },
    })

    const defs = list.filter((d) =>
      ["assistant-kb", "assistant-memory", "assistant-reminder"].includes(d.id),
    )

    const [activeSession, setActiveSession] = createSignal(makeSession("ses_a"))

    // 1. Disabling assistant-reminder still allows assistant-kb and assistant-memory.
    const host = mountExtensions({
      definitions: defs,
      disabled: ["assistant-reminder"],
      responseActions: () => ({
        screen: {} as never,
        source: {} as never,
        get session() {
          return activeSession() as never
        },
        active: true,
        userMessageID: "msg_u1",
        assistantMessageID: "msg_a1",
        contentID: "part_1",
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
    const slotContainer = host.container.querySelector("[data-fixture-response-actions]") as HTMLDivElement
    await waitStep("2 buttons", () => slotContainer.querySelectorAll("button").length >= 2)
    const labelsWhenReminderDisabled = Array.from(slotContainer.querySelectorAll("button")).map(
      (b) => b.textContent?.trim() ?? "",
    )

    // 2. Preview + Cancel on KB produces zero writes.
    const kbBtn = Array.from(slotContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Knowledge"),
    )
    kbBtn?.click()
    await waitStep("kb dialog open", () => document.querySelector('[data-assistant-action-dialog="kb"]') !== null)
    const cancelKb = document.querySelector('[data-assistant-action-cancel="kb"]') as HTMLButtonElement | null
    cancelKb?.click()
    await waitStep("kb dialog cancel close", () => document.querySelector('[data-assistant-action-dialog="kb"]') === null)
    const writesAfterCancel = kbCalls.length + memoryCalls.length + scheduleCalls.length

    // 3. Confirm KB + Memory while reminder is disabled.
    kbBtn?.click()
    await waitStep("kb dialog confirm open", () => document.querySelector('[data-assistant-action-confirm="kb"]') !== null)
    ;(document.querySelector('[data-assistant-action-confirm="kb"]') as HTMLButtonElement).click()
    await waitStep(
      "kb confirm close",
      () => kbCalls.length === 1 && document.querySelector('[data-assistant-action-dialog="kb"]') === null,
    )

    const memBtn = Array.from(slotContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Memory"),
    )
    memBtn?.click()
    await waitStep("mem dialog open", () => document.querySelector('[data-assistant-action-confirm="memory"]') !== null)
    ;(document.querySelector('[data-assistant-action-confirm="memory"]') as HTMLButtonElement).click()
    await waitStep(
      "mem confirm close",
      () => memoryCalls.length === 1 && document.querySelector('[data-assistant-action-dialog="memory"]') === null,
    )

    // 4. Re-enable assistant-reminder; confirm twice gives same deterministic clientIntentID.
    host.disable([])
    await waitStep("reminder active", () => host.status("assistant-reminder") === "active")
    await waitStep("3 buttons", () => slotContainer.querySelectorAll("button").length >= 3)
    const remBtn = Array.from(slotContainer.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reminder"),
    )
    remBtn?.click()
    await waitStep(
      "rem dialog open 1",
      () => document.querySelector('[data-assistant-action-confirm="reminder"]') !== null,
    )
    ;(document.querySelector('[data-assistant-action-confirm="reminder"]') as HTMLButtonElement).click()
    await waitStep(
      "rem confirm close 1",
      () => scheduleCalls.length === 1 && document.querySelector('[data-assistant-action-dialog="reminder"]') === null,
    )

    // Re-open and submit again -> same clientIntentID.
    remBtn?.click()
    await waitStep(
      "rem dialog open 2",
      () => document.querySelector('[data-assistant-action-confirm="reminder"]') !== null,
    )
    ;(document.querySelector('[data-assistant-action-confirm="reminder"]') as HTMLButtonElement).click()
    await waitStep(
      "rem confirm close 2",
      () => scheduleCalls.length === 2 && document.querySelector('[data-assistant-action-dialog="reminder"]') === null,
    )

    // 5. Late reply after switching session does not mark session B's status.
    deferredKbResolve = () => {}
    kbBtn?.click()
    await waitStep("late kb dialog open", () => document.querySelector('[data-assistant-action-confirm="kb"]') !== null)
    ;(document.querySelector('[data-assistant-action-confirm="kb"]') as HTMLButtonElement).click()
    setActiveSession(makeSession("ses_b"))
    deferredKbResolve?.()
    await new Promise((r) => setTimeout(r, 20))
    const staleBannerInSessionB = slotContainer.querySelector('[data-assistant-action-saved="kb"]') !== null

    host.unmount()

    return {
      hasAllThree,
      labelsWhenReminderDisabled,
      writesAfterCancel,
      kbCount: kbCalls.length,
      memoryCount: memoryCalls.length,
      scheduleIntents: scheduleCalls.map((c) => c.clientIntentID),
      staleBannerInSessionB,
    }
  }, modules)

  expect(result.hasAllThree).toBe(true)
  expect(result.writesAfterCancel).toBe(0)
  expect(result.kbCount).toBe(2)
  expect(result.memoryCount).toBe(1)
  expect(result.scheduleIntents).toHaveLength(2)
  expect(result.scheduleIntents?.[0]).toBeTruthy()
  expect(result.scheduleIntents?.[0]).toBe(result.scheduleIntents?.[1])
  expect(result.staleBannerInSessionB).toBe(false)
})
