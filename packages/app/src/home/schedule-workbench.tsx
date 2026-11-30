import type { ScheduleDelivery, ScheduleInfo } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

type WorkbenchProps = {
  context: ServerCtx
  active: boolean
}

export function ScheduleWorkbench(props: WorkbenchProps) {
  const language = useLanguage()
  let disposed = false
  let requestSeq = 0
  onCleanup(() => {
    disposed = true
  })

  const [pending, setPending] = createSignal<readonly ScheduleInfo[]>([])
  const [deliveries, setDeliveries] = createSignal<readonly ScheduleDelivery[]>([])
  const [error, setError] = createSignal<string | undefined>(undefined)

  const refresh = async () => {
    const seq = ++requestSeq
    const attempt = props.context.sdk.connection.attempt()
    try {
      const [pendingRows, recentRows] = await Promise.all([
        props.context.sdk.api.schedule.pending(),
        props.context.sdk.api.schedule.delivery.recent({ limit: 20 }),
      ])
      if (disposed || seq !== requestSeq || props.context.sdk.connection.attempt() !== attempt) return
      setPending(pendingRows)
      setDeliveries(recentRows)
    } catch (err) {
      if (!disposed) setError(String(err))
    }
  }

  const markRead = async (deliveryKey: string) => {
    try {
      await props.context.sdk.api.schedule.delivery.read({ deliveryKey })
      if (!disposed) void refresh()
    } catch (err) {
      if (!disposed) setError(String(err))
    }
  }

  createEffect(() => {
    if (!props.active) return
    void refresh()
  })

  return (
    <Show when={props.active}>
      <section data-component="schedule-workbench" aria-label={language.t("home.schedule.title")}>
        <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", gap: "8px" }}>
          <h3>{language.t("home.schedule.title")}</h3>
          <Button type="button" size="small" variant="ghost" onClick={() => void refresh()}>
            {language.t("home.memory.refresh")}
          </Button>
        </div>
        <Show when={error()}>{(msg) => <p role="alert">{msg()}</p>}</Show>
        <ul>
          <For each={pending()}>
            {(item) => (
              <li>
                <span>{item.content}</span> ({item.status})
              </li>
            )}
          </For>
        </ul>
        <ul>
          <For each={deliveries()}>
            {(del) => (
              <li>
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
      </section>
    </Show>
  )
}
