import type { NotebookCitation, NotebookFlashcard } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { createSignal, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { NotebookCitationButton } from "./notebook-citation-button"

export function NotebookFlashcards(props: {
  cards: readonly NotebookFlashcard[]
  citations: readonly NotebookCitation[]
  openCitation: (citation: NotebookCitation) => void
  clearPassage: () => void
}) {
  const language = useLanguage()
  const [index, select] = createSignal(0)
  const [revealed, reveal] = createSignal(false)
  const card = () => props.cards[index()]
  const citation = () => props.citations.find((ref) => ref.segmentID === card().segmentID)

  const move = (to: number) => {
    props.clearPassage()
    reveal(false)
    select(to)
  }

  return (
    <section
      aria-label={language.t("home.notebook.studyCards")}
      class="flex min-w-0 flex-col gap-3 rounded-lg border border-border-weak-base p-4"
    >
      <div aria-live="polite" class="flex min-w-0 flex-col gap-2">
        <span class="text-12-regular text-text-base">
          {language.t("home.notebook.cardPosition", { position: index() + 1, total: props.cards.length })}
        </span>
        <p dir="auto" class="text-16-medium whitespace-pre-wrap break-words">
          {card().front}
        </p>
        <Show when={revealed()}>
          <p dir="auto" class="whitespace-pre-wrap break-words">
            {card().back}
          </p>
        </Show>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="small"
          aria-expanded={revealed()}
          onClick={() => {
            props.clearPassage()
            reveal(!revealed())
          }}
        >
          {language.t(revealed() ? "home.notebook.hideAnswer" : "home.notebook.showAnswer")}
        </Button>
        <Show when={revealed()}>
          <NotebookCitationButton citation={citation()} open={props.openCitation} />
        </Show>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button type="button" size="small" variant="ghost" disabled={!index()} onClick={() => move(index() - 1)}>
          {language.t("home.notebook.previousCard")}
        </Button>
        <Button
          type="button"
          size="small"
          variant="ghost"
          disabled={index() + 1 >= props.cards.length}
          onClick={() => move(index() + 1)}
        >
          {language.t("home.notebook.nextCard")}
        </Button>
      </div>
    </section>
  )
}
