import { createSignal, Show } from "solid-js"
import { Button } from "@omnixa/ui/button"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

/** The saved Profile this pilot adopts, relative to this Location's `.omnixa/custom-profiles`. */
export const pilotProfilePath = "p2a/reviewer.yaml"

/**
 * The pilot's only entry: a button in the actual Composer's action row that asks the app to open the pilot Profile in
 * the Compose workspace. The app captures this Composer's server and Location, stages a one-shot handoff, and the
 * user still previews and confirms there. The extension never sends Start and never calls a tool.
 */
const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.composer.actions",
    render(input) {
      const [opening, setOpening] = createSignal(false)
      const available = () => input.active && input.openProfileInCompose !== undefined

      return (
        <Show when={available()}>
          <Button
            type="button"
            size="small"
            variant="ghost"
            data-action="p2a-open-profile"
            disabled={opening()}
            onClick={() => {
              if (opening() || !input.openProfileInCompose) return

              setOpening(true)
              // The host reports a failed read; this only restores the button so the user can try again.
              void input
                .openProfileInCompose(pilotProfilePath)
                .catch(() => false)
                .finally(() => setOpening(false))
            }}
          >
            {ctx.t("action")}
          </Button>
        </Show>
      )
    },
  })
}

export default setup
