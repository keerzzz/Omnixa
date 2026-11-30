import { Button } from "@omnixa/ui/button"
import { Dialog } from "@omnixa/ui/dialog"
import { showToast } from "@omnixa/ui/toast"
import { createSignal, onCleanup, Show } from "solid-js"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 21,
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
        const [content, setContent] = createSignal(input.text.trim())
        const [sensitivity, setSensitivity] = createSignal<"low" | "medium" | "high">("low")

        const handle = ctx.dialogs.open(() => (
          <Dialog size="normal">
            <div
              data-assistant-action-dialog="memory"
              style={{ display: "flex", "flex-direction": "column", gap: "12px", padding: "16px" }}
            >
              <h3>Remember for Assistant (Pending Review)</h3>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Memory Candidate</span>
                <textarea rows={4} value={content()} onInput={(e) => setContent(e.currentTarget.value)} />
              </label>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Sensitivity</span>
                <select
                  value={sensitivity()}
                  onChange={(e) => {
                    const value = e.currentTarget.value
                    if (value === "low" || value === "medium" || value === "high") setSensitivity(value)
                  }}
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
              </label>
              <div style={{ display: "flex", "justify-content": "flex-end", gap: "8px" }}>
                <Button
                  type="button"
                  variant="ghost"
                  data-assistant-action-cancel="memory"
                  onClick={() => handle.close()}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="submit"
                  data-assistant-action-confirm="memory"
                  disabled={submitting() || content().trim().length === 0}
                  onClick={() => {
                    if (submitting()) return
                    setSubmitting(true)
                    void targetSession.server.client.memory
                      .propose({
                        content: content().trim(),
                        source: "explicit",
                        trustLevel: "high",
                        sensitivityLevel: sensitivity(),
                        sourceSessionID: targetSession.id,
                        sourceMessageID: targetMessageID,
                      })
                      .then(() => {
                        if (disposed) return
                        if (input.session.key !== targetKey || targetSession.server.attempt !== attempt) return
                        setSavedForKey(`${targetKey}:${targetContentID}`)
                        handle.close()
                      })
                      .catch((error: unknown) => {
                        if (disposed) return
                        showToast({ variant: "error", title: "Proposal failed", description: String(error) })
                      })
                      .finally(() => {
                        if (!disposed) setSubmitting(false)
                      })
                  }}
                >
                  Propose Memory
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
              Save to Memory
            </Button>
            <Show when={savedHere()}>
              <span data-assistant-action-saved="memory">Pending Review</span>
            </Show>
          </div>
        </Show>
      )
    },
  })
}

export default setup
