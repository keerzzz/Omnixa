import type { KBNoteBacklink, KBNoteDanglingLink, KBNoteNote } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { TextField } from "@omnixa/ui/text-field"
import { errorMessage } from "@omnixa/util/error"
import { For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"

export type KnowledgeShelf = { refresh: () => void; view: (id: string) => void }
type ShelfBinding = { bind?: (shelf: KnowledgeShelf | undefined) => void }

export function KBWorkbench(props: { context: ServerCtx; active: boolean } & ShelfBinding) {
  return (
    <Show when={props.active && String(props.context.sdk.connection.attempt())} keyed>
      {(_attempt) => <PersonalKB api={props.context.sdk.api.kb} bind={props.bind} />}
    </Show>
  )
}

function PersonalKB(props: { api: ServerCtx["sdk"]["api"]["kb"] } & ShelfBinding) {
  const language = useLanguage()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())
  const options = { signal: lifetime.signal }
  const [state, set] = createStore<{
    notes: readonly KBNoteNote[]
    dangling: readonly KBNoteDanglingLink[]
    backlinks: readonly KBNoteBacklink[]
    current?: KBNoteNote
    line?: number
    draft?: string
    draftTitle: string
    creating: boolean
    newTitle: string
    newBody: string
    confirmingDelete: boolean
    query: string
    error: string
    saving: boolean
  }>({
    notes: [],
    dangling: [],
    backlinks: [],
    draftTitle: "",
    creating: false,
    newTitle: "",
    newBody: "",
    confirmingDelete: false,
    query: "",
    error: "",
    saving: false,
  })
  let listRead = 0
  let noteRead = 0

  const isEditing = () => state.draft !== undefined || state.creating || state.saving

  const refresh = async () => {
    const seq = ++listRead
    set("error", "")
    try {
      const query = state.query.trim()
      const [notes, dangling] = await Promise.all([
        query ? props.api.search({ query, scope: "global" }, options) : props.api.list({ scope: "global" }, options),
        props.api.dangling({ scope: "global" }, options),
      ])
      if (!lifetime.signal.aborted && seq === listRead) set({ notes, dangling })
    } catch (cause) {
      if (!lifetime.signal.aborted && seq === listRead) set("error", errorMessage(cause, String(cause)))
    }
  }

  const open = async (id: string, anchor?: { updatedAt: number; line: number; excerpt: string }) => {
    if (isEditing()) return
    const seq = ++noteRead
    set({ current: undefined, backlinks: [], line: undefined, confirmingDelete: false, error: "" })
    try {
      const note = await props.api.get({ id, scope: "global" }, options)
      if (lifetime.signal.aborted || seq !== noteRead) return
      const located =
        anchor &&
        note.updatedAt === anchor.updatedAt &&
        note.content.split("\n")[anchor.line - 1]?.trim() === anchor.excerpt
      set({
        current: note,
        line: located ? anchor.line : undefined,
        error: anchor && !located ? language.t("home.kb.changed") : "",
      })
      const links = await props.api.backlinks({ id, scope: "global" }, options)
      if (!lifetime.signal.aborted && seq === noteRead) set("backlinks", links)
    } catch (cause) {
      if (!lifetime.signal.aborted && seq === noteRead) set("error", errorMessage(cause, String(cause)))
    }
  }

  const startEdit = (note: KBNoteNote) => {
    set({
      draft: note.content,
      draftTitle: note.title,
      confirmingDelete: false,
      error: "",
    })
  }

  const cancelEdit = () => {
    set({ draft: undefined, draftTitle: "", error: "" })
  }

  const save = async () => {
    if (!state.current || state.draft === undefined || state.saving) return
    const trimmedTitle = state.draftTitle.trim()
    if (!trimmedTitle) return
    set({ saving: true, error: "" })
    try {
      const titleChanged = trimmedTitle !== state.current.title
      const note = await props.api.update(
        {
          id: state.current.id,
          ...(titleChanged ? { title: trimmedTitle } : {}),
          content: state.draft,
        },
        options,
      )
      if (lifetime.signal.aborted) return
      set({ draft: undefined, draftTitle: "", current: note, line: undefined })
      await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("saving", false)
    }
  }

  const createNote = async () => {
    const title = state.newTitle.trim()
    const content = state.newBody.trim()
    if (!title || !content || state.saving) return
    set({ saving: true, error: "" })
    try {
      const created = await props.api.create({ title, content, scope: "global" }, options)
      if (lifetime.signal.aborted) return
      set({
        creating: false,
        newTitle: "",
        newBody: "",
        current: created,
        backlinks: [],
        line: undefined,
        confirmingDelete: false,
      })
      await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("saving", false)
    }
  }

  const deleteCurrentNote = async () => {
    const current = state.current
    if (!current || state.saving) return
    set({ saving: true, error: "" })
    try {
      await props.api.remove({ id: current.id }, options)
      if (lifetime.signal.aborted) return
      set({ current: undefined, backlinks: [], line: undefined, confirmingDelete: false })
      await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", errorMessage(cause, String(cause)))
    } finally {
      if (!lifetime.signal.aborted) set("saving", false)
    }
  }

  let heading: HTMLHeadingElement | undefined
  onMount(() => {
    props.bind?.({
      refresh,
      view: async (id) => {
        if (isEditing()) {
          set("error", language.t("home.promote.finishEdit"))
          heading?.focus()
          return
        }
        await open(id)
        if (!lifetime.signal.aborted && state.current?.id === id) heading?.focus()
      },
    })
    void refresh()
  })
  onCleanup(() => props.bind?.(undefined))

  return (
    <section
      data-component="kb-workbench"
      aria-label={language.t("home.kb.title")}
      class="flex min-w-0 flex-col gap-3 py-3"
    >
      <header class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-14-medium text-text-strong">{language.t("home.kb.title")}</h3>
        <Button
          type="button"
          size="small"
          variant="outline"
          data-action="kb-new-note"
          disabled={isEditing()}
          onClick={() => set({ creating: true, confirmingDelete: false, error: "" })}
        >
          {language.t("home.kb.newNote")}
        </Button>
      </header>
      <form
        class="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void refresh()
        }}
      >
        <div class="min-w-[200px] flex-1">
          <TextField
            label={language.t("home.kb.search")}
            type="search"
            value={state.query}
            onChange={(next) => set("query", next)}
          />
        </div>
        <Button type="submit" size="small" variant="ghost">
          {language.t("home.kb.search")}
        </Button>
      </form>
      <Show when={state.error}>
        {(msg) => (
          <p role="alert" class="text-12-regular text-text-feedback-error">
            {msg()}
          </p>
        )}
      </Show>
      <Show when={state.creating}>
        <div
          data-slot="kb-create-form"
          class="flex flex-col gap-3 rounded-lg border border-border-base bg-surface-raised-base p-4"
        >
          <TextField
            label={language.t("home.kb.newTitle")}
            value={state.newTitle}
            disabled={state.saving}
            onChange={(next) => set("newTitle", next)}
          />
          <TextField
            label={language.t("home.kb.body")}
            multiline
            rows={5}
            value={state.newBody}
            disabled={state.saving}
            onChange={(next) => set("newBody", next)}
          />
          <div class="flex items-center justify-end gap-2">
            <Button
              type="button"
              size="small"
              variant="ghost"
              disabled={state.saving}
              onClick={() => set({ creating: false, newTitle: "", newBody: "" })}
            >
              {language.t("common.cancel")}
            </Button>
            <Button
              type="button"
              size="small"
              variant="submit"
              data-action="kb-confirm-create"
              disabled={state.saving || !state.newTitle.trim() || !state.newBody.trim()}
              onClick={() => void createNote()}
            >
              {language.t("home.kb.createNote")}
            </Button>
          </div>
        </div>
      </Show>
      <Show
        when={state.notes.length > 0}
        fallback={
          <Show when={!state.creating}>
            <p class="rounded-lg border border-border-weak-base bg-surface-base px-4 py-5 text-13-regular text-text-weak">
              {language.t("home.kb.empty")}
            </p>
          </Show>
        }
      >
        <ul class="flex flex-wrap gap-1.5">
          <For each={state.notes}>
            {(note) => (
              <li>
                <Button
                  type="button"
                  size="small"
                  variant={state.current?.id === note.id ? "neutral" : "outline"}
                  disabled={isEditing()}
                  aria-pressed={state.current?.id === note.id}
                  onClick={() => void open(note.id)}
                >
                  {note.title}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={state.current}>
        {(note) => (
          <div
            data-slot="kb-editor"
            class="flex flex-col gap-3 rounded-lg border border-border-base bg-surface-raised-base p-4"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h4 ref={heading} tabIndex={-1} class="text-14-medium text-text-strong">
                {note().title}
              </h4>
              <Show when={state.draft === undefined}>
                <div class="flex flex-wrap items-center gap-1.5">
                  <Button type="button" size="small" variant="ghost" onClick={() => startEdit(note())}>
                    {language.t("home.kb.edit")}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    data-action="kb-delete-note"
                    onClick={() => set("confirmingDelete", true)}
                  >
                    {language.t("home.kb.deleteNote")}
                  </Button>
                </div>
              </Show>
            </div>
            <Show when={state.confirmingDelete && state.draft === undefined}>
              <div
                data-slot="kb-delete-confirm"
                class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-base bg-surface-base px-3 py-2 text-12-regular"
              >
                <span>{language.t("home.kb.deleteConfirm")}</span>
                <div class="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    disabled={state.saving}
                    onClick={() => set("confirmingDelete", false)}
                  >
                    {language.t("common.cancel")}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    variant="danger"
                    data-action="kb-confirm-delete"
                    disabled={state.saving}
                    onClick={() => void deleteCurrentNote()}
                  >
                    {language.t("home.kb.confirmDelete")}
                  </Button>
                </div>
              </div>
            </Show>
            <Show
              when={state.draft !== undefined}
              fallback={
                <p class="whitespace-pre-wrap text-13-regular text-text-base">
                  <For each={note().content.split("\n")}>
                    {(line, index) => (
                      <>
                        {index() > 0 ? "\n" : ""}
                        <Show when={state.line === index() + 1} fallback={line}>
                          <mark tabIndex={-1} ref={(el) => queueMicrotask(() => el.isConnected && el.focus())}>
                            {line}
                          </mark>
                        </Show>
                      </>
                    )}
                  </For>
                </p>
              }
            >
              <TextField
                label={language.t("home.kb.newTitle")}
                value={state.draftTitle}
                disabled={state.saving}
                onChange={(next) => set("draftTitle", next)}
              />
              <TextField
                label={language.t("home.kb.body")}
                multiline
                rows={6}
                value={state.draft ?? ""}
                disabled={state.saving}
                onChange={(next) => set("draft", next)}
              />
              <div class="flex items-center justify-end gap-2">
                <Button type="button" size="small" variant="ghost" disabled={state.saving} onClick={cancelEdit}>
                  {language.t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  size="small"
                  variant="submit"
                  disabled={state.saving || !state.draftTitle.trim()}
                  onClick={() => void save()}
                >
                  {language.t("home.kb.save")}
                </Button>
              </div>
            </Show>
            <Show when={state.backlinks.length > 0}>
              <div class="border-t border-border-weak-base pt-2">
                <h5 class="text-12-medium text-text-weak">{language.t("home.kb.backlinks")}</h5>
                <ul class="mt-1 flex flex-wrap gap-1.5">
                  <For each={state.backlinks}>
                    {(link) => (
                      <li>
                        <For
                          each={link.occurrences}
                          fallback={
                            <Button
                              type="button"
                              size="small"
                              variant="ghost"
                              disabled={isEditing()}
                              onClick={() => void open(link.id)}
                            >
                              {link.title}
                            </Button>
                          }
                        >
                          {(occ) => (
                            <Button
                              type="button"
                              size="small"
                              variant="ghost"
                              disabled={isEditing()}
                              onClick={() =>
                                void open(link.id, {
                                  updatedAt: link.updatedAt,
                                  line: occ.line,
                                  excerpt: occ.excerpt,
                                })
                              }
                            >
                              {link.title} · {occ.line}: {occ.excerpt}
                            </Button>
                          )}
                        </For>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
          </div>
        )}
      </Show>
      <Show when={state.dangling.length > 0}>
        <p data-slot="kb-dangling" class="text-12-regular text-text-weak">
          {language.t("home.kb.dangling")}:{" "}
          {state.dangling.map((d) => `${d.sourceTitle} → [[${d.targetTitle}]]`).join("; ")}
        </p>
      </Show>
    </section>
  )
}
