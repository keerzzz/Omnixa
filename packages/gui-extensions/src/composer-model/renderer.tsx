import { Slot, type Setup } from "../sdk"
import type definition from "./index"

/**
 * The Composer's model control, contributed for both a draft and an existing Session. It renders the host's own
 * control, so the popover or drawer, the unpaid-model dialog, the group label, and focus restoration stay the host's
 * behavior. The control is bound to this Composer's selection, so a control in a side chat cannot act on another
 * Session. The contribution keeps no selection and no styling of its own.
 */
const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.composer.model",
    render(input) {
      return <>{input.composer.modelControl()}</>
    },
  })
}

export default setup
