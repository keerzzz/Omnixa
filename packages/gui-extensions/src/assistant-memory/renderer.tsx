import { Button } from "@omnixa/ui/button"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { showToast } from "@omnixa/ui/toast"
import { Tooltip } from "@omnixa/ui/tooltip"
import { errorMessage } from "@omnixa/util/error"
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
      const lifetime = new AbortController()
      onCleanup(() => lifetime.abort())

      const visible = () =>
        input.active &&
        input.completed &&
        input.session.server.data.session.get(input.session.id)?.mode === "assistant" &&
        input.text.trim().length > 0

      const savedHere = () => savedForKey() === `${input.session.key}:${input.contentID}`
      const label = () => ctx.t(savedHere() ? "saved" : "action")

      const openPreview = () => {
        const targetSession = input.session
        const targetKey = targetSession.key
        const targetContentID = input.contentID
        const targetMessageID = input.assistantMessageID
        const attempt = targetSession.server.attempt
        const [content, setContent] = createSignal(input.text.trim())
        const [sensitivity, setSensitivity] = createSignal<"low" | "medium" | "high">("low")

        const handle = ctx.dialogs.open(() => {
          const confirm = async () => {
            if (submitting() || !content().trim()) return
            setSubmitting(true)
            try {
              await targetSession.server.client.memory.propose({
                content: content().trim(),
                source: "explicit",
                trustLevel: "high",
                sensitivityLevel: sensitivity(),
                sourceSessionID: targetSession.id,
                sourceMessageID: targetMessageID,
              })
              if (lifetime.signal.aborted) return
              if (input.session.key !== targetKey || targetSession.server.attempt !== attempt) return
              setSavedForKey(`${targetKey}:${targetContentID}`)
              handle.close()
            } catch (cause) {
              if (!lifetime.signal.aborted) {
                showToast({
                  variant: "error",
                  title: ctx.t("failed"),
                  description: errorMessage(cause, ctx.t("failed")),
                })
              }
            } finally {
              if (!lifetime.signal.aborted) setSubmitting(false)
            }
          }

          return (
            <Dialog size="normal">
              <DialogHeader>
                <DialogTitleGroup title={ctx.t("title")} description={ctx.t("description")} />
              </DialogHeader>
              <div data-assistant-action-dialog="memory" class="flex min-w-0 flex-col gap-3 px-4 pb-3">
                <label class="flex flex-col gap-1">
                  <span>{ctx.t("candidate")}</span>
                  <textarea rows={4} value={content()} onInput={(e) => setContent(e.currentTarget.value)} />
                </label>
                <label class="flex flex-col gap-1">
                  <span>{ctx.t("sensitivity")}</span>
                  <select
                    value={sensitivity()}
                    onChange={(e) => {
                      const value = e.currentTarget.value
                      if (value === "low" || value === "medium" || value === "high") setSensitivity(value)
                    }}
                  >
                    <option value="low">{ctx.t("sensitivityLow")}</option>
                    <option value="medium">{ctx.t("sensitivityMedium")}</option>
                    <option value="high">{ctx.t("sensitivityHigh")}</option>
                  </select>
                </label>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    data-assistant-action-cancel="memory"
                    onClick={() => handle.close()}
                  >
                    {ctx.t("common.cancel")}
                  </Button>
                  <Button
                    type="button"
                    variant="submit"
                    data-assistant-action-confirm="memory"
                    disabled={submitting() || content().trim().length === 0}
                    onClick={() => void confirm()}
                  >
                    {ctx.t("confirm")}
                  </Button>
                </DialogFooter>
              </div>
            </Dialog>
          )
        })
      }

      return (
        <Show when={visible()}>
          <Tooltip value={label()}>
            <IconButton
              type="button"
              size="small"
              variant="ghost-muted"
              data-assistant-action="memory"
              icon={<Icon name={savedHere() ? "check" : "memory-sparkle"} size="small" />}
              aria-label={label()}
              disabled={!input.session.server.connected}
              onClick={openPreview}
            />
          </Tooltip>
          <Show when={savedHere()}>
            <span class="sr-only" role="status" data-assistant-action-saved="memory">
              {ctx.t("saved")}
            </span>
          </Show>
        </Show>
      )
    },
  })
}

export default setup
