import { expect, test } from "bun:test"
import type { OmnixaEvent, ScheduleDelivery } from "@omnixa/client/promise"
import { createRoot, createSignal } from "solid-js"
import { createServerDeliveryState, type DeliverySDK } from "./delivery"
import { ServerScope } from "./scope"

const makeDelivery = (
  overrides: Partial<Omit<ScheduleDelivery, "deliveredAt" | "createdAt">> & {
    deliveredAt?: number
    createdAt?: number
  } = {},
) => ({
  deliveryKey: overrides.deliveryKey ?? "del_1",
  scheduleID: overrides.scheduleID ?? "sch_1",
  sessionID: overrides.sessionID ?? "ses_1",
  kind: "reminder" as const,
  content: overrides.content ?? "Check sprint notes",
  deliveredAt: overrides.deliveredAt ?? 1_700_000_000_500,
  caughtUp: overrides.caughtUp ?? false,
  isRead: overrides.isRead ?? false,
  createdAt: overrides.createdAt ?? 1_700_000_000_500,
})

test("createServerDeliveryState fires zero HTTP calls on mount, preserves SSE events arriving during in-flight inbox fetch, enforces monotonic isRead, and re-syncs watched sessions on server.connected", async () => {
  let listener: ((event: OmnixaEvent) => void) | undefined
  const inboxCalls: string[] = []
  const recentCalls: number[] = []
  const readCalls: string[] = []
  let inboxDeferred = Promise.withResolvers<ScheduleDelivery[]>()
  const [attempt] = createSignal(1)

  const sdk: DeliverySDK = {
    scope: ServerScope.local,
    connection: {
      attempt,
    },
    event: {
      listen(fn) {
        listener = fn

        return () => {
          listener = undefined
        }
      },
    },
    api: {
      schedule: {
        delivery: {
          inbox: async ({ sessionID }) => {
            inboxCalls.push(sessionID)

            return inboxDeferred.promise
          },
          recent: async (input) => {
            recentCalls.push(input?.limit ?? 20)

            return [makeDelivery({ deliveryKey: "del_recent", sessionID: "ses_2", deliveredAt: 100 })]
          },
          read: async ({ deliveryKey }) => {
            readCalls.push(deliveryKey)
          },
        },
      },
    },
  }

  const root = createRoot((dispose) => {
    const state = createServerDeliveryState({ sdk })

    return { state, dispose }
  })

  // 1. Zero HTTP calls on mount (default Assistant Home Sessions tab stays silent)
  expect(inboxCalls).toEqual([])
  expect(recentCalls).toEqual([])
  expect(root.state.unreadCount()).toBe(0)

  // 2. Live SSE delivery updates unreadCount immediately without HTTP polling
  listener?.({
    id: "evt_1",
    created: 1,
    type: "schedule.delivered",
    data: {
      sessionID: "ses_1",
      delivery: makeDelivery({ deliveryKey: "del_live_sse", sessionID: "ses_1", deliveredAt: 500, isRead: false }),
    },
  })
  expect(root.state.unreadCount()).toBe(1)
  expect(root.state.unreadForSession("ses_1").map((d) => d.deliveryKey)).toEqual(["del_live_sse"])

  // 3. Start watching ses_1; while inbox HTTP is in flight, mark del_stale_http as read via SSE!
  const stopWatch = createRoot(() => root.state.watchSession("ses_1"))
  await new Promise((r) => setTimeout(r, 0))
  expect(inboxCalls).toEqual(["ses_1"])

  listener?.({
    id: "evt_2",
    created: 2,
    type: "schedule.delivery.read",
    data: { sessionID: "ses_1", deliveryKey: "del_stale_http", isRead: true },
  })

  // Now resolve the older in-flight inbox response carrying `del_stale_http` with `isRead: false`!
  inboxDeferred.resolve([
    makeDelivery({ deliveryKey: "del_stale_http", sessionID: "ses_1", deliveredAt: 300, isRead: false }),
  ])
  await new Promise((r) => setTimeout(r, 0))

  // Monotonic `isRead: true` holds AND `del_live_sse` was NOT clobbered!
  const ses1All = root.state.forSession("ses_1")
  expect(ses1All.map((d) => [d.deliveryKey, d.isRead])).toEqual([
    ["del_live_sse", false],
    ["del_stale_http", true],
  ])
  expect(root.state.unreadCount()).toBe(1)

  // 4. markRead marks `del_live_sse` read and drops unreadCount to 0
  const ok = await root.state.markRead("del_live_sse")
  expect(ok).toBe(true)
  expect(readCalls).toEqual(["del_live_sse"])
  expect(root.state.unreadCount()).toBe(0)

  // 5. SSE reconnect (`server.connected`) re-hydrates active watched session
  inboxDeferred = Promise.withResolvers<ScheduleDelivery[]>()
  inboxDeferred.resolve([
    makeDelivery({ deliveryKey: "del_after_reconnect", sessionID: "ses_1", deliveredAt: 900, isRead: false }),
  ])
  listener?.({
    id: "evt_3",
    type: "server.connected",
    data: {},
  })
  await new Promise((r) => setTimeout(r, 0))
  expect(inboxCalls).toEqual(["ses_1", "ses_1"])
  expect(root.state.unreadForSession("ses_1").map((d) => d.deliveryKey)).toEqual(["del_after_reconnect"])

  stopWatch?.()
  root.dispose()
})
