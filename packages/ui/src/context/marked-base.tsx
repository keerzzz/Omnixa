import { Marked } from "marked"

function escapeHtmlAttribute(value: string) {
  return value.replace(/[&"<>]/g, (char) => {
    if (char === "&") return "&amp;"

    if (char === '"') return "&quot;"

    if (char === "<") return "&lt;"

    return "&gt;"
  })
}

function safeLinkHref(href: string): string | undefined {
  const trimmed = href.trim()

  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return undefined

  // File citations reach the host after Markdown rendering; keep their original target.
  if (
    !/^[a-z][a-z\d+.-]*:/i.test(trimmed) ||
    /^[a-z]:(?:[/\\]|%5c)/i.test(trimmed) ||
    /^[^:/]+\.[^:/]+:\d+(?::\d+)?(?:-\d+(?::\d+)?)?:?$/.test(trimmed.split(/[?#]/, 1)[0] ?? "")
  )
    return escapeHtmlAttribute(trimmed)

  if (!URL.canParse(trimmed)) return undefined
  const protocol = new URL(trimmed).protocol.toLowerCase()

  if (protocol === "http:" || protocol === "https:" || protocol === "mailto:" || protocol === "file:")
    return escapeHtmlAttribute(trimmed)

  return undefined
}

export function createMarkdownBase() {
  return new Marked({
    renderer: {
      link({ href, title, text }) {
        const safeHref = safeLinkHref(href)
        const titleAttr = title ? ` title="${escapeHtmlAttribute(title)}"` : ""

        if (safeHref === undefined) return `<a href="#"${titleAttr} data-blocked-link="">${text}</a>`

        if (safeHref.startsWith("#") || safeHref.startsWith("?")) return `<a href="${safeHref}"${titleAttr}>${text}</a>`

        return `<a href="${safeHref}"${titleAttr} class="external-link" target="_blank" rel="noopener noreferrer">${text}</a>`
      },
    },
  })
}

let smallParser: Marked | undefined

export function isSmallMarkdown(text: string) {
  // Any possible KaTeX delimiter stays on the worker, including escaped ones.
  // Dollar math needs a pair, so a lone price such as `$5` can stay on this path.
  return text.length <= 1024 && !text.includes("\\(") && text.indexOf("$") === text.lastIndexOf("$")
}

export function isPlainMarkdown(text: string) {
  // Ordinary prose does not need the block/inline lexer's cold regular expressions.
  // Keep every possible Markdown construct, autolink, and hard break on that lexer.
  return (
    /^[\p{L}\p{N} \t\r\n,.;:!?'"’“”()\-–—…$%]+$/u.test(text) &&
    !/(?:^|[\r\n])(?:[ \t]|\d|[-])| {2}(?:\r\n?|\n)|www\./.test(text)
  )
}

export function parseSmallMarkdown(text: string) {
  if (!isSmallMarkdown(text)) return

  if (isPlainMarkdown(text)) {
    return text
      .replace(/\r\n?/g, "\n")
      .replace(/^\n+|\n+$/g, "")
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((paragraph) => `<p>${paragraph.replace(/["']/g, (value) => (value === '"' ? "&quot;" : "&#39;"))}</p>\n`)
      .join("")
  }

  const parser = (smallParser ??= createMarkdownBase())
  const paragraphs = text.replace(/\r\n?/g, "\n")

  // Inline formatting in ordinary paragraphs does not need the block lexer.
  // Any possible block opener, HTML, table, or reference definition stays on it.
  if (
    !/[<|]/.test(paragraphs) &&
    !/^(?:[- \t>\d[=]|#{1,6}(?:[ \t]|$)|[`~]{3}|[+*](?:[ \t]|$)|(?:[*_][ \t]*){3,}$)/m.test(paragraphs)
  ) {
    return paragraphs
      .replace(/^\n+|\n+$/g, "")
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((paragraph) => `<p>${parser.parseInline(paragraph, { async: false })}</p>\n`)
      .join("")
  }

  const tokens = parser.lexer(text)
  let code = false
  // Marked collects the callback results. This visitor is synchronous, including for nested lists and quotes.
  void parser.walkTokens(tokens, (token): void => {
    if (token.type === "code") code = true
  })

  if (code) return

  return parser.parser(tokens)
}
