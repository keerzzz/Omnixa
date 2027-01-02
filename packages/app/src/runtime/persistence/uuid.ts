import { Predicate } from "effect"

const fallback = () => Math.random().toString(16).slice(2)

export function uuid() {
  if (Predicate.isBoolean(globalThis.isSecureContext) && !globalThis.isSecureContext) return fallback()

  try {
    return globalThis.crypto?.randomUUID?.() ?? fallback()
  } catch {
    return fallback()
  }
}
