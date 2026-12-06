import { Button } from "@omnixa/ui/button"
import { For } from "solid-js"
import { useExtension } from "../sdk"
import type definition from "./index"
import type { CollaborationSection } from "./panel-drafts"

/**
 * The delegation section tabs shared by the dispatch view and the Meta sections.
 *
 * @param props - The selected section and the handler that switches sections.
 */
export function CollaborationSections(props: {
  selected: CollaborationSection
  onSelect: (section: CollaborationSection) => void
}) {
  const ctx = useExtension<typeof definition>()

  return (
    <div data-slot="collaboration-sections" role="tablist" aria-label={ctx.t("session.collaboration.sections")}>
      <For each={["dispatch", "automation", "comms", "assets"] as const}>
        {(item) => (
          <Button
            type="button"
            role="tab"
            size="small"
            variant="ghost"
            aria-selected={props.selected === item}
            onClick={() => props.onSelect(item)}
          >
            {ctx.t(`session.collaboration.section.${item}`)}
          </Button>
        )}
      </For>
    </div>
  )
}
