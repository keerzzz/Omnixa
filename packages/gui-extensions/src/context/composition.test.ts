import { expect, test } from "bun:test"
import { attemptSeries, categoryGroup, layoutTreemap, sumTokens } from "./composition"

test("treemap preserves areas and traversal order without overlap at narrow and wide sizes", () => {
  const entries = [
    { id: "large", tokens: 60 },
    { id: "first", tokens: 19 },
    { id: "second", tokens: 19 },
    { id: "small", tokens: 2 },
    { id: "zero", tokens: 0 },
    { id: "unknown", tokens: undefined },
  ]

  for (const size of [
    { width: 256, height: 240 },
    { width: 520, height: 340 },
  ]) {
    const tiles = layoutTreemap(entries, size)
    expect(tiles.map((tile) => tile.item.id)).toEqual(["large", "first", "second", "small"])

    for (const [index, tile] of tiles.entries()) {
      expect(tile.x).toBeGreaterThanOrEqual(0)
      expect(tile.y).toBeGreaterThanOrEqual(0)
      expect(tile.x + tile.width).toBeLessThanOrEqual(size.width + 1e-8)
      expect(tile.y + tile.height).toBeLessThanOrEqual(size.height + 1e-8)
      expect(tile.width * tile.height).toBeCloseTo((size.width * size.height * (tile.item.tokens ?? 0)) / 100)

      for (const other of tiles.slice(index + 1)) {
        const overlapX = Math.min(tile.x + tile.width, other.x + other.width) - Math.max(tile.x, other.x)
        const overlapY = Math.min(tile.y + tile.height, other.y + other.height) - Math.max(tile.y, other.y)
        expect(Math.min(overlapX, overlapY)).toBeLessThan(1e-8)
      }
    }
  }

  expect(layoutTreemap(entries.slice(-2), { width: 256, height: 240 })).toEqual([])
  expect(layoutTreemap(entries, { width: 0, height: 240 })).toEqual([])
  expect(layoutTreemap(entries, { width: 256, height: 0 })).toEqual([])
  expect(layoutTreemap(entries.slice(0, 1), { width: 256, height: 240 })[0]).toMatchObject({
    x: 0,
    y: 0,
    width: 256,
    height: 240,
  })
})

test("group totals distinguish reported zero from missing attribution", () => {
  expect(categoryGroup("messages")).toBe("session")
  expect(categoryGroup("subagents")).toBe("session")
  expect(categoryGroup("rules")).toBe("setup")
  expect(categoryGroup("other")).toBe("setup")
  expect(sumTokens([{ tokens: undefined }])).toBeUndefined()
  expect(sumTokens([{ tokens: 0 }, { tokens: undefined }])).toBe(0)
  expect(sumTokens([{ tokens: 40 }, { tokens: 60 }, { tokens: undefined }])).toBe(100)
})

test("recent samples keep chronological positions and distinguish a baseline, additions and cache reuse", () => {
  const recent = [
    { ordinal: 0 },
    { ordinal: 0, inputTokens: 500, reuseRate: 0 },
    { ordinal: 1, reuseRate: 25 },
    { ordinal: 0, inputTokens: 375 },
    { ordinal: 0, inputTokens: 475, reuseRate: 100 },
  ]

  const values = (mode: "added" | "total" | "cache") =>
    attemptSeries(recent, mode).map((point) => [point.sample, point.value, point.baseline])

  expect(values("added")).toEqual([
    [2, 500, true],
    [4, 0, false],
    [5, 100, false],
  ])
  expect(values("total")).toEqual([
    [2, 500, false],
    [4, 375, false],
    [5, 475, false],
  ])
  expect(values("cache")).toEqual([
    [2, 0, false],
    [3, 25, false],
    [5, 100, false],
  ])
  expect(attemptSeries([], "added")).toEqual([])
  expect(attemptSeries([{ inputTokens: 100 }], "cache")).toEqual([])
  expect(attemptSeries([{ inputTokens: 0 }, { inputTokens: 30 }], "added")).toMatchObject([
    { sample: 1, value: 0, baseline: true },
    { sample: 2, value: 30, baseline: false },
  ])
})
