import type { NotebookCitation, NotebookResearchRun, NotebookStudioArtifact } from "@omnixa/client/promise"
import { createMemo, For, Match, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { NotebookCitationButton } from "./notebook-citation-button"
import { NotebookFlashcards } from "./notebook-flashcards"

export function NotebookResult(props: {
  result: NotebookResearchRun | NotebookStudioArtifact
  openCitation: (ref: NotebookCitation) => void
  clearPassage: () => void
}) {
  const language = useLanguage()

  const text = () => {
    const result = props.result

    if ("content" in result) return result.content

    if (result.resultText !== undefined) return result.resultText

    if (result.kind === "studio" && result.status === "pending") return language.t("home.notebook.preparingBrief")

    if (result.status === "failed" && result.studioFormat === "flashcards")
      return language.t("home.notebook.cardsFailed")

    if (result.status === "failed" && result.studioFormat === "audio_script")
      return language.t("home.notebook.scriptFailed")

    return language.t(`home.notebook.status.${result.status}`)
  }

  return (
    <Switch
      fallback={
        <p aria-live="polite" dir="auto" class="whitespace-pre-wrap">
          {text()}
        </p>
      }
    >
      <Match when={props.result.cards} keyed>
        {(cards) => (
          <NotebookFlashcards
            cards={cards}
            citations={props.result.citations}
            openCitation={props.openCitation}
            clearPassage={props.clearPassage}
          />
        )}
      </Match>
      <Match when={props.result.scriptLines} keyed>
        {(lines) => {
          const citations = createMemo(() => new Map(props.result.citations.map((ref) => [ref.segmentID, ref])))

          return (
            <section
              aria-label={language.t("home.notebook.transcript")}
              class="min-w-0 rounded-lg border border-border-weak-base p-4"
            >
              <h5 class="mb-3 text-14-medium text-text-base">{language.t("home.notebook.transcript")}</h5>
              <ol class="flex flex-col gap-4">
                <For each={lines}>
                  {(line) => (
                    <li class="flex min-w-0 flex-col items-start gap-1">
                      <span class="text-12-medium text-text-base">
                        {language.t("home.notebook.scriptSpeaker", { speaker: line.speaker })}
                      </span>
                      <p dir="auto" class="max-w-prose whitespace-pre-wrap break-words">
                        {line.text}
                      </p>
                      <NotebookCitationButton citation={citations().get(line.segmentID)} open={props.openCitation} />
                    </li>
                  )}
                </For>
              </ol>
            </section>
          )
        }}
      </Match>
    </Switch>
  )
}
