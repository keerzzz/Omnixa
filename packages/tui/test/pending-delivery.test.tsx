import { expect, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

test.each(
  [48, 112].flatMap((width) => [
    { width, delivery: "steer" as const, label: "Pending steer" },
    { width, delivery: "queue" as const, label: "queued" },
  ]),
)("pending $delivery is labelled until delivery at width $width", async ({ width, delivery, label }) => {
  const session = {
    id: "ses_pending_badge",
    title: "Pending badge",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const pending = {
    id: "msg_pending_badge",
    sessionID: session.id,
    time: { created: 1 },
    type: "user",
    payload: { text: "STEER_BADGE_FIXTURE" },
    delivery,
  }
  await using setup = await createAppFixture({
    width,
    height: 28,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [pending] })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      return undefined
    },
  })
  await setup.waitForFrame((frame) => frame.includes("STEER_BADGE_FIXTURE"))
  expect(setup.captureCharFrame()).toContain(label)
  setup.events.emit({
    id: "evt_badge_delivered",
    created: 2,
    type: "session.inbox.delivered",
    durable: { aggregateID: session.id, seq: 1, version: 1 },
    data: { sessionID: session.id, inboxID: pending.id },
  })
  await setup.waitForFrame((frame) => !frame.includes(label))
  expect(setup.captureCharFrame()).not.toContain("model has read")
})

test.each(
  [48, 112].flatMap((width) => [
    { width, shortcut: undefined, label: "esc" },
    { width, shortcut: "ctrl+x", label: "ctrl+x" },
    { width, shortcut: "none", label: undefined },
  ]),
)(
  "running Session uses configured interrupt binding $shortcut for both hint and action at width $width",
  async ({ width, shortcut, label }) => {
    const session = {
      id: "ses_interrupt_binding",
      title: "Interrupt binding",
      projectID: "proj_test",
      location: { directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 0, updated: 0 },
    }
    const interrupted: unknown[] = []
    const requested = Promise.withResolvers<void>()
    await using setup = await createAppFixture({
      width,
      height: 28,
      config: {
        animations: false,
        tabs: { mode: "off" },
        keybinds: { leader: "none", ...(shortcut ? { "session.interrupt": shortcut } : {}) },
      },
      args: { sessionID: session.id },
      fetch: (url) => {
        if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
        if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
        if (url.pathname === "/api/session/active") return json({ data: { [session.id]: { type: "running" } } })
        if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
        if (url.pathname === `/api/session/${session.id}/interrupt`) {
          interrupted.push({ resume: url.searchParams.get("resume") === "true" })
          requested.resolve()
          return json({ interrupted: true })
        }
        return undefined
      },
    })
    await setup.ready
    if (!label) {
      await setup.waitForFrame((frame) => frame.includes("shift+tab agents"))
      setup.mockInput.pressEscape()
      setup.mockInput.pressEscape()
      setup.mockInput.pressKey("x", { ctrl: true })
      setup.mockInput.pressKey("x", { ctrl: true })
      await setup.renderOnce()
      expect(setup.captureCharFrame()).not.toContain("interrupt")
      expect(interrupted).toEqual([])
      return
    }
    await setup.waitForFrame((frame) => frame.includes(`${label} interrupt`))
    if (shortcut) setup.mockInput.pressKey("x", { ctrl: true })
    if (!shortcut) setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => frame.includes(`${label} again to interrupt`))
    if (shortcut) setup.mockInput.pressKey("x", { ctrl: true })
    if (!shortcut) setup.mockInput.pressEscape()
    await requested.promise
    await setup.waitForFrame((frame) => !frame.includes("again to interrupt"))
    expect(interrupted).toEqual([{ resume: true }])
  },
)
