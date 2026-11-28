import { Button } from "@omnixa/ui/button"
import { Dialog } from "@omnixa/ui/dialog"
import { showToast } from "@omnixa/ui/toast"
import { createSignal, onCleanup, Show } from "solid-js"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

const defaultTitle = (text: string) => {
  const first = text.trim().split(/\r?\n/)[0]?.trim() ?? ""
  const clean = first.replace(/[/\\]/g, " ").trim().slice(0, 48).trim()
  return clean.length > 0 && clean !== "." && clean !== ".." ? clean : "Assistant Note"
}

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 20,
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
        const attempt = targetSession.server.attempt
        const [title, setTitle] = createSignal(defaultTitle(input.text))
        const [content, setContent] = createSignal(input.text)

        const handle = ctx.dialogs.open(() => (
          <Dialog size="normal">
            <div data-assistant-action-dialog="kb" style={{ display: "flex", "flex-direction": "column", gap: "12px", padding: "16px" }}>
              <h3>Save to Knowledge Base</h3>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Title</span>
                <input
                  type="text"
                  value={title()}
                  onInput={(e) => setTitle(e.currentTarget.value)}
                />
              </label>
              <label style={{ display: "flex", "flex-direction": "column", gap: "4px" }}>
                <span>Content (personal scope)</span>
                <textarea
                  rows={5}
                  value={content()}
                  onInput={(e) => setContent(e.currentTarget.value)}
                />
              </label>
              <div style={{ display: "flex", "justify-content": "flex-end", gap: "8px" }}>
                <Button
                  type="button"
                  variant="ghost"
                  data-assistant-action-cancel="kb"
                  onClick={() => handle.close()}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="submit"
                  data-assistant-action-confirm="kb"
                  disabled={submitting() || title().trim().length === 0}
                  onClick={() => {
                    if (submitting()) return
                    setSubmitting(true)
                    void targetSession.server.client.kb
                      .create({
                        title: title().trim(),
                        content: content(),
                        scope: "global",
                      })
                      .then(() => {
                        if (disposed) return
                        if (input.session.key !== targetKey || targetSession.server.attempt !== attempt) return
                        setSavedForKey(`${targetKey}:${targetContentID}`)
                        handle.close()
                      })
                      .catch((error: unknown) => {
                        if (disposed) return
                        showToast({ variant: "error", title: "Save failed", description: String(error) })
                      })
                      .finally(() => {
                        if (!disposed) setSubmitting(false)
                      })
                  }}
                >
                  Confirm Save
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
              Save to Knowledge
            </Button>
            <Show when={savedHere()}>
              <span data-assistant-action-saved="kb">Saved to KB</span>
            </Show>
          </div>
        </Show>
      )
    },
  })
}

export default setup
