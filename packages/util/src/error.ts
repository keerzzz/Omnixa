/** Displays an API error's message, an Error message, or the caller's localized fallback. */
export function errorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "data" in error) {
    const data = error.data

    if (data && typeof data === "object" && "message" in data && typeof data.message === "string" && data.message)
      return data.message
  }

  if (error instanceof Error) return error.message

  return fallback
}

export function defectDetail(cause: unknown): string | undefined {
  if (cause === undefined || cause === null) return undefined
  if (cause instanceof Error) return cause.message
  if (typeof cause === "string") return cause
  if (typeof cause === "object" && "message" in cause && typeof cause.message === "string" && cause.message)
    return cause.message
  try {
    return JSON.stringify(cause)
  } catch {
    return String(cause)
  }
}
