import { Button } from "@omnixa/ui/button"
import { Popover } from "@omnixa/ui/popover"
import { render } from "solid-js/web"

export function mountPopoverFixture() {
  const existing = document.querySelector('[data-testid="popover-fixture"]')
  existing?.remove()

  const host = document.createElement("main")
  host.dataset.testid = "popover-fixture"
  host.style.cssText = "padding:24px;display:flex;gap:16px;align-items:flex-start"
  document.body.appendChild(host)

  render(
    () => (
      <>
        <Popover
          trigger="Default trigger"
          triggerProps={{ "aria-label": "Default popover trigger", tabIndex: 0 }}
          title="Default popover"
        >
          <button type="button">Default action</button>
        </Popover>
        <Popover
          trigger="Button trigger"
          triggerAs={Button}
          triggerProps={{ variant: "neutral", "aria-label": "Button popover trigger" }}
          title="Button popover"
        >
          <button type="button">Button action</button>
        </Popover>
        <button type="button">Outside target</button>
      </>
    ),
    host,
  )
}
