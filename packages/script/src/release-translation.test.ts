import { expect, test } from "bun:test"
import { configure } from "@omnixa/ai/providers/google"
import { translatedNotes } from "../../../script/translate-release-notes"

const notes = "## English\n\n- Open your notebook.\n\n## 中文\n\n- 打开你的笔记本。"

test("release translation consumes one text response without tools and preserves shared credits once", async () => {
  const bodies: unknown[] = []
  using server = Bun.serve({
    port: 0,
    async fetch(request) {
      bodies.push(await request.json())
      const event = { candidates: [{ content: { role: "model", parts: [{ text: notes }] }, finishReason: "STOP" }] }
      return new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "Content-Type": "text/event-stream" } })
    },
  })
  const model = configure({ apiKey: "fixture", baseURL: server.url.href }).model("fixture")
  const credits = "**Thank you to 1 community contributor:**\n- @reader:\n  - Original title"
  expect(
    await translatedNotes(model, `- Open a notebook\n## Community Contributors Input\n${credits}`, "Change summary"),
  ).toBe(`${notes}\n\n${credits}`)
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).not.toHaveProperty("tools")
  expect(JSON.stringify(bodies[0])).toContain("Open a notebook")
  expect(JSON.stringify(bodies[0])).not.toContain("@reader")
})

for (const sample of [
  { finishReason: "STOP", text: notes.replace("打开你的笔记本。", "Open your notebook.") },
  { finishReason: "MAX_TOKENS", text: notes },
]) {
  test(`release translation rejects ${sample.finishReason === "STOP" ? "copied prose" : "truncation"} before writing`, async () => {
    using server = Bun.serve({
      port: 0,
      fetch() {
        const event = {
          candidates: [
            { content: { role: "model", parts: [{ text: sample.text }] }, finishReason: sample.finishReason },
          ],
        }
        return new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "Content-Type": "text/event-stream" } })
      },
    })
    await expect(
      translatedNotes(configure({ apiKey: "fixture", baseURL: server.url.href }).model("fixture"), "Change", "Change"),
    ).rejects.toThrow("invalid bilingual translation")
  })
}
