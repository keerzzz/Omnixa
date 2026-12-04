import { isConflictError, isInvalidRequestError } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { Tooltip } from "@omnixa/ui/tooltip"
import { errorMessage } from "@omnixa/util/error"
import { DateTime, Option } from "effect"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 22,
    render(input) {
      const [saved, setSaved] = createSignal<string>()
      const response = () => `${input.assistantMessageID}:${input.contentID}`
      const owner = () => `${input.session.key}:${response()}`
      const lifetime = new AbortController()
      onCleanup(() => lifetime.abort())

      const open = () => {
        const session = input.session
        const attempt = session.server.attempt
        const key = owner()
        const screen = input.source.key
        const current = () =>
          !lifetime.signal.aborted &&
          input.active &&
          input.source.key === screen &&
          owner() === key &&
          input.session.server.attempt === attempt
        const stored = ctx.stores.confirmations(input.source)
        const handle = ctx.dialogs.open(() => (
          <Dialog size="normal">
            <DialogHeader>
              <DialogTitleGroup title={ctx.t("title")} description={ctx.t("delivery")} />
            </DialogHeader>
            <Show when={stored.value} fallback={<p role="status">{ctx.t("common.loading")}</p>}>
              {(loaded) => {
                const initial = loaded().pending[key]
                const [content, setContent] = createSignal(initial?.content ?? input.text.trim().slice(0, 200))
                const [zone, setZone] = createSignal(
                  initial?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
                )
                const [date, setDate] = createSignal(
                  DateTime.toDate(
                    DateTime.makeZonedUnsafe(initial?.dueAt ?? Date.now() + 3_600_000, { timeZone: zone() }),
                  )
                    .toISOString()
                    .slice(0, 16),
                )
                const [waiting, setWaiting] = createSignal(false)
                const [error, setError] = createSignal("")
                const pending = () => loaded().pending[key]
                const time = createMemo(() =>
                  Option.getOrUndefined(
                    DateTime.makeZoned(`${date()}Z`, {
                      timeZone: zone().trim(),
                      adjustForTimeZone: true,
                      disambiguation: "reject",
                    }),
                  ),
                )
                const confirm = async () => {
                  if (!current() || waiting()) return
                  const at = time()
                  if (!at || !content().trim()) return
                  const request = pending() ?? {
                    clientIntentID: crypto.randomUUID(),
                    content: content().trim(),
                    dueAt: DateTime.toEpochMillis(at),
                    timezone: zone().trim(),
                  }
                  setWaiting(true)
                  setError("")
                  // Keep the exact confirmed fields only until the server's receipt is known.
                  stored.update((draft) => {
                    draft.pending[key] = request
                  })
                  const forget = () =>
                    stored.update((draft) => {
                      if (draft.pending[key]?.clientIntentID === request.clientIntentID) delete draft.pending[key]
                    })
                  try {
                    await session.server.client.schedule.create({
                      payload: { ...request, sessionID: session.id, kind: "reminder" },
                    })
                    forget()
                    if (!current()) return
                    setSaved(key)
                    handle.close()
                  } catch (cause) {
                    if (isConflictError(cause) || isInvalidRequestError(cause)) {
                      forget()
                      if (current()) setError(errorMessage(cause, ctx.t("invalid")))
                    }
                  } finally {
                    if (current()) setWaiting(false)
                  }
                }
                return (
                  <div data-assistant-action-dialog="reminder" class="flex min-w-0 flex-col gap-3 px-4 pb-3">
                    <label class="flex flex-col gap-1">
                      {ctx.t("content")}
                      <textarea
                        rows={3}
                        value={content()}
                        disabled={Boolean(pending())}
                        onInput={(e) => setContent(e.currentTarget.value)}
                      />
                    </label>
                    <label class="flex flex-col gap-1">
                      {ctx.t("date")}
                      <input
                        type="datetime-local"
                        value={date()}
                        disabled={Boolean(pending())}
                        onInput={(e) => setDate(e.currentTarget.value)}
                      />
                    </label>
                    <label class="flex flex-col gap-1">
                      {ctx.t("timezone")}
                      <input
                        type="text"
                        value={zone()}
                        disabled={Boolean(pending())}
                        onInput={(e) => setZone(e.currentTarget.value)}
                      />
                    </label>
                    <Show when={!time()}>
                      <p role="alert">{ctx.t("invalid")}</p>
                    </Show>
                    <Show when={pending() && !waiting()}>
                      <p role="status">{ctx.t("unknown")}</p>
                    </Show>
                    <Show when={error()}>
                      <p role="alert">{error()}</p>
                    </Show>
                    <DialogFooter>
                      <Button
                        type="button"
                        variant="ghost"
                        data-assistant-action-cancel="reminder"
                        onClick={() => handle.close()}
                      >
                        {ctx.t("common.cancel")}
                      </Button>
                      <Button
                        type="button"
                        variant="submit"
                        data-assistant-action-confirm="reminder"
                        disabled={waiting() || !current() || !content().trim() || !time()}
                        onClick={() => void confirm()}
                      >
                        {ctx.t(pending() ? "retry" : "confirm")}
                      </Button>
                    </DialogFooter>
                  </div>
                )
              }}
            </Show>
          </Dialog>
        ))
      }
      const visible = () =>
        input.active &&
        input.completed &&
        input.session.server.data.session.get(input.session.id)?.mode === "assistant" &&
        Boolean(input.text.trim())

      const savedHere = () => saved() === owner()
      const label = () => ctx.t(savedHere() ? "saved" : "action")

      return (
        <Show when={visible()}>
          <Tooltip value={label()}>
            <IconButton
              type="button"
              size="small"
              variant="ghost-muted"
              data-assistant-action="reminder"
              icon={<Icon name={savedHere() ? "check" : "bell-plus"} size="small" />}
              aria-label={label()}
              disabled={!input.session.server.connected}
              onClick={open}
            />
          </Tooltip>
          <Show when={savedHere()}>
            <span class="sr-only" role="status" data-assistant-action-saved="reminder">
              {ctx.t("saved")}
            </span>
          </Show>
        </Show>
      )
    },
  })
}
export default setup
