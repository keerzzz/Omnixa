import { isPlainMarkdown, isSmallMarkdown } from "@omnixa/ui/context/marked-base"
import { Marked, type Token, type Tokens } from "marked"
import remend from "remend"
import type { Block, Projection } from "./markdown-stream"

export function completedProjection(text: string): Projection {
  return { text, blocks: [{ raw: text, src: text, mode: "full" }] }
}

export function canReusePendingBlock(current: Pick<Block, "mode" | "raw"> | undefined, next: Block) {
  if (!current || current.mode !== next.mode) return false

  if (next.mode === "code" || next.mode === "live") return next.raw.startsWith(current.raw)

  return current.raw === next.raw
}

let smallLexer: Marked | undefined

export function initialStreamProjection(text: string): Projection | undefined {
  // Allow a group of short plain paragraphs, but bound the input before tokenizing it on the main thread.
  if (text.length > 4096) return undefined

  if (!isSmallMarkdown(text) && (text.includes("$") || !isPlainMarkdown(text))) return undefined

  // The small parser excludes math. Keep block boundaries and the healed tail identical to the worker.
  try {
    const blocks = streamBlocks(text, (smallLexer ??= new Marked()))

    // Every block needs its own sanitization and DOM update, even if it contains only one character.
    if (blocks.length > 64 || blocks.some((block) => !isSmallMarkdown(block.src))) return undefined

    return { text, blocks }
  } catch {
    // The worker owns parser failures and fallback rendering.
    return undefined
  }
}

function refs(text: string) {
  if (!text.includes("]:")) return false

  return /^[ \t]{0,3}\[[^\]]+\]:[ \t]*(?:\S+|\r?\n[ \t]+\S+)/m.test(text)
}

// Only Marked's built-in tokenizer produces code. The math extensions use distinct token types.
function isCode(token: Token): token is Tokens.Code {
  return token.type === "code"
}

function language(value: string | undefined) {
  return value?.trim().split(/\s+/, 1)[0] || undefined
}

function omnixa(raw: string) {
  const newline = raw.indexOf("\n")

  return newline < 0 ? "" : raw.slice(newline + 1)
}

function open(raw: string) {
  const match = raw.match(/^[ \t]{0,3}(`{3,}|~{3,})/)

  if (!match) return false
  const mark = match[1]

  if (!mark) return false
  const char = mark[0]
  const size = mark.length
  const last = raw.trimEnd().split("\n").at(-1)?.trim() ?? ""

  return !new RegExp(`^[\\t ]{0,3}${char}{${size},}[\\t ]*$`).test(last)
}

function heal(text: string) {
  return remend(text, { linkMode: "text-only" })
}

export function streamBlocks(text: string, lexer: Marked): Block[] {
  if (refs(text)) return [{ raw: text, src: heal(text), mode: "live" }] satisfies Block[]
  const tokens = lexer.lexer(text)
  const tail = tokens.findLastIndex((token) => token.type !== "space")

  if (tail < 0) return [{ raw: text, src: heal(text), mode: "live" }] satisfies Block[]
  const last = tokens[tail]

  if (!last) return [{ raw: text, src: heal(text), mode: "live" }] satisfies Block[]

  const result: Block[] = []

  for (let index = 0; index < tail; index++) {
    const token = tokens[index]

    if (!token || token.type === "space") continue
    let raw = token.raw

    while (tokens[index + 1]?.type === "space" && index + 1 < tail) raw += tokens[++index].raw

    if (isCode(token)) {
      result.push({ raw, src: token.text, mode: "code", language: language(token.lang), complete: true })
      continue
    }

    result.push({ raw, src: raw, mode: "full" })
  }

  const raw = tokens
    .slice(tail)
    .map((token) => token.raw)
    .join("")

  if (!isCode(last)) return [...result, { raw, src: heal(raw), mode: "live" }]

  if (!open(last.raw))
    return [...result, { raw, src: last.text, mode: "code", language: language(last.lang), complete: true }]

  return [...result, { raw, src: omnixa(last.raw), mode: "code", language: language(last.lang) }]
}
