export function extractInvalidID(data?: Record<string, unknown>, rawText?: string) {
  if (data && typeof data.id === "string" && /^[a-zA-Z0-9_-]+$/.test(data.id.trim())) {
    return data.id.trim()
  }
  if (!rawText) return undefined
  const blockMatch = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!blockMatch?.[1]) return undefined
  const idMatch = blockMatch[1].match(
    /^\s*id\s*:\s*(?:"([a-zA-Z0-9_-]+)"|'([a-zA-Z0-9_-]+)'|([a-zA-Z0-9_-]+))\s*(?:#.*)?$/m,
  )
  return idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3]
}
