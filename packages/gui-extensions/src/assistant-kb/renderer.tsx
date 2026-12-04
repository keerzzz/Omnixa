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

const defaultTitle = (text: string, fallback: string) => {
  const first = text.trim().split(/\r?\n/)[0]?.trim() ?? ""
  const clean = first.replace(/[/\\]/g, " ").trim().slice(0, 48).trim()
  return clean.length > 0 && clean !== "." && clean !== ".." ? clean : fallback
}

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 20,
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
        const attempt = targetSession.server.attempt
        const [title, setTitle] = createSignal(defaultTitle(input.text, ctx.t("defaultTitle")))
        const [content, setContent] = createSignal(input.text)

        const handle = ctx.dialogs.open(() => {
          const confirm = async () => {
            if (submitting() || !title().trim()) return
            setSubmitting(true)
            try {
              await targetSession.server.client.kb.create({
                title: title().trim(),
                content: content(),
                scope: "global",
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
              <div data-assistant-action-dialog="kb" class="flex min-w-0 flex-col gap-3 px-4 pb-3">
                <label class="flex flex-col gap-1">
                  <span>{ctx.t("fieldTitle")}</span>
                  <input type="text" value={title()} onInput={(e) => setTitle(e.currentTarget.value)} />
                </label>
                <label class="flex flex-col gap-1">
                  <span>{ctx.t("fieldContent")}</span>
                  <textarea rows={5} value={content()} onInput={(e) => setContent(e.currentTarget.value)} />
                </label>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="ghost"
                    data-assistant-action-cancel="kb"
                    onClick={() => handle.close()}
                  >
                    {ctx.t("common.cancel")}
                  </Button>
                  <Button
                    type="button"
                    variant="submit"
                    data-assistant-action-confirm="kb"
                    disabled={submitting() || title().trim().length === 0}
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
              data-assistant-action="kb"
              icon={<Icon name={savedHere() ? "check" : "bookmark-plus"} size="small" />}
              aria-label={label()}
              disabled={!input.session.server.connected}
              onClick={openPreview}
            />
          </Tooltip>
          <Show when={savedHere()}>
            <span class="sr-only" role="status" data-assistant-action-saved="kb">
              {ctx.t("saved")}
            </span>
          </Show>
        </Show>
      )
    },
  })
}

export default setup
