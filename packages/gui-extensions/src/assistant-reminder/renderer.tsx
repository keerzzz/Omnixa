import { isConflictError, isInvalidRequestError } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { TextField } from "@omnixa/ui/text-field"
import { Tooltip } from "@omnixa/ui/tooltip"
import { errorMessage } from "@omnixa/util/error"
import { DateTime, Option } from "effect"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { MenuItem, Panel, Slot, WorkspaceView, type PanelTab, type Setup } from "../sdk"
import type definition from "./index"

const MANUAL_DRAFT_KEY = "__manual__"

const isAssistantSession = (session: {
  readonly id: string
  readonly server: {
    readonly data: { readonly session: { readonly get: (id: string) => { readonly mode?: string } | undefined } }
  }
}) => session.server.data.session.get(session.id)?.mode === "assistant"

const formatLocalDatetime = (epochMs: number, zone: string) => {
  const zoned = Option.getOrUndefined(DateTime.makeZoned(epochMs, { timeZone: zone }))
  const base = zoned ?? DateTime.makeZonedUnsafe(epochMs, { timeZone: "UTC" })
  return DateTime.toDate(base).toISOString().slice(0, 16)
}

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(WorkspaceView, { kind: "assistant-schedule", render: (input) => input.content() })

  const tab: PanelTab = {
    id: "main",
    get title() {
      return ctx.t("tabTitle")
    },
    closable: "compact",
  }

  ctx.add(MenuItem, (): MenuItem | undefined => {
    const session = ctx.sessions.current()
    if (!session || !isAssistantSession(session)) return undefined
    return {
      id: "open",
      menu: "session.panel",
      title: ctx.t("tabTitle"),
      icon: "bell-plus",
      order: 62,
      run: () => {
        const current = ctx.sessions.current()
        if (!current || !isAssistantSession(current)) return
        const stored = ctx.stores.confirmations(current)
        const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
        const defaultDueAt = Date.now() + 3_600_000
        stored.update((draft) => {
          const key = `${current.key}:${MANUAL_DRAFT_KEY}`
          draft.activeKey = key
          if (!draft.pending[key] && !draft.drafts?.[key]) {
            draft.drafts = {
              ...(draft.drafts ?? {}),
              [key]: { content: "", dueAt: defaultDueAt, timezone: defaultZone },
            }
          }
        })
        ctx.layout.open(`${ctx.id}:main`, current)
      },
    }
  })

  ctx.add(Panel, {
    id: "main",
    region: "side",
    mobile: { title: ctx.t("tabTitle"), order: 62, kind: "menu", icon: "bell-plus" },
    list: (input) => (isAssistantSession(input.session) && input.open.includes("main") ? [tab] : []),
    render: (props) => {
      const lifetime = new AbortController()
      onCleanup(() => lifetime.abort())

      const stored = createMemo(() => ctx.stores.confirmations(props.session))
      const activeKey = createMemo(() => stored().value?.activeKey ?? `${props.session.key}:${MANUAL_DRAFT_KEY}`)
      const pending = createMemo(() => stored().value?.pending[activeKey()])

      const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
      const defaultDue = Date.now() + 3_600_000
      const identity = createMemo(() => `${props.session.key}\0${activeKey()}\0${pending()?.clientIntentID ?? "draft"}`)
      const baseFields = createMemo(() => {
        const source = pending() ?? stored().value?.drafts?.[activeKey()]
        const nextZone = source?.timezone ?? defaultZone
        const nextDue = source?.dueAt ?? defaultDue
        return {
          content: source?.content ?? "",
          zone: nextZone,
          date: formatLocalDatetime(nextDue, nextZone),
        }
      })

      const [edits, setEdits] = createSignal<
        { identity: string; content: string; date: string; zone: string; error: string } | undefined
      >(undefined)
      const [waiting, setWaiting] = createSignal(false)

      const currentEdit = createMemo(() => {
        const edit = edits()
        return edit?.identity === identity() ? edit : undefined
      })
      const content = () => currentEdit()?.content ?? baseFields().content
      const zone = () => currentEdit()?.zone ?? baseFields().zone
      const date = () => currentEdit()?.date ?? baseFields().date
      const error = () => currentEdit()?.error ?? ""
      const setErrorForCurrent = (nextError: string) => {
        setEdits({
          identity: identity(),
          content: content(),
          date: date(),
          zone: zone(),
          error: nextError,
        })
      }

      const time = createMemo(() =>
        Option.getOrUndefined(
          DateTime.makeZoned(`${date()}Z`, {
            timeZone: zone().trim(),
            adjustForTimeZone: true,
            disambiguation: "reject",
          }),
        ),
      )

      const persistEditableDraft = (nextContent: string, nextDate: string, nextZone: string) => {
        const handle = stored()
        const key = activeKey()
        if (!handle.value || handle.value.pending[key]) return
        const parsed = Option.getOrUndefined(
          DateTime.makeZoned(`${nextDate}Z`, {
            timeZone: nextZone.trim(),
            adjustForTimeZone: true,
            disambiguation: "reject",
          }),
        )
        if (!parsed) return
        handle.update((draft) => {
          draft.activeKey = key
          draft.drafts = {
            ...(draft.drafts ?? {}),
            [key]: {
              content: nextContent,
              dueAt: DateTime.toEpochMillis(parsed),
              timezone: nextZone.trim(),
            },
          }
        })
      }

      const updateContent = (next: string) => {
        const curDate = date()
        const curZone = zone()
        setEdits({ identity: identity(), content: next, date: curDate, zone: curZone, error: error() })
        persistEditableDraft(next, curDate, curZone)
      }

      const updateDate = (next: string) => {
        const curContent = content()
        const curZone = zone()
        setEdits({ identity: identity(), content: curContent, date: next, zone: curZone, error: error() })
        persistEditableDraft(curContent, next, curZone)
      }

      const updateZone = (next: string) => {
        const curContent = content()
        const curDate = date()
        setEdits({ identity: identity(), content: curContent, date: curDate, zone: next, error: error() })
        persistEditableDraft(curContent, curDate, next)
      }

      const closePanel = () => {
        ctx.layout.close(`${ctx.id}:main`, props.session)
      }

      const confirm = async () => {
        if (waiting() || !props.session.server.connected) return
        const at = time()
        if (!at || !content().trim()) return
        const targetSession = props.session
        const targetSessionKey = targetSession.key
        const attempt = targetSession.server.attempt
        const key = activeKey()
        const targetStore = stored()
        const current = () =>
          !lifetime.signal.aborted &&
          props.session.key === targetSessionKey &&
          props.session.server.attempt === attempt &&
          activeKey() === key

        const request = pending() ?? {
          clientIntentID: crypto.randomUUID(),
          content: content().trim(),
          dueAt: DateTime.toEpochMillis(at),
          timezone: zone().trim(),
        }
        setWaiting(true)
        setErrorForCurrent("")
        targetStore.update((draft) => {
          draft.pending[key] = request
        })
        const forget = () =>
          targetStore.update((draft) => {
            if (draft.pending[key]?.clientIntentID === request.clientIntentID) delete draft.pending[key]
          })
        try {
          await targetSession.server.client.schedule.create({
            payload: { ...request, sessionID: targetSession.id, kind: "reminder" },
          })
          forget()
          targetStore.update((draft) => {
            draft.saved = { ...(draft.saved ?? {}), [key]: true }
            if (draft.drafts) delete draft.drafts[key]
          })
          if (!current()) return
          ctx.layout.close(`${ctx.id}:main`, targetSession)
        } catch (cause) {
          if (isConflictError(cause) || isInvalidRequestError(cause)) {
            forget()
            if (current()) setErrorForCurrent(errorMessage(cause, ctx.t("invalid")))
          }
        } finally {
          if (current()) setWaiting(false)
        }
      }

      return (
        <Show
          when={stored().value}
          fallback={
            <p role="status" class="px-4 py-3 text-13-regular text-text-weak">
              {ctx.t("common.loading")}
            </p>
          }
        >
          <div
            data-assistant-action-panel="reminder"
            class="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-auto p-4"
          >
            <div class="flex flex-col gap-1">
              <h3 class="text-14-medium text-text-strong">{ctx.t("title")}</h3>
              <p class="text-12-regular text-text-weak">{ctx.t("delivery")}</p>
            </div>
            <TextField
              label={ctx.t("content")}
              multiline
              rows={3}
              value={content()}
              disabled={Boolean(pending())}
              onChange={updateContent}
            />
            <TextField
              label={ctx.t("date")}
              type="datetime-local"
              value={date()}
              disabled={Boolean(pending())}
              onChange={updateDate}
            />
            <TextField
              label={ctx.t("timezone")}
              type="text"
              value={zone()}
              disabled={Boolean(pending())}
              onChange={updateZone}
            />
            <Show when={!time()}>
              <p role="alert" class="text-12-regular text-text-feedback-error">
                {ctx.t("invalid")}
              </p>
            </Show>
            <Show when={pending() && !waiting()}>
              <p role="status" class="text-12-regular text-text-weak">
                {ctx.t("unknown")}
              </p>
            </Show>
            <Show when={error()}>
              <p role="alert" class="text-12-regular text-text-feedback-error">
                {error()}
              </p>
            </Show>
            <div class="mt-auto flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" data-assistant-action-cancel="reminder" onClick={closePanel}>
                {ctx.t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="submit"
                data-assistant-action-confirm="reminder"
                disabled={waiting() || !props.session.server.connected || !content().trim() || !time()}
                onClick={() => void confirm()}
              >
                {ctx.t(pending() ? "retry" : "confirm")}
              </Button>
            </div>
          </div>
        </Show>
      )
    },
  })

  ctx.add(Slot, {
    at: "session.response.actions",
    order: 22,
    render(input) {
      const stored = createMemo(() => ctx.stores.confirmations(input.source))
      const response = () => `${input.assistantMessageID}:${input.contentID}`
      const owner = () => `${input.session.key}:${response()}`

      const visible = () =>
        input.active && input.completed && isAssistantSession(input.session) && Boolean(input.text.trim())

      const savedHere = () => Boolean(stored().value?.saved?.[owner()])
      const label = () => ctx.t(savedHere() ? "saved" : "action")

      const openPanel = () => {
        const key = owner()
        const handle = stored()
        const defaultZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
        const defaultDueAt = Date.now() + 3_600_000
        const defaultContent = input.text.trim().slice(0, 200)
        handle.update((draft) => {
          draft.activeKey = key
          if (!draft.pending[key] && !draft.drafts?.[key]) {
            draft.drafts = {
              ...(draft.drafts ?? {}),
              [key]: { content: defaultContent, dueAt: defaultDueAt, timezone: defaultZone },
            }
          }
        })
        ctx.layout.open(`${ctx.id}:main`, input.source)
      }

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
              onClick={openPanel}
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
