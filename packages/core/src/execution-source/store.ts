export * as ExecutionSourceStore from "./store.js"

import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, lt, notExists, or, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Event } from "@omnixa/schema/event"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Database } from "../database/database.js"
import { EventTable } from "../event/sql.js"
import { SessionEvent } from "../session/event.js"
import type { SessionMessage } from "../session/message.js"
import type { SessionSchema } from "../session/schema.js"
import {
  SessionExternalExecutionTable,
  SessionHandoffReceiptTable,
  SessionInputResultTable,
  SessionMessageTable,
  SessionNativeBindingTable,
  SessionSourceAdoptionTable,
} from "../session/sql.js"

type DB = Database.Interface["db"]

const decodeBinding = Schema.decodeUnknownSync(ExecutionSource.NativeBinding)
const decodeReceipt = Schema.decodeUnknownSync(ExecutionSource.HandoffReceipt)
const decodeExecution = Schema.decodeUnknownSync(ExecutionSource.ExternalExecutionRecord)
const decodeProducer = Schema.decodeUnknownSync(ExecutionSource.Producer)

export function connectionKeyOf(selection: ExecutionSource.Selection): string {
  const conn = selection.connection
  if (!conn || conn.mode === "native_default") {
    return `native:${conn?.instanceID ?? "default"}:${conn?.configProfile ?? "default"}`
  }
  return `managed:${conn.instanceID ?? "default"}:${conn.providerID}:${conn.credentialID ?? "none"}:${conn.baseURL ?? "default"}`
}

export function selectionKeyOf(selection: ExecutionSource.Selection): string {
  return JSON.stringify({
    source: selection.source,
    contributionID: selection.contributionID ?? null,
    connectionKey: connectionKeyOf(selection),
    model: selection.model ?? null,
    modelProvider: selection.modelProvider ?? null,
    options: selection.options ?? null,
  })
}

function rowToBinding(row: typeof SessionNativeBindingTable.$inferSelect): ExecutionSource.NativeBinding {
  return decodeBinding({
    bindingID: row.binding_id,
    sessionID: row.session_id,
    generation: row.generation,
    sourceID: row.source_id,
    contributionID: row.contribution_id,
    ...(row.producer ? { producer: row.producer } : {}),
    location: {
      directory: row.location_directory,
      ...(row.location_workspace_id ? { workspaceID: row.location_workspace_id } : {}),
    },
    connectionKey: row.connection_key,
    ...(row.credential_id ? { credentialID: row.credential_id } : {}),
    nativeID: row.native_id,
    protocolIdentity: row.protocol_identity,
    ...(row.resolved_runtime ? { resolvedRuntime: row.resolved_runtime } : {}),
    status: row.status,
    ...(row.last_execution_id ? { lastExecutionID: row.last_execution_id } : {}),
    ...(row.last_turn_id ? { lastTurnID: row.last_turn_id } : {}),
    createdAt: row.time_created,
    updatedAt: row.time_updated,
  })
}

export const listBindings = Effect.fn("ExecutionSourceStore.listBindings")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
) {
  const rows = yield* db
    .select()
    .from(SessionNativeBindingTable)
    .where(eq(SessionNativeBindingTable.session_id, sessionID))
    .orderBy(desc(SessionNativeBindingTable.generation))
    .all()
    .pipe(Effect.orDie)
  return rows.map(rowToBinding)
})

export const activeBindingForSource = Effect.fn("ExecutionSourceStore.activeBindingForSource")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
  sourceID: ExecutionSource.ID,
) {
  const row = yield* db
    .select()
    .from(SessionNativeBindingTable)
    .where(
      and(
        eq(SessionNativeBindingTable.session_id, sessionID),
        eq(SessionNativeBindingTable.source_id, sourceID),
        eq(SessionNativeBindingTable.status, "active"),
      ),
    )
    .orderBy(desc(SessionNativeBindingTable.generation))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return row ? rowToBinding(row) : undefined
})

export const nextGeneration = Effect.fn("ExecutionSourceStore.nextGeneration")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
) {
  const latest = yield* db
    .select({ generation: SessionNativeBindingTable.generation })
    .from(SessionNativeBindingTable)
    .where(eq(SessionNativeBindingTable.session_id, sessionID))
    .orderBy(desc(SessionNativeBindingTable.generation))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return (latest?.generation ?? 0) + 1
})

export const listReceipts = Effect.fn("ExecutionSourceStore.listReceipts")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
) {
  const rows = yield* db
    .select()
    .from(SessionHandoffReceiptTable)
    .where(eq(SessionHandoffReceiptTable.session_id, sessionID))
    .orderBy(asc(SessionHandoffReceiptTable.time_created))
    .all()
    .pipe(Effect.orDie)
  return rows.map((row) => decodeReceipt(row.data))
})

/** Watermark is derived strictly from accepted handoff receipts — never stored as a second authority. */
export const deriveAcceptedWatermark = Effect.fn("ExecutionSourceStore.deriveAcceptedWatermark")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
  bindingID: string,
  generation: number,
) {
  const rows = yield* db
    .select({
      throughSeq: SessionHandoffReceiptTable.through_message_seq,
      instructionEpoch: SessionHandoffReceiptTable.instruction_epoch,
    })
    .from(SessionHandoffReceiptTable)
    .where(
      and(
        eq(SessionHandoffReceiptTable.session_id, sessionID),
        eq(SessionHandoffReceiptTable.binding_id, bindingID),
        eq(SessionHandoffReceiptTable.generation, generation),
        eq(SessionHandoffReceiptTable.status, "accepted"),
      ),
    )
    .orderBy(desc(SessionHandoffReceiptTable.through_message_seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return rows ? { throughSeq: rows.throughSeq, instructionEpoch: rows.instructionEpoch } : undefined
})

export const activePhases: ExecutionSource.ExecutionPhase[] = [
  "admitted",
  "starting",
  "sent",
  "running",
  "waiting_approval",
]

// A copied input can carry a model selection without any evidence of where it ran.
export const implicitInputSources = Effect.fn("ExecutionSourceStore.implicitInputSources")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
  inputIDs: SessionMessage.ID[],
) {
  if (!inputIDs.length) return new Map<SessionMessage.ID, ExecutionSource.ID>()
  const message = SessionMessageTable
  const execution = SessionExternalExecutionTable
  const result = SessionInputResultTable
  // Deliveries before input membership can still be identified when the event log was retained.
  const delivered = SessionEvent.InboxDelivered
  const legacy = db
    .select({ id: EventTable.id })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        eq(EventTable.seq, message.seq),
        eq(EventTable.type, Event.versionedType(delivered.type, delivered.durable.version)),
        sql`json_extract(${EventTable.data}, '$.inboxID') = ${message.id}`,
      ),
    )
  // For deliveries projected before upgrade, only the last matching admission before this
  // message can identify its generation. A dispatch may already exist by delivery time.
  const enqueued = SessionEvent.InboxEnqueued
  const legacyAdmission = db
    .select({ seq: EventTable.seq })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        eq(EventTable.type, Event.versionedType(enqueued.type, enqueued.durable.version)),
        lt(EventTable.seq, message.seq),
        sql`json_extract(${EventTable.data}, '$.inboxID') = ${message.id}`,
      ),
    )
    .orderBy(desc(EventTable.seq))
    .limit(1)
  const admission = sql<number | null>`coalesce(${result.enqueued_seq}, ${legacyAdmission})`
  // A legacy execution can survive both a revert and a projection upgrade. A record before the
  // current enqueue proves it belongs to a different input, even when the input IDs match.
  const update = SessionEvent.ExternalExecutionUpdated
  const earlierExecution = db
    .select({ id: EventTable.id })
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, sessionID),
        eq(EventTable.type, Event.versionedType(update.type, update.durable.version)),
        lt(EventTable.seq, admission),
        sql`json_extract(${EventTable.data}, '$.execution.executionID') = ${execution.execution_id}`,
      ),
    )
  // A crash can leave no receipt. A terminal execution survives revert, but its assistant does not.
  const retainedAssistant = db
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.session_id, execution.session_id),
        eq(message.id, execution.assistant_message_id),
        eq(message.type, "assistant"),
        lt(result.joined_event_seq, message.seq),
        sql`json_extract(${message.data}, '$.executionMeta.executionID') = ${execution.execution_id}`,
      ),
    )
  // A handoff ends with its input. Without that ID, the sequence may be a fallback from an earlier message.
  const receipt = SessionHandoffReceiptTable
  const earlierHandoff = db
    .select({ id: receipt.receipt_id })
    .from(receipt)
    .where(
      and(
        eq(receipt.session_id, execution.session_id),
        eq(receipt.execution_id, execution.execution_id),
        lt(receipt.through_message_seq, result.joined_event_seq),
        sql`json_extract(${receipt.data}, '$.includedMessageIDs[#-1]') = ${execution.input_id}`,
      ),
    )
  const rows = yield* db
    .select({ id: message.id, source: execution.source_id })
    .from(message)
    .leftJoin(
      result,
      and(eq(result.session_id, sessionID), eq(result.input_id, message.id), eq(result.joined_event_seq, message.seq)),
    )
    .leftJoin(
      execution,
      and(
        eq(execution.session_id, sessionID),
        eq(execution.input_id, message.id),
        or(
          isNull(admission),
          eq(execution.input_enqueued_seq, admission),
          and(isNull(execution.input_enqueued_seq), notExists(earlierExecution)),
        ),
        // Before the assistant exists, the write-ahead dispatch owns the input.
        isNotNull(execution.assistant_message_id),
        or(
          eq(execution.assistant_message_id, result.assistant_message_id),
          and(
            isNull(result.assistant_message_id),
            notExists(earlierHandoff),
            // Only a new processing membership can displace a terminal execution without its assistant.
            // An earlier failure may have settled the retained input before recovery recorded a reply.
            or(
              isNull(result.input_id),
              isNotNull(result.terminal_event_seq),
              inArray(execution.phase, activePhases),
              exists(retainedAssistant),
            ),
          ),
        ),
      ),
    )
    .where(
      and(
        eq(message.session_id, sessionID),
        eq(message.type, "user"),
        inArray(message.id, inputIDs),
        or(isNotNull(result.input_id), exists(legacy)),
      ),
    )
    .all()
    .pipe(Effect.orDie)
  return new Map(rows.map((row) => [row.id, row.source ?? ExecutionSource.BuiltinID]))
})

export const listExecutions = Effect.fn("ExecutionSourceStore.listExecutions")(function* (
  db: DB,
  sessionID: SessionSchema.ID,
) {
  const rows = yield* db
    .select()
    .from(SessionExternalExecutionTable)
    .where(eq(SessionExternalExecutionTable.session_id, sessionID))
    .orderBy(asc(SessionExternalExecutionTable.time_created))
    .all()
    .pipe(Effect.orDie)
  return rows.map((row) =>
    decodeExecution({
      executionID: row.execution_id,
      sessionID: row.session_id,
      ...(row.binding_id ? { bindingID: row.binding_id } : {}),
      ...(row.generation !== null ? { generation: row.generation } : {}),
      inputID: row.input_id,
      sourceID: row.source_id,
      contributionID: row.contribution_id,
      ...(row.producer ? { producer: row.producer } : {}),
      requestedSelection: row.requested_selection,
      ...(row.resolved_runtime ? { resolvedRuntime: row.resolved_runtime } : {}),
      phase: row.phase,
      ...(row.native_id ? { nativeID: row.native_id } : {}),
      ...(row.native_turn_id ? { nativeTurnID: row.native_turn_id } : {}),
      ...(row.assistant_message_id ? { assistantMessageID: row.assistant_message_id } : {}),
      ...(row.error_code ? { errorCode: row.error_code } : {}),
      ...(row.error_message ? { errorMessage: row.error_message } : {}),
      ...(row.recovery_reason ? { recoveryReason: row.recovery_reason } : {}),
      createdAt: row.time_created,
      updatedAt: row.time_updated,
    }),
  )
})

export const findSourceAdoption = Effect.fn("ExecutionSourceStore.findSourceAdoption")(function* (
  db: DB,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly executionDigest: string
    readonly contributionID: string
    readonly connectionKey: string
  },
) {
  const row = yield* db
    .select()
    .from(SessionSourceAdoptionTable)
    .where(
      and(
        eq(SessionSourceAdoptionTable.session_id, input.sessionID),
        eq(SessionSourceAdoptionTable.execution_digest, input.executionDigest),
        eq(SessionSourceAdoptionTable.contribution_id, input.contributionID),
        eq(SessionSourceAdoptionTable.connection_key, input.connectionKey),
      ),
    )
    .get()
    .pipe(Effect.orDie)
  if (!row) return undefined
  return {
    id: row.id,
    sessionID: row.session_id,
    planDigest: row.plan_digest,
    executionDigest: row.execution_digest,
    location: {
      directory: row.location_directory,
      ...(row.location_workspace_id ? { workspaceID: row.location_workspace_id } : {}),
    },
    selectionKey: row.selection_key,
    sourceID: row.source_id,
    contributionID: row.contribution_id,
    producer: decodeProducer(row.producer),
    connectionKey: row.connection_key,
    capabilities: row.capabilities,
    createdAt: row.time_created,
  }
})
