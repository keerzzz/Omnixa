import { Button } from "@omnixa/ui/button"
import { Icon } from "@omnixa/ui/icon"
import { IconButton } from "@omnixa/ui/icon-button"
import { TextField } from "@omnixa/ui/text-field"
import { showToast } from "@omnixa/ui/toast"
import { Tooltip } from "@omnixa/ui/tooltip"
import { errorMessage } from "@omnixa/util/error"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { MenuItem, Panel, Slot, WorkspaceView, type PanelTab, type Setup } from "../sdk"
import type definition from "./index"

const MANUAL_DRAFT_KEY = "__manual__"
type Sensitivity = "low" | "medium" | "high"
const SENSITIVITY_LEVELS: readonly Sensitivity[] = ["low", "medium", "high"]

const isAssistantSession = (session: {
  readonly id: string
  readonly server: {
    readonly data: { readonly session: { readonly get: (id: string) => { readonly mode?: string } | undefined } }
  }
}) => session.server.data.session.get(session.id)?.mode === "assistant"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(WorkspaceView, { kind: "assistant-memory", render: (input) => input.content() })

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
      icon: "memory-sparkle",
      order: 61,
      run: () => {
        const current = ctx.sessions.current()
        if (!current || !isAssistantSession(current)) return
        const stored = ctx.stores.drafts(current)
        stored.update((draft) => {
          const key = `${current.key}:${MANUAL_DRAFT_KEY}`
          draft.activeKey = key
          if (!draft.items[key]) {
            draft.items[key] = { content: "", sensitivity: "low" }
          }
        })
        ctx.layout.open(`${ctx.id}:main`, current)
      },
    }
  })

  ctx.add(Panel, {
    id: "main",
    region: "side",
    mobile: { title: ctx.t("tabTitle"), order: 61, kind: "menu", icon: "memory-sparkle" },
    list: (input) => (isAssistantSession(input.session) && input.open.includes("main") ? [tab] : []),
    render: (props) => {
      const lifetime = new AbortController()
      onCleanup(() => lifetime.abort())

      const stored = createMemo(() => ctx.stores.drafts(props.session))
      const activeKey = createMemo(() => stored().value?.activeKey ?? `${props.session.key}:${MANUAL_DRAFT_KEY}`)
      const [content, setContent] = createSignal("")
      const [sensitivity, setSensitivity] = createSignal<Sensitivity>("low")
      const [sourceMessageID, setSourceMessageID] = createSignal<string | undefined>(undefined)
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
        setContent(existing?.content ?? "")
        setSensitivity(existing?.sensitivity ?? "low")
        setSourceMessageID(existing?.sourceMessageID)
        setSyncedIdentity(identity)
      })

      const persistDraft = (nextContent: string, nextSensitivity: Sensitivity) => {
        const handle = stored()
        const key = activeKey()
        const msgID = sourceMessageID()
        if (!handle.value) return
        handle.update((draft) => {
          draft.activeKey = key
          draft.items[key] = {
            content: nextContent,
            sensitivity: nextSensitivity,
            ...(msgID ? { sourceMessageID: msgID } : {}),
          }
        })
      }

      const updateContent = (next: string) => {
        setContent(next)
        persistDraft(next, sensitivity())
      }

      const updateSensitivity = (next: Sensitivity) => {
        setSensitivity(next)
        persistDraft(content(), next)
      }

      const sensitivityLabel = (level: Sensitivity) =>
        level === "low"
          ? ctx.t("sensitivityLow")
          : level === "medium"
            ? ctx.t("sensitivityMedium")
            : ctx.t("sensitivityHigh")

      const closePanel = () => {
        ctx.layout.close(`${ctx.id}:main`, props.session)
      }

      const confirm = async () => {
        if (submitting() || !content().trim()) return
        const targetSession = props.session
        const targetSessionKey = targetSession.key
        const targetDraftKey = activeKey()
        const attempt = targetSession.server.attempt
        const targetStore = stored()
        const submittedContent = content().trim()
        const submittedSensitivity = sensitivity()
        const submittedMessageID = sourceMessageID()
        setSubmitting(true)
        try {
          await targetSession.server.client.memory.propose({
            content: submittedContent,
            source: "explicit",
            trustLevel: "high",
            sensitivityLevel: submittedSensitivity,
            sourceSessionID: targetSession.id,
            ...(submittedMessageID ? { sourceMessageID: submittedMessageID } : {}),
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
          <div
            data-assistant-action-panel="memory"
            class="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-auto p-4"
          >
            <div class="flex flex-col gap-1">
              <h3 class="text-14-medium text-text-strong">{ctx.t("title")}</h3>
              <p class="text-12-regular text-text-weak">{ctx.t("description")}</p>
            </div>
            <TextField
              label={ctx.t("candidate")}
              multiline
              rows={5}
              value={content()}
              disabled={submitting()}
              onChange={updateContent}
            />
            <div class="flex flex-col gap-1.5" role="radiogroup" aria-label={ctx.t("sensitivity")}>
              <span class="text-12-medium text-text-weak">{ctx.t("sensitivity")}</span>
              <div class="flex flex-wrap gap-1.5">
                <For each={SENSITIVITY_LEVELS}>
                  {(level) => (
                    <Button
                      type="button"
                      size="small"
                      variant={sensitivity() === level ? "neutral" : "ghost"}
                      role="radio"
                      aria-checked={sensitivity() === level}
                      disabled={submitting()}
                      onClick={() => updateSensitivity(level)}
                    >
                      {sensitivityLabel(level)}
                    </Button>
                  )}
                </For>
              </div>
            </div>
            <div class="mt-auto flex items-center justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" data-assistant-action-cancel="memory" onClick={closePanel}>
                {ctx.t("common.cancel")}
              </Button>
              <Button
                type="button"
                variant="submit"
                data-assistant-action-confirm="memory"
                disabled={submitting() || content().trim().length === 0 || !props.session.server.connected}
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
    order: 21,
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
        const initialContent = input.text.trim()
        const msgID = input.assistantMessageID
        handle.update((draft) => {
          draft.activeKey = key
          if (!draft.items[key]) {
            draft.items[key] = { content: initialContent, sensitivity: "low", sourceMessageID: msgID }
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
              data-assistant-action="memory"
              icon={<Icon name={savedHere() ? "check" : "memory-sparkle"} size="small" />}
              aria-label={label()}
              disabled={!input.session.server.connected}
              onClick={openPanel}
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
