import { Button } from "@omnixa/ui/button"
import { Dialog } from "@omnixa/ui/dialog"
import { showToast } from "@omnixa/ui/toast"
import { createSignal, onCleanup, Show } from "solid-js"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

const defaultDueAt = () => Date.now() + 60 * 60 * 1000
const defaultTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 22,
    render(input) {
      const [savedForKey, setSavedForKey] = createSignal<string | undefined>(undefined)
      const [submitting, setSubmitting] = createSignal(false)
      let disposed = false
      onCleanup(() => {
        disposed = true
      })

      const visible = () => input.active && input.completed && input.text.trim().length > 0
      const savedHere = () => savedForKey() === `${input.session.key}:${input.contentID}`

      const openPreview = () => {
        const targetSession = input.session
        const targetKey = targetSession.key
        const targetContentID = input.contentID
        const targetMessageID = input.assistantMessageID
        const attempt = targetSession.server.attempt
        const clientIntentID = `gui_rem_${targetSession.id}_${targetMessageID}_${targetContentID}`
        const [content, setContent] = createSignal(input.text.trim().slice(0, 200))
        const [timezone, setTimezone] = createSignal(defaultTimezone())
        const [dueAt] = createSignal(defaultDueAt())

        const handle = ctx.dialogs.open(() => (
          <Dialog size="normal">
            <div data-assistant-action-dialog="reminder" style={{ display: "flex", "flex-direction": "column", gap: "12px", padding: "16px" }}>
              <h3>Schedule Reminder</h3>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Reminder Content</span>
                <textarea
                  rows={3}
                  value={content()}
                  onInput={(e) => setContent(e.currentTarget.value)}
                />
              </label>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Timezone</span>
                <input
                  type="text"
                  value={timezone()}
                  onInput={(e) => setTimezone(e.currentTarget.value)}
                />
              </label>
              <div style={{ display: "flex", "justify-content": "flex-end", gap: "8px" }}>
                <Button
                  type="button"
                  variant="ghost"
                  data-assistant-action-cancel="reminder"
                  onClick={() => handle.close()}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="submit"
                  data-assistant-action-confirm="reminder"
                  disabled={submitting() || content().trim().length === 0}
                  onClick={() => {
                    if (submitting()) return
                    setSubmitting(true)
                    void targetSession.server.client.schedule
                      .create({
                        payload: {
                          sessionID: targetSession.id,
                          clientIntentID,
                          kind: "reminder",
                          content: content().trim(),
                          dueAt: dueAt(),
                          timezone: timezone().trim() || "UTC",
                        },
                      })
                      .then(() => {
                        if (disposed) return
                        if (input.session.key !== targetKey || targetSession.server.attempt !== attempt) return
                        setSavedForKey(`${targetKey}:${targetContentID}`)
                        handle.close()
                      })
                      .catch((error: unknown) => {
                        if (disposed) return
                        showToast({ variant: "error", title: "Schedule failed", description: String(error) })
                      })
                      .finally(() => {
                        if (!disposed) setSubmitting(false)
                      })
                  }}
                >
                  Confirm Reminder
                </Button>
              </div>
            </div>
          </Dialog>
        ))
      }

      return (
        <Show when={visible()}>
          <div style={{ display: "inline-flex", "align-items": "center", gap: "6px" }}>
            <Button type="button" size="small" variant="ghost" onClick={openPreview}>
              Set Reminder
            </Button>
            <Show when={savedHere()}>
              <span data-assistant-action-saved="reminder">Reminder Scheduled</span>
            </Show>
          </div>
        </Show>
      )
    },
  })
}

export default setup
