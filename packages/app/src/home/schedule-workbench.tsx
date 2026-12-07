import type { ScheduleDelivery, ScheduleInfo } from "@omnixa/client/promise"
import { Badge } from "@omnixa/ui/badge"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

const formatEpoch = (value: number | "Infinity" | "-Infinity" | "NaN") =>
  typeof value === "number" && Number.isFinite(value) && value > 10_000 ? new Date(value).toLocaleString() : ""

export function ScheduleWorkbench(props: {
  context: ServerCtx
  active?: boolean
  canOpenSession?: (sessionID: string) => boolean
  openSession?: (sessionID: string) => void
}) {
  return (
    <Show when={props.active !== false}>
      <ActiveSchedule context={props.context} canOpenSession={props.canOpenSession} openSession={props.openSession} />
    </Show>
  )
}

function ActiveSchedule(props: {
  context: ServerCtx
  canOpenSession?: (sessionID: string) => boolean
  openSession?: (sessionID: string) => void
}) {
  const language = useLanguage()
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  let requestSeq = 0
  onCleanup(() => lifetime.abort())

  const sharedDelivery = () => props.context.delivery

  const initialDelivery = sharedDelivery()
  if (initialDelivery) {
    initialDelivery.watchRecent(20, { hydrate: false })
  }

  const [state, set] = createStore<{
    pending: readonly ScheduleInfo[]
    fallbackDeliveries: readonly ScheduleDelivery[]
    status: "loading" | "ready" | "failed"
    actionError: "" | "mark" | "cancel"
    busyKey: string
  }>({
    pending: [],
    fallbackDeliveries: [],
    status: "loading",
    actionError: "",
    busyKey: "",
  })

  const deliveries = createMemo(() => {
    const shared = sharedDelivery()
    return shared ? shared.recent() : state.fallbackDeliveries
  })

  const effectiveStatus = createMemo<"loading" | "ready" | "failed">(() => {
    const shared = sharedDelivery()
    if (!shared) return state.status
    const rec = shared.recentStatus()
    if (state.status === "failed" || rec === "failed") return "failed"
    if (state.status === "loading" || rec === "loading" || rec === "idle") return "loading"
    return "ready"
  })

  const refresh = async () => {
    const seq = ++requestSeq
    const attempt = props.context.sdk.connection.attempt()
    set({ status: "loading", actionError: "" })
    const shared = sharedDelivery()
    try {
      if (shared) {
        const [pendingRows] = await Promise.all([
          props.context.sdk.api.schedule.pending(undefined, options),
          shared.refreshRecent(20),
        ])
        if (lifetime.signal.aborted || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
        set({ pending: pendingRows, status: shared.recentStatus() === "failed" ? "failed" : "ready" })
        return
      }
      const [pendingRows, recentRows] = await Promise.all([
        props.context.sdk.api.schedule.pending(undefined, options),
        props.context.sdk.api.schedule.delivery.recent({ limit: 20 }, options),
      ])
      if (lifetime.signal.aborted || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
      set({ pending: pendingRows, fallbackDeliveries: recentRows, status: "ready" })
    } catch {
      if (lifetime.signal.aborted || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
      set("status", "failed")
    }
  }

  const markRead = async (deliveryKey: string) => {
    if (state.busyKey) return
    set({ busyKey: deliveryKey, actionError: "" })
    const attempt = props.context.sdk.connection.attempt()
    const shared = sharedDelivery()
    if (shared) {
      const ok = await shared.markRead(deliveryKey)
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) {
        set({ busyKey: "", actionError: ok ? "" : "mark" })
      }
      return
    }
    try {
      await props.context.sdk.api.schedule.delivery.read({ deliveryKey }, options)
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) {
        set("busyKey", "")
        void refresh()
      }
    } catch {
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) {
        set({ busyKey: "", actionError: "mark" })
      }
    }
  }

  const cancelSchedule = async (id: ScheduleInfo["id"]) => {
    if (state.busyKey) return
    set({ busyKey: id, actionError: "" })
    const attempt = props.context.sdk.connection.attempt()
    try {
      await props.context.sdk.api.schedule.cancel({ id }, options)
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) {
        set("busyKey", "")
        void refresh()
      }
    } catch {
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) {
        set({ busyKey: "", actionError: "cancel" })
      }
    }
  }

  createEffect(() => void refresh())

  return (
    <section data-component="schedule-workbench" aria-label={language.t("home.schedule.title")}>
      <header class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-14-medium text-text-strong">{language.t("home.schedule.title")}</h3>
        <Button
          type="button"
          size="small"
          variant="ghost"
          disabled={effectiveStatus() === "loading"}
          onClick={() => void refresh()}
        >
          {language.t("home.memory.refresh")}
        </Button>
      </header>
      <Show when={effectiveStatus() === "loading"}>
        <p role="status" class="text-12-regular text-text-weak">
          {language.t("common.loading")}
        </p>
      </Show>
      <Show when={effectiveStatus() === "failed"}>
        <p role="alert" class="text-12-regular text-text-feedback-error">
          {language.t("home.schedule.error")}
        </p>
      </Show>
      <Show when={state.actionError === "mark"}>
        <p role="alert" class="text-12-regular text-text-feedback-error">
          {language.t("home.schedule.markFailed")}
        </p>
      </Show>
      <Show when={state.actionError === "cancel"}>
        <p role="alert" class="text-12-regular text-text-feedback-error">
          {language.t("home.schedule.cancelFailed")}
        </p>
      </Show>
      <Show when={effectiveStatus() === "ready" && !state.pending.length && !deliveries().length}>
        <p
          role="status"
          class="rounded-lg border border-border-weak-base bg-surface-base px-4 py-6 text-13-regular text-text-weak"
        >
          {language.t("home.schedule.empty")}
        </p>
      </Show>
      <Show when={state.pending.length > 0}>
        <div class="flex flex-col gap-2">
          <h4 class="text-12-medium text-text-weak">{language.t("home.schedule.upcoming")}</h4>
          <ul data-slot="schedule-cards">
            <For each={state.pending}>
              {(item) => {
                const dueLabel = () => formatEpoch(item.dueAt)
                const sessionAvailable = () =>
                  Boolean(props.openSession && item.sessionID && (props.canOpenSession?.(item.sessionID) ?? true))
                return (
                  <li data-slot="schedule-card" data-schedule-id={item.id}>
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex min-w-0 items-start gap-2">
                        <span class="mt-0.5 shrink-0 text-[var(--v2-state-fg-info)]">
                          <Icon name="bell-plus" size="small" />
                        </span>
                        <p class="min-w-0 break-words text-13-medium text-text-strong">{item.content}</p>
                      </div>
                      <Badge class="shrink-0 whitespace-nowrap">
                        {item.status === "pending"
                          ? language.t("home.schedule.status.pending")
                          : item.status === "running"
                            ? language.t("home.schedule.status.running")
                            : item.status === "completed"
                              ? language.t("home.schedule.status.completed")
                              : item.status === "failed"
                                ? language.t("home.schedule.status.failed")
                                : language.t("home.schedule.status.cancelled")}
                      </Badge>
                    </div>
                    <div class="flex flex-wrap items-center gap-2 text-11-regular text-text-weak">
                      <Show when={dueLabel()}>
                        <span>{language.t("home.schedule.dueAt", { time: dueLabel() })}</span>
                      </Show>
                      <span>{item.timezone}</span>
                    </div>
                    <div class="mt-auto flex flex-wrap items-center justify-end gap-1.5 pt-1">
                      <Show when={sessionAvailable()}>
                        <Button
                          type="button"
                          size="small"
                          variant="ghost"
                          onClick={() => props.openSession?.(item.sessionID)}
                        >
                          {language.t("home.schedule.openSession")}
                        </Button>
                      </Show>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        disabled={state.busyKey === item.id}
                        onClick={() => void cancelSchedule(item.id)}
                      >
                        {language.t("home.schedule.cancel")}
                      </Button>
                    </div>
                  </li>
                )
              }}
            </For>
          </ul>
        </div>
      </Show>
      <Show when={deliveries().length > 0}>
        <div class="flex flex-col gap-2">
          <h4 class="text-12-medium text-text-weak">{language.t("home.schedule.recentDeliveries")}</h4>
          <ul data-slot="delivery-cards">
            <For each={deliveries()}>
              {(del) => {
                const deliveredLabel = () => formatEpoch(del.deliveredAt)
                const unread = () => del.isRead === false
                const sessionAvailable = () =>
                  Boolean(props.openSession && del.sessionID && (props.canOpenSession?.(del.sessionID) ?? true))
                return (
                  <li
                    data-slot="delivery-card"
                    data-delivery-card={del.deliveryKey}
                    data-unread={unread() ? "true" : "false"}
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex min-w-0 items-start gap-2">
                        <span
                          class={
                            unread()
                              ? "mt-0.5 shrink-0 text-[var(--v2-state-fg-warning)]"
                              : "mt-0.5 shrink-0 text-text-weak"
                          }
                        >
                          <Icon name={unread() ? "bell-plus" : "circle-check"} size="small" />
                        </span>
                        <p
                          class={
                            unread()
                              ? "min-w-0 break-words text-13-medium text-text-strong"
                              : "min-w-0 break-words text-13-regular text-text-base"
                          }
                        >
                          {del.content}
                        </p>
                      </div>
                      <span class="shrink-0 text-11-regular text-text-weak">
                        {language.t(
                          del.isRead === false
                            ? "home.schedule.unread"
                            : del.isRead === true
                              ? "home.schedule.read"
                              : "home.schedule.unknown",
                        )}
                      </span>
                    </div>
                    <Show when={deliveredLabel() || del.caughtUp}>
                      <div class="flex flex-wrap items-center gap-2 text-11-regular text-text-weak">
                        <Show when={deliveredLabel()}>
                          <span>{language.t("home.schedule.deliveredAt", { time: deliveredLabel() })}</span>
                        </Show>
                        <Show when={del.caughtUp}>
                          <span>{language.t("home.schedule.caughtUp")}</span>
                        </Show>
                      </div>
                    </Show>
                    <Show when={sessionAvailable() || unread()}>
                      <div class="mt-auto flex flex-wrap items-center justify-end gap-1.5 pt-1">
                        <Show when={sessionAvailable()}>
                          <Button
                            type="button"
                            size="small"
                            variant="ghost"
                            onClick={() => props.openSession?.(del.sessionID)}
                          >
                            {language.t("home.schedule.openSession")}
                          </Button>
                        </Show>
                        <Show when={unread()}>
                          <Button
                            type="button"
                            size="small"
                            variant="outline"
                            disabled={state.busyKey === del.deliveryKey}
                            onClick={() => void markRead(del.deliveryKey)}
                          >
                            {language.t("home.schedule.markRead")}
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </li>
                )
              }}
            </For>
          </ul>
        </div>
      </Show>
    </section>
  )
}
