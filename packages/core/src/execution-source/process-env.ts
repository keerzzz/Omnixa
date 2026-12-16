export * as ExecutionSourceProcessEnv from "./process-env.js"

/**
 * Parent-session identity and IPC markers that must not be inherited by
 * external CLI child processes spawned by Omnixa execution sources.
 */
export const PARENT_SESSION_ENV_KEYS = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CODEX_THREAD_ID",
  "CODEX_SESSION_ID",
  "CODEX_TOOL_CALL_ID",
] as const

export interface BuildExecutionSourceEnvOptions {
  readonly baseEnv?: Readonly<Record<string, string | undefined>>
  readonly overrides?: Readonly<Record<string, string | undefined>>
  readonly remove?: readonly string[]
  readonly platform?: NodeJS.Platform
}

export function buildExecutionSourceEnv(options?: BuildExecutionSourceEnvOptions): Record<string, string> {
  const source = options?.baseEnv ?? process.env
  const caseInsensitive = (options?.platform ?? process.platform) === "win32"
  const normalize = (key: string) => (caseInsensitive ? key.toLowerCase() : key)

  const strip = new Set<string>(PARENT_SESSION_ENV_KEYS.map(normalize))
  for (const key of options?.remove ?? []) strip.add(normalize(key))

  const result: Record<string, string> = {}
  const keys = caseInsensitive ? new Map<string, string>() : undefined

  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    const lookup = normalize(key)
    if (strip.has(lookup)) continue
    if (keys) {
      const existing = keys.get(lookup)
      if (existing !== undefined) delete result[existing]
      keys.set(lookup, key)
    }
    result[key] = value
  }

  for (const [key, value] of Object.entries(options?.overrides ?? {})) {
    const lookup = normalize(key)
    if (keys) {
      const existing = keys.get(lookup)
      if (existing !== undefined) {
        delete result[existing]
        keys.delete(lookup)
      }
      if (value === undefined) continue
      result[key] = value
      keys.set(lookup, key)
      continue
    }
    if (value === undefined) {
      delete result[key]
      continue
    }
    result[key] = value
  }

  return result
}
