import { createMemo, useContext, Show, type JSX } from "solid-js"
import { Slot, type ComposerToolbarTarget } from "@omnixa/gui-extensions/sdk"
import { ExtensionSlot } from "@/runtime/extension/render"
import { HostContext } from "@/runtime/extension/host"

/**
 * Renders the extension contributions for one Composer toolbar position.
 *
 * A withdrawal removes the entry. The host's own control does not come back, because a control that disappears and
 * reappears as a different one would make disabling an extension look like a swap rather than a removal. The draft
 * is untouched either way: attachments stay attached and the model selection stays selected, and the Composer keeps
 * its own controls for reading and removing them.
 *
 * Outside an extension host, as in a Storybook story, there is nothing to contribute, so the host control renders
 * instead. That is a different case from a withdrawal and is handled by the caller's own fallback.
 */
export function ComposerToolbarSlot(props: {
  at: "session.composer.attach" | "session.composer.model"
  active: () => boolean
  composer: () => ComposerToolbarTarget
  /** Rendered where no extension host exists, so the built-in entry never disappears outside the app. */
  standalone?: () => JSX.Element
}) {
  const host = useContext(HostContext)

  return (
    <Show when={host} fallback={props.standalone?.()}>
      <ExtensionSlot
        at={props.at}
        input={{
          get composer() {
            return props.composer()
          },
          get active() {
            return props.active()
          },
        }}
      />
    </Show>
  )
}

/** Whether an extension host exists for this Composer; false in a Storybook story. */
export function useComposerHost() {
  const host = useContext(HostContext)

  return () => host !== undefined
}

/** Whether at least one active extension contribution currently populates a Composer toolbar slot. */
export function useComposerSlotActive(at: "session.composer.attach" | "session.composer.model") {
  const host = useContext(HostContext)

  return createMemo(() => Boolean(host?.items(Slot).some((item) => item.value.at === at)))
}
