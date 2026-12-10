export * as SessionDiagnostics from "./session-diagnostics.js"

import { Schema } from "effect"
import { Model } from "./model.js"
import { SessionAttempt } from "./session-attempt.js"
import { NonNegativeInt, optional } from "./schema.js"

export const CalibrationStatus = Schema.Literals([
  "calibrated",
  "calibrated-partial",
  "estimated-uncalibrated",
  "unattributed-total",
  "unavailable",
]).annotate({ identifier: "SessionDiagnostics.CalibrationStatus" })
export type CalibrationStatus = typeof CalibrationStatus.Type

export class BreakdownCategory extends Schema.Class<BreakdownCategory>("SessionDiagnostics.BreakdownCategory")({
  category: SessionAttempt.InputCategoryKey,
  estimatedTokens: NonNegativeInt.pipe(optional),
  calibratedTokens: NonNegativeInt.pipe(optional),
  share: Schema.Finite.pipe(optional),
  itemCount: NonNegativeInt,
  items: Schema.Array(SessionAttempt.InputCategoryItem).pipe(optional),
  truncated: Schema.Boolean.pipe(optional),
}) {}

export class WindowSummary extends Schema.Class<WindowSummary>("SessionDiagnostics.WindowSummary")({
  scope: SessionAttempt.WindowScope,
  inputMeasured: Schema.Boolean,
  outputMeasured: Schema.Boolean,
  inputTokens: NonNegativeInt.pipe(optional),
  outputTokens: NonNegativeInt.pipe(optional),
  totalTokens: NonNegativeInt.pipe(optional),
  lastEffectiveInputTokens: NonNegativeInt.pipe(optional),
}) {}

export class BilledSummary extends Schema.Class<BilledSummary>("SessionDiagnostics.BilledSummary")({
  input: NonNegativeInt,
  output: NonNegativeInt,
  reasoning: NonNegativeInt,
  cacheRead: NonNegativeInt,
  cacheWrite: NonNegativeInt,
  totalInput: NonNegativeInt,
  total: NonNegativeInt,
  reuseRate: Schema.Finite.pipe(optional),
  newRate: Schema.Finite.pipe(optional),
  multiIteration: Schema.Boolean.pipe(optional),
}) {}

export class Breakdown extends Schema.Class<Breakdown>("SessionDiagnostics.Breakdown")({
  assistantMessageID: Schema.String,
  attemptID: Schema.String.pipe(optional),
  ordinal: NonNegativeInt.pipe(optional),
  status: Schema.Literals(["running", "completed", "failed", "cancelled", "interrupted", "legacy"]),
  model: Model.Ref,
  apiModelID: Schema.String.pipe(optional),
  deploymentObserved: Schema.Boolean,
  window: WindowSummary,
  billed: BilledSummary.pipe(optional),
  calibration: CalibrationStatus,
  categories: Schema.Array(BreakdownCategory),
  rawEstimatedTotal: NonNegativeInt.pipe(optional),
  hasOpaqueWindow: Schema.Boolean.pipe(optional),
  hasMedia: Schema.Boolean.pipe(optional),
  hookModified: Schema.Boolean.pipe(optional),
}) {}

export class AttemptPoint extends Schema.Class<AttemptPoint>("SessionDiagnostics.AttemptPoint")({
  assistantMessageID: Schema.String,
  attemptID: Schema.String,
  ordinal: NonNegativeInt,
  status: Schema.Literals(["completed", "failed", "cancelled", "interrupted"]),
  transition: Schema.Literals(["initial", "retry", "fallback", "continuation"]),
  model: Model.Ref,
  apiModelID: Schema.String,
  transport: Schema.Literals(["http", "websocket"]).pipe(optional),
  started: NonNegativeInt,
  ended: NonNegativeInt,
  providerEndedAt: NonNegativeInt.pipe(optional),
  ttftMs: NonNegativeInt.pipe(optional),
  providerElapsedMs: NonNegativeInt.pipe(optional),
  tps: Schema.Finite.pipe(optional),
  inputTokens: NonNegativeInt.pipe(optional),
  cacheRead: NonNegativeInt.pipe(optional),
  cacheWrite: NonNegativeInt.pipe(optional),
  outputTokens: NonNegativeInt.pipe(optional),
  reuseRate: Schema.Finite.pipe(optional),
  windowScope: SessionAttempt.WindowScope.pipe(optional),
}) {}

export const ActivityFileOperation = Schema.Literals(["read", "write", "edit", "patch", "directory"]).annotate({
  identifier: "SessionDiagnostics.ActivityFileOperation",
})
export type ActivityFileOperation = typeof ActivityFileOperation.Type

export const ActivityStatus = Schema.Literals(["attempted", "completed", "failed"]).annotate({
  identifier: "SessionDiagnostics.ActivityStatus",
})
export type ActivityStatus = typeof ActivityStatus.Type

export class ActivityFile extends Schema.Class<ActivityFile>("SessionDiagnostics.ActivityFile")({
  path: Schema.String,
  operations: Schema.Array(ActivityFileOperation),
  status: ActivityStatus,
  count: NonNegativeInt,
}) {}

export class ActivityCommand extends Schema.Class<ActivityCommand>("SessionDiagnostics.ActivityCommand")({
  label: Schema.String,
  status: ActivityStatus,
  count: NonNegativeInt,
  durationMs: NonNegativeInt.pipe(optional),
  includesWait: Schema.Boolean.pipe(optional),
}) {}

export class ActivityTool extends Schema.Class<ActivityTool>("SessionDiagnostics.ActivityTool")({
  tool: Schema.String,
  count: NonNegativeInt,
  completed: NonNegativeInt,
  failed: NonNegativeInt,
  running: NonNegativeInt,
  durationMs: NonNegativeInt.pipe(optional),
  includesWait: Schema.Boolean.pipe(optional),
}) {}

export class ActivitySummary extends Schema.Class<ActivitySummary>("SessionDiagnostics.ActivitySummary")({
  totalCalls: NonNegativeInt,
  completedCalls: NonNegativeInt,
  failedCalls: NonNegativeInt,
  runningCalls: NonNegativeInt,
  totalDurationMs: NonNegativeInt,
  durationIncludesWait: Schema.Boolean.pipe(optional),
  files: Schema.Array(ActivityFile),
  filesTruncated: Schema.Boolean.pipe(optional),
  commands: Schema.Array(ActivityCommand),
  commandsTruncated: Schema.Boolean.pipe(optional),
  tools: Schema.Array(ActivityTool),
  toolsTruncated: Schema.Boolean.pipe(optional),
}) {}

export class TelemetryCounts extends Schema.Class<TelemetryCounts>("SessionDiagnostics.TelemetryCounts")({
  userInputs: NonNegativeInt,
  logicalSteps: NonNegativeInt,
  logicalStepCoverage: Schema.Literals(["complete", "partial"]),
  physicalAttempts: NonNegativeInt,
  completedAttempts: NonNegativeInt,
  failedAttempts: NonNegativeInt,
  cancelledAttempts: NonNegativeInt,
  interruptedAttempts: NonNegativeInt,
  runningAttempts: NonNegativeInt,
  toolCalls: NonNegativeInt,
  completedToolCalls: NonNegativeInt,
  failedToolCalls: NonNegativeInt,
  historicalMessages: NonNegativeInt,
}) {}

export class TelemetryCache extends Schema.Class<TelemetryCache>("SessionDiagnostics.TelemetryCache")({
  normalizedInput: NonNegativeInt,
  cacheRead: NonNegativeInt,
  cacheWrite: NonNegativeInt,
  freshInput: NonNegativeInt,
  reuseRate: Schema.Finite.pipe(optional),
  newRate: Schema.Finite.pipe(optional),
  validSampleCount: NonNegativeInt,
  totalSampleCount: NonNegativeInt,
}) {}

export class TelemetryTokens extends Schema.Class<TelemetryTokens>("SessionDiagnostics.TelemetryTokens")({
  input: NonNegativeInt,
  output: NonNegativeInt,
  reasoning: NonNegativeInt,
  cacheRead: NonNegativeInt,
  cacheWrite: NonNegativeInt,
  total: NonNegativeInt,
  thinkingShare: Schema.Finite.pipe(optional),
  costUSD: Schema.Finite,
  unknownPriceAttempts: NonNegativeInt,
  missingUsageAttempts: NonNegativeInt,
}) {}

export class TelemetrySpeed extends Schema.Class<TelemetrySpeed>("SessionDiagnostics.TelemetrySpeed")({
  latestTtftMs: NonNegativeInt.pipe(optional),
  ttftSampleCount: NonNegativeInt,
  avgTps: Schema.Finite.pipe(optional),
  peakTps: Schema.Finite.pipe(optional),
  latestTps: Schema.Finite.pipe(optional),
  tpsSampleCount: NonNegativeInt,
  modelElapsedMs: NonNegativeInt,
  modelElapsedSampleCount: NonNegativeInt,
  toolDurationMs: NonNegativeInt,
  toolDurationIncludesWait: Schema.Boolean.pipe(optional),
  toolDurationSampleCount: NonNegativeInt,
}) {}

export class Telemetry extends Schema.Class<Telemetry>("SessionDiagnostics.Telemetry")({
  source: Schema.Literals(["messages", "retained-events", "mixed"]),
  counts: TelemetryCounts,
  cache: TelemetryCache,
  tokens: TelemetryTokens,
  speed: TelemetrySpeed,
  recentAttempts: Schema.Array(AttemptPoint),
  activity: ActivitySummary.pipe(optional),
}) {}
