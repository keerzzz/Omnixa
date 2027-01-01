import {
  isConflictError,
  isInvalidRequestError,
  isNotFoundError,
  type NotebookCitation,
  type NotebookInfo,
  type NotebookResearchRun,
  type NotebookRunSummary,
  type NotebookSource,
  type NotebookSourceDetail,
  type NotebookStudioArtifact,
} from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { TextField } from "@omnixa/ui/text-field"
import { createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import type { ServerCtx } from "@/runtime/server/runtime"
import { NotebookCitationButton } from "./notebook-citation-button"
import { NotebookPromoteAction } from "./notebook-promote"
import { NotebookResult } from "./notebook-result"

type KnowledgeActions = { onCopied: () => void; onView: (id: string) => void }

type Props = { context: ServerCtx; active: boolean; directory?: string } & KnowledgeActions

const formats = [
  {
    kind: "briefing",
    name: "home.notebook.briefing",
    heading: "home.notebook.studioBriefing",
    hint: "home.notebook.briefHint",
    focus: "home.notebook.focus",
    generate: "home.notebook.generateBrief",
    title: "home.notebook.briefTitle",
    save: "home.notebook.saveBrief",
  },
  {
    kind: "flashcards",
    name: "home.notebook.flashcards",
    heading: "home.notebook.flashcards",
    hint: "home.notebook.cardsHint",
    focus: "home.notebook.cardFocus",
    generate: "home.notebook.generateCards",
    title: "home.notebook.deckTitle",
    save: "home.notebook.saveCards",
  },
  {
    kind: "audio_script",
    name: "home.notebook.audioScript",
    heading: "home.notebook.scriptHeading",
    hint: "home.notebook.scriptHint",
    focus: "home.notebook.scriptFocus",
    generate: "home.notebook.generateScript",
    title: "home.notebook.scriptTitle",
    save: "home.notebook.saveScript",
  },
] as const

type StudioFormat = (typeof formats)[number]["kind"]

const formatFor = (run: NotebookRunSummary) => formats.find((format) => format.kind === run.studioFormat)

type NotebookApi = ServerCtx["sdk"]["api"]["notebook"]

export function NotebookWorkbench(props: Props) {
  // A reconnect or hidden workbench ends the lifetime of every pending editor read.
  return (
    <Show when={props.active && String(props.context.sdk.connection.attempt())} keyed>
      {(_attempt) => (
        <NotebookList
          api={props.context.sdk.api.notebook}
          directory={props.directory}
          onCopied={props.onCopied}
          onView={props.onView}
        />
      )}
    </Show>
  )
}

function NotebookList(props: { api: NotebookApi; directory?: string } & KnowledgeActions) {
  const language = useLanguage()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())
  const [books, setBooks] = createSignal<readonly NotebookInfo[]>([])
  const [id, select] = createSignal<string>()
  const [title, setTitle] = createSignal("")
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)

  const refresh = async () => {
    if (busy()) return
    setBusy(true)
    setError("")

    try {
      const items = await props.api.list({ signal: lifetime.signal })

      if (lifetime.signal.aborted) return
      setBooks(items)
      select((prev) => (items.some((item) => item.id === prev) ? prev : items[0]?.id))
    } catch (cause) {
      if (!lifetime.signal.aborted) setError(String(cause))
    } finally {
      if (!lifetime.signal.aborted) setBusy(false)
    }
  }

  const create = async () => {
    if (!title().trim() || busy()) return
    setBusy(true)
    setError("")

    try {
      const book = await props.api.create({ title: title().trim() }, { signal: lifetime.signal })

      if (lifetime.signal.aborted) return
      setBooks((items) => [...items, book])
      select(book.id)
      setTitle("")
    } catch (cause) {
      if (!lifetime.signal.aborted) setError(String(cause))
    } finally {
      if (!lifetime.signal.aborted) setBusy(false)
    }
  }

  onMount(() => void refresh())

  return (
    <section
      data-component="notebook-workbench"
      aria-label={language.t("home.notebook.title")}
      class="flex min-w-0 flex-col gap-2"
    >
      <h3>{language.t("home.notebook.title")}</h3>
      <Button type="button" size="small" variant="ghost" disabled={busy()} onClick={refresh}>
        {language.t("home.memory.refresh")}
      </Button>
      <label>
        {language.t("home.notebook.newTitle")}
        <input value={title()} onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <Button type="button" size="small" variant="ghost" disabled={busy() || !title().trim()} onClick={create}>
        {language.t("home.notebook.create")}
      </Button>
      <Show when={error()}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      <ul>
        <For each={books()}>
          {(book) => (
            <li>
              <Button
                type="button"
                size="small"
                variant="ghost"
                aria-pressed={id() === book.id}
                onClick={() => select(book.id)}
              >
                {book.title}
              </Button>
            </li>
          )}
        </For>
      </ul>
      <Show when={id()} keyed>
        {(book) => (
          <NotebookEditor
            id={book}
            bookTitle={books().find((item) => item.id === book)?.title ?? ""}
            api={props.api}
            directory={props.directory}
            onCopied={props.onCopied}
            onView={props.onView}
          />
        )}
      </Show>
    </section>
  )
}

function NotebookEditor(
  props: { id: string; bookTitle: string; api: NotebookApi; directory?: string } & KnowledgeActions,
) {
  const language = useLanguage()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())
  const options = { signal: lifetime.signal }
  const [sources, setSources] = createSignal<readonly NotebookSource[]>([])
  const [detail, setDetail] = createSignal<NotebookSourceDetail>()
  const [history, setHistory] = createSignal<readonly NotebookRunSummary[]>([])
  const [removal, confirmRemoval] = createSignal(false)
  const [title, setTitle] = createSignal("")
  const [content, setContent] = createSignal("")
  const [run, setRun] = createSignal<NotebookResearchRun>()
  const [passage, setPassage] = createSignal<string>()
  const [error, setError] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [question, setQuestion] = createSignal("")
  const [selected, setSelected] = createSignal<ReadonlyMap<string, string>>(new Map())

  const [studio, setStudio] = createStore<{
    focus: Record<StudioFormat, string>
    title: string
    saving: boolean
    sending: Record<"ask" | StudioFormat, boolean>
    shelf: "closed" | "loading" | "ready" | "error"
    items: readonly NotebookStudioArtifact[]
    active?: string
  }>({
    focus: { briefing: "", flashcards: "", audio_script: "" },
    title: "",
    saving: false,
    sending: { ask: false, briefing: false, flashcards: false, audio_script: false },
    shelf: "closed",
    items: [],
  })

  const artifact = () => studio.items.find((item) => item.id === studio.active)

  const resultTitle = () => {
    const current = run()

    if (!current) return artifact()?.title

    return studio.items.find((item) => item.id === current.artifactID)?.title ?? historyTitle(current)
  }

  const resultCitations = () => {
    const current = artifact() ?? run()

    if (!current || current.cards || current.scriptLines || ("status" in current && current.status !== "completed"))
      return []

    return current.citations
  }

  let shelfRead = 0
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(refreshTimer))
  let sourceRead = 0
  let citationRead = 0

  const clearPassage = () => {
    ++citationRead
    setPassage(undefined)
  }

  let runRead = 0

  const fail = (cause: unknown) => {
    if (!lifetime.signal.aborted) setError(String(cause))
  }

  const openSource = async (sourceID: string) => {
    const seq = ++sourceRead
    confirmRemoval(false)
    setDetail(undefined)

    try {
      const source = await props.api.getSource({ id: props.id, sourceID }, options)

      if (!lifetime.signal.aborted && sourceRead === seq) setDetail(source)
    } catch (cause) {
      if (sourceRead === seq) fail(cause)
    }
  }

  onMount(async () => {
    try {
      const list = await props.api.sources({ id: props.id }, options)

      if (lifetime.signal.aborted) return
      // A paste may have completed before this initial list read returned.
      setSources((known) => [...list, ...known.filter((s) => !list.some((item) => item.id === s.id))])

      if (list[0] && sourceRead === 0) void openSource(list[0].id)
    } catch (cause) {
      fail(cause)
    }
  })

  const add = async () => {
    if (saving() || !title().trim() || !content().trim()) return
    setSaving(true)
    setError("")

    try {
      const source = await props.api.addTextSource({ id: props.id, title: title().trim(), content: content() }, options)

      if (lifetime.signal.aborted) return
      ++sourceRead
      setSources((items) => [...items.filter((s) => s.id !== source.source.id), source.source])
      setDetail(source)
      confirmRemoval(false)
      setTitle("")
      setContent("")
    } catch (cause) {
      fail(cause)
    } finally {
      if (!lifetime.signal.aborted) setSaving(false)
    }
  }

  onMount(async () => {
    try {
      const runs = await props.api.runs({ id: props.id }, options)

      if (!lifetime.signal.aborted)
        setHistory((known) => [...known, ...runs.filter((r) => !known.some((k) => k.id === r.id))])
    } catch (cause) {
      if (!lifetime.signal.aborted)
        setError(isNotFoundError(cause) ? language.t("home.notebook.historyUnavailable") : String(cause))
    }
  })

  const openRun = async (runID: string, remaining = 10) => {
    clearTimeout(refreshTimer)
    const seq = ++runRead
    clearPassage()
    setError("")
    setStudio("active", undefined)

    if (run()?.id !== runID) {
      setRun(undefined)
      setStudio("title", "")
    }

    try {
      const result = await props.api.getRun({ id: props.id, runID }, options)

      if (lifetime.signal.aborted || seq !== runRead) return
      setRun(result)

      if (result.status === "pending" && remaining > 0)
        refreshTimer = setTimeout(() => void openRun(runID, remaining - 1), 2000)
    } catch (cause) {
      if (seq === runRead) fail(cause)
    }
  }

  const submit = async (kind: "ask" | StudioFormat) => {
    const directory = props.directory
    const prompt = (kind === "ask" ? question() : studio.focus[kind]).trim()
    const segmentIDs = [...selected().keys()].sort()

    if (!directory || !segmentIDs.length || (kind === "ask" && !prompt) || studio.sending[kind]) return
    const seq = ++runRead
    clearTimeout(refreshTimer)
    setStudio("sending", kind, true)
    clearPassage()
    setStudio("active", undefined)
    setRun(undefined)
    setStudio("title", "")
    setError("")

    try {
      // Keep only an intent ID and digest across a lost ACK/reload, never the question or source text.
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify([directory, prompt, segmentIDs])),
      )

      const fingerprint = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
      const key = `omnixa.notebook.${kind}.${props.id}`
      const previous = sessionStorage.getItem(key)?.split(":")
      const intentID = previous?.[0] === fingerprint && previous[1] ? previous[1] : crypto.randomUUID()

      if (lifetime.signal.aborted || props.directory !== directory) return
      sessionStorage.setItem(key, `${fingerprint}:${intentID}`)
      const input = { id: props.id, intentID, segmentIDs }
      const local = { ...options, headers: { "x-omnixa-directory": encodeURIComponent(directory) } }

      const result =
        kind === "ask"
          ? await props.api.ask({ ...input, prompt }, local)
          : await props.api.generateStudio({ ...input, format: kind, prompt: prompt || undefined }, local)

      if (sessionStorage.getItem(key) === `${fingerprint}:${intentID}`) sessionStorage.removeItem(key)

      if (lifetime.signal.aborted) return
      setHistory((items) => [
        { id: result.id, kind: result.kind, studioFormat: result.studioFormat, prompt: result.prompt },
        ...items.filter((r) => r.id !== result.id),
      ])

      if (props.directory !== directory) return

      if (kind === "ask") setQuestion("")

      if (kind !== "ask") setStudio("focus", kind, "")

      if (seq !== runRead) return
      setRun(result)

      if (result.status === "pending") await openRun(result.id)
    } catch (cause) {
      if (!lifetime.signal.aborted && seq === runRead)
        setError(
          isInvalidRequestError(cause) && cause.kind === "restricted_execution_unavailable"
            ? language.t("home.notebook.localModel")
            : isNotFoundError(cause)
              ? language.t("home.notebook.unavailable")
              : String(cause),
        )
    } finally {
      if (!lifetime.signal.aborted) setStudio("sending", kind, false)
    }
  }

  const loadShelf = async () => {
    const seq = ++shelfRead
    setStudio("shelf", "loading")

    try {
      const items = await props.api.artifacts({ id: props.id }, options)

      if (!lifetime.signal.aborted && seq === shelfRead) setStudio({ items, shelf: "ready" })
    } catch {
      if (!lifetime.signal.aborted && seq === shelfRead) setStudio("shelf", "error")
    }
  }

  const toggleShelf = () => {
    if (studio.shelf === "closed") {
      void loadShelf()

      return
    }

    ++shelfRead
    setStudio("shelf", "closed")
  }

  const openArtifact = (id: string) => {
    ++runRead
    clearPassage()
    clearTimeout(refreshTimer)
    setError("")
    setRun(undefined)
    setStudio("active", id)
  }

  const saveStudio = async () => {
    const current = run()
    const title = studio.title.trim()

    if (!current || !title || studio.saving) return
    setStudio("saving", true)
    setError("")

    try {
      const saved = await props.api.saveArtifact({ id: props.id, runID: current.id, title }, options)

      if (lifetime.signal.aborted) return
      setStudio("items", (items) => [saved, ...items.filter((item) => item.id !== saved.id)])
      setRun((visible) => (visible?.id === current.id ? { ...visible, artifactID: saved.id } : visible))

      if (studio.shelf !== "closed") await loadShelf()
    } catch (cause) {
      if (lifetime.signal.aborted || current.id !== run()?.id) return

      if (isConflictError(cause)) {
        await openRun(current.id)

        return
      }

      setError(language.t("home.notebook.retrySave"))
    } finally {
      if (!lifetime.signal.aborted) setStudio("saving", false)
    }
  }

  const historyTitle = (item: NotebookRunSummary) => {
    if (item.kind === "ask") return item.prompt
    const format = language.t(formatFor(item)?.name ?? "home.notebook.studio")

    return item.prompt ? language.t("home.notebook.studioHistory", { format, focus: item.prompt }) : format
  }

  const remove = async (sourceID: string) => {
    if (!removal() || saving()) return
    setSaving(true)

    try {
      await props.api.removeSource({ id: props.id, sourceID }, options)

      if (lifetime.signal.aborted) return
      ++sourceRead
      clearPassage()
      setDetail(undefined)
      setSelected((items) => new Map([...items].filter(([, id]) => id !== sourceID)))
      setSources((items) => items.filter((s) => s.id !== sourceID))

      // An open copy keeps its own text. Drop stale source labels immediately, even if the shelf read fails.
      const markDeleted = (refs: readonly NotebookCitation[]) =>
        refs.map((c) => (c.sourceID === sourceID ? { ...c, deleted: true, excerpt: "", sourceTitle: "" } : c))

      setStudio("items", (items) => items.map((item) => ({ ...item, citations: markDeleted(item.citations) })))
      setRun((r) => r && { ...r, citations: markDeleted(r.citations) })

      if (studio.shelf === "loading") void loadShelf()
      confirmRemoval(false)
      setError("")
    } catch (cause) {
      fail(cause)
    } finally {
      if (!lifetime.signal.aborted) setSaving(false)
    }
  }

  const openCitation = async (citation: NotebookCitation) => {
    const seq = ++citationRead
    setPassage(undefined)
    setError("")

    if (citation.deleted) {
      setPassage(language.t("home.notebook.deleted"))

      return
    }

    try {
      const version = await props.api.getVersion({ id: props.id, versionID: citation.versionID }, options)

      if (lifetime.signal.aborted || seq !== citationRead) return

      const segment =
        version.notebookID === props.id && version.id === citation.versionID && version.sourceID === citation.sourceID
          ? version.segments.find(
              (s) => s.id === citation.segmentID && s.versionID === version.id && s.ordinal === citation.ordinal,
            )
          : undefined

      setPassage(segment?.text ?? language.t("home.notebook.unavailable"))
    } catch (cause) {
      if (!lifetime.signal.aborted && seq === citationRead) {
        setPassage(language.t(isNotFoundError(cause) ? "home.notebook.deleted" : "home.notebook.unavailable"))

        if (!isNotFoundError(cause)) fail(cause)
      }
    }
  }

  return (
    <div class="flex min-w-0 flex-col gap-2">
      <Show when={error()}>{(msg) => <p role="alert">{msg()}</p>}</Show>
      <label>
        {language.t("home.notebook.sourceTitle")}
        <input value={title()} disabled={saving()} onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <label>
        {language.t("home.notebook.sourceText")}
        <textarea value={content()} disabled={saving()} onInput={(e) => setContent(e.currentTarget.value)} />
      </label>
      <Button
        type="button"
        size="small"
        variant="ghost"
        disabled={saving() || !title().trim() || !content().trim()}
        onClick={add}
      >
        {language.t("home.notebook.add")}
      </Button>
      <ul>
        <For each={sources()}>
          {(source) => (
            <li>
              <Button
                type="button"
                size="small"
                variant="ghost"
                disabled={saving()}
                onClick={() => openSource(source.id)}
              >
                {source.title}
              </Button>
            </li>
          )}
        </For>
      </ul>
      <Show when={detail()}>
        {(source) => (
          <>
            <fieldset class="flex flex-col gap-1">
              <legend>{language.t("home.notebook.selectPassages")}</legend>
              <For each={source().version.segments}>
                {(seg) => (
                  <label class="flex items-start gap-2 py-1">
                    <input
                      type="checkbox"
                      checked={selected().has(seg.id)}
                      onChange={(event) => {
                        const next = new Map(selected())

                        if (event.currentTarget.checked) next.set(seg.id, source().source.id)
                        else next.delete(seg.id)
                        setSelected(next)
                      }}
                    />
                    <span class="whitespace-pre-wrap">{seg.text}</span>
                  </label>
                )}
              </For>
            </fieldset>
            <Show
              when={removal()}
              fallback={
                <Button size="small" variant="ghost" onClick={() => confirmRemoval(true)}>
                  {language.t("home.notebook.remove")}
                </Button>
              }
            >
              <p>{language.t("home.notebook.removalEffect")}</p>
              <Button size="small" disabled={saving()} onClick={() => remove(source().source.id)}>
                {language.t("home.notebook.confirmRemove")}
              </Button>
              <Button size="small" variant="ghost" disabled={saving()} onClick={() => confirmRemoval(false)}>
                {language.t("common.cancel")}
              </Button>
            </Show>
          </>
        )}
      </Show>
      <form
        class="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void submit("ask")
        }}
      >
        <label>
          {language.t("home.notebook.question")}
          <textarea
            value={question()}
            disabled={studio.sending.ask}
            onInput={(e) => setQuestion(e.currentTarget.value)}
          />
        </label>
        <span>{language.t("home.notebook.selectedCount", { count: selected().size })}</span>
        <p>{language.t(props.directory ? "home.notebook.askHint" : "home.notebook.chooseLocation")}</p>
        <Button
          type="submit"
          size="small"
          disabled={studio.sending.ask || !props.directory || !selected().size || !question().trim()}
        >
          {language.t("home.notebook.askSelected")}
        </Button>
      </form>
      <section
        aria-label={language.t("home.notebook.studio")}
        class="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]"
      >
        <For each={formats}>
          {(format) => (
            <form
              class="flex min-w-0 flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void submit(format.kind)
              }}
            >
              <h4>{language.t(format.heading)}</h4>
              <p class="grow">{language.t(format.hint)}</p>
              <TextField
                label={language.t(format.focus)}
                value={studio.focus[format.kind]}
                disabled={studio.sending[format.kind]}
                onChange={(focus) => setStudio("focus", format.kind, focus)}
              />
              <Button
                type="submit"
                size="small"
                disabled={studio.sending[format.kind] || !props.directory || !selected().size}
              >
                {language.t(format.generate)}
              </Button>
            </form>
          )}
        </For>
      </section>
      <Button size="small" variant="ghost" aria-expanded={studio.shelf !== "closed"} onClick={toggleShelf}>
        {language.t("home.notebook.shelf")}
      </Button>
      <Show when={studio.shelf === "loading"}>
        <p role="status">{language.t("home.notebook.loadingShelf")}</p>
      </Show>
      <Show when={studio.shelf === "error"}>
        <p role="alert">{language.t("home.notebook.shelfUnavailable")}</p>
      </Show>
      <Show when={studio.shelf === "ready"}>
        <ul>
          <For each={studio.items} fallback={<li>{language.t("home.notebook.emptyShelf")}</li>}>
            {(item) => (
              <li>
                <Button
                  size="small"
                  variant="ghost"
                  aria-pressed={studio.active === item.id}
                  onClick={() => openArtifact(item.id)}
                >
                  {item.title}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={history().length}>
        <h4>{language.t("home.notebook.researchHistory")}</h4>
        <For each={history()}>
          {(item) => (
            <Button size="small" variant="ghost" onClick={() => openRun(item.id)}>
              {historyTitle(item)}
            </Button>
          )}
        </For>
      </Show>
      <Show when={artifact() || run()}>
        <div class="flex min-w-0 flex-col items-start gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
          <h4 class="min-w-0 break-words">{resultTitle()}</h4>
          <Show when={artifact()?.id ?? run()?.artifactID} keyed>
            {(id) => (
              <NotebookPromoteAction
                bookID={props.id}
                bookTitle={props.bookTitle}
                artifactID={id}
                api={props.api}
                onCopied={props.onCopied}
                onView={props.onView}
              />
            )}
          </Show>
        </div>
      </Show>
      <Show when={run()}>
        {(r) => (
          <div class="flex flex-col gap-2">
            <NotebookResult result={r()} openCitation={openCitation} clearPassage={clearPassage} />
            <Show when={r().status === "pending"}>
              <Button size="small" variant="ghost" onClick={() => openRun(r().id)}>
                {language.t("home.memory.refresh")}
              </Button>
            </Show>
            <Show when={r().kind === "studio" && r().status === "completed" && formatFor(r())}>
              {(format) => (
                <Show
                  when={r().artifactID}
                  fallback={
                    <form
                      class="flex flex-col gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void saveStudio()
                      }}
                    >
                      <TextField
                        label={language.t(format().title)}
                        value={studio.title}
                        disabled={studio.saving}
                        onChange={(title) => setStudio("title", title)}
                      />
                      <Button type="submit" size="small" disabled={studio.saving || !studio.title.trim()}>
                        {language.t(format().save)}
                      </Button>
                    </form>
                  }
                >
                  <p role="status">{language.t("home.notebook.savedInBook")}</p>
                </Show>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={artifact()}>
        {(item) => (
          <article class="flex flex-col gap-2">
            <NotebookResult result={item()} openCitation={openCitation} clearPassage={clearPassage} />
          </article>
        )}
      </Show>
      <For each={resultCitations()}>{(ref) => <NotebookCitationButton citation={ref} open={openCitation} />}</For>
      <Show when={passage()}>
        {(value) => (
          <section aria-live="polite" aria-label={language.t("home.notebook.citation")}>
            <mark>{value()}</mark>
          </section>
        )}
      </Show>
    </div>
  )
}
