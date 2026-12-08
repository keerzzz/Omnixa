export * as ExecutionSourceStore from "./store.js"

import { and, asc, desc, eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Database } from "../database/database.js"
import type { SessionSchema } from "../session/schema.js"
import {
  SessionExternalExecutionTable,
  SessionHandoffReceiptTable,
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
