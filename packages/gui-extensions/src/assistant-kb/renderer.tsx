import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { TextField } from "@omnixa/ui/text-field"
import { showToast } from "@omnixa/ui/toast"
import { Tooltip } from "@omnixa/ui/tooltip"
import { errorMessage } from "@omnixa/util/error"
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { MenuItem, Panel, Slot, WorkspaceView, type PanelTab, type Setup } from "../sdk"
import type definition from "./index"

const MANUAL_DRAFT_KEY = "__manual__"

const defaultTitle = (text: string, fallback: string) => {
  const first = text.trim().split(/\r?\n/)[0]?.trim() ?? ""
  const clean = first.replace(/[/\\]/g, " ").trim().slice(0, 48).trim()
  return clean.length > 0 && clean !== "." && clean !== ".." ? clean : fallback
}

const isAssistantSession = (session: {
  readonly id: string
  readonly server: {
    readonly data: { readonly session: { readonly get: (id: string) => { readonly mode?: string } | undefined } }
  }
}) => session.server.data.session.get(session.id)?.mode === "assistant"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(WorkspaceView, { kind: "assistant-kb", render: (input) => input.content() })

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
      icon: "bookmark-plus",
      order: 60,
      run: () => {
        const current = ctx.sessions.current()
        if (!current || !isAssistantSession(current)) return
        const stored = ctx.stores.drafts(current)
        stored.update((draft) => {
          const key = `${current.key}:${MANUAL_DRAFT_KEY}`
          draft.activeKey = key
          if (!draft.items[key]) {
            draft.items[key] = { title: "", content: "" }
          }
        })
        ctx.layout.open(`${ctx.id}:main`, current)
      },
    }
  })

  ctx.add(Panel, {
    id: "main",
    region: "side",
    mobile: { title: ctx.t("tabTitle"), order: 60, kind: "menu", icon: "bookmark-plus" },
    list: (input) => (isAssistantSession(input.session) && input.open.includes("main") ? [tab] : []),
    render: (props) => {
      const lifetime = new AbortController()
      onCleanup(() => lifetime.abort())

      const stored = createMemo(() => ctx.stores.drafts(props.session))
      const activeKey = createMemo(() => stored().value?.activeKey ?? `${props.session.key}:${MANUAL_DRAFT_KEY}`)
      const [title, setTitle] = createSignal("")
      const [content, setContent] = createSignal("")
      const [syncedIdentity, setSyncedIdentity] = createSignal("")
      const [submitting, setSubmitting] = createSignal(false)

      createEffect(() => {
        const loaded = stored().value
        const sessionKey = props.session.key
        const key = activeKey()
        if (!loaded) return
        const identity = `${sessionKey}\0${key}`
        if (syncedIdentity() === identity) return
        const existing = loaded.items[key]
        setTitle(existing?.title ?? "")
        setContent(existing?.content ?? "")
        setSyncedIdentity(identity)
      })

      const updateTitle = (next: string) => {
        setTitle(next)
        const handle = stored()
        const key = activeKey()
        if (!handle.value) return
        handle.update((draft) => {
          draft.activeKey = key
          draft.items[key] = { title: next, content: content() }
        })
      }

      const updateContent = (next: string) => {
        setContent(next)
        const handle = stored()
        const key = activeKey()
        if (!handle.value) return
        handle.update((draft) => {
          draft.activeKey = key
          draft.items[key] = { title: title(), content: next }
        })
      }

      const closePanel = () => {
        ctx.layout.close(`${ctx.id}:main`, props.session)
      }

      const confirm = async () => {
        if (submitting() || !title().trim()) return
        const targetSession = props.session
        const targetSessionKey = targetSession.key
        const targetDraftKey = activeKey()
        const attempt = targetSession.server.attempt
        const targetStore = stored()
        const submittedTitle = title().trim()
        const submittedContent = content()
        setSubmitting(true)
        try {
          await targetSession.server.client.kb.create({
            title: submittedTitle,
            content: submittedContent,
            scope: "global",
          })
          if (lifetime.signal.aborted) return
          if (props.session.key !== targetSessionKey || targetSession.server.attempt !== attempt) return
          targetStore.update((draft) => {
            draft.saved[targetDraftKey] = true
            delete draft.items[targetDraftKey]
          })
          ctx.layout.close(`${ctx.id}:main`, targetSession)
        } catch (cause) {
          if (!lifetime.signal.aborted && props.session.key === targetSessionKey) {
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
        <Show
          when={stored().value}
          fallback={
            <p role="status" class="px-4 py-3 text-13-regular text-text-weak">
              {ctx.t("common.loading")}
            </p>
          }
        >
          <div data-assistant-action-panel="kb" class="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-auto p-4">
            <div class="flex flex-col gap-1">
              <h3 class="text-14-medium text-text-strong">{ctx.t("title")}</h3>
              <p class="text-12-regular text-text-weak">{ctx.t("description")}</p>
            </div>
            <TextField label={ctx.t("fieldTitle")} value={title()} disabled={submitting()} onChange={updateTitle} />
            <TextField
              label={ctx.t("fieldContent")}
              multiline
              rows={6}
              value={content()}
              disabled={submitting()}
              onChange={updateContent}
            />
            <div class="mt-auto flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" data-assistant-action-cancel="kb" onClick={closePanel}>
                {ctx.t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="submit"
                data-assistant-action-confirm="kb"
                disabled={submitting() || title().trim().length === 0 || !props.session.server.connected}
                onClick={() => void confirm()}
              >
                {ctx.t("confirm")}
              </Button>
            </div>
          </div>
        </Show>
      )
    },
  })

  ctx.add(Slot, {
    at: "session.response.actions",
    order: 20,
    render(input) {
      const stored = createMemo(() => ctx.stores.drafts(input.source))
      const ownerKey = () => `${input.session.key}:${input.contentID}`

      const visible = () =>
        input.active && input.completed && isAssistantSession(input.session) && input.text.trim().length > 0

      const savedHere = () => Boolean(stored().value?.saved[ownerKey()])
      const label = () => ctx.t(savedHere() ? "saved" : "action")

      const openPanel = () => {
        const key = ownerKey()
        const handle = stored()
        const initialTitle = defaultTitle(input.text, ctx.t("defaultTitle"))
        const initialContent = input.text
        handle.update((draft) => {
          draft.activeKey = key
          if (!draft.items[key]) {
            draft.items[key] = { title: initialTitle, content: initialContent }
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
              data-assistant-action="kb"
              icon={<Icon name={savedHere() ? "check" : "bookmark-plus"} size="small" />}
              aria-label={label()}
              disabled={!input.session.server.connected}
              onClick={openPanel}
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
