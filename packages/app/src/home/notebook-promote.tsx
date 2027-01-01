import { isConflictError, type NotebookPromotePreview } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { useDialog } from "@omnixa/ui/context/dialog"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@omnixa/ui/dialog"
import { TextField } from "@omnixa/ui/text-field"
import { createSignal, createUniqueId, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

type Source = { api: ServerCtx["sdk"]["api"]["notebook"]; bookID: string; bookTitle: string; artifactID: string }

/** Mounted by saved artifact ID, never by the current research run or by the visible title. */
export function NotebookPromoteAction(props: Source & { onCopied: () => void; onView: (id: string) => void }) {
  const language = useLanguage()
  const dialog = useDialog()
  const lifetime = new AbortController()
  const layer = createUniqueId()
  const key = `omnixa.notebook.promote.${props.bookID}.${props.artifactID}`
  const [entry, setEntry] = createSignal(sessionStorage.getItem(key))
  let trigger: HTMLButtonElement | undefined
  onCleanup(() => {
    lifetime.abort()
    dialog.close(layer)
  })

  const open = () => {
    const id = entry()

    if (id) return props.onView(id)
    void dialog.show(
      () => (
        <PromotionReview
          {...props}
          owner={lifetime.signal}
          storageKey={key}
          close={() => dialog.close(layer)}
          focus={() => trigger?.isConnected && trigger.focus()}
          saved={(id) => {
            if (lifetime.signal.aborted) return
            sessionStorage.setItem(key, id)
            setEntry(id)
            props.onCopied()
            dialog.close(layer)
          }}
        />
      ),
      undefined,
      layer,
      lifetime.signal,
    )
  }

  return (
    <Button ref={trigger} type="button" size="small" variant="outline" onClick={open}>
      {language.t(entry() ? "home.promote.view" : "home.promote.action")}
    </Button>
  )
}

function PromotionReview(
  props: Source & {
    owner: AbortSignal
    storageKey: string
    close: () => void
    focus: () => void
    saved: (id: string) => void
  },
) {
  const language = useLanguage()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())
  const options = { signal: AbortSignal.any([lifetime.signal, props.owner]) }
  const source = { id: props.bookID, sourceKind: "artifact", sourceID: props.artifactID, scope: "global" } as const

  const [state, set] = createStore<{
    title: string
    sourceTitle: string
    reviewed?: { preview: NotebookPromotePreview; key: string }
    retry?: { intentID: string; expectedRevision: string }
    reading: boolean
    writing: boolean
    error: string
  }>({ title: "", sourceTitle: "", reading: false, writing: false, error: "" })

  let generation = 0

  const preview = async () => {
    const seq = ++generation
    const title = state.title.trim() || undefined
    set({ reading: true, error: "", reviewed: undefined, retry: undefined })

    try {
      const data = await props.api.previewPromote({ ...source, title }, options)
      // A lost acknowledgement must be recoverable after refresh without storing personal text or titles.
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data.title))
      const key = `${props.storageKey}.pending.${Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("")}`

      if (options.signal.aborted || seq !== generation) return
      const [intentID, expectedRevision] = (sessionStorage.getItem(key) ?? "").split(":")
      set({
        title: data.title,
        sourceTitle: state.sourceTitle || data.title,
        reviewed: { preview: data, key },
        retry: intentID && expectedRevision ? { intentID, expectedRevision } : undefined,
      })
    } catch {
      if (!options.signal.aborted && seq === generation) set("error", language.t("home.promote.previewFailed"))
    } finally {
      if (!options.signal.aborted && seq === generation) set("reading", false)
    }
  }

  const confirm = async () => {
    const reviewed = state.reviewed

    if (options.signal.aborted || !reviewed || state.writing || (reviewed.preview.conflict && !state.retry)) return
    set({ writing: true, error: "" })
    const request = state.retry ?? { intentID: crypto.randomUUID(), expectedRevision: reviewed.preview.revision }

    try {
      sessionStorage.setItem(reviewed.key, `${request.intentID}:${request.expectedRevision}`)
      const receipt = await props.api.confirmPromote({ ...source, title: reviewed.preview.title, ...request }, options)

      if (options.signal.aborted) return
      sessionStorage.removeItem(reviewed.key)
      props.saved(receipt.kbNoteID)
    } catch (cause) {
      if (options.signal.aborted) return

      if (isConflictError(cause)) {
        sessionStorage.removeItem(reviewed.key)
        await preview()

        if (!options.signal.aborted && !state.error) set("error", language.t("home.promote.changed"))

        return
      }

      set({ retry: request, error: language.t("home.promote.unknown") })
    } finally {
      if (!options.signal.aborted) set("writing", false)
    }
  }

  onMount(() => void preview())

  return (
    <Dialog
      fit
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        props.focus()
      }}
    >
      <DialogHeader>
        <DialogTitleGroup
          title={language.t("home.promote.action")}
          description={
            state.sourceTitle
              ? language.t("home.promote.fromArtifact", { book: props.bookTitle, title: state.sourceTitle })
              : language.t("home.promote.from", { book: props.bookTitle })
          }
        />
      </DialogHeader>
      <div class="flex min-h-0 w-full min-w-0 flex-col gap-4 overflow-y-auto px-4 pb-2">
        <TextField
          label={language.t("home.promote.title")}
          value={state.title}
          disabled={state.reading || state.writing}
          onChange={(title) => {
            ++generation
            set({ title, reviewed: undefined, retry: undefined, error: "" })
          }}
        />
        <Show when={state.reviewed} keyed>
          {(r) => (
            <>
              <section class="flex min-w-0 flex-col gap-1">
                <h3 class="text-13-medium text-text-base">{language.t("home.promote.body")}</h3>
                <p dir="auto" class="whitespace-pre-wrap break-words text-14-regular text-text-base">
                  {r.preview.content}
                </p>
              </section>
              <Show when={r.preview.wikilinks.length}>
                <section>
                  <h3 class="text-13-medium text-text-base">{language.t("home.promote.links")}</h3>
                  <ul class="flex flex-wrap gap-x-3">
                    <For each={r.preview.wikilinks}>
                      {(link) => <li dir="auto" class="break-all">{`[[${link}]]`}</li>}
                    </For>
                  </ul>
                </section>
              </Show>
              <Show when={r.preview.unavailableSourceCount > 0}>
                <p role="status">{language.t("home.promote.sourceUnavailable")}</p>
              </Show>
              <Show when={r.preview.conflict && !state.retry}>
                <p role="alert">{language.t("home.promote.conflict")}</p>
              </Show>
            </>
          )}
        </Show>
        <Show when={state.reading}>
          <p role="status">{language.t("home.promote.loading")}</p>
        </Show>
        <Show when={state.error}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={state.writing} onClick={props.close}>
          {language.t("common.cancel")}
        </Button>
        <Show
          when={state.reviewed || state.reading}
          fallback={
            <Button type="button" disabled={!state.title.trim() && !!state.sourceTitle} onClick={preview}>
              {language.t("home.promote.update")}
            </Button>
          }
        >
          <Button
            type="button"
            disabled={!state.reviewed || state.writing || (state.reviewed.preview.conflict && !state.retry)}
            onClick={confirm}
          >
            {language.t(state.retry ? "home.promote.retry" : "home.promote.confirm")}
          </Button>
        </Show>
      </DialogFooter>
    </Dialog>
  )
}
