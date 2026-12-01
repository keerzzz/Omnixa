import type { ScheduleDelivery, ScheduleInfo } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { createEffect, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

export function ScheduleWorkbench(props: { context: ServerCtx; active?: boolean }) {
  return (
    <Show when={props.active !== false}>
      <ActiveSchedule context={props.context} />
    </Show>
  )
}

function ActiveSchedule(props: { context: ServerCtx }) {
  const language = useLanguage()
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  let requestSeq = 0
  onCleanup(() => lifetime.abort())

  const [state, set] = createStore<{
    pending: readonly ScheduleInfo[]
    deliveries: readonly ScheduleDelivery[]
    status: "loading" | "ready" | "failed"
    actionFailed?: boolean
  }>({ pending: [], deliveries: [], status: "loading" })

  const refresh = async () => {
    const seq = ++requestSeq
    const attempt = props.context.sdk.connection.attempt()
    set({ status: "loading", actionFailed: false })
    try {
      const [pendingRows, recentRows] = await Promise.all([
        props.context.sdk.api.schedule.pending(undefined, options),
        props.context.sdk.api.schedule.delivery.recent({ limit: 20 }, options),
      ])
      if (lifetime.signal.aborted || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
      set({ pending: pendingRows, deliveries: recentRows, status: "ready" })
    } catch {
      if (lifetime.signal.aborted || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
      set("status", "failed")
    }
  }

  const markRead = async (deliveryKey: string) => {
    const attempt = props.context.sdk.connection.attempt()
    try {
      await props.context.sdk.api.schedule.delivery.read({ deliveryKey }, options)
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) void refresh()
    } catch {
      if (!lifetime.signal.aborted && props.context.sdk.connection.attempt() === attempt) set("actionFailed", true)
    }
  }

  createEffect(() => void refresh())

  return (
    <section data-component="schedule-workbench" aria-label={language.t("home.schedule.title")}>
      <header class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-medium">{language.t("home.schedule.title")}</h3>
        <Button type="button" size="small" variant="ghost" disabled={state.status === "loading"} onClick={refresh}>
          {language.t("home.memory.refresh")}
        </Button>
      </header>
      <Show when={state.status === "loading"}>
        <p role="status">{language.t("common.loading")}</p>
      </Show>
      <Show when={state.status === "failed"}>
        <p role="alert">{language.t("home.schedule.error")}</p>
      </Show>
      <Show when={state.actionFailed}>
        <p role="alert">{language.t("home.schedule.markFailed")}</p>
      </Show>
      <Show when={state.status === "ready" && !state.pending.length && !state.deliveries.length}>
        <p role="status">{language.t("home.schedule.empty")}</p>
      </Show>
      <Show when={state.pending.length}>
        <ul>
          <For each={state.pending}>
            {(item) => (
              <li>
                <span>{item.content}</span> ({item.status})
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={state.deliveries.length}>
        <ul>
          <For each={state.deliveries}>
            {(del) => (
              <li class="flex flex-wrap items-center gap-2">
                <span>{del.content}</span>
                <Show
                  when={del.isRead === false}
                  fallback={
                    <span>{language.t(del.isRead === true ? "home.schedule.read" : "home.schedule.unknown")}</span>
                  }
                >
                  <Button type="button" size="small" variant="ghost" onClick={() => void markRead(del.deliveryKey)}>
                    {language.t("home.schedule.markRead")}
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}
