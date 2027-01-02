export * as SessionInputResult from "./input-result.js"

import { and, asc, desc, eq, gt, gte, inArray, lte } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Event } from "@omnixa/schema/event"
import type { SessionTask } from "@omnixa/schema/session-task"
import type { Database } from "../database/database.js"
import type { Session } from "@omnixa/schema/session"
import type { SessionError } from "@omnixa/schema/session-error"
import type { SessionMessage } from "./message.js"
import { SessionHistory } from "./history.js"
import type { MessageDecodeError } from "./error.js"
import { SessionInbox } from "./inbox.js"
import { SessionEvent } from "./event.js"
import { TaskOperation } from "./task-operation.js"
import { EventTable } from "../event/sql.js"
import {
  SessionGoalTable,
  SessionInputResultTable,
  SessionMessageTable,
  SessionTable,
  TaskOperationTable,
} from "./sql.js"

type Evidence = {
  readonly sharedInputs?: ReadonlyArray<SessionMessage.ID>
  readonly resultEventID?: Event.ID
}

export type Result = Evidence &
  (
    | { readonly status: "missing" | "pending" | "processing" | "unverified" }
    | { readonly status: "completed"; readonly assistant: SessionMessage.Assistant }
    | { readonly status: "failed"; readonly error: SessionError.Error | undefined }
    | { readonly status: "interrupted" }
  )

type Membership = {
  readonly anchorInputID: SessionMessage.ID
  readonly inputs: ReadonlyArray<{
    readonly inputID: SessionMessage.ID
    readonly operationRef?: SessionTask.OperationReadonlyRef
  }>
}

/** Resolve tools through the persisted input group, including work before a later steer joined it. */
export const toolEvidence = Effect.fn("SessionInputResult.toolEvidence")(function* (
  db: Database.Interface["db"],
  input: { readonly sessionID: Session.ID; readonly inputID: SessionMessage.ID },
) {
  const membership = yield* db
    .select()
    .from(SessionInputResultTable)
    .where(
      and(eq(SessionInputResultTable.session_id, input.sessionID), eq(SessionInputResultTable.input_id, input.inputID)),
    )
    .get()
    .pipe(Effect.orDie)
  if (!membership?.terminal_event_id || membership.terminal_event_seq === null) return undefined
  const members = yield* db
    .select()
    .from(SessionInputResultTable)
    .where(
      and(
        eq(SessionInputResultTable.session_id, input.sessionID),
        eq(SessionInputResultTable.anchor_input_id, membership.anchor_input_id),
      ),
    )
    .orderBy(asc(SessionInputResultTable.joined_event_seq))
    .all()
    .pipe(Effect.orDie)
  const anchor = members.find((member) => member.input_id === membership.anchor_input_id)
  if (
    !anchor ||
    members.some(
      (member) =>
        member.terminal_event_id !== membership.terminal_event_id ||
        member.terminal_event_seq !== membership.terminal_event_seq,
    )
  )
    return undefined
  const definitions = [
    SessionEvent.InboxDelivered,
    SessionEvent.Step.Started,
    SessionEvent.Step.Completed,
    SessionEvent.Execution.Succeeded,
    SessionEvent.Execution.Failed,
    SessionEvent.Execution.Interrupted,
    SessionEvent.Tool.Called,
    SessionEvent.Tool.Success,
    SessionEvent.Tool.Failed,
  ]
  const rows = yield* db
    .select()
    .from(EventTable)
    .where(
      and(
        eq(EventTable.aggregate_id, input.sessionID),
        gte(EventTable.seq, anchor.joined_event_seq),
        lte(EventTable.seq, membership.terminal_event_seq),
        inArray(
          EventTable.type,
          definitions.map((definition) => Event.versionedType(definition.type, definition.durable.version)),
        ),
      ),
    )
    .orderBy(asc(EventTable.seq))
    .all()
    .pipe(Effect.orDie)
  const deliveries = rows.flatMap((row) =>
    row.type === Event.versionedType(SessionEvent.InboxDelivered.type, SessionEvent.InboxDelivered.durable.version)
      ? [{ row, data: Schema.decodeUnknownSync(SessionEvent.InboxDelivered.data)(row.data) }]
      : [],
  )
  if (
    !deliveries.some(
      (event) => event.row.id === anchor.joined_event_id && event.data.membership?.anchorInputID === anchor.input_id,
    ) ||
    deliveries.some(
      (event) =>
        event.data.membership &&
        (event.data.membership.anchorInputID !== anchor.input_id ||
          !members.some((member) => member.input_id === event.data.inboxID)),
    )
  )
    return undefined
  const terminals = rows
    .flatMap((row) => {
      if (
        row.type === Event.versionedType(SessionEvent.Step.Completed.type, SessionEvent.Step.Completed.durable.version)
      )
        return [
          {
            id: row.id,
            anchorInputID: Schema.decodeUnknownSync(SessionEvent.Step.Completed.data)(row.data).resultAnchorInputID,
          },
        ]
      if (
        row.type ===
        Event.versionedType(SessionEvent.Execution.Succeeded.type, SessionEvent.Execution.Succeeded.durable.version)
      )
        return [
          {
            id: row.id,
            anchorInputID: Schema.decodeUnknownSync(SessionEvent.Execution.Succeeded.data)(row.data)
              .resultAnchorInputID,
          },
        ]
      if (
        row.type ===
        Event.versionedType(SessionEvent.Execution.Failed.type, SessionEvent.Execution.Failed.durable.version)
      )
        return [
          {
            id: row.id,
            anchorInputID: Schema.decodeUnknownSync(SessionEvent.Execution.Failed.data)(row.data).resultAnchorInputID,
          },
        ]
      if (
        row.type ===
        Event.versionedType(SessionEvent.Execution.Interrupted.type, SessionEvent.Execution.Interrupted.durable.version)
      ) {
        const data = Schema.decodeUnknownSync(SessionEvent.Execution.Interrupted.data)(row.data)
        return data.reason === "shutdown" ? [] : [{ id: row.id, anchorInputID: data.resultAnchorInputID }]
      }
      return []
    })
    .filter((event) => event.anchorInputID !== undefined)
  if (
    terminals.length !== 1 ||
    terminals[0].id !== membership.terminal_event_id ||
    terminals[0].anchorInputID !== anchor.input_id
  )
    return undefined
  const steps = rows.flatMap((row) =>
    row.type === Event.versionedType(SessionEvent.Step.Started.type, SessionEvent.Step.Started.durable.version)
      ? [Schema.decodeUnknownSync(SessionEvent.Step.Started.data)(row.data).assistantMessageID]
      : [],
  )
  if (new Set(steps).size !== steps.length || steps.length === 0) return undefined
  const messages = yield* db
    .select()
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, input.sessionID), inArray(SessionMessageTable.id, steps)))
    .all()
    .pipe(Effect.orDie)
  const assistants = (yield* Effect.forEach(messages, SessionHistory.decodeMessageRow)).filter(
    (message) => message.type === "assistant",
  )
  const calls = rows
    .flatMap((row) =>
      row.type === Event.versionedType(SessionEvent.Tool.Called.type, SessionEvent.Tool.Called.durable.version)
        ? [{ seq: row.seq, data: Schema.decodeUnknownSync(SessionEvent.Tool.Called.data)(row.data) }]
        : [],
    )
    .filter((call) => steps.includes(call.data.assistantMessageID))
  const outcomes = rows.flatMap((row) => {
    if (row.type === Event.versionedType(SessionEvent.Tool.Success.type, SessionEvent.Tool.Success.durable.version)) {
      const data = Schema.decodeUnknownSync(SessionEvent.Tool.Success.data)(row.data)
      return [{ seq: row.seq, messageID: data.assistantMessageID, id: data.id, status: "completed" }]
    }
    if (row.type === Event.versionedType(SessionEvent.Tool.Failed.type, SessionEvent.Tool.Failed.durable.version)) {
      const data = Schema.decodeUnknownSync(SessionEvent.Tool.Failed.data)(row.data)
      return [{ seq: row.seq, messageID: data.assistantMessageID, id: data.id, status: "error" }]
    }
    return []
  })
  return calls.map((call) => {
    const tools =
      assistants
        .find((message) => message.id === call.data.assistantMessageID)
        ?.content.filter(
          (part): part is SessionMessage.AssistantTool => part.type === "tool" && part.id === call.data.id,
        ) ?? []
    const terminal = outcomes.filter(
      (outcome) => outcome.messageID === call.data.assistantMessageID && outcome.id === call.data.id,
    )
    return {
      seq: call.seq,
      source: { sessionID: input.sessionID, messageID: call.data.assistantMessageID, id: call.data.id },
      tool: tools.length === 1 ? tools[0] : undefined,
      // `executed` on tool events means provider-hosted execution, including on local Success.
      settled: terminal.length === 1 && terminal[0].seq > call.seq && terminal[0].status === tools[0]?.state.status,
      ambiguous:
        terminal.length > 1 ||
        calls.filter(
          (other) => other.data.assistantMessageID === call.data.assistantMessageID && other.data.id === call.data.id,
        ).length !== 1,
    }
  })
})

/** An active input group is determined by its pending result projection, not by the Session's latest message. */
export const current = Effect.fn("SessionInputResult.current")(function* (
  db: Database.Interface["db"],
  sessionID: Session.ID,
): Effect.fn.Return<Membership | undefined> {
  const rows = yield* db
    .select()
    .from(SessionInputResultTable)
    .where(and(eq(SessionInputResultTable.session_id, sessionID), eq(SessionInputResultTable.status, "processing")))
    .orderBy(asc(SessionInputResultTable.joined_event_seq))
    .all()
    .pipe(Effect.orDie)
  if (rows.length === 0 || new Set(rows.map((row) => row.anchor_input_id)).size !== 1) return
  return {
    anchorInputID: rows[0].anchor_input_id,
    inputs: rows.map((row) => ({ inputID: row.input_id, operationRef: row.operation_ref ?? undefined })),
  }
})

/** Automatic recovery follows actual input ownership; ordinary members retain their original continuation. */
export const automaticState = Effect.fn("SessionInputResult.automaticState")(function* (
  db: Database.Interface["db"],
  sessionID: Session.ID,
): Effect.fn.Return<"ready" | "completed" | "deferred"> {
  const active = yield* current(db, sessionID)
  const latest = active
    ? undefined
    : yield* db
        .select({ anchorInputID: SessionInputResultTable.anchor_input_id })
        .from(SessionInputResultTable)
        .where(eq(SessionInputResultTable.session_id, sessionID))
        .orderBy(desc(SessionInputResultTable.joined_event_seq))
        .limit(1)
        .get()
        .pipe(Effect.orDie)
  const members =
    active?.inputs ??
    (latest
      ? yield* db
          .select({ inputID: SessionInputResultTable.input_id, operationRef: SessionInputResultTable.operation_ref })
          .from(SessionInputResultTable)
          .where(
            and(
              eq(SessionInputResultTable.session_id, sessionID),
              eq(SessionInputResultTable.anchor_input_id, latest.anchorInputID),
            ),
          )
          .all()
          .pipe(Effect.orDie)
      : [])
  const pending = yield* SessionInbox.list(db, sessionID)
  const ids = [...members.map((member) => member.inputID), ...pending.map((item) => item.id)]
  if (ids.length === 0) return "ready"
  const operations = yield* db
    .select({ inputID: TaskOperationTable.input_id, deferred: TaskOperation.inputDeferred })
    .from(TaskOperationTable)
    .where(and(eq(TaskOperationTable.target_session_id, sessionID), inArray(TaskOperationTable.input_id, ids)))
    .all()
    .pipe(Effect.orDie)
  const goals = yield* db
    .select()
    .from(SessionGoalTable)
    .where(eq(SessionGoalTable.session_id, sessionID))
    .all()
    .pipe(Effect.orDie)
  const ownership = (inputID: SessionMessage.ID, operationRef?: SessionTask.OperationReadonlyRef | null) => {
    const operation = operations.find((operation) => operation.inputID === inputID)
    if (operation?.deferred) return "deferred"
    const goal = goals.find((goal) => goal.data.rounds.some((round) => round.inputID === inputID))
    if (
      goal &&
      (goal.status !== "active" ||
        !goal.data.rounds.some((round) => round.inputID === inputID && round.revision === goal.revision))
    )
      return "deferred"
    if (operation || goal) return "owned"
    return operationRef ? "deferred" : "ordinary"
  }
  if (
    members.some((member) => ownership(member.inputID, member.operationRef) === "ordinary") ||
    pending.some((item) => ownership(item.id) === "ordinary")
  )
    return "ready"
  if (pending.some((item) => ownership(item.id) === "owned")) return "ready"
  if (
    members.some((member) => ownership(member.inputID, member.operationRef) === "deferred") ||
    pending.some((item) => ownership(item.id) === "deferred")
  )
    return "deferred"
  if (active) return "ready"
  const results = yield* Effect.forEach(members, (member) =>
    read(db, { sessionID, inputID: member.inputID }).pipe(Effect.orDie),
  )
  return results.every(
    (result) => result.status === "completed" || result.status === "failed" || result.status === "interrupted",
  )
    ? "completed"
    : "deferred"
})

export const projectMembership = Effect.fn("SessionInputResult.projectMembership")(function* (
  db: Database.Interface["db"],
  event: typeof SessionEvent.InboxDelivered.Type,
  enqueuedSeq: number,
) {
  if (!event.data.membership) return
  yield* db
    .insert(SessionInputResultTable)
    .values({
      input_id: event.data.inboxID,
      session_id: event.data.sessionID,
      anchor_input_id: event.data.membership.anchorInputID,
      operation_ref: event.data.membership.operationRef,
      joined_event_id: event.id,
      joined_event_seq: event.durable.seq,
      enqueued_seq: enqueuedSeq,
      status: "processing",
    })
    .onConflictDoNothing({ target: SessionInputResultTable.input_id })
    .run()
    .pipe(Effect.orDie)
})

export const projectCompletion = Effect.fn("SessionInputResult.projectCompletion")(function* (
  db: Database.Interface["db"],
  event: typeof SessionEvent.Step.Completed.Type,
) {
  if (!event.data.resultAnchorInputID) return
  yield* db
    .update(SessionInputResultTable)
    .set({
      status: "completed",
      assistant_message_id: event.data.assistantMessageID,
      terminal_event_id: event.id,
      terminal_event_seq: event.durable.seq,
    })
    .where(
      and(
        eq(SessionInputResultTable.session_id, event.data.sessionID),
        eq(SessionInputResultTable.anchor_input_id, event.data.resultAnchorInputID),
        eq(SessionInputResultTable.status, "processing"),
      ),
    )
    .run()
    .pipe(Effect.orDie)
})

export const projectExternalCompletion = Effect.fn("SessionInputResult.projectExternalCompletion")(function* (
  db: Database.Interface["db"],
  event: typeof SessionEvent.ExternalMessageRecorded.Type,
) {
  const anchorInputID = event.data.inputMembership?.anchorInputID
  if (!anchorInputID || event.data.needsContinuation === true) return
  yield* db
    .update(SessionInputResultTable)
    .set({
      status:
        event.data.error?.type === "external.unknown"
          ? "unverified"
          : event.data.error?.type === "external.interrupted"
            ? "interrupted"
            : event.data.error
              ? "failed"
              : "completed",
      assistant_message_id: event.data.messageID,
      terminal_event_id: event.id,
      terminal_event_seq: event.durable.seq,
      error: event.data.error,
    })
    .where(
      and(
        eq(SessionInputResultTable.session_id, event.data.sessionID),
        eq(SessionInputResultTable.anchor_input_id, anchorInputID),
        eq(SessionInputResultTable.status, "processing"),
      ),
    )
    .run()
    .pipe(Effect.orDie)
})

export const projectTerminal = Effect.fn("SessionInputResult.projectTerminal")(function* (
  db: Database.Interface["db"],
  event:
    | typeof SessionEvent.Execution.Succeeded.Type
    | typeof SessionEvent.Execution.Failed.Type
    | typeof SessionEvent.Execution.Interrupted.Type,
) {
  if (
    !event.data.resultAnchorInputID ||
    (event.type === SessionEvent.Execution.Interrupted.type && event.data.reason === "shutdown")
  )
    return
  yield* db
    .update(SessionInputResultTable)
    .set({
      status:
        event.type === SessionEvent.Execution.Failed.type
          ? "failed"
          : event.type === SessionEvent.Execution.Interrupted.type
            ? "interrupted"
            : "unverified",
      terminal_event_id: event.id,
      terminal_event_seq: event.durable.seq,
      error: event.type === SessionEvent.Execution.Failed.type ? event.data.error : undefined,
    })
    .where(
      and(
        eq(SessionInputResultTable.session_id, event.data.sessionID),
        eq(SessionInputResultTable.anchor_input_id, event.data.resultAnchorInputID),
        eq(SessionInputResultTable.status, "processing"),
      ),
    )
    .run()
    .pipe(Effect.orDie)
})

/** Resolve one admitted input from authoritative Session projections, without a busy-period or page-size shortcut. */
export const read = Effect.fn("SessionInputResult.read")(function* (
  db: Database.Interface["db"],
  input: { readonly sessionID: Session.ID; readonly inputID: SessionMessage.ID },
): Effect.fn.Return<Result, MessageDecodeError> {
  // Inbox consumption and message insertion commit together; read both from the same snapshot.
  return yield* db
    .transaction(() =>
      Effect.gen(function* (): Effect.fn.Return<Result, MessageDecodeError> {
        const anchor = yield* db
          .select({ seq: SessionMessageTable.seq, type: SessionMessageTable.type })
          .from(SessionMessageTable)
          .where(and(eq(SessionMessageTable.id, input.inputID), eq(SessionMessageTable.session_id, input.sessionID)))
          .get()
          .pipe(Effect.orDie)
        if (!anchor) {
          const pending = yield* SessionInbox.find(db, input.inputID)
          return {
            status:
              pending?.sessionID === input.sessionID && (pending.type === "user" || pending.type === "synthetic")
                ? "pending"
                : "missing",
          }
        }
        if (anchor.type !== "user" && anchor.type !== "synthetic") return { status: "missing" }
        const membership = yield* db
          .select()
          .from(SessionInputResultTable)
          .where(
            and(
              eq(SessionInputResultTable.input_id, input.inputID),
              eq(SessionInputResultTable.session_id, input.sessionID),
            ),
          )
          .get()
          .pipe(Effect.orDie)
        if (membership) {
          const members = yield* db
            .select({ inputID: SessionInputResultTable.input_id })
            .from(SessionInputResultTable)
            .where(
              and(
                eq(SessionInputResultTable.session_id, input.sessionID),
                eq(SessionInputResultTable.anchor_input_id, membership.anchor_input_id),
              ),
            )
            .orderBy(asc(SessionInputResultTable.joined_event_seq))
            .all()
            .pipe(Effect.orDie)
          const evidence = {
            sharedInputs: members.map((member) => member.inputID),
            ...(membership.terminal_event_id ? { resultEventID: membership.terminal_event_id } : {}),
          }
          if (membership.status === "processing") return { status: "processing", ...evidence }
          if (membership.status === "failed")
            return { status: "failed", error: membership.error ?? undefined, ...evidence }
          if (membership.status === "interrupted") return { status: "interrupted", ...evidence }
          if (membership.status !== "completed" || !membership.assistant_message_id)
            return { status: "unverified", ...evidence }
          const row = yield* db
            .select()
            .from(SessionMessageTable)
            .where(
              and(
                eq(SessionMessageTable.id, membership.assistant_message_id),
                eq(SessionMessageTable.session_id, input.sessionID),
              ),
            )
            .get()
            .pipe(Effect.orDie)
          if (!row) return { status: "unverified", ...evidence }
          const assistant = yield* SessionHistory.decodeMessageRow(row)
          if (
            assistant.type !== "assistant" ||
            assistant.time.completed === undefined ||
            assistant.error !== undefined ||
            assistant.needsContinuation !== false ||
            assistant.completion?.id !== membership.terminal_event_id ||
            assistant.completion?.seq !== membership.terminal_event_seq
          )
            return { status: "unverified", ...evidence }
          return { status: "completed", assistant, ...evidence }
        }
        const session = yield* db
          .select({ parentID: SessionTable.parent_id })
          .from(SessionTable)
          .where(eq(SessionTable.id, input.sessionID))
          .get()
          .pipe(Effect.orDie)
        if (!session) return { status: "missing" }
        if (session.parentID === null) return { status: "unverified" }
        // Pre-membership delegated children retain their original receipt contract.
        const rows = yield* db
          .select()
          .from(SessionMessageTable)
          .where(and(eq(SessionMessageTable.session_id, input.sessionID), gt(SessionMessageTable.seq, anchor.seq)))
          .orderBy(asc(SessionMessageTable.seq))
          .all()
          .pipe(Effect.orDie)
        for (const row of rows) {
          const message = yield* SessionHistory.decodeMessageRow(row)
          if (message.type === "idle") {
            if (message.outcome === "failed") return { status: "failed", error: message.error }
            if (message.outcome === "interrupted") return { status: "interrupted" }
            return { status: "unverified" }
          }
          if (message.type !== "assistant" || message.time.completed === undefined || message.error !== undefined)
            continue
          if (message.needsContinuation === undefined) return { status: "unverified" }
          if (!message.needsContinuation) return { status: "completed", assistant: message }
        }
        return { status: "processing" }
      }),
    )
    .pipe(Effect.catchTag("SqlError", Effect.die))
})
