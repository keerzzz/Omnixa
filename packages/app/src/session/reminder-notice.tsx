import type { ScheduleDelivery } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { showToast } from "@/shell/notifications/toast"

const formatDeliveredAt = (value: ScheduleDelivery["deliveredAt"]) =>
  typeof value === "number" && Number.isFinite(value) ? new Date(value).toLocaleString() : ""

export function SessionReminderNoticeBar(props: { sessionID: string }) {
  const server = useServer()
  const language = useLanguage()
  const [marking, setMarking] = createSignal<Record<string, boolean>>({})

  server.ctx.delivery.watchSession(props.sessionID)

  const unread = createMemo(() => server.ctx.delivery.unreadForSession(props.sessionID))

  const handleMarkRead = async (deliveryKey: string) => {
    if (marking()[deliveryKey]) return
    setMarking((prev) => ({ ...prev, [deliveryKey]: true }))
    const ok = await server.ctx.delivery.markRead(deliveryKey)
    setMarking((prev) => {
      const next = { ...prev }
      delete next[deliveryKey]
      return next
    })
    if (!ok) {
      showToast({ variant: "error", title: language.t("session.reminder.markFailed") })
    }
  }

  return (
    <Show when={unread().length > 0}>
      <section
        aria-label={language.t("session.reminder.noticeLabel")}
        data-component="session-reminder-notices"
        class="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 pt-3"
      >
        <For each={unread()}>
          {(item) => (
            <div
              data-reminder-delivery-key={item.deliveryKey}
              class="flex items-start justify-between gap-3 rounded-lg border border-border-base bg-surface-raised-base px-3.5 py-2.5"
            >
              <div class="flex min-w-0 items-start gap-2.5">
                <span class="mt-0.5 shrink-0 text-icon-info-base">
                  <Icon name="bell-plus" size="small" />
                </span>
                <div class="flex min-w-0 flex-col gap-0.5">
                  <p class="break-words text-13-medium text-text-strong">{item.content}</p>
                  <div class="flex flex-wrap items-center gap-2 text-11-regular text-text-weak">
                    <span>{formatDeliveredAt(item.deliveredAt)}</span>
                    <Show when={item.caughtUp}>
                      <span>· {language.t("session.reminder.caughtUp")}</span>
                    </Show>
                  </div>
                </div>
              </div>
              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={Boolean(marking()[item.deliveryKey])}
                data-reminder-mark-read={item.deliveryKey}
                onClick={() => void handleMarkRead(item.deliveryKey)}
              >
                {language.t("session.reminder.markRead")}
              </Button>
            </div>
          )}
        </For>
      </section>
    </Show>
  )
}
