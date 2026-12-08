/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { PromptInterruptStatus } from "../../../src/component/prompt"

test.each([
  { shortcut: "ctrl+x", label: "ctrl+x" },
  { shortcut: "escape", label: "esc" },
])("armed interrupt status renders the configured $shortcut and warning text", async ({ shortcut, label }) => {
  const text = RGBA.fromHex("#ffffff")
  const subdued = RGBA.fromHex("#808080")
  const warning = RGBA.fromHex("#fbbf24")
  const props = { armed: true, text, subdued, warning, shortcut }
  const app = await testRender(() => <PromptInterruptStatus {...props} />, {
    width: 30,
    height: 1,
  })

  try {
    await app.renderOnce()
    const line = app.renderer.currentRenderBuffer.getSpanLines()[0]!

    expect(line.spans.map((span) => span.text).join("")).toContain(`${label} again to interrupt`)
    expect(line.spans.filter((span) => span.text.trim()).every((span) => span.fg.equals(warning))).toBeTrue()
  } finally {
    app.renderer.destroy()
  }
})

test("disabled interrupt binding hides the shortcut hint", async () => {
  const text = RGBA.fromHex("#ffffff")
  const app = await testRender(
    () => <PromptInterruptStatus armed={false} text={text} subdued={text} warning={text} />,
    {
      width: 30,
      height: 1,
    },
  )
  try {
    await app.renderOnce()
    expect(
      app.renderer.currentRenderBuffer
        .getSpanLines()
        .flatMap((line) => line.spans.map((span) => span.text))
        .join("")
        .trim(),
    ).toBe("")
  } finally {
    app.renderer.destroy()
  }
})
