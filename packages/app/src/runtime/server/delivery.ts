import type { OmnixaEvent, ScheduleDelivery } from "@omnixa/client/promise"
import { batch, createSignal, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { ServerSDK } from "./client"
import { ServerScope } from "./scope"

const EMPTY_DELIVERIES: readonly ScheduleDelivery[] = []

const epochOf = (value: ScheduleDelivery["deliveredAt"]): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0

const sortDeliveries = (items: readonly ScheduleDelivery[]): readonly ScheduleDelivery[] =>
  items.toSorted(
    (a, b) => epochOf(b.deliveredAt) - epochOf(a.deliveredAt) || b.deliveryKey.localeCompare(a.deliveryKey),
  )

export type DeliverySDK = {
  readonly scope: ServerScope
  readonly connection: {
    readonly attempt: () => number
  }
  readonly event: Pick<ServerSDK["event"], "listen">
  readonly api: {
    readonly schedule: {
      readonly delivery: Pick<ServerSDK["api"]["schedule"]["delivery"], "inbox" | "recent" | "read">
    }
  }
}

export function createServerDeliveryState(input: { sdk: DeliverySDK }) {
  const isCanonicalLocal = input.sdk.scope === ServerScope.local
  const [store, setStore] = createStore<{
    byKey: Record<string, ScheduleDelivery>
    sessionKeys: Record<string, readonly string[]>
    recentKeys: readonly string[]
  }>({
    byKey: {},
    sessionKeys: {},
    recentKeys: [],
  })

  const [recentStatus, setRecentStatus] = createSignal<"idle" | "loading" | "ready" | "failed">("idle")
  const readKeys = new Set<string>()
  const watchedSessions = new Map<string, number>()
  const sessionSeq = new Map<string, number>()
  let watchedRecentCount = 0
  let recentLimit = 20
  let recentSeq = 0
  let disposed = false

  const lifetime = new AbortController()

  const normalizeRow = (row: ScheduleDelivery, existing?: ScheduleDelivery): ScheduleDelivery => {
    const markedRead = row.isRead === true || existing?.isRead === true || readKeys.has(row.deliveryKey)
    if (markedRead) readKeys.add(row.deliveryKey)
    const isRead = markedRead ? true : (row.isRead ?? existing?.isRead)
    return {
      ...existing,
      ...row,
      ...(isRead === undefined ? {} : { isRead }),
    }
  }

  const upsertRows = (
    rows: readonly ScheduleDelivery[],
    options: { sessionID?: string; replaceRecent?: boolean } = {},
  ) => {
    batch(() => {
      const incomingSessionKeys = new Map<string, Set<string>>()
      for (const raw of rows) {
        const current = store.byKey[raw.deliveryKey]
        const next = normalizeRow(raw, current)
        setStore("byKey", next.deliveryKey, next)
        const existingSet =
          incomingSessionKeys.get(next.sessionID) ?? new Set<string>(store.sessionKeys[next.sessionID] ?? [])
        existingSet.add(next.deliveryKey)
        incomingSessionKeys.set(next.sessionID, existingSet)
      }

      if (options.sessionID && !incomingSessionKeys.has(options.sessionID) && !store.sessionKeys[options.sessionID]) {
        setStore(
          "sessionKeys",
          options.sessionID,
          EMPTY_DELIVERIES.map((d) => d.deliveryKey),
        )
      }

      for (const [sid, keySet] of incomingSessionKeys) {
        const sorted = sortDeliveries(
          Array.from(keySet).flatMap((k) => {
            const item = store.byKey[k]
            return item ? [item] : []
          }),
        ).map((item) => item.deliveryKey)
        setStore("sessionKeys", sid, sorted)
      }

      if (options.replaceRecent) {
        const mergedRecentSet = new Set<string>([...store.recentKeys, ...rows.map((r) => r.deliveryKey)])
        const sortedRecent = sortDeliveries(
          Array.from(mergedRecentSet).flatMap((k) => {
            const item = store.byKey[k]
            return item ? [item] : []
          }),
        )
          .slice(0, Math.max(recentLimit, rows.length))
          .map((item) => item.deliveryKey)
        setStore("recentKeys", sortedRecent)
      }
    })
  }

  const applyDeliveredEvent = (delivery: ScheduleDelivery) => {
    batch(() => {
      const current = store.byKey[delivery.deliveryKey]
      const next = normalizeRow(delivery, current)
      setStore("byKey", next.deliveryKey, next)

      const sidKeys = new Set<string>([next.deliveryKey, ...(store.sessionKeys[next.sessionID] ?? [])])
      const sortedSid = sortDeliveries(
        Array.from(sidKeys).flatMap((k) => {
          const item = k === next.deliveryKey ? next : store.byKey[k]
          return item ? [item] : []
        }),
      ).map((item) => item.deliveryKey)
      setStore("sessionKeys", next.sessionID, sortedSid)

      const recKeys = new Set<string>([next.deliveryKey, ...store.recentKeys])
      const sortedRec = sortDeliveries(
        Array.from(recKeys).flatMap((k) => {
          const item = k === next.deliveryKey ? next : store.byKey[k]
          return item ? [item] : []
        }),
      )
        .slice(0, Math.max(recentLimit, 20))
        .map((item) => item.deliveryKey)
      setStore("recentKeys", sortedRec)
    })
  }

  const applyReadKey = (deliveryKey: string) => {
    readKeys.add(deliveryKey)
    const existing = store.byKey[deliveryKey]
    if (existing && !existing.isRead) {
      setStore("byKey", deliveryKey, "isRead", true)
    }
  }

  const hydrateSession = async (sessionID: string) => {
    if (!isCanonicalLocal || disposed || !sessionID) return
    const seq = (sessionSeq.get(sessionID) ?? 0) + 1
    sessionSeq.set(sessionID, seq)
    const attempt = input.sdk.connection.attempt()
    try {
      const rows = await input.sdk.api.schedule.delivery.inbox({ sessionID }, { signal: lifetime.signal })
      if (disposed || lifetime.signal.aborted || input.sdk.connection.attempt() !== attempt) return
      if (sessionSeq.get(sessionID) !== seq) return
      upsertRows(rows, { sessionID })
    } catch {
      // Errors on passive session hydration leave existing SSE/cached rows intact.
    }
  }

  const hydrateRecent = async (limit = recentLimit) => {
    if (!isCanonicalLocal || disposed) return
    recentLimit = limit
    const seq = ++recentSeq
    const attempt = input.sdk.connection.attempt()
    setRecentStatus("loading")
    try {
      const rows = await input.sdk.api.schedule.delivery.recent({ limit }, { signal: lifetime.signal })
      if (disposed || lifetime.signal.aborted || input.sdk.connection.attempt() !== attempt || seq !== recentSeq) return
      upsertRows(rows, { replaceRecent: true })
      setRecentStatus("ready")
    } catch {
      if (disposed || lifetime.signal.aborted || input.sdk.connection.attempt() !== attempt || seq !== recentSeq) return
      setRecentStatus("failed")
    }
  }

  const resyncActiveWatches = () => {
    for (const [sid, count] of watchedSessions) {
      if (count > 0) void hydrateSession(sid)
    }
    if (watchedRecentCount > 0) {
      void hydrateRecent(recentLimit)
    }
  }

  // Subscribe to SSE before any inbox/recent HTTP request can ever start.
  const unsub = isCanonicalLocal
    ? input.sdk.event.listen((event: OmnixaEvent) => {
        if (disposed) return
        if (event.type === "schedule.delivered") {
          applyDeliveredEvent(event.data.delivery)
          return
        }
        if (event.type === "schedule.delivery.read") {
          applyReadKey(event.data.deliveryKey)
          return
        }
        if (event.type === "server.connected") {
          resyncActiveWatches()
        }
      })
    : () => {}

  onCleanup(() => {
    disposed = true
    lifetime.abort()
    unsub()
  })

  const markRead = async (deliveryKey: string) => {
    if (!isCanonicalLocal || disposed) return false
    const attempt = input.sdk.connection.attempt()
    try {
      await input.sdk.api.schedule.delivery.read({ deliveryKey }, { signal: lifetime.signal })
      if (disposed || lifetime.signal.aborted || input.sdk.connection.attempt() !== attempt) return false
      applyReadKey(deliveryKey)
      return true
    } catch {
      return false
    }
  }

  return {
    forSession(sessionID: string | undefined): readonly ScheduleDelivery[] {
      if (!isCanonicalLocal || !sessionID) return EMPTY_DELIVERIES
      const keys = store.sessionKeys[sessionID]
      if (!keys?.length) return EMPTY_DELIVERIES
      return keys.flatMap((key) => {
        const item = store.byKey[key]
        return item ? [item] : []
      })
    },
    unreadForSession(sessionID: string | undefined): readonly ScheduleDelivery[] {
      return this.forSession(sessionID).filter((item) => item.isRead === false)
    },
    recent(): readonly ScheduleDelivery[] {
      if (!isCanonicalLocal || !store.recentKeys.length) return EMPTY_DELIVERIES
      return store.recentKeys.flatMap((key) => {
        const item = store.byKey[key]
        return item ? [item] : []
      })
    },
    unreadCount(): number {
      if (!isCanonicalLocal) return 0
      return Object.values(store.byKey).filter((item) => item.isRead === false).length
    },
    recentStatus,
    refreshRecent: hydrateRecent,
    refreshSession: hydrateSession,
    markRead,
    watchSession(sessionID: string): () => void {
      if (!isCanonicalLocal || !sessionID) return () => {}
      watchedSessions.set(sessionID, (watchedSessions.get(sessionID) ?? 0) + 1)
      void hydrateSession(sessionID)
      let active = true
      const unwatch = () => {
        if (!active) return
        active = false
        const next = (watchedSessions.get(sessionID) ?? 1) - 1
        if (next <= 0) watchedSessions.delete(sessionID)
        if (next > 0) watchedSessions.set(sessionID, next)
      }
      onCleanup(unwatch)
      return unwatch
    },
    watchRecent(limit = 20, options?: { hydrate?: boolean }): () => void {
      if (!isCanonicalLocal) return () => {}
      recentLimit = limit
      watchedRecentCount += 1
      if (options?.hydrate !== false) void hydrateRecent(limit)
      let active = true
      const unwatch = () => {
        if (!active) return
        active = false
        watchedRecentCount = Math.max(0, watchedRecentCount - 1)
      }
      onCleanup(unwatch)
      return unwatch
    },
  }
}

export type ServerDeliveryState = ReturnType<typeof createServerDeliveryState>
