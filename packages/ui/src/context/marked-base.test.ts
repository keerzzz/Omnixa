import { expect, test } from "bun:test"
import { createMarkdownBase, parseSmallMarkdown } from "./marked-base"

test.each([
  "Plain response.",
  "The grade cost $0.5664, and the original run is preserved.",
  "The issue is fixed: all 13 queries succeeded.",
  "Completion is 100%…",
  "https://example.com",
  "Plain response.   ",
  "Plain response.\t",
  "\nPlain response.\n",
  "\u00a0Plain response.\u00a0",
  "A paragraph\r---",
  "A paragraph  \rwith a hard break.",
  "We can—Code Mode would be useful.\n\nI’ll enable the read-only tools.",
  "A paragraph\nwith a soft break.",
  "A paragraph\r\n\r\nAnother paragraph.",
  "A paragraph\n\n\nAnother paragraph.\n",
  "Quotes: \"yes\" and 'no'.",
  "She said \"yes\" and 'no'.",
  "日本語の文章。",
  "Простой текст.",
  "١. العربية",
  "Hello & goodbye <world>.",
  "A paragraph  \nwith a hard break.",
  "Title\n---",
  "- A list\n- Another item",
  "1. A list\n2. Another item",
  "www.example.com",
  "Bold **text** and `code`.",
  "**Done.** The judge made **13 evidence queries**.",
  "The tool is `candidate_evidence`.\n\nIt can query messages.",
  "***Strong emphasis*** and _emphasis_.",
  "A [link](https://example.com) and ![image](./image.png).",
  "A reference [link][id].\n\n[id]: https://example.com",
  "A paragraph\n# Heading",
  "### Heading",
  "####### Paragraph",
  "***",
  "_ _ _",
  "**",
  "*",
  "+ Item",
  "> Quote",
  "A paragraph\n---",
  "A paragraph\n===",
  "a | b\n--- | ---\nc | d",
  "<div>HTML</div>",
  "A paragraph\n    with indentation.",
  "~~Struck~~ text and www.example.com.",
  "A **bold\nsoft break**.",
  "An escaped \\*asterisk\\*.",
  "    indented code",
  "\n    indented code",
  "   ",
])("preserves the Markdown parser's meaning for %j", (text) => {
  const expected = createMarkdownBase().parse(text, { async: false })

  if (text.includes("indented code")) {
    expect(parseSmallMarkdown(text)).toBeUndefined()

    return
  }

  expect(parseSmallMarkdown(text)).toBe(expected)
})

test("keeps code blocks, math, and large messages on the worker path", () => {
  expect(parseSmallMarkdown("```ts\nconst value = 1\n```")).toBeUndefined()
  expect(parseSmallMarkdown("~~~ts\nconst value = 1\n~~~")).toBeUndefined()
  expect(parseSmallMarkdown("\\(x + y\\)")).toBeUndefined()
  expect(parseSmallMarkdown("$$x + y$$")).toBeUndefined()
  expect(parseSmallMarkdown("a".repeat(1025))).toBeUndefined()
})

test("sanitizes unsafe link schemes and escapes link title attributes", () => {
  const parser = createMarkdownBase()
  const unsafe = parser.parseInline('[click](javascript:alert(1) "a\\" onclick=\\"alert(1)")', { async: false })
  expect(unsafe).toContain('href="#"')
  expect(unsafe).not.toContain("javascript:")
  expect(unsafe).toContain('title="a&quot; onclick=&quot;alert(1)"')
})

test.each([
  "docs/guide.md#usage",
  "src/app.ts#L42",
  "app.tsx:42",
  "app.tsx:42:3-48:5",
  "./src/app.ts",
  "../README.md",
  "/tmp/demo.mp4",
  "file:///tmp/demo.mp4",
  "file:///C:/tmp/demo%20clip.mp4",
  "C:/tmp/demo.mp4",
  "C:%5Ctmp%5Cdemo.mp4",
  "?view=files",
  "#usage",
])("preserves supported local link targets: %s", (href) => {
  const parser = createMarkdownBase()
  expect(parser.parseInline(`[open](${href})`, { async: false })).toContain(`href="${href}"`)
})

test.each(["javascript:alert(1)", "vbscript:msgbox(1)", "data:text/html,test"])(
  "keeps executable link schemes filtered: %s",
  (href) => {
    const rendered = createMarkdownBase().parseInline(`[open](${href})`, { async: false })
    expect(rendered).toContain('href="#"')
    expect(rendered).toContain('data-blocked-link=""')
    expect(rendered).not.toContain('target="_blank"')
  },
)

test.each(["#usage", "?view=files"])("keeps in-page fragment and query links in the current tab: %s", (href) => {
  const rendered = createMarkdownBase().parseInline(`[open](${href})`, { async: false })
  expect(rendered).toContain(`href="${href}"`)
  expect(rendered).not.toContain('target="_blank"')
  expect(rendered).not.toContain("data-blocked-link")
})
