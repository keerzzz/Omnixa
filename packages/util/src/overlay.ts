export * as Overlay from "./overlay.js"

import { isRecord } from "./record.js"

/** JSON objects merge recursively. Arrays, scalars and explicit null replace the previous value. */
export function mergeOverlay<Value>(
  base: Readonly<Record<string, Value>> | undefined,
  overlay: Readonly<Record<string, Value>> | undefined,
): Record<string, Value> | undefined
export function mergeOverlay(
  base: Readonly<Record<string, unknown>> | undefined,
  overlay: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  if (!base) return overlay && { ...overlay }
  if (!overlay) return { ...base }
  return Object.fromEntries(
    Array.from(new Set([...Object.keys(base), ...Object.keys(overlay)]), (key) => {
      const left = base[key]
      const right = overlay[key]
      if (right === undefined) return [key, left]
      return [key, isRecord(left) && isRecord(right) ? mergeOverlay(left, right) : right]
    }),
  )
}

/** Compare header names case-insensitively, keeping the winning spelling. */
export function mergeHeaders(
  base: Readonly<Record<string, string>> | undefined,
  overlay: Readonly<Record<string, string>> | undefined,
) {
  if (!base) return overlay && { ...overlay }
  if (!overlay) return { ...base }
  const entries = [...Object.entries(base), ...Object.entries(overlay)]
  return Object.fromEntries(new Map(entries.map((entry) => [entry[0].toLowerCase(), entry])).values())
}
