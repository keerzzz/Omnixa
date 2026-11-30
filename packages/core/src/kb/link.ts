export * as KBLink from "./link"

/**
 * Mechanical wikilink machinery (PRD §7.4): zero-dependency extraction and
 * dangling detection. No LLM, no MCP, no index — pure string mechanics.
 * Obsidian syntax subset: [[title]], [[title|display]], [[title#heading]].
 */

export interface WikilinkOccurrence {
  readonly title: string
  readonly offset: number
  readonly line: number
  readonly excerpt: string
}

function lineBoundsAt(content: string, offset: number): { line: number; excerpt: string } {
  let line = 1
  let start = 0
  for (let i = 0; i < offset; i++) {
    if (content.charCodeAt(i) === 10) {
      line++
      start = i + 1
    }
  }
  const endIdx = content.indexOf("\n", offset)
  const end = endIdx === -1 ? content.length : endIdx
  return { line, excerpt: content.slice(start, end).trim() }
}

/**
 * Extract all valid [[wikilink]] occurrences in order without deduplication,
 * skipping fenced code blocks, inline code spans, escaped brackets (\[[),
 * and embeds (![[...]]).
 */
export function extractWikilinkOccurrences(content: string): WikilinkOccurrence[] {
  const occurrences: WikilinkOccurrence[] = []
  const len = content.length
  let i = 0
  let fenceChar = ""
  let fenceLen = 0
  let inlineTicks = 0

  while (i < len) {
    const atLineStart = i === 0 || content.charCodeAt(i - 1) === 10

    // Handle fenced code block start/end at line start (``` or ~~~).
    if (inlineTicks === 0 && atLineStart) {
      let j = i
      while (j < len && content[j] === " ") j++
      const ch = content[j]
      if (ch === "`" || ch === "~") {
        let count = 0
        while (j + count < len && content[j + count] === ch) count++
        if (count >= 3) {
          if (fenceLen === 0) {
            fenceChar = ch
            fenceLen = count
            const nl = content.indexOf("\n", j + count)
            i = nl === -1 ? len : nl + 1
            continue
          }
          if (
            ch === fenceChar &&
            count >= fenceLen &&
            content
              .slice(j + count)
              .split("\n")[0]
              ?.trim() === ""
          ) {
            fenceChar = ""
            fenceLen = 0
            const nl = content.indexOf("\n", j + count)
            i = nl === -1 ? len : nl + 1
            continue
          }
        }
      }
    }

    if (fenceLen > 0) {
      i++
      continue
    }

    // Handle inline code spans (`...`).
    if (content[i] === "`") {
      let count = 0
      while (i + count < len && content[i + count] === "`") count++
      if (inlineTicks === 0) inlineTicks = count
      else if (inlineTicks === count) inlineTicks = 0
      i += count
      continue
    }

    if (inlineTicks > 0) {
      i++
      continue
    }

    // Check for [[wikilink]] not preceded by ! (embed) or odd number of \ (escaped).
    if (content[i] === "[" && content[i + 1] === "[") {
      const isEmbed = i > 0 && content[i - 1] === "!"
      let backslashes = 0
      let k = i - 1
      while (k >= 0 && content[k] === "\\") {
        backslashes++
        k--
      }
      const isEscaped = backslashes % 2 === 1
      const close = content.indexOf("]]", i + 2)
      if (!isEmbed && !isEscaped && close !== -1) {
        const inner = content.slice(i + 2, close)
        if (!inner.includes("[[") && !inner.includes("\n")) {
          const raw = inner.trim()
          const title = raw.split("|")[0]?.split("#")[0]?.trim()
          if (title) {
            const { line, excerpt } = lineBoundsAt(content, i)
            occurrences.push({ title, offset: i, line, excerpt })
          }
          i = close + 2
          continue
        }
      }
    }

    i++
  }

  return occurrences
}

/**
 * Extract unique target titles from Markdown content, preserving first
 * occurrence order. Display aliases (`[[title|display]]`) and heading
 * fragments (`[[title#section]]`) are stripped — both link to the same note.
 */
export function extractWikilinks(content: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const occ of extractWikilinkOccurrences(content)) {
    if (seen.has(occ.title)) continue
    seen.add(occ.title)
    result.push(occ.title)
  }
  return result
}

/**
 * Mechanical dangling check: which extracted titles have no matching note
 * (by exact title or any alias). Zero dependencies — a plain Set lookup.
 */
export function detectDangling(links: readonly string[], knownTitles: ReadonlySet<string>): string[] {
  return links.filter((title) => !knownTitles.has(title))
}

/**
 * Resolve a [[title]] to a note id: exact title match first, then aliases.
 * Returns undefined when the title is dangling. Ambiguity (same title in
 * multiple scopes) is out of scope for M2 — resolution is by exact title
 * across the current scope's index.
 */
export function resolveTitle<Id extends string>(
  title: string,
  notesByTitle: ReadonlyMap<string, Id>,
  aliasesByNote: ReadonlyMap<Id, readonly string[]> = new Map(),
): Id | undefined {
  const direct = notesByTitle.get(title)
  if (direct !== undefined) return direct
  for (const [noteID, aliases] of aliasesByNote) {
    if (aliases.includes(title)) return noteID
  }
  return undefined
}
