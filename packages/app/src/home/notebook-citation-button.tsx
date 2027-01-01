import type { NotebookCitation } from "@omnixa/client/promise"
import { Button } from "@omnixa/ui/button"
import { Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"

export function NotebookCitationButton(props: { citation?: NotebookCitation; open: (ref: NotebookCitation) => void }) {
  const language = useLanguage()

  return (
    <Show when={props.citation} fallback={<span>{language.t("home.notebook.unavailable")}</span>}>
      {(ref) => (
        <Button type="button" size="small" variant="ghost" onClick={() => props.open(ref())}>
          <bdi>{ref().deleted ? language.t("home.notebook.deleted") : ref().sourceTitle}</bdi> #{ref().ordinal + 1}
        </Button>
      )}
    </Show>
  )
}
