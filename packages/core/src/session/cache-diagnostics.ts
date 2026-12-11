import { DateTime, Effect, Option, Schema } from "effect"
import { and, asc, eq, gt, inArray } from "drizzle-orm"
import { SessionDiagnostics } from "@omnixa/schema/session-diagnostics"
import { Database } from "../database/database"
import { EventTable } from "../event/sql"
import { Bus } from "../bus"
import { SessionEvent } from "./event"
import { SessionV1 } from "../v1/session"
import { SessionSchema } from "./schema"
import { SessionMessage } from "./message"
import { SessionMessageTable, SessionTable } from "./sql"
import { SessionUsage } from "./usage"
import { SessionInputEstimate } from "./input-estimate"
import { ToolSummary } from "./tool-summary"

const ConfidenceLevel = Schema.Literals(["high", "estimated", "unavailable"])
type ConfidenceLevel = Schema.Schema.Type<typeof ConfidenceLevel>

const BATCH_SIZE = 200
const RECENT_ATTEMPTS_LIMIT = 14

export class StepCacheStats extends Schema.Class<StepCacheStats>("StepCacheStats")({
  assistantMessageID: Schema.String,
  hitRate: Schema.Number,
  cacheRead: Schema.Number,
  cacheWrite: Schema.Number,
}) {}

export class CacheDiagnostics extends Schema.Class<CacheDiagnostics>("CacheDiagnostics")({
  sessionHitRate: Schema.Number,
  sessionCacheRead: Schema.Number,
  sessionCacheWrite: Schema.Number,
  sessionTotalInput: Schema.Number,
  confidence: ConfidenceLevel,
  perStep: Schema.Array(StepCacheStats),
  globalTotalCalls: Schema.optional(Schema.Number),
  globalHitRate: Schema.optional(Schema.Number),
  globalTotalTokens: Schema.optional(Schema.Number),
  breakdown: Schema.optional(SessionDiagnostics.Breakdown),
  telemetry: Schema.optional(SessionDiagnostics.Telemetry),
}) {}

type StepEndedData = {
  readonly assistantMessageID: string
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
}

type V1PartUpdatedData = {
  readonly part: {
    readonly type: string
    readonly messageID: string
    readonly tokens?: {
      readonly input?: number
      readonly output?: number
      readonly reasoning?: number
      readonly cache?: { readonly read?: number; readonly write?: number }
    }
  }
}

type StepTokenUsage = {
  assistantMessageID: string
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
}

const calcLegacyHitRate = (cacheRead: number, input: number) => {
  // Legacy contract: `input` is nonCachedInputTokens; denominator is `input + cacheRead`.
  const total = input + cacheRead
  return total > 0 ? (cacheRead / total) * 100 : 0
}

const classifyConfidence = (cacheRead: number, cacheWrite: number): ConfidenceLevel => {
  if (cacheRead > 0 && cacheWrite > 0) return "high"
  if (cacheRead > 0 || cacheWrite > 0) return "estimated"
  return "unavailable"
}

const v2StepEndedType = Bus.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable?.version ?? 2)

const v1PartUpdatedType = Bus.versionedType(
  SessionV1.Event.PartUpdated.type,
  SessionV1.Event.PartUpdated.durable?.version ?? 1,
)

const cacheEventTypes = [v2StepEndedType, v1PartUpdatedType]

const decodeMessage = Schema.decodeUnknownOption(SessionMessage.Info)

const extractUsage = (row: typeof EventTable.$inferSelect): StepTokenUsage | undefined => {
  if (row.type === v2StepEndedType) {
    const data = row.data as unknown as StepEndedData
    if (
      typeof data.tokens?.cache?.read !== "number" ||
      typeof data.tokens?.cache?.write !== "number" ||
      typeof data.tokens?.input !== "number"
    ) {
      return undefined
    }
    return {
      assistantMessageID: data.assistantMessageID,
      input: data.tokens.input,
      output: typeof data.tokens.output === "number" ? data.tokens.output : 0,
      reasoning: typeof data.tokens.reasoning === "number" ? data.tokens.reasoning : 0,
      cacheRead: data.tokens.cache.read,
      cacheWrite: data.tokens.cache.write,
    }
  }

  if (row.type === v1PartUpdatedType) {
    const data = row.data as unknown as V1PartUpdatedData
    if (data.part?.type !== "step-finish") return undefined
    const tokens = data.part.tokens
    if (!tokens) return undefined
    return {
      assistantMessageID: data.part.messageID,
      input: typeof tokens.input === "number" ? tokens.input : 0,
      output: typeof tokens.output === "number" ? tokens.output : 0,
      reasoning: typeof tokens.reasoning === "number" ? tokens.reasoning : 0,
      cacheRead: typeof tokens.cache?.read === "number" ? tokens.cache.read : 0,
      cacheWrite: typeof tokens.cache?.write === "number" ? tokens.cache.write : 0,
    }
  }

  return undefined
}

export const getCacheDiagnostics = Effect.fn("CacheDiagnostics.get")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
) {
  // Authoritative Session projection owns cumulative session billing (including compaction, title, and reverted steps).
  const sessionRow = yield* db
    .select({
      cost: SessionTable.cost,
      tokens_input: SessionTable.tokens_input,
      tokens_output: SessionTable.tokens_output,
      tokens_reasoning: SessionTable.tokens_reasoning,
      tokens_cache_read: SessionTable.tokens_cache_read,
      tokens_cache_write: SessionTable.tokens_cache_write,
      unknown_price_attempts: SessionTable.unknown_price_attempts,
      missing_usage_attempts: SessionTable.missing_usage_attempts,
    })
    .from(SessionTable)
    .where(eq(SessionTable.id, sessionID))
    .get()

  let legacyCacheRead = 0
  let legacyCacheWrite = 0
  let legacyTotalInput = 0
  const perStep: StepCacheStats[] = []
  const seenAssistantIDs = new Set<string>()

  // Telemetry accumulators (own session executions only; forked historical messages stay separate)
  let hasMessageData = false
  let hasRetainedEventData = false
  let userInputs = 0
  let logicalSteps = 0
  let logicalStepPartial = false
  let physicalAttempts = 0
  let completedAttempts = 0
  let failedAttempts = 0
  let cancelledAttempts = 0
  let interruptedAttempts = 0
  let runningAttempts = 0
  let toolCalls = 0
  let completedToolCalls = 0
  let failedToolCalls = 0
  let historicalMessages = 0

  let cacheNormalizedInput = 0
  let cacheReadSum = 0
  let cacheWriteSum = 0
  let cacheFreshInput = 0
  let cacheValidSamples = 0
  let cacheTotalSamples = 0

  let tokenInput = 0
  let tokenOutput = 0
  let tokenReasoning = 0
  let tokenCacheRead = 0
  let tokenCacheWrite = 0
  let costUSD = 0
  let unknownPriceAttempts = 0
  let missingUsageAttempts = 0

  let latestTtftMs: number | undefined
  let ttftSampleCount = 0
  let tpsTotalTokens = 0
  let tpsTotalGenMs = 0
  let peakTps: number | undefined
  let latestTps: number | undefined
  let tpsSampleCount = 0
  let modelElapsedMs = 0
  let modelElapsedSampleCount = 0
  let toolDurationMs = 0
  let toolDurationIncludesWait = false
  let toolDurationSampleCount = 0

  const recentAttempts: SessionDiagnostics.AttemptPoint[] = []
  const activityAccumulator = ToolSummary.createActivityAccumulator()
  let latestBreakdownSource: SessionMessage.Assistant | undefined

  // Bounded batch scan over authoritative SessionMessageTable (works regardless of EventTable retention).
  let cursor = -1
  while (true) {
    const rows = yield* db
      .select()
      .from(SessionMessageTable)
      .where(and(eq(SessionMessageTable.session_id, sessionID), gt(SessionMessageTable.seq, cursor)))
      .orderBy(asc(SessionMessageTable.seq))
      .limit(BATCH_SIZE)
      .all()
    if (rows.length === 0) break
    cursor = rows.at(-1)!.seq

    for (const row of rows) {
      const decoded = decodeMessage({ ...row.data, id: row.id, type: row.type })
      if (Option.isNone(decoded)) continue
      const message = decoded.value
      if (message.origin?.kind === "historical") {
        historicalMessages += 1
        continue
      }
      hasMessageData = true

      if (message.type === "user") {
        userInputs += 1
        continue
      }

      if (message.type !== "assistant") continue
      activityAccumulator.add(message)
      seenAssistantIDs.add(message.id)
      logicalSteps += 1

      if (message.attempts !== undefined || message.tokens !== undefined) {
        latestBreakdownSource = message
      }

      for (const part of message.content) {
        if (part.type !== "tool") continue
        toolCalls += 1
        if (part.state.status === "completed") completedToolCalls += 1
        else if (part.state.status === "error") failedToolCalls += 1
        if (part.time.completed !== undefined) {
          const endMs = DateTime.toEpochMillis(part.time.completed)
          const startMs =
            part.time.ran !== undefined
              ? DateTime.toEpochMillis(part.time.ran)
              : DateTime.toEpochMillis(part.time.created)
          if (part.time.ran === undefined) toolDurationIncludesWait = true
          if (endMs >= startMs) {
            toolDurationMs += endMs - startMs
            toolDurationSampleCount += 1
          }
        }
      }

      if (message.attempts !== undefined) {
        const aggregated = SessionUsage.aggregate(message.attempts)
        tokenInput += aggregated.tokens.input
        tokenOutput += aggregated.tokens.output
        tokenReasoning += aggregated.tokens.reasoning
        tokenCacheRead += aggregated.tokens.cache.read
        tokenCacheWrite += aggregated.tokens.cache.write
        costUSD += aggregated.cost
        unknownPriceAttempts += aggregated.unknownPriceAttempts
        missingUsageAttempts += aggregated.missingUsageAttempts

        const stepTokens =
          message.tokens ?? (message.attempts.some((a) => a.terminal?.usage) ? aggregated.tokens : undefined)
        if (stepTokens) {
          legacyTotalInput += stepTokens.input
          legacyCacheRead += stepTokens.cache.read
          legacyCacheWrite += stepTokens.cache.write
          perStep.push(
            StepCacheStats.make({
              assistantMessageID: message.id,
              hitRate: calcLegacyHitRate(stepTokens.cache.read, stepTokens.input),
              cacheRead: stepTokens.cache.read,
              cacheWrite: stepTokens.cache.write,
            }),
          )
        }

        for (const attempt of message.attempts) {
          physicalAttempts += 1
          if (attempt.transition === "continuation") logicalStepPartial = true
          const terminal = attempt.terminal
          if (!terminal) {
            runningAttempts += 1
            continue
          }
          if (terminal.status === "completed") completedAttempts += 1
          else if (terminal.status === "failed") failedAttempts += 1
          else if (terminal.status === "cancelled") cancelledAttempts += 1
          else if (terminal.status === "interrupted") interruptedAttempts += 1

          const firstTokenAt = attempt.observations.find((obs) => obs.firstTokenAt !== undefined)?.firstTokenAt
          const ttftMs =
            firstTokenAt !== undefined && firstTokenAt >= attempt.started ? firstTokenAt - attempt.started : undefined
          if (ttftMs !== undefined) {
            latestTtftMs = ttftMs
            ttftSampleCount += 1
          }

          const providerEndedAt = terminal.providerEndedAt
          const providerElapsedMs =
            providerEndedAt !== undefined && providerEndedAt >= attempt.started
              ? providerEndedAt - attempt.started
              : undefined
          if (providerElapsedMs !== undefined) {
            modelElapsedMs += providerElapsedMs
            modelElapsedSampleCount += 1
          }

          const usage = terminal.usage
          const outputMeasured =
            terminal.window === undefined
              ? usage !== undefined && usage.output > 0
              : terminal.window.outputMeasured === true
          const attemptOutput = usage !== undefined && outputMeasured ? usage.output + usage.reasoning : undefined
          let tps: number | undefined
          if (
            terminal.status === "completed" &&
            outputMeasured &&
            attemptOutput !== undefined &&
            attemptOutput > 0 &&
            firstTokenAt !== undefined &&
            providerEndedAt !== undefined &&
            attempt.started <= firstTokenAt &&
            firstTokenAt < providerEndedAt &&
            providerEndedAt <= terminal.ended
          ) {
            const genMs = providerEndedAt - firstTokenAt
            tps = (attemptOutput * 1000) / genMs
            tpsTotalTokens += attemptOutput
            tpsTotalGenMs += genMs
            tpsSampleCount += 1
            latestTps = tps
            peakTps = peakTps === undefined ? tps : Math.max(peakTps, tps)
          }

          cacheTotalSamples += 1
          const inputMeasured =
            terminal.window === undefined
              ? usage !== undefined && usage.input + usage.cache.read + usage.cache.write > 0
              : terminal.window.inputMeasured === true
          const normalizedInput =
            usage !== undefined && inputMeasured ? usage.input + usage.cache.read + usage.cache.write : undefined
          let reuseRate: number | undefined
          if (normalizedInput !== undefined && normalizedInput > 0 && usage !== undefined) {
            cacheValidSamples += 1
            cacheNormalizedInput += normalizedInput
            cacheReadSum += usage.cache.read
            cacheWriteSum += usage.cache.write
            cacheFreshInput += usage.input + usage.cache.write
            reuseRate = (usage.cache.read / normalizedInput) * 100
          }

          const transport = attempt.observations.findLast((obs) => obs.transport !== undefined)?.transport
          recentAttempts.push(
            new SessionDiagnostics.AttemptPoint({
              assistantMessageID: message.id,
              attemptID: attempt.attemptID,
              ordinal: attempt.ordinal,
              status: terminal.status,
              transition: attempt.transition,
              model: attempt.model,
              apiModelID: attempt.apiModelID,
              ...(transport === undefined ? {} : { transport }),
              started: attempt.started,
              ended: terminal.ended,
              ...(providerEndedAt === undefined ? {} : { providerEndedAt }),
              ...(ttftMs === undefined ? {} : { ttftMs }),
              ...(providerElapsedMs === undefined ? {} : { providerElapsedMs }),
              ...(tps === undefined ? {} : { tps }),
              ...(normalizedInput === undefined ? {} : { inputTokens: normalizedInput }),
              ...(usage !== undefined && inputMeasured
                ? { cacheRead: usage.cache.read, cacheWrite: usage.cache.write }
                : {}),
              ...(attemptOutput === undefined ? {} : { outputTokens: attemptOutput }),
              ...(reuseRate === undefined ? {} : { reuseRate }),
              ...(terminal.window?.scope === undefined ? {} : { windowScope: terminal.window.scope }),
            }),
          )
          if (recentAttempts.length > RECENT_ATTEMPTS_LIMIT) recentAttempts.shift()
        }
      } else {
        // Historical/legacy assistant without physical attempt receipts.
        logicalStepPartial = true
        if (message.tokens !== undefined) {
          tokenInput += message.tokens.input
          tokenOutput += message.tokens.output
          tokenReasoning += message.tokens.reasoning
          tokenCacheRead += message.tokens.cache.read
          tokenCacheWrite += message.tokens.cache.write
          costUSD += message.cost ?? 0
          unknownPriceAttempts += message.unknownPriceAttempts ?? 0
          missingUsageAttempts += message.missingUsageAttempts ?? 0

          legacyTotalInput += message.tokens.input
          legacyCacheRead += message.tokens.cache.read
          legacyCacheWrite += message.tokens.cache.write
          perStep.push(
            StepCacheStats.make({
              assistantMessageID: message.id,
              hitRate: calcLegacyHitRate(message.tokens.cache.read, message.tokens.input),
              cacheRead: message.tokens.cache.read,
              cacheWrite: message.tokens.cache.write,
            }),
          )

          cacheTotalSamples += 1
          const normalizedInput = message.tokens.input + message.tokens.cache.read + message.tokens.cache.write
          if (normalizedInput > 0) {
            cacheValidSamples += 1
            cacheNormalizedInput += normalizedInput
            cacheReadSum += message.tokens.cache.read
            cacheWriteSum += message.tokens.cache.write
            cacheFreshInput += message.tokens.input + message.tokens.cache.write
          }
        }
      }
    }
  }

  // Bounded fallback scan for retained V1/V2 step events not present in SessionMessageTable.
  // Preserves legacy step-cache fields without polluting visible-message telemetry.cache samples across events.persist.
  let eventCursor = -1
  while (true) {
    const eventRows = yield* db
      .select()
      .from(EventTable)
      .where(
        and(
          eq(EventTable.aggregate_id, sessionID),
          inArray(EventTable.type, cacheEventTypes),
          gt(EventTable.seq, eventCursor),
        ),
      )
      .orderBy(asc(EventTable.seq))
      .limit(BATCH_SIZE)
      .all()
    if (eventRows.length === 0) break
    eventCursor = eventRows.at(-1)!.seq

    for (const row of eventRows) {
      const usage = extractUsage(row)
      if (!usage || seenAssistantIDs.has(usage.assistantMessageID)) continue
      hasRetainedEventData = true
      if (!sessionRow && !hasMessageData) logicalStepPartial = true

      legacyCacheRead += usage.cacheRead
      legacyCacheWrite += usage.cacheWrite
      legacyTotalInput += usage.input
      perStep.push(
        StepCacheStats.make({
          assistantMessageID: usage.assistantMessageID,
          hitRate: calcLegacyHitRate(usage.cacheRead, usage.input),
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
        }),
      )

      if (!sessionRow) {
        tokenInput += usage.input
        tokenOutput += usage.output
        tokenReasoning += usage.reasoning
        tokenCacheRead += usage.cacheRead
        tokenCacheWrite += usage.cacheWrite
      }
    }
  }

  const breakdown = (() => {
    if (!latestBreakdownSource) return undefined
    if (latestBreakdownSource.attempts !== undefined) {
      const lastAttempt = latestBreakdownSource.attempts.at(-1)
      if (!lastAttempt) return undefined
      const deploymentObserved = lastAttempt.observations.some((obs) => obs.deployment !== undefined)
      const rewrites = lastAttempt.observations.filter((obs) => obs.requestBodyModified === true)
      return SessionInputEstimate.buildBreakdown({
        assistantMessageID: latestBreakdownSource.id,
        attemptID: lastAttempt.attemptID,
        ordinal: lastAttempt.ordinal,
        status: lastAttempt.terminal?.status ?? "running",
        model: lastAttempt.model,
        apiModelID: lastAttempt.apiModelID,
        deploymentObserved,
        requestBodyModified: rewrites.length > 0,
        requestBodyPreservesInput:
          rewrites.length > 0 && rewrites.every((obs) => obs.requestBodyPreservesInput === true),
        usage: lastAttempt.terminal?.usage,
        window: lastAttempt.terminal?.window,
        inputEstimate: lastAttempt.inputEstimate,
      })
    }
    return SessionInputEstimate.buildBreakdown({
      assistantMessageID: latestBreakdownSource.id,
      status: "legacy",
      model: latestBreakdownSource.model,
      deploymentObserved: false,
      usage: latestBreakdownSource.tokens,
    })
  })()

  const billingInput = sessionRow ? sessionRow.tokens_input : tokenInput
  const billingOutput = sessionRow ? sessionRow.tokens_output : tokenOutput
  const billingReasoning = sessionRow ? sessionRow.tokens_reasoning : tokenReasoning
  const billingCacheRead = sessionRow ? sessionRow.tokens_cache_read : tokenCacheRead
  const billingCacheWrite = sessionRow ? sessionRow.tokens_cache_write : tokenCacheWrite
  const billingCostUSD = sessionRow ? sessionRow.cost : costUSD
  const billingUnknownPrice = sessionRow ? (sessionRow.unknown_price_attempts ?? 0) : unknownPriceAttempts
  const billingMissingUsage = sessionRow ? (sessionRow.missing_usage_attempts ?? 0) : missingUsageAttempts

  const totalTokens = billingInput + billingOutput + billingReasoning + billingCacheRead + billingCacheWrite
  const outputDenom = billingOutput + billingReasoning
  const thinkingShare = outputDenom > 0 ? (billingReasoning / outputDenom) * 100 : undefined
  const avgTps = tpsTotalGenMs > 0 && tpsTotalTokens > 0 ? (tpsTotalTokens * 1000) / tpsTotalGenMs : undefined
  const source: SessionDiagnostics.Telemetry["source"] =
    hasMessageData && hasRetainedEventData ? "mixed" : hasRetainedEventData ? "retained-events" : "messages"

  const activity = activityAccumulator.hasData() ? activityAccumulator.finish() : undefined

  const telemetry = new SessionDiagnostics.Telemetry({
    source,
    counts: new SessionDiagnostics.TelemetryCounts({
      userInputs,
      logicalSteps,
      logicalStepCoverage: logicalStepPartial ? "partial" : "complete",
      physicalAttempts,
      completedAttempts,
      failedAttempts,
      cancelledAttempts,
      interruptedAttempts,
      runningAttempts,
      toolCalls,
      completedToolCalls,
      failedToolCalls,
      historicalMessages,
    }),
    cache: new SessionDiagnostics.TelemetryCache({
      normalizedInput: cacheNormalizedInput,
      cacheRead: cacheReadSum,
      cacheWrite: cacheWriteSum,
      freshInput: cacheFreshInput,
      ...(cacheNormalizedInput > 0
        ? {
            reuseRate: (cacheReadSum / cacheNormalizedInput) * 100,
            newRate: (cacheFreshInput / cacheNormalizedInput) * 100,
          }
        : {}),
      validSampleCount: cacheValidSamples,
      totalSampleCount: cacheTotalSamples,
    }),
    tokens: new SessionDiagnostics.TelemetryTokens({
      input: billingInput,
      output: billingOutput,
      reasoning: billingReasoning,
      cacheRead: billingCacheRead,
      cacheWrite: billingCacheWrite,
      total: totalTokens,
      ...(thinkingShare === undefined ? {} : { thinkingShare }),
      costUSD: billingCostUSD,
      unknownPriceAttempts: billingUnknownPrice,
      missingUsageAttempts: billingMissingUsage,
    }),
    speed: new SessionDiagnostics.TelemetrySpeed({
      ...(latestTtftMs === undefined ? {} : { latestTtftMs }),
      ttftSampleCount,
      ...(avgTps === undefined ? {} : { avgTps }),
      ...(peakTps === undefined ? {} : { peakTps }),
      ...(latestTps === undefined ? {} : { latestTps }),
      tpsSampleCount,
      modelElapsedMs,
      modelElapsedSampleCount,
      toolDurationMs,
      ...(toolDurationIncludesWait ? { toolDurationIncludesWait: true } : {}),
      toolDurationSampleCount,
    }),
    recentAttempts,
    ...(activity === undefined ? {} : { activity }),
  })

  const sessionHitRate = calcLegacyHitRate(legacyCacheRead, legacyTotalInput)

  return CacheDiagnostics.make({
    sessionHitRate,
    sessionCacheRead: legacyCacheRead,
    sessionCacheWrite: legacyCacheWrite,
    sessionTotalInput: legacyTotalInput,
    confidence: classifyConfidence(legacyCacheRead, legacyCacheWrite),
    perStep,
    ...(breakdown === undefined ? {} : { breakdown }),
    telemetry,
  })
})
