import type { KBNoteBacklink, KBNoteDanglingLink, KBNoteNote } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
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
    query: string
    error: string
    saving: boolean
  }>({ notes: [], dangling: [], backlinks: [], query: "", error: "", saving: false })
  let listRead = 0
  let noteRead = 0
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
      if (!lifetime.signal.aborted && seq === listRead) set("error", String(cause))
    }
  }
  const open = async (id: string, anchor?: { updatedAt: number; line: number; excerpt: string }) => {
    if (state.draft !== undefined || state.saving) return
    const seq = ++noteRead
    set({ current: undefined, backlinks: [], line: undefined, error: "" })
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
      if (!lifetime.signal.aborted && seq === noteRead) set("error", String(cause))
    }
  }
  const save = async () => {
    if (!state.current || state.draft === undefined || state.saving) return
    set({ saving: true, error: "" })
    try {
      const note = await props.api.update({ id: state.current.id, content: state.draft }, options)
      if (lifetime.signal.aborted) return
      set({ draft: undefined, current: note, line: undefined })
      await refresh()
    } catch (cause) {
      if (!lifetime.signal.aborted) set("error", String(cause))
    } finally {
      if (!lifetime.signal.aborted) set("saving", false)
    }
  }
  let heading: HTMLHeadingElement | undefined
  onMount(() => {
    props.bind?.({
      refresh,
      view: async (id) => {
        if (state.draft !== undefined || state.saving) {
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
    <section data-component="kb-workbench" aria-label={language.t("home.kb.title")} class="flex min-w-0 flex-col gap-2">
      <h3>{language.t("home.kb.title")}</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void refresh()
        }}
      >
        <label>
          {language.t("home.kb.search")}
          <input type="search" value={state.query} onInput={(e) => set("query", e.currentTarget.value)} />
        </label>
        <Button type="submit" size="small" variant="ghost">
          {language.t("home.kb.search")}
        </Button>
      </form>
      <Show when={state.error}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      <ul>
        <For each={state.notes}>
          {(note) => (
            <li>
              <Button
                size="small"
                variant="ghost"
                disabled={state.draft !== undefined || state.saving}
                aria-pressed={state.current?.id === note.id}
                onClick={() => open(note.id)}
              >
                {note.title}
              </Button>
            </li>
          )}
        </For>
      </ul>
      <Show when={state.current}>
        {(note) => (
          <div data-slot="kb-editor">
            <h4 ref={heading} tabIndex={-1}>
              {note().title}
            </h4>
            <Show
              when={state.draft !== undefined}
              fallback={
                <>
                  <p class="whitespace-pre-wrap">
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
                  <Button size="small" variant="ghost" onClick={() => set("draft", note().content)}>
                    {language.t("home.kb.edit")}
                  </Button>
                </>
              }
            >
              <label>
                {language.t("home.kb.body")}
                <textarea
                  value={state.draft ?? ""}
                  disabled={state.saving}
                  onInput={(e) => set("draft", e.currentTarget.value)}
                />
              </label>
              <Button size="small" disabled={state.saving} onClick={save}>
                {language.t("home.kb.save")}
              </Button>
              <Button size="small" variant="ghost" disabled={state.saving} onClick={() => set("draft", undefined)}>
                {language.t("common.cancel")}
              </Button>
            </Show>
            <Show when={state.backlinks.length}>
              <h5>{language.t("home.kb.backlinks")}</h5>
              <ul>
                <For each={state.backlinks}>
                  {(link) => (
                    <li>
                      <For
                        each={link.occurrences}
                        fallback={
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={state.draft !== undefined || state.saving}
                            onClick={() => open(link.id)}
                          >
                            {link.title}
                          </Button>
                        }
                      >
                        {(occ) => (
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={state.draft !== undefined || state.saving}
                            onClick={() =>
                              open(link.id, { updatedAt: link.updatedAt, line: occ.line, excerpt: occ.excerpt })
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
            </Show>
          </div>
        )}
      </Show>
      <Show when={state.dangling.length}>
        <p data-slot="kb-dangling">
          {language.t("home.kb.dangling")}:{" "}
          {state.dangling.map((d) => `${d.sourceTitle} → [[${d.targetTitle}]]`).join("; ")}
        </p>
      </Show>
    </section>
  )
}
