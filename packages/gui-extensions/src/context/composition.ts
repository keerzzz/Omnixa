import type { InputCategoryKey } from "@omnixa/schema/session-attempt"

const categoryGroups = {
  messages: "session",
  subagents: "session",
  system: "setup",
  builtinTools: "setup",
  skills: "setup",
  rules: "setup",
  plugins: "setup",
  mcpTools: "setup",
  other: "setup",
} as const satisfies Record<InputCategoryKey, "session" | "setup">

export type ContextGroup = (typeof categoryGroups)[InputCategoryKey]

export type TimeMode = "added" | "total" | "cache"

export function categoryGroup(key: InputCategoryKey): ContextGroup {
  return categoryGroups[key]
}

export function sumTokens(rows: readonly { readonly tokens: number | undefined }[]): number | undefined {
  if (rows.every((row) => row.tokens === undefined)) return undefined

  return rows.reduce((total, row) => total + (row.tokens ?? 0), 0)
}

export function attemptSeries<T extends { readonly inputTokens?: number; readonly reuseRate?: number }>(
  attempts: readonly T[],
  mode: TimeMode,
) {
  let previousInput: number | undefined

  return attempts.flatMap((attempt, index) => {
    const source = mode === "cache" ? attempt.reuseRate : attempt.inputTokens

    if (source === undefined) return []

    const baseline = mode === "added" && previousInput === undefined
    const value = mode === "added" ? Math.max(0, source - (previousInput ?? 0)) : source

    if (mode === "added") previousInput = source

    return [{ sample: index + 1, attempt, value, baseline }]
  })
}

type ContextTile<T> = {
  readonly item: T
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export function layoutTreemap<T extends { readonly tokens: number | undefined }>(
  entries: readonly T[],
  size: { readonly width: number; readonly height: number },
): ContextTile<T>[] {
  if (size.width <= 0 || size.height <= 0) return []

  const positive = entries
    .flatMap((item) => (item.tokens !== undefined && item.tokens > 0 ? [{ item, tokens: item.tokens }] : []))
    .toSorted((left, right) => right.tokens - left.tokens)

  const total = positive.reduce((sum, entry) => sum + entry.tokens, 0)
  const nodes = positive.map((entry) => ({ item: entry.item, area: (entry.tokens / total) * size.width * size.height }))
  const result: ContextTile<T>[] = []
  let x = 0
  let y = 0
  let width = size.width
  let height = size.height
  let start = 0

  while (start < nodes.length) {
    const shortSide = Math.min(width, height)
    const shortSideSquared = shortSide * shortSide
    let end = start
    let rowArea = 0
    let best = Number.POSITIVE_INFINITY

    // The sorted row's largest and smallest areas bound its rectangle aspect ratios.
    while (end < nodes.length) {
      const nextArea = rowArea + nodes[end].area
      const nextAreaSquared = nextArea * nextArea

      const worst = Math.max(
        (shortSideSquared * nodes[start].area) / nextAreaSquared,
        nextAreaSquared / (shortSideSquared * nodes[end].area),
      )

      if (end > start && worst > best) break
      rowArea = nextArea
      best = worst
      end++
    }

    const column = width >= height
    const thickness = end === nodes.length ? Math.max(width, height) : rowArea / shortSide
    let offset = 0

    for (const entry of nodes.slice(start, end)) {
      const span = (entry.area / rowArea) * shortSide
      result.push({
        item: entry.item,
        x: column ? x : x + offset,
        y: column ? y + offset : y,
        width: column ? thickness : span,
        height: column ? span : thickness,
      })
      offset += span
    }

    if (column) {
      x += thickness
      width -= thickness
    }

    if (!column) {
      y += thickness
      height -= thickness
    }

    start = end
  }

  return result
}
