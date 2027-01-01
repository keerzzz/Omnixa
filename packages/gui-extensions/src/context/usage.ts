import type { SessionAttemptInfo, SessionMessageAssistant, SessionMessageInfo } from "@omnixa/client/promise"
import { TokenUsage } from "@omnixa/schema/token-usage"

export type SessionContextUsageResult = {
  readonly message: SessionMessageAssistant
  readonly attempt: SessionAttemptInfo | undefined
  readonly model: SessionMessageAssistant["model"]
  readonly tokens: SessionMessageAssistant["tokens"]
  readonly billedTotal: number | undefined
  readonly windowScope: "single-iteration" | "multi-iteration" | "unknown"
  readonly windowInput: number | undefined
  readonly windowOutput: number | undefined
  readonly lastEffectiveInput: number | undefined
  /** Proven same-window ending occupancy `T`, never synthesized from unverified receipts or multi-iteration bills. */
  readonly total: number | undefined
  /** Normalized reuse rate `cache.read / (input + cache.read + cache.write) * 100` for comparable receipts. */
  readonly reuseRate: number | undefined
}

/** The latest physical request's context, independent of a Step's accumulated billing receipts. */
export function sessionContextUsage(messages: readonly SessionMessageInfo[]): SessionContextUsageResult | undefined {
  const message = messages.findLast(
    (item): item is SessionMessageAssistant =>
      item.type === "assistant" &&
      item.origin?.kind !== "historical" &&
      (item.attempts !== undefined || item.tokens !== undefined),
  )

  return message && requestUsage(message, message.attempts?.at(-1))
}

/** A display-only reading while the next request is running. Never skip a missing receipt or cross a compaction. */
export function previousContextUsage(
  messages: readonly SessionMessageInfo[],
  current: SessionContextUsageResult | undefined,
): SessionContextUsageResult | undefined {
  const active = current?.attempt

  if (!current || !active || active.terminal) return undefined

  const boundary = (item: SessionMessageInfo) => item.type === "assistant" || item.type === "compaction"
  const latest = messages.findLastIndex(boundary)

  if (messages[latest] !== current.message) return undefined

  const message =
    active.ordinal > 0 ? current.message : messages.findLast((item, index) => index < latest && boundary(item))

  if (message?.type !== "assistant" || message.origin?.kind === "historical") return undefined

  const prior = message.attempts?.at(active.ordinal > 0 ? -2 : -1)

  if (!prior || (active.ordinal > 0 && prior.ordinal + 1 !== active.ordinal)) return undefined
  const connection = (ref: SessionAttemptInfo["connection"]) => (ref?.type === "credential" ? ref.id : ref?.name)

  if (
    prior.model.providerID !== active.model.providerID ||
    prior.model.id !== active.model.id ||
    prior.model.variant !== active.model.variant ||
    prior.apiModelID !== active.apiModelID ||
    prior.sourceRevision !== active.sourceRevision ||
    prior.selectionRevision !== active.selectionRevision ||
    prior.connection?.type !== active.connection?.type ||
    connection(prior.connection) !== connection(active.connection)
  )
    return undefined

  const previous = requestUsage(message, prior)

  return previous.total === undefined ? undefined : previous
}

function requestUsage(
  message: SessionMessageAssistant,
  attempt: SessionAttemptInfo | undefined,
): SessionContextUsageResult {
  // Historical messages have no attempt receipts. A recorded request without usage stays unknown.
  const tokens = message.attempts === undefined ? message.tokens : attempt?.terminal?.usage
  const billedTotal = tokens ? TokenUsage.total(tokens) : undefined
  const window = attempt?.terminal?.window
  const windowScope = window?.scope ?? "unknown"

  const windowInput = (() => {
    if (windowScope === "single-iteration" && window?.inputMeasured === true && tokens)
      return tokens.input + tokens.cache.read + tokens.cache.write

    if (windowScope === "multi-iteration" && window?.finalInputTokens !== undefined) return window.finalInputTokens

    return undefined
  })()

  const windowOutput = (() => {
    if (windowScope === "single-iteration" && window?.outputMeasured === true && tokens)
      return tokens.output + tokens.reasoning

    if (windowScope === "multi-iteration" && window?.finalOutputTokens !== undefined) return window.finalOutputTokens

    return undefined
  })()

  const lastEffectiveInput = windowScope === "multi-iteration" ? window?.finalInputTokens : undefined
  const total = windowInput !== undefined && windowOutput !== undefined ? windowInput + windowOutput : undefined

  const billedInput = tokens ? tokens.input + tokens.cache.read + tokens.cache.write : 0

  const comparableInput =
    tokens !== undefined && billedInput > 0 && (window === undefined || window.inputMeasured === true)

  const reuseRate = comparableInput ? (tokens.cache.read / billedInput) * 100 : undefined

  return {
    message,
    attempt,
    model: attempt?.model ?? message.model,
    tokens,
    billedTotal,
    windowScope,
    windowInput,
    windowOutput,
    lastEffectiveInput,
    total,
    reuseRate,
  }
}

export type SessionWindowMetrics = {
  readonly limit: number | undefined
  readonly ratio: number | undefined
  readonly percent: number | null
  readonly remaining: number | undefined
  /** Unrounded `T / L >= 0.8`, true only when both same-window `T` and model context limit `L` are proven. */
  readonly canCompactAt80: boolean
}

export type BreakdownIdentity = {
  readonly assistantMessageID: string
  readonly attemptID?: string
  readonly ordinal?: number
  readonly model: { readonly providerID: string; readonly id: string }
}

/** True only when a server-computed breakdown belongs to the exact same latest assistant, attempt, and model. */
export function breakdownMatchesCurrent(
  current: SessionContextUsageResult | undefined,
  breakdown: BreakdownIdentity | undefined,
): boolean {
  if (!breakdown || !current) return false

  if (breakdown.assistantMessageID !== current.message.id) return false

  if (breakdown.model.providerID !== current.model.providerID || breakdown.model.id !== current.model.id) return false

  if (current.attempt !== undefined) {
    if (breakdown.attemptID !== undefined && breakdown.attemptID !== current.attempt.attemptID) return false

    if (breakdown.ordinal !== undefined && breakdown.ordinal !== current.attempt.ordinal) return false

    if (breakdown.attemptID === undefined && breakdown.ordinal === undefined) return false
  }

  return true
}

export type ChildDiscoveryData = {
  readonly session: {
    readonly get: (id: string) => { readonly parentID?: string } | undefined
    readonly family: (id: string) => readonly string[]
    readonly meta: {
      readonly get: (
        id: string,
      ) => { readonly sessions?: ReadonlyArray<{ readonly sessionID: string; readonly parentID?: string }> } | undefined
    }
  }
}

export function isDescendantSession(data: ChildDiscoveryData, candidateID: string, ancestorID: string): boolean {
  let cursor = data.session.get(candidateID)?.parentID
  let depth = 0

  while (cursor && depth < 16) {
    if (cursor === ancestorID) return true

    cursor = data.session.get(cursor)?.parentID
    depth += 1
  }

  return false
}

/** Collects known child/descendant session IDs belonging to `sessionID`, excluding roots, parents, and siblings. */
export function collectChildSessionIDs(data: ChildDiscoveryData, sessionID: string): Set<string> {
  const isChildPage = data.session.get(sessionID)?.parentID !== undefined
  const members = new Set<string>()

  for (const attached of data.session.meta.get(sessionID)?.sessions ?? []) {
    if (attached.sessionID === sessionID) continue

    const parentID = attached.parentID ?? data.session.get(attached.sessionID)?.parentID

    if (!parentID) continue

    if (isChildPage && parentID !== sessionID && !isDescendantSession(data, attached.sessionID, sessionID)) continue

    members.add(attached.sessionID)
  }

  for (const memberID of data.session.family(sessionID)) {
    if (memberID === sessionID) continue

    const parentID = data.session.get(memberID)?.parentID

    if (!parentID) continue

    if (parentID !== sessionID && !isDescendantSession(data, memberID, sessionID)) continue

    members.add(memberID)
  }

  return members
}

export function sessionWindowMetrics(
  usage: SessionContextUsageResult | undefined,
  limit: number | undefined,
): SessionWindowMetrics {
  const validLimit = limit !== undefined && limit > 0 ? limit : undefined
  const ratio = usage?.total !== undefined && validLimit !== undefined ? usage.total / validLimit : undefined

  return {
    limit: validLimit,
    ratio,
    percent: ratio !== undefined ? Math.round(ratio * 100) : null,
    remaining:
      usage?.total !== undefined && validLimit !== undefined ? Math.max(0, validLimit - usage.total) : undefined,
    canCompactAt80: ratio !== undefined && ratio >= 0.8,
  }
}

export * as ContextUsage from "./usage"
