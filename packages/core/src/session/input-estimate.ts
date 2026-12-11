export * as SessionInputEstimate from "./input-estimate.js"

import type { ContentPart, LLMRequest, Message, SystemPart, ToolEntry } from "@omnixa/ai"
import { SessionAttempt } from "@omnixa/schema/session-attempt"
import { SessionDiagnostics } from "@omnixa/schema/session-diagnostics"
import type { TokenUsage } from "@omnixa/schema/token-usage"
import type { Instructions } from "../instructions/index.js"
import type { Tool } from "../tool.js"
import { Token } from "../util/token.js"
import type { SessionMessage } from "./message.js"

const IMAGE_TOKEN_ESTIMATE = 1_500
const PDF_TOKEN_ESTIMATE = 3_000
const MAX_ITEMS_PER_CATEGORY = 12

export const CATEGORY_ORDER: readonly SessionAttempt.InputCategoryKey[] = [
  "messages",
  "system",
  "builtinTools",
  "skills",
  "rules",
  "subagents",
  "plugins",
  "mcpTools",
  "other",
]

type Bucket = {
  estimatedTokens: number
  itemCount: number
  items: Array<{ readonly label: string; readonly kind?: string; readonly estimatedTokens: number }>
}

const createBuckets = (): Record<SessionAttempt.InputCategoryKey, Bucket> => ({
  messages: { estimatedTokens: 0, itemCount: 0, items: [] },
  system: { estimatedTokens: 0, itemCount: 0, items: [] },
  builtinTools: { estimatedTokens: 0, itemCount: 0, items: [] },
  skills: { estimatedTokens: 0, itemCount: 0, items: [] },
  rules: { estimatedTokens: 0, itemCount: 0, items: [] },
  subagents: { estimatedTokens: 0, itemCount: 0, items: [] },
  plugins: { estimatedTokens: 0, itemCount: 0, items: [] },
  mcpTools: { estimatedTokens: 0, itemCount: 0, items: [] },
  other: { estimatedTokens: 0, itemCount: 0, items: [] },
})

const addItem = (
  buckets: Record<SessionAttempt.InputCategoryKey, Bucket>,
  category: SessionAttempt.InputCategoryKey,
  label: string,
  estimatedTokens: number,
  kind?: string,
) => {
  const safeTokens = Math.max(0, Math.round(estimatedTokens))
  const bucket = buckets[category]
  bucket.estimatedTokens += safeTokens
  bucket.itemCount += 1
  const existing = bucket.items.find((item) => item.label === label && item.kind === kind)
  if (existing) {
    bucket.items[bucket.items.indexOf(existing)] = {
      ...existing,
      estimatedTokens: existing.estimatedTokens + safeTokens,
    }
    return
  }
  bucket.items.push({ label, ...(kind === undefined ? {} : { kind }), estimatedTokens: safeTokens })
}

export const estimateToolEntry = (tool: ToolEntry): number => {
  if (tool.type === "tool") return Token.estimate(tool.name + tool.description + JSON.stringify(tool.inputSchema))
  return (
    Token.estimate(tool.name + (tool.description ?? "")) +
    tool.tools.reduce((sum, entry) => sum + estimateToolEntry(entry), 0)
  )
}

const estimateMedia = (mime: string) => {
  const type = mime.toLowerCase()
  if (type.startsWith("image/")) return IMAGE_TOKEN_ESTIMATE
  if (type === "application/pdf") return PDF_TOKEN_ESTIMATE
  return 0
}

export const estimateContentPart = (
  part: ContentPart,
  request?: LLMRequest,
): { readonly tokens: number; readonly hasOpaque: boolean; readonly hasMedia: boolean } => {
  if (part.type === "compaction") return { tokens: Token.estimate(part.text ?? ""), hasOpaque: true, hasMedia: false }
  if (part.type === "effort") return { tokens: 0, hasOpaque: false, hasMedia: false }
  if (part.type === "text") return { tokens: Token.estimate(part.text), hasOpaque: false, hasMedia: false }
  if (part.type === "reasoning") {
    if (request) {
      const routeID = request.model.route.id
      const providerMetadataKey = request.model.route.providerMetadataKey ?? String(request.model.provider)
      const meta = part.providerMetadata?.[providerMetadataKey]
      const hasMatchingMeta = typeof meta === "object" && meta !== null && !Array.isArray(meta)
      if (routeID.includes("responses")) {
        if (!hasMatchingMeta) return { tokens: 0, hasOpaque: false, hasMedia: false }
        const encrypted =
          typeof meta["reasoningEncryptedContent"] === "string" && meta["reasoningEncryptedContent"].length > 0
        if (part.text.length === 0 && !encrypted) return { tokens: 0, hasOpaque: false, hasMedia: false }
        return { tokens: Token.estimate(part.text), hasOpaque: encrypted, hasMedia: false }
      }
      if (routeID.includes("messages")) {
        const signature =
          part.encrypted ?? (hasMatchingMeta && typeof meta["signature"] === "string" ? meta["signature"] : undefined)
        const redacted = hasMatchingMeta && typeof meta["redactedData"] === "string" ? meta["redactedData"] : undefined
        if (signature === undefined && redacted !== undefined) return { tokens: 0, hasOpaque: true, hasMedia: false }
        if (typeof signature !== "string" || signature.trim().length === 0) {
          // Anthropic Messages only drops empty unsigned reasoning; non-empty unsigned reasoning is sent as thinking or plain text.
          if (part.text.trim().length === 0) return { tokens: 0, hasOpaque: false, hasMedia: false }
          return { tokens: Token.estimate(part.text), hasOpaque: false, hasMedia: false }
        }
      }
    }
    return { tokens: Token.estimate(part.text), hasOpaque: false, hasMedia: false }
  }
  if (part.type === "media") return { tokens: estimateMedia(part.media.mediaType), hasOpaque: false, hasMedia: true }
  if (part.type === "tool-call")
    return { tokens: Token.estimate(part.name + (JSON.stringify(part.input) ?? "")), hasOpaque: false, hasMedia: false }
  if (part.result.type === "content") {
    let tokens = 0
    let hasMedia = false
    for (const content of part.result.value) {
      if (content.type === "text") tokens += Token.estimate(content.text)
      else {
        hasMedia = true
        tokens += estimateMedia(content.mime)
      }
    }
    return { tokens, hasOpaque: false, hasMedia }
  }
  const value = part.result.value
  return {
    tokens: Token.estimate(typeof value === "string" ? value : (JSON.stringify(value) ?? "")),
    hasOpaque: false,
    hasMedia: false,
  }
}

const instructionCategory = (
  key: Instructions.Key,
): { readonly category: SessionAttempt.InputCategoryKey; readonly label: string; readonly kind: string } => {
  if (key === "core/instructions") return { category: "rules", label: "project-instructions", kind: "rule" }
  if (key.startsWith("api/")) return { category: "rules", label: key.slice(4) || "api-instruction", kind: "rule" }
  if (key === "core/work-contract") return { category: "rules", label: "work-contract", kind: "rule" }
  if (key === "core/assistant-contract") return { category: "rules", label: "assistant-contract", kind: "rule" }
  if (key === "core/composition") return { category: "rules", label: "composition", kind: "rule" }
  if (key === "core/personal-memory") return { category: "rules", label: "personal-memory", kind: "rule" }
  if (key === "core/skill-guidance") return { category: "skills", label: "skill-guidance", kind: "guidance" }
  if (key === "core/mcp-guidance") return { category: "mcpTools", label: "mcp-guidance", kind: "guidance" }
  if (key === "core/codemode") return { category: "builtinTools", label: "codemode-guidance", kind: "codemode" }
  return { category: "system", label: key.replace(/^core\//, ""), kind: "system" }
}

const SUBAGENT_TOOL_NAMES = new Set(["task", "subagent"])

export function contentFingerprint(content: ReadonlyArray<ContentPart>): string {
  return JSON.stringify(
    content.map((part) => {
      if (part.type === "text") return ["text", part.text]
      if (part.type === "reasoning")
        return ["reasoning", part.text, part.encrypted ?? "", part.providerMetadata ?? null]
      return part
    }),
  )
}

export interface EstimateContext {
  readonly request: LLMRequest
  readonly agentSystemText?: string
  readonly initialText?: string
  readonly initialParts?: ReadonlyArray<{ readonly key: Instructions.Key; readonly text: string }>
  readonly skillOverrideText?: string
  readonly tools?: Tool.Snapshot
  readonly mcpToolNames?: ReadonlySet<string>
  readonly toolOriginNames?: ReadonlyMap<string, string>
  readonly hasOpaqueBodyOverride?: boolean
  readonly sessionMessages?: ReadonlyArray<SessionMessage.Info>
  readonly baseSystem: ReadonlyArray<SystemPart>
  readonly baseMessages: ReadonlyArray<Message>
  readonly hookMutatedIndices?: ReadonlySet<number>
  readonly correctionMessageID?: string
}

/**
 * Estimates mutually exclusive nine-category token weights on the actual prepared primary request.
 * Each system part, visible tool definition, and message part is counted exactly once.
 */
export function estimate(input: EstimateContext): SessionAttempt.InputEstimate {
  const buckets = createBuckets()
  let hasOpaqueWindow = input.hasOpaqueBodyOverride === true
  let hasMedia = false
  let hookModified = input.hasOpaqueBodyOverride === true

  // 1. System parts
  const matchedBaseSystem = new Set<number>()
  for (const part of input.request.system) {
    if (input.skillOverrideText !== undefined && part.text === input.skillOverrideText) {
      addItem(buckets, "skills", "skill-loader-override", Token.estimate(part.text), "guidance")
      continue
    }
    if (input.agentSystemText && part.text === input.agentSystemText) {
      addItem(buckets, "system", "agent-system", Token.estimate(part.text), "system")
      continue
    }
    if (input.initialText && part.text === input.initialText && input.initialParts && input.initialParts.length > 0) {
      for (const item of input.initialParts) {
        const mapped = instructionCategory(item.key)
        addItem(buckets, mapped.category, mapped.label, Token.estimate(item.text), mapped.kind)
      }
      continue
    }
    const baseIndex = input.baseSystem.findIndex((base, idx) => !matchedBaseSystem.has(idx) && base.text === part.text)
    if (baseIndex >= 0) {
      matchedBaseSystem.add(baseIndex)
      addItem(buckets, "system", "system-prompt", Token.estimate(part.text), "system")
      continue
    }
    hookModified = true
    addItem(buckets, "other", "hook-system", Token.estimate(part.text), "hook")
  }

  // 2. Visible tool definitions (final definitions actually sent to the provider; Code Mode only counts exposed carrier).
  const catalogByName = new Map((input.tools?.catalog ?? []).map((entry) => [entry.name, entry] as const))
  for (const tool of input.request.tools) {
    const tokens = estimateToolEntry(tool)
    if (tool.type !== "tool") {
      addItem(buckets, "builtinTools", tool.name, tokens, "namespace")
      continue
    }
    const originName = input.toolOriginNames?.get(tool.name) ?? tool.name
    const isMcp = (input.mcpToolNames?.has(originName) ?? false) || (input.mcpToolNames?.has(tool.name) ?? false)
    if (isMcp) {
      addItem(buckets, "mcpTools", tool.name, tokens, "mcp")
      continue
    }
    const entry = catalogByName.get(originName) ?? catalogByName.get(tool.name)
    if (entry?.producer && !entry.producer.id.startsWith("omnixa.")) {
      addItem(buckets, "plugins", tool.name, tokens, "plugin")
      continue
    }
    const kind = originName === "execute" && input.tools?.codeModeCatalog ? "codemode" : "direct"
    addItem(buckets, "builtinTools", tool.name, tokens, kind)
  }

  // 3. Messages in the actual prepared request
  const sessionByID = new Map((input.sessionMessages ?? []).map((msg) => [msg.id as string, msg] as const))
  const baseMessageByID = new Map(
    input.baseMessages.filter((msg) => msg.id !== undefined).map((msg) => [msg.id!, msg] as const),
  )
  const baseMessagesByRef = new Set(input.baseMessages)

  const sameContent = (left: ReadonlyArray<ContentPart>, right: ReadonlyArray<ContentPart>) => {
    if (left === right) return true
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
      const a = left[i]
      const b = right[i]
      if (a === b) continue
      if (!a || !b || a.type !== b.type) return false
      if (a.type === "text" && b.type === "text") {
        if (a.text !== b.text) return false
        continue
      }
      if (a.type === "reasoning" && b.type === "reasoning") {
        if (a.text !== b.text) return false
        continue
      }
      if (JSON.stringify(a) !== JSON.stringify(b)) return false
    }
    return true
  }

  for (let messageIndex = 0; messageIndex < input.request.messages.length; messageIndex++) {
    const message = input.request.messages[messageIndex]
    if (!message) continue
    const isCorrection = input.correctionMessageID !== undefined && message.id === input.correctionMessageID
    const sourceMessage = message.id !== undefined ? sessionByID.get(message.id) : undefined
    const baseMessage = message.id !== undefined ? baseMessageByID.get(message.id) : undefined
    const mutatedByHookIndex = !isCorrection && (input.hookMutatedIndices?.has(messageIndex) ?? false)
    const mutatedInPlace =
      mutatedByHookIndex ||
      (!isCorrection && baseMessage !== undefined && !sameContent(baseMessage.content, message.content))
    const isKnownBase =
      !mutatedInPlace &&
      (isCorrection || sourceMessage !== undefined || baseMessagesByRef.has(message) || baseMessage !== undefined)

    if (!isKnownBase) {
      hookModified = true
      let tokens = 0
      for (const part of message.content) {
        const res = estimateContentPart(part, input.request)
        tokens += res.tokens
        if (res.hasOpaque) hasOpaqueWindow = true
        if (res.hasMedia) hasMedia = true
      }
      addItem(buckets, "other", `hook-${message.role}`, tokens, "hook")
      continue
    }

    if (isCorrection) {
      let tokens = 0
      for (const part of message.content) {
        const res = estimateContentPart(part, input.request)
        tokens += res.tokens
        if (res.hasOpaque) hasOpaqueWindow = true
        if (res.hasMedia) hasMedia = true
      }
      addItem(buckets, "other", "correction-snapshot", tokens, "snapshot")
      continue
    }

    if (sourceMessage?.type === "skill") {
      let tokens = 0
      for (const part of message.content) {
        const res = estimateContentPart(part, input.request)
        tokens += res.tokens
        if (res.hasOpaque) hasOpaqueWindow = true
        if (res.hasMedia) hasMedia = true
      }
      addItem(buckets, "skills", sourceMessage.name, tokens, "loaded")
      continue
    }

    if (message.role === "system" || sourceMessage?.type === "system") {
      let tokens = 0
      for (const part of message.content) {
        const res = estimateContentPart(part, input.request)
        tokens += res.tokens
        if (res.hasOpaque) hasOpaqueWindow = true
        if (res.hasMedia) hasMedia = true
      }
      addItem(buckets, "system", "instruction-update", tokens, "system")
      continue
    }

    const remainingUserSkills =
      sourceMessage?.type === "user"
        ? (sourceMessage.skills ?? []).filter(
            (skill): skill is typeof skill & { readonly text: string } => skill.text !== undefined,
          )
        : []

    for (const part of message.content) {
      const res = estimateContentPart(part, input.request)
      if (res.hasOpaque) hasOpaqueWindow = true
      if (res.hasMedia) hasMedia = true
      if (part.type === "reasoning" && res.tokens === 0 && !res.hasOpaque) continue

      if (part.type === "text" && remainingUserSkills.length > 0) {
        const skillIdx = remainingUserSkills.findIndex((skill) => skill.text === part.text)
        if (skillIdx >= 0) {
          const [matchedSkill] = remainingUserSkills.splice(skillIdx, 1)
          if (matchedSkill) {
            addItem(buckets, "skills", matchedSkill.name, res.tokens, "loaded")
            continue
          }
        }
      }

      if (part.type === "tool-call") {
        if (part.name === "skill") {
          addItem(buckets, "skills", "skill-call", res.tokens, "loaded")
        } else if (SUBAGENT_TOOL_NAMES.has(part.name)) {
          addItem(buckets, "subagents", part.name, res.tokens, "subtask")
        } else {
          addItem(buckets, "messages", `tool:${part.name}`, res.tokens, "tool-call")
        }
        continue
      }

      if (part.type === "tool-result") {
        if (part.name === "skill") {
          addItem(buckets, "skills", "loaded-skill", res.tokens, "loaded")
        } else if (SUBAGENT_TOOL_NAMES.has(part.name)) {
          addItem(buckets, "subagents", `${part.name}-summary`, res.tokens, "subtask")
        } else {
          addItem(buckets, "messages", `result:${part.name}`, res.tokens, "tool-result")
        }
        continue
      }

      if (part.type === "compaction") {
        addItem(buckets, "messages", "compaction-checkpoint", res.tokens, "compaction")
        continue
      }

      if (part.type === "media") {
        addItem(buckets, "messages", part.media.mediaType, res.tokens, "media")
        continue
      }

      const label =
        message.role === "user"
          ? sourceMessage?.type === "synthetic"
            ? "synthetic-message"
            : "user-messages"
          : part.type === "reasoning"
            ? "assistant-reasoning"
            : "assistant-messages"
      addItem(buckets, "messages", label, res.tokens, message.role)
    }
  }

  return new SessionAttempt.InputEstimate({
    categories: CATEGORY_ORDER.map((category) => {
      const bucket = buckets[category]
      const sorted = bucket.items.toSorted((a, b) => b.estimatedTokens - a.estimatedTokens)
      const truncated = sorted.length > MAX_ITEMS_PER_CATEGORY
      const bounded = sorted.slice(0, MAX_ITEMS_PER_CATEGORY).map((item) => new SessionAttempt.InputCategoryItem(item))
      return new SessionAttempt.InputCategoryEstimate({
        category,
        estimatedTokens: bucket.estimatedTokens,
        itemCount: bucket.itemCount,
        ...(bounded.length > 0 ? { items: bounded } : {}),
        ...(truncated ? { truncated: true } : {}),
      })
    }),
    ...(hasOpaqueWindow ? { hasOpaqueWindow: true } : {}),
    ...(hasMedia ? { hasMedia: true } : {}),
    ...(hookModified ? { hookModified: true } : {}),
  })
}

/** Largest-remainder integer allocation conserving exact total across fixed category order. */
export function allocateLargestRemainder(weights: readonly number[], total: number): number[] {
  const safeTotal = Math.max(0, Math.round(total))
  const weightSum = weights.reduce((sum, value) => sum + Math.max(0, value), 0)
  if (safeTotal === 0 || weightSum <= 0) return weights.map(() => 0)

  const exact = weights.map((value) => (safeTotal * Math.max(0, value)) / weightSum)
  const floors = exact.map((value) => Math.floor(value))
  let remainder = safeTotal - floors.reduce((sum, value) => sum + value, 0)
  const order = exact
    .map((value, index) => ({ index, frac: value - (floors[index] ?? 0) }))
    .toSorted((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.index - b.index))

  for (let i = 0; i < remainder && i < order.length; i++) {
    const slot = order[i]
    if (slot) floors[slot.index] = (floors[slot.index] ?? 0) + 1
  }
  return floors
}

export function resolveWindowSummary(
  usage: TokenUsage.Info | undefined,
  window: SessionAttempt.WindowMeasurement | undefined,
): SessionDiagnostics.WindowSummary {
  const scope = window?.scope ?? "unknown"
  const inputMeasured = window?.inputMeasured === true
  const outputMeasured = window?.outputMeasured === true

  if (scope === "single-iteration") {
    const inputTokens =
      inputMeasured && usage !== undefined ? usage.input + usage.cache.read + usage.cache.write : undefined
    const outputTokens = outputMeasured && usage !== undefined ? usage.output + usage.reasoning : undefined
    const totalTokens = inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined
    return new SessionDiagnostics.WindowSummary({
      scope,
      inputMeasured,
      outputMeasured,
      ...(inputTokens === undefined ? {} : { inputTokens }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
      ...(totalTokens === undefined ? {} : { totalTokens }),
    })
  }

  if (scope === "multi-iteration") {
    const finalInput = window?.finalInputTokens
    const finalOutput = window?.finalOutputTokens
    const totalTokens = finalInput !== undefined && finalOutput !== undefined ? finalInput + finalOutput : undefined
    return new SessionDiagnostics.WindowSummary({
      scope,
      inputMeasured: finalInput !== undefined,
      outputMeasured: finalOutput !== undefined,
      ...(finalInput === undefined ? {} : { inputTokens: finalInput, lastEffectiveInputTokens: finalInput }),
      ...(finalOutput === undefined ? {} : { outputTokens: finalOutput }),
      ...(totalTokens === undefined ? {} : { totalTokens }),
    })
  }

  return new SessionDiagnostics.WindowSummary({
    scope: "unknown",
    inputMeasured,
    outputMeasured,
  })
}

export function buildBilledSummary(
  usage: TokenUsage.Info | undefined,
  window: SessionAttempt.WindowMeasurement | undefined,
): SessionDiagnostics.BilledSummary | undefined {
  if (usage === undefined) return undefined
  const totalInput = usage.input + usage.cache.read + usage.cache.write
  const total = totalInput + usage.output + usage.reasoning
  const comparableInput = window === undefined ? totalInput > 0 : window.inputMeasured === true && totalInput > 0
  return new SessionDiagnostics.BilledSummary({
    input: usage.input,
    output: usage.output,
    reasoning: usage.reasoning,
    cacheRead: usage.cache.read,
    cacheWrite: usage.cache.write,
    totalInput,
    total,
    ...(comparableInput
      ? {
          reuseRate: (usage.cache.read / totalInput) * 100,
          newRate: ((usage.input + usage.cache.write) / totalInput) * 100,
        }
      : {}),
    ...(window?.scope === "multi-iteration" ? { multiIteration: true } : {}),
  })
}

export function buildBreakdown(input: {
  readonly assistantMessageID: string
  readonly attemptID?: string
  readonly ordinal?: number
  readonly status: "running" | "completed" | "failed" | "cancelled" | "interrupted" | "legacy"
  readonly model: SessionAttempt.Started["model"]
  readonly apiModelID?: string
  readonly deploymentObserved: boolean
  readonly requestBodyPreservesInput?: boolean
  readonly requestBodyModified?: boolean
  readonly usage?: TokenUsage.Info
  readonly window?: SessionAttempt.WindowMeasurement
  readonly inputEstimate?: SessionAttempt.InputEstimate
}): SessionDiagnostics.Breakdown {
  const windowSummary = resolveWindowSummary(input.usage, input.window)
  const billed = buildBilledSummary(input.usage, input.window)
  // A larger receipt is not proof that a rewritten request retained any original content.
  const estimate = input.requestBodyModified && !input.requestBodyPreservesInput ? undefined : input.inputEstimate
  const estimateByKey = new Map((estimate?.categories ?? []).map((entry) => [entry.category, entry] as const))
  const rawWeights = CATEGORY_ORDER.map((category) => estimateByKey.get(category)?.estimatedTokens ?? 0)
  const rawEstimatedTotal = estimate ? rawWeights.reduce((sum, value) => sum + value, 0) : undefined

  // Only calibrate single-request weights against a proven single-iteration input receipt.
  // Never calibrate single-request weights with multi-iteration billed sums.
  const canCalibrateToInput =
    windowSummary.scope === "single-iteration" && windowSummary.inputMeasured && windowSummary.inputTokens !== undefined

  const hasOpaqueWindow = input.inputEstimate?.hasOpaqueWindow === true || input.requestBodyModified === true
  const hookModified = input.inputEstimate?.hookModified === true || input.requestBodyModified === true
  const partial = hasOpaqueWindow || input.inputEstimate?.hasMedia === true || hookModified

  let calibration: SessionDiagnostics.CalibrationStatus = "unavailable"
  let calibratedValues: (number | undefined)[] = CATEGORY_ORDER.map(() => undefined)
  let denominator: number | undefined

  const measuredInput = windowSummary.inputTokens
  if (canCalibrateToInput && measuredInput !== undefined && rawEstimatedTotal !== undefined && rawEstimatedTotal > 0) {
    if (input.requestBodyModified === true) {
      calibration = "calibrated-partial"
      if (rawEstimatedTotal < measuredInput) {
        const otherIndex = CATEGORY_ORDER.indexOf("other")
        calibratedValues = rawWeights.map((weight, idx) =>
          idx === otherIndex ? weight + (measuredInput - rawEstimatedTotal) : weight,
        )
      } else {
        calibratedValues = CATEGORY_ORDER.map((category) => (category === "other" ? measuredInput : undefined))
      }
      denominator = measuredInput
    } else {
      calibration = partial ? "calibrated-partial" : "calibrated"
      calibratedValues = allocateLargestRemainder(rawWeights, measuredInput)
      denominator = measuredInput
    }
  } else if (canCalibrateToInput && measuredInput !== undefined) {
    // Known single-iteration input total without category weights -> assign entire total to "other" (unattributed);
    // keep the other 8 categories unknown rather than fabricating zeros.
    calibration = input.requestBodyModified ? "calibrated-partial" : "unattributed-total"
    calibratedValues = CATEGORY_ORDER.map((category) => (category === "other" ? measuredInput : undefined))
    denominator = measuredInput
  } else if (rawEstimatedTotal !== undefined && rawEstimatedTotal > 0) {
    calibration = "estimated-uncalibrated"
    denominator = rawEstimatedTotal
  }

  const categories = CATEGORY_ORDER.map((category, index) => {
    const source = estimateByKey.get(category)
    const calibratedTokens = calibratedValues[index]
    const estimatedTokens = estimate ? (source?.estimatedTokens ?? 0) : undefined
    const numerator =
      calibration === "calibrated" || calibration === "calibrated-partial" || calibration === "unattributed-total"
        ? calibratedTokens
        : calibration === "estimated-uncalibrated"
          ? estimatedTokens
          : undefined
    const share =
      numerator !== undefined && denominator !== undefined && denominator > 0
        ? (numerator / denominator) * 100
        : undefined
    return new SessionDiagnostics.BreakdownCategory({
      category,
      ...(estimatedTokens === undefined ? {} : { estimatedTokens }),
      ...(calibratedTokens === undefined ? {} : { calibratedTokens }),
      ...(share === undefined ? {} : { share }),
      itemCount: source?.itemCount ?? 0,
      ...(source?.items && source.items.length > 0 ? { items: source.items } : {}),
      ...(source?.truncated ? { truncated: true } : {}),
    })
  })

  return new SessionDiagnostics.Breakdown({
    assistantMessageID: input.assistantMessageID,
    ...(input.attemptID === undefined ? {} : { attemptID: input.attemptID }),
    ...(input.ordinal === undefined ? {} : { ordinal: input.ordinal }),
    status: input.status,
    model: input.model,
    ...(input.apiModelID === undefined ? {} : { apiModelID: input.apiModelID }),
    deploymentObserved: input.deploymentObserved,
    window: windowSummary,
    ...(billed === undefined ? {} : { billed }),
    calibration,
    categories,
    ...(rawEstimatedTotal === undefined ? {} : { rawEstimatedTotal }),
    ...(hasOpaqueWindow ? { hasOpaqueWindow: true } : {}),
    ...(estimate?.hasMedia ? { hasMedia: true } : {}),
    ...(hookModified ? { hookModified: true } : {}),
  })
}
