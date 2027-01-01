import type { SessionAnswerSourceKind, SessionAnswerSourceView } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { createMemo, createSignal, createUniqueId, For, onCleanup, Show } from "solid-js"
import { Slot, Style, type Setup } from "../sdk"
import type definition from "./index"
import { quotedReads } from "./resolve"
import css from "./reader.css?inline"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Style, css)
  ctx.add(Slot, {
    at: "session.response.actions",
    order: 15,
    render(input) {
      const owner = () => {
        if (!input.canonicalLocal || !input.active || !input.completed || !input.text.trim()) return undefined
        const target = input.session

        if (
          !target.server.connected ||
          !target.server.compatible ||
          target.server.data.session.get(target.id)?.mode !== "assistant"
        )
          return undefined

        return JSON.stringify([
          input.source.key,
          target.key,
          target.server.attempt,
          input.userMessageID,
          input.assistantMessageID,
          input.contentID,
        ])
      }

      return (
        <Show when={owner()} keyed>
          {(_owner) => {
            const target = input.session
            const client = target.server.client

            const reads = createMemo(
              () =>
                quotedReads(
                  target.server.data.session.message.list(target.id),
                  input.userMessageID,
                  input.assistantMessageID,
                  input.contentIndex,
                  input.text,
                ),
              undefined,
              {
                equals: (a, b) =>
                  !!a &&
                  a.length === b.length &&
                  a.every(
                    (v, i) =>
                      v.readMessageID === b[i].readMessageID &&
                      v.callID === b[i].callID &&
                      v.quote === b[i].quote &&
                      v.noteID === b[i].noteID &&
                      v.line === b[i].line,
                  ),
              },
            )

            return (
              <Show when={reads().length ? reads() : undefined} keyed>
                {(choices) => {
                  const panelID = createUniqueId()

                  type Read = (typeof choices)[number]

                  const [page, setPage] = createSignal<
                    | "quotes"
                    | { read: Read; kind?: SessionAnswerSourceKind; result: SessionAnswerSourceView | "loading" }
                  >()

                  const selection = () => {
                    const current = page()

                    return current === "quotes" ? undefined : current
                  }

                  const view = () => selection()?.result
                  let pending: AbortController | undefined
                  let opener: HTMLButtonElement | undefined
                  let pane: HTMLElement | undefined
                  onCleanup(() => pending?.abort())

                  const close = () => {
                    pending?.abort()
                    setPage(undefined)
                    opener?.focus()
                  }

                  const load = async (read: Read, kind?: SessionAnswerSourceKind) => {
                    pending?.abort()
                    const controller = new AbortController()
                    pending = controller
                    setPage({ read, kind, result: "loading" })
                    queueMicrotask(() => pane?.focus())

                    const result = await client.session
                      .answerSource(
                        {
                          sessionID: target.id,
                          messageID: input.assistantMessageID,
                          userMessageID: input.userMessageID,
                          contentIndex: input.contentIndex,
                          readMessageID: read.readMessageID,
                          callID: read.callID,
                          kind,
                        },
                        { signal: controller.signal },
                      )
                      .catch(() => ({ status: "unavailable" }) as const)

                    if (!controller.signal.aborted && target.server.client === client) setPage({ read, kind, result })
                  }

                  const listed = () => {
                    const v = view()

                    return v && v !== "loading" && v.status === "listed" ? v.kinds : undefined
                  }

                  const passage = () => {
                    const v = view()

                    return v && v !== "loading" && v.status === "available" ? v : undefined
                  }

                  const status = () => {
                    const v = view()

                    return v === "loading"
                      ? ctx.t("loading")
                      : v?.status === "changed"
                        ? ctx.t("changed")
                        : v?.status === "deleted"
                          ? ctx.t("deleted")
                          : ctx.t("unavailable")
                  }

                  return (
                    <>
                      <Button
                        type="button"
                        size="small"
                        variant="ghost"
                        icon="link"
                        data-answer-source-trigger=""
                        aria-controls={page() ? panelID : undefined}
                        aria-expanded={!!page()}
                        ref={opener}
                        onClick={() => {
                          if (page()) return close()

                          if (choices.length === 1) return void load(choices[0])
                          setPage("quotes")
                          queueMicrotask(() => pane?.focus())
                        }}
                      >
                        {ctx.t("view")}
                      </Button>
                      <Show when={page()}>
                        <section
                          id={panelID}
                          data-answer-source-reader=""
                          ref={pane}
                          tabIndex={-1}
                          aria-label={ctx.t("title")}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault()
                              e.stopPropagation()
                              close()
                            }
                          }}
                        >
                          <header>
                            <strong>{ctx.t(selection()?.kind ?? "title")}</strong>
                            <Button type="button" size="small" variant="ghost" onClick={close}>
                              {ctx.t("close")}
                            </Button>
                          </header>
                          <Show when={choices.length > 1}>
                            <ol data-source-quotes="">
                              <For each={choices}>
                                {(read) => (
                                  <li>
                                    <Button
                                      type="button"
                                      size="small"
                                      variant={selection()?.read === read ? "outline" : "ghost"}
                                      aria-pressed={selection()?.read === read}
                                      onClick={() => void load(read)}
                                    >
                                      <span dir="auto">{read.quote}</span>
                                    </Button>
                                  </li>
                                )}
                              </For>
                            </ol>
                          </Show>
                          <Show when={selection()}>
                            {(selected) => (
                              <>
                                <Show
                                  when={listed()}
                                  fallback={
                                    <Show when={passage()} fallback={<p role="status">{status()}</p>}>
                                      {(p) => (
                                        <>
                                          <span data-source-position="" dir="auto">
                                            {ctx.t(selected().kind === "notebook" ? "notebookPosition" : "kbPosition", {
                                              title: p().title,
                                              line: p().line,
                                            })}
                                          </span>
                                          <p dir="auto">{p().text}</p>
                                        </>
                                      )}
                                    </Show>
                                  }
                                >
                                  {(kinds) => (
                                    <div data-source-options="">
                                      <For each={kinds()}>
                                        {(kind) => (
                                          <Button
                                            type="button"
                                            size="small"
                                            onClick={() => void load(selected().read, kind)}
                                          >
                                            {ctx.t(kind)}
                                          </Button>
                                        )}
                                      </For>
                                    </div>
                                  )}
                                </Show>
                                <Show when={!listed() && view() !== "loading"}>
                                  <Button
                                    type="button"
                                    size="small"
                                    variant="ghost"
                                    onClick={() => void load(selected().read)}
                                  >
                                    {ctx.t("back")}
                                  </Button>
                                </Show>
                              </>
                            )}
                          </Show>
                        </section>
                      </Show>
                    </>
                  )
                }}
              </Show>
            )
          }}
        </Show>
      )
    },
  })
}

export default setup
