import { Menu } from "@omnixa/ui/menu"
import { Slot, type Setup } from "../sdk"
import type definition from "./index"

/**
 * The attachment item of the Composer's add menu, contributed for both a draft and an existing Session. It adds no
 * upload path: it asks the host Composer to run its own picker, so the draft, the selected model, and any file
 * already attached stay exactly as they were. The commands, context, and shell items stay in the menu; this
 * contribution replaces only the attachment item.
 */
const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Slot, {
    at: "session.composer.attach",
    render(input) {
      return (
        <Menu.Item
          data-contribution="composer-attachments"
          shortcut={input.composer.attachShortcut}
          disabled={!input.active}
          onSelect={() => {
            if (!input.active) return
            input.composer.attach()
          }}
        >
          {ctx.t("attach")}
        </Menu.Item>
      )
    },
  })
}

export default setup
