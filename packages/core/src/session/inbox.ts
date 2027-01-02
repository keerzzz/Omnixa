export * as SessionInbox from "./inbox.js"

import { and, asc, eq, notExists, or, sql } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import {
  Compaction,
  CompactionPayload,
  Delivery,
  Info,
  Item,
  Move,
  MovePayload,
  Synthetic,
  SyntheticPayload,
  User,
  UserPayload,
} from "@omnixa/schema/session-inbox"
import { Database } from "../database/database.js"
import { Bus } from "../bus.js"
import { KeyedMutex } from "../effect/keyed-mutex.js"
import { cancelNotebookInput } from "./notebook-execution.js"
import { SessionEvent } from "./event.js"
import { SessionMessage } from "./message.js"
import { SessionSchema } from "./schema.js"
import {
  SessionInboxCancelledTable,
  SessionInboxTable,
  SessionInputResultTable,
  SessionMessageTable,
  SessionTable,
  TaskOperationTable,
} from "./sql.js"
import { SessionTask } from "@omnixa/schema/session-task"
import { Consultation, ConsultationConflictError } from "./consultation.js"
import { TaskOperation, OperationConflictError } from "./task-operation.js"
import { CommunicationRecord } from "./communication-record.js"
import { Model } from "@omnixa/schema/model"
import { SessionCommunication } from "@omnixa/schema/session-communication"
import { sameModel } from "./error.js"

type DatabaseService = Database.Interface["db"]

export {
  Compaction,
  CompactionPayload,
  Delivery,
  Info,
  Item,
  Move,
  MovePayload,
  Synthetic,
  SyntheticPayload,
  User,
  UserPayload,
}

/**
 * Which pending input `promote` may consume: "steer" promotes steers only (a step
 * boundary mid-work), while "input" also allows one queued input when no steers are
 * waiting (the idle boundary, where the Session picks up fresh work).
 */
export type Promotable = "input" | "steer"

const decodeUser = Schema.decodeUnknownSync(UserPayload)
const encodeUser = Schema.encodeSync(UserPayload)
const decodeSynthetic = Schema.decodeUnknownSync(SyntheticPayload)
const encodeSynthetic = Schema.encodeSync(SyntheticPayload)
const decodeCompaction = Schema.decodeUnknownSync(CompactionPayload)
const encodeCompaction = Schema.encodeSync(CompactionPayload)
const decodeMove = Schema.decodeUnknownSync(MovePayload)
const encodeMove = Schema.encodeSync(MovePayload)
const decodeMessage = Schema.decodeUnknownSync(SessionMessage.Info)
const inboxLocks = KeyedMutex.makeUnsafe<SessionSchema.ID>()
type PendingRef = { readonly id: SessionMessage.ID; readonly sessionID: SessionSchema.ID }
type PreparedCompaction = { readonly selection?: Model.Intent; readonly beforeCommit?: Effect.Effect<void> }
type CompactionAdmission = PendingRef & PreparedCompaction & { readonly delivery: Delivery }
type AdmissionRequest<Type extends Item["type"]> = PendingRef & {
  readonly item: Item & { readonly type: Type }
  readonly consultation?: Consultation.Operation
  readonly operation?: SessionTask.OperationReadonlyRef
  readonly communication?: SessionCommunication.Record
  readonly beforeCommit?: Effect.Effect<void>
}

export const serialized = <A, E, R>(sessionID: SessionSchema.ID, effect: Effect.Effect<A, E, R>) =>
  inboxLocks.withLock(sessionID)(effect)

export class LifecycleConflict extends Schema.TaggedError<LifecycleConflict>()("SessionInbox.LifecycleConflict", {
  id: SessionMessage.ID,
  reason: Schema.optional(
    Schema.Literals(["cancelled", "delivered", "selection_changed", "source_changed", "steer_incompatible"]),
  ),
}) {}

function matches<Type extends Item["type"]>(
  stored: Info,
  request: PendingRef & { readonly type: Type },
): stored is Extract<Info, { readonly type: Type }> {
  return stored.sessionID === request.sessionID && stored.type === request.type
}

const fromRow = (row: typeof SessionInboxTable.$inferSelect): Info => {
  const base = {
    id: SessionMessage.ID.make(row.id),
    sessionID: SessionSchema.ID.make(row.session_id),
    time: { created: DateTime.makeUnsafe(row.time_created) },
  }
  if (row.type === "compaction")
    return Compaction.make({
      ...base,
      type: "compaction",
      payload: decodeCompaction(row.payload),
      delivery: row.delivery,
    })
  if (row.type === "move")
    return Move.make({ ...base, type: "move", payload: decodeMove(row.payload), delivery: row.delivery })
  if (row.type === "user")
    return User.make({
      ...base,
      type: "user",
      payload: decodeUser(row.payload),
      delivery: row.delivery,
    })
  if (row.type === "synthetic")
    return Synthetic.make({
      ...base,
      type: "synthetic",
      payload: decodeSynthetic(row.payload),
      delivery: row.delivery,
    })
  throw new LifecycleConflict({ id: base.id })
}

export const find = Effect.fn("SessionInbox.find")(function* (db: DatabaseService, id: SessionMessage.ID) {
  const row = yield* db.select().from(SessionInboxTable).where(eq(SessionInboxTable.id, id)).get().pipe(Effect.orDie)
  return row === undefined ? undefined : fromRow(row)
})

const assertNotCancelled = Effect.fn("SessionInbox.assertNotCancelled")(function* (
  db: DatabaseService,
  input: PendingRef,
) {
  const cancelled = yield* db
    .select({ sessionID: SessionInboxCancelledTable.session_id })
    .from(SessionInboxCancelledTable)
    .where(eq(SessionInboxCancelledTable.id, input.id))
    .get()
    .pipe(Effect.orDie)
  if (cancelled)
    yield* new LifecycleConflict({
      id: input.id,
      reason: cancelled.sessionID === input.sessionID ? "cancelled" : undefined,
    })
})

const promotedFromMessage = Effect.fn("SessionInbox.promotedFromMessage")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  id: SessionMessage.ID,
  delivery: Delivery,
) {
  const row = yield* db
    .select()
    .from(SessionMessageTable)
    .where(eq(SessionMessageTable.id, id))
    .get()
    .pipe(Effect.orDie)
  if (row === undefined) return undefined
  if (row.session_id !== sessionID || (row.type !== "user" && row.type !== "synthetic"))
    return yield* new LifecycleConflict({ id })
  const message = decodeMessage({ ...row.data, id: row.id, type: row.type })
  const base = { id, sessionID, time: { created: message.time.created }, delivery }
  if (message.type === "user")
    return User.make({
      ...base,
      type: "user",
      payload: decodeUser(message),
    })
  if (message.type === "synthetic")
    return Synthetic.make({
      ...base,
      type: "synthetic",
      payload: decodeSynthetic(message),
    })
  return yield* new LifecycleConflict({ id })
})

export type Interface = Effect.Success<ReturnType<typeof make>>

export class Service extends Context.Service<Service, Interface>()("@omnixa/SessionInbox") {}

export const make = Effect.fn("SessionInbox.make")(function* () {
  const database = yield* Database.Service
  const db = database.db
  const bus = yield* Bus.Service

  /** First admission wins for matching Session and type, without preparing a new payload. */
  const reconcile = Effect.fn("SessionInbox.reconcile")(function* <Type extends Item["type"]>(request: {
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly type: Type
    readonly delivery: Delivery
    readonly consultation?: Consultation.Operation
    readonly operation?: SessionTask.OperationReadonlyRef
    readonly communication?: SessionCommunication.Record
  }) {
    yield* assertNotCancelled(db, request)
    yield* Consultation.assertAdmission(db, { ...request, operation: request.consultation }).pipe(
      Effect.mapError(() => new LifecycleConflict({ id: request.id })),
    )
    const existing =
      (yield* find(db, request.id)) ?? (yield* promotedFromMessage(db, request.sessionID, request.id, request.delivery))
    yield* CommunicationRecord.assertAdmission(db, { ...request, existing }).pipe(
      Effect.mapError(() => new LifecycleConflict({ id: request.id })),
    )
    yield* TaskOperation.assertAdmission(db, { ...request, item: existing, reconciled: existing !== undefined }).pipe(
      Effect.mapError(() => new LifecycleConflict({ id: request.id })),
    )
    if (existing === undefined) return undefined
    if (existing.type === "compaction" || !matches(existing, request))
      return yield* new LifecycleConflict({ id: request.id })
    return existing
  })

  const admitItem = Effect.fn("SessionInbox.admitItem")(function* <Type extends Item["type"]>(
    request: AdmissionRequest<Type>,
  ) {
    const lookup = {
      id: request.id,
      sessionID: request.sessionID,
      type: request.item.type,
      delivery: request.item.delivery,
      consultation: request.consultation,
      operation: request.operation,
      communication: request.communication,
    }
    const existing = yield* reconcile(lookup)
    if (existing !== undefined) return existing
    const submitted: Item = request.item
    const item =
      submitted.type === "user"
        ? {
            ...submitted,
            payload: yield* Consultation.attach(db, request.sessionID, submitted.payload).pipe(
              Effect.mapError(() => new LifecycleConflict({ id: request.id })),
            ),
          }
        : submitted
    const admitted = yield* bus
      .publish(
        SessionEvent.InboxEnqueued,
        {
          inboxID: request.id,
          sessionID: request.sessionID,
          item,
          consultation: request.consultation,
          operation: request.operation,
          communication: request.communication,
        },
        {
          commit: () =>
            Effect.gen(function* () {
              if (request.beforeCommit) yield* request.beforeCommit
              yield* TaskOperation.assertAdmission(db, { ...lookup, item }).pipe(Effect.orDie)
            }),
        },
      )
      .pipe(
        Effect.map((event) =>
          Info.make({
            id: request.id,
            sessionID: request.sessionID,
            time: { created: DateTime.makeUnsafe(event.created) },
            ...item,
          }),
        ),
        Effect.catchDefect((defect) =>
          defect instanceof ConsultationConflictError || defect instanceof OperationConflictError
            ? Effect.fail(new LifecycleConflict({ id: request.id }))
            : defect instanceof LifecycleConflict
              ? reconcile(lookup).pipe(
                  Effect.flatMap((stored) => (stored === undefined ? Effect.fail(defect) : Effect.succeed(stored))),
                )
              : Effect.die(defect),
        ),
      )
    if (!matches(admitted, lookup)) return yield* new LifecycleConflict({ id: request.id })
    return admitted
  })

  const admit = Effect.fn("SessionInbox.admit")(function* <Type extends Item["type"]>(request: AdmissionRequest<Type>) {
    // Only consultation admissions transfer reference ownership. Ordinary publication retains its existing race reconciliation.
    const consultation = yield* Consultation.get(db, request.sessionID)
    return yield* consultation ? serialized(request.sessionID, admitItem(request)) : admitItem(request)
  })

  function admitCompaction(
    input: CompactionAdmission & { readonly prepare?: undefined },
  ): Effect.Effect<Compaction, LifecycleConflict>
  function admitCompaction<E, R>(
    input: CompactionAdmission & {
      readonly prepare: Effect.Effect<PreparedCompaction, E, R>
    },
  ): Effect.Effect<Compaction, LifecycleConflict | E, R>
  function admitCompaction<E, R>(
    input: CompactionAdmission & {
      readonly prepare?: Effect.Effect<PreparedCompaction, E, R>
    },
  ) {
    return serialized(
      input.sessionID,
      Effect.gen(function* () {
        const exact = yield* find(db, input.id)
        if (exact) {
          if (exact.type === "compaction" && exact.sessionID === input.sessionID) return exact
          return yield* new LifecycleConflict({ id: input.id })
        }
        if (yield* promotedFromMessage(db, input.sessionID, input.id, input.delivery))
          return yield* new LifecycleConflict({ id: input.id })
        const pending = (yield* list(db, input.sessionID)).find((item) => item.type === "compaction")
        if (pending) return pending
        const prepared = input.prepare ? yield* input.prepare : input
        return yield* admitItem({
          id: input.id,
          sessionID: input.sessionID,
          beforeCommit: prepared.beforeCommit,
          item: {
            type: "compaction",
            payload: prepared.selection ? { selection: prepared.selection } : {},
            delivery: Delivery.make(input.delivery),
          },
        })
      }),
    )
  }

  const cancel = Effect.fn("SessionInbox.cancel")((input: PendingRef) =>
    publishMutation(
      input,
      bus.publish(SessionEvent.InboxCancelled, {
        sessionID: input.sessionID,
        inboxID: input.id,
      }),
    ),
  )

  const steer = Effect.fn("SessionInbox.steer")((input: PendingRef) =>
    publishMutation(
      input,
      bus.publish(SessionEvent.InboxDeliveryChanged, {
        sessionID: input.sessionID,
        inboxID: input.id,
        delivery: "steer",
      }),
    ),
  )

  const queue = Effect.fn("SessionInbox.queue")((input: PendingRef) =>
    publishMutation(
      input,
      bus.publish(SessionEvent.InboxDeliveryChanged, {
        sessionID: input.sessionID,
        inboxID: input.id,
        delivery: "queue",
      }),
    ),
  )

  return {
    list: (sessionID: SessionSchema.ID) => list(db, sessionID),
    reconcile,
    admit,
    admitCompaction,
    cancel,
    steer,
    queue,
  }
})

export const layer = Layer.effect(Service, make())

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })

export const projectAdmitted = Effect.fn("SessionInbox.projectAdmitted")(function* (
  db: DatabaseService,
  request: {
    readonly enqueuedSeq: number
    readonly id: SessionMessage.ID
    readonly sessionID: SessionSchema.ID
    readonly item: Item
    readonly timeCreated: number
  },
) {
  yield* assertNotCancelled(db, request).pipe(Effect.orDie)
  const message = yield* db
    .select({ id: SessionMessageTable.id })
    .from(SessionMessageTable)
    .where(eq(SessionMessageTable.id, request.id))
    .get()
    .pipe(Effect.orDie)
  if (message !== undefined) return yield* Effect.die(new LifecycleConflict({ id: request.id }))
  const stored = yield* db
    .insert(SessionInboxTable)
    .values({
      id: request.id,
      session_id: request.sessionID,
      type: request.item.type,
      payload:
        request.item.type === "user"
          ? encodeUser(request.item.payload)
          : request.item.type === "synthetic"
            ? encodeSynthetic(request.item.payload)
            : request.item.type === "compaction"
              ? encodeCompaction(request.item.payload)
              : encodeMove(request.item.payload),
      delivery: request.item.delivery,
      enqueued_seq: request.enqueuedSeq,
      time_created: request.timeCreated,
    })
    .onConflictDoNothing()
    .returning({ id: SessionInboxTable.id })
    .get()
    .pipe(Effect.orDie)
  if (!stored) return yield* Effect.die(new LifecycleConflict({ id: request.id }))
  if (request.item.type === "user" && request.item.delivery === "steer")
    yield* assertSteerCompatible(db, request.sessionID, request.id, request.item.payload.selection)
  const selection =
    request.item.type === "user" || request.item.type === "compaction" ? request.item.payload.selection : undefined
  if (selection) {
    const session = yield* db
      .select({
        revision: SessionTable.selection_revision,
        bindings: SessionTable.model_bindings,
      })
      .from(SessionTable)
      .where(eq(SessionTable.id, request.sessionID))
      .get()
      .pipe(Effect.orDie)
    if (selection.selectionRevision !== undefined && selection.selectionRevision !== session?.revision)
      return yield* Effect.die(new LifecycleConflict({ id: request.id, reason: "selection_changed" }))
    if (
      request.item.type === "user" &&
      !Model.Selection.isGroup(selection.model) &&
      selection.model.connection &&
      !session?.bindings?.[selection.model.providerID]
    )
      yield* db
        .update(SessionTable)
        .set({
          model_bindings: { ...session?.bindings, [selection.model.providerID]: selection.model.connection },
          selection_revision: sql`${SessionTable.selection_revision} + 1`,
        })
        .where(eq(SessionTable.id, request.sessionID))
        .run()
        .pipe(Effect.orDie)
  }
})

/**
 * Consume one pending row at promotion. The row's content feeds the projected
 * message insert inside the same event transaction; the deleted row is what
 * makes the table pending-only.
 */
export const projectDelivered = Effect.fn("SessionInbox.projectDelivered")(function* (
  db: DatabaseService,
  input: PendingRef,
) {
  const deleted = yield* db
    .delete(SessionInboxTable)
    .where(and(eq(SessionInboxTable.id, input.id), eq(SessionInboxTable.session_id, input.sessionID)))
    .returning()
    .get()
    .pipe(Effect.orDie)
  if (!deleted) return yield* Effect.die(new LifecycleConflict({ id: input.id }))
  return { item: fromRow(deleted), enqueuedSeq: deleted.enqueued_seq }
})

export const projectCancelled = Effect.fn("SessionInbox.projectCancelled")(function* (
  db: DatabaseService,
  input: PendingRef,
) {
  const pending = yield* find(db, input.id)
  if (pending?.sessionID === input.sessionID && pending.type === "user") {
    yield* Consultation.projectCancelled(db, pending).pipe(Effect.orDie)
    yield* cancelNotebookInput(db, input.sessionID, input.id)
  }
  const deleted = yield* db
    .delete(SessionInboxTable)
    .where(
      and(
        eq(SessionInboxTable.id, input.id),
        eq(SessionInboxTable.session_id, input.sessionID),
        or(eq(SessionInboxTable.delivery, "queue"), eq(SessionInboxTable.delivery, "steer")),
      ),
    )
    .returning({ id: SessionInboxTable.id, type: SessionInboxTable.type })
    .get()
    .pipe(Effect.orDie)
  if (!deleted) {
    const cancelled = yield* db
      .select({ id: SessionInboxCancelledTable.id })
      .from(SessionInboxCancelledTable)
      .where(
        and(eq(SessionInboxCancelledTable.id, input.id), eq(SessionInboxCancelledTable.session_id, input.sessionID)),
      )
      .get()
      .pipe(Effect.orDie)
    const delivered = yield* db
      .select({ id: SessionMessageTable.id })
      .from(SessionMessageTable)
      .where(and(eq(SessionMessageTable.id, input.id), eq(SessionMessageTable.session_id, input.sessionID)))
      .get()
      .pipe(Effect.orDie)
    return yield* Effect.die(
      new LifecycleConflict({
        id: input.id,
        reason: cancelled ? "cancelled" : delivered ? "delivered" : undefined,
      }),
    )
  }
  if (deleted.type === "user")
    yield* db
      .insert(SessionInboxCancelledTable)
      .values({ id: input.id, session_id: input.sessionID })
      .run()
      .pipe(Effect.orDie)
})

const projectDelivery = Effect.fn("SessionInbox.projectDelivery")(function* (
  db: DatabaseService,
  input: PendingRef & { readonly from: Delivery; readonly to: Delivery },
) {
  if (input.to === "steer") {
    const pending = yield* find(db, input.id)
    if (pending?.type === "user") yield* assertSteerCompatible(db, input.sessionID, input.id, pending.payload.selection)
  }
  const updated = yield* db
    .update(SessionInboxTable)
    .set({ delivery: input.to })
    .where(
      and(
        eq(SessionInboxTable.id, input.id),
        eq(SessionInboxTable.session_id, input.sessionID),
        eq(SessionInboxTable.delivery, input.from),
      ),
    )
    .returning({ id: SessionInboxTable.id })
    .get()
    .pipe(Effect.orDie)
  if (!updated) return yield* Effect.die(new LifecycleConflict({ id: input.id }))
})

export const projectDeliveryChanged = Effect.fn("SessionInbox.projectDeliveryChanged")(
  (db: DatabaseService, input: PendingRef & { readonly delivery: Delivery }) =>
    projectDelivery(db, {
      ...input,
      from: input.delivery === "steer" ? "queue" : "steer",
      to: input.delivery,
    }),
)

export const list = Effect.fn("SessionInbox.list")(function* (db: DatabaseService, sessionID: SessionSchema.ID) {
  const rows = yield* db
    .select()
    .from(SessionInboxTable)
    .where(eq(SessionInboxTable.session_id, sessionID))
    .orderBy(asc(SessionInboxTable.enqueued_seq))
    .all()
    .pipe(Effect.orDie)
  return rows.map(fromRow)
})

export const moveIDs = Effect.fn("SessionInbox.moveIDs")(function* (db: DatabaseService, sessionID: SessionSchema.ID) {
  return yield* db
    .select({ id: SessionInboxTable.id })
    .from(SessionInboxTable)
    .where(and(eq(SessionInboxTable.session_id, sessionID), eq(SessionInboxTable.type, "move")))
    .orderBy(asc(SessionInboxTable.enqueued_seq))
    .all()
    .pipe(Effect.orDie)
})

const nextPromotableRow = Effect.fnUntraced(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  promotable: Promotable,
) {
  const steer = (yield* pendingSteers(db, sessionID))[0]
  if (steer) {
    const selected = yield* activeSelection(db, sessionID)
    return compatible(selected, steer) ? steer : undefined
  }
  if (promotable !== "input") return undefined
  return yield* db
    .select()
    .from(SessionInboxTable)
    .where(
      and(eq(SessionInboxTable.session_id, sessionID), eq(SessionInboxTable.delivery, "queue"), taskInputAvailable(db)),
    )
    .orderBy(asc(SessionInboxTable.enqueued_seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
})

export const nextPromotable = Effect.fn("SessionInbox.nextPromotable")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  promotable: Promotable,
) {
  const row = yield* nextPromotableRow(db, sessionID, promotable)
  return row ? fromRow(row) : undefined
})

/** Which pending rows count: "input" means any item in either delivery mode. */
export type Scope = "input" | Delivery

export const has = Effect.fn("SessionInbox.has")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  scope: Scope,
) {
  const row = yield* db
    .select({ id: SessionInboxTable.id })
    .from(SessionInboxTable)
    .where(
      and(
        eq(SessionInboxTable.session_id, sessionID),
        taskInputAvailable(db),
        scope === "input"
          ? or(eq(SessionInboxTable.delivery, "steer"), eq(SessionInboxTable.delivery, "queue"))
          : eq(SessionInboxTable.delivery, scope),
      ),
    )
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return row !== undefined
})

const publishMutation = <A, E, R>(input: PendingRef, effect: Effect.Effect<A, E, R>) =>
  serialized(input.sessionID, effect).pipe(
    Effect.asVoid,
    // Bus projectors abort their transaction through the defect channel.
    Effect.catchDefect((defect) => (defect instanceof LifecycleConflict ? Effect.fail(defect) : Effect.die(defect))),
  )

const activeSelection = Effect.fnUntraced(function* (db: DatabaseService, sessionID: SessionSchema.ID) {
  const processing = yield* db
    .select({ id: SessionInputResultTable.input_id })
    .from(SessionInputResultTable)
    .where(and(eq(SessionInputResultTable.session_id, sessionID), eq(SessionInputResultTable.status, "processing")))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  if (!processing) return undefined
  const session = yield* db
    .select({ selection: SessionTable.execution_model })
    .from(SessionTable)
    .where(eq(SessionTable.id, sessionID))
    .get()
    .pipe(Effect.orDie)
  return session?.selection ? Schema.decodeUnknownSync(Model.Intent)(session.selection) : undefined
})

function sameSelection(current: Model.Intent | undefined, selection: Model.Intent | undefined) {
  if (!current || !selection) return true
  return (
    sameModel(current.model, selection.model) &&
    (selection.selectionRevision === undefined || current.selectionRevision === selection.selectionRevision) &&
    current.sourceRevision === selection.sourceRevision
  )
}

function compatible(current: Model.Intent | undefined, row: typeof SessionInboxTable.$inferSelect) {
  return row.type !== "user" || sameSelection(current, decodeUser(row.payload).selection)
}

const assertSteerCompatible = Effect.fnUntraced(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  id: SessionMessage.ID,
  selection: Model.Intent | undefined,
) {
  if (!sameSelection(yield* activeSelection(db, sessionID), selection))
    yield* Effect.die(new LifecycleConflict({ id, reason: "steer_incompatible" }))
})

type DeliveredUser<E, R> = (source: {
  readonly id: SessionMessage.ID
  readonly text: string
}) => Effect.Effect<void, E, R>

const publish = <E = never, R = never>(
  db: DatabaseService,
  bus: Bus.Interface,
  sessionID: SessionSchema.ID,
  rows: ReadonlyArray<typeof SessionInboxTable.$inferSelect>,
  onDelivered?: DeliveredUser<E, R>,
  membership?: { readonly anchorInputID: SessionMessage.ID },
  beforeDelivery?: (entry: User) => Effect.Effect<Model.Intent | void, E, R>,
) =>
  Effect.fn("SessionInbox.publish")(function* () {
    let selected = yield* activeSelection(db, sessionID)
    let promoted = 0
    for (const row of rows) {
      const entry = fromRow(row)
      if (entry.type === "compaction") return yield* Effect.die(new LifecycleConflict({ id: entry.id }))
      const captured = entry.type === "user" ? entry.payload.selection : undefined
      if (!sameSelection(selected, captured)) return promoted
      const selection = entry.type === "user" && beforeDelivery ? yield* beforeDelivery(entry) : undefined
      const intent = captured ?? selection ?? undefined
      // Legacy source recovery must precede grouping so another account cannot absorb this input.
      if (!captured && !sameSelection(selected, intent)) return promoted
      if (!selected && intent) {
        const session = yield* db
          .select({ revision: SessionTable.selection_revision })
          .from(SessionTable)
          .where(eq(SessionTable.id, sessionID))
          .get()
          .pipe(Effect.orDie)
        selected = { ...intent, selectionRevision: session?.revision ?? intent.selectionRevision }
      }
      const operation = membership
        ? yield* db
            .select({
              sourceSessionID: TaskOperationTable.source_session_id,
              operationID: TaskOperationTable.operation_id,
            })
            .from(TaskOperationTable)
            .where(and(eq(TaskOperationTable.input_id, entry.id), eq(TaskOperationTable.target_session_id, sessionID)))
            .get()
            .pipe(Effect.orDie)
        : undefined
      // Observation belongs only to a successful new delivery, never the conflict reconciliation below.
      yield* Effect.uninterruptible(
        bus
          .publish(SessionEvent.InboxDelivered, {
            sessionID,
            inboxID: entry.id,
            selection: selection ?? undefined,
            correctionSourceVersion: entry.type === "user" && onDelivered ? 1 : undefined,
            membership: membership
              ? {
                  anchorInputID: membership.anchorInputID,
                  operationRef: operation ? new SessionTask.OperationReadonlyRef(operation) : undefined,
                }
              : undefined,
          })
          .pipe(
            Effect.flatMap(() =>
              entry.type === "user" && onDelivered
                ? onDelivered({ id: entry.id, text: entry.payload.text })
                : Effect.void,
            ),
          ),
      ).pipe(
        Effect.catchDefect((defect) =>
          defect instanceof LifecycleConflict
            ? promotedFromMessage(db, sessionID, entry.id, entry.delivery).pipe(
                Effect.flatMap((stored) => (stored !== undefined ? Effect.void : Effect.die(defect))),
                Effect.orDie,
              )
            : Effect.die(defect),
        ),
      )
      promoted++
    }
    return promoted
  })()

/** Deliver only the bound User. Ordinary execution rechecks inbox priority; Notebook uses its pinned input. */
export const promoteBoundUser = (
  db: DatabaseService,
  bus: Bus.Interface,
  sessionID: SessionSchema.ID,
  id: SessionMessage.ID,
  promotable?: Promotable,
) =>
  serialized(
    sessionID,
    Effect.gen(function* () {
      const row =
        promotable === undefined
          ? yield* db
              .select()
              .from(SessionInboxTable)
              .where(and(eq(SessionInboxTable.id, id), eq(SessionInboxTable.session_id, sessionID)))
              .get()
              .pipe(Effect.orDie)
          : yield* nextPromotableRow(db, sessionID, promotable)
      if (!row || row.id !== id || row.type !== "user") return false
      yield* publish(db, bus, sessionID, [row], undefined, { anchorInputID: id })
      return true
    }),
  )

/**
 * Promotes pending input into visible messages and returns the promoted count,
 * or undefined when the runner must first handle a pending control.
 * Steered compaction takes priority over pending prompts, without crossing a move.
 * Only the "input" scope may fall through to one queued input.
 */
export const promote = <E = never, R = never>(
  db: DatabaseService,
  bus: Bus.Interface,
  sessionID: SessionSchema.ID,
  scope: Promotable,
  onDelivered?: DeliveredUser<E, R>,
  membership?: { readonly anchorInputID?: SessionMessage.ID },
  beforeDelivery?: (entry: User) => Effect.Effect<Model.Intent | void, E, R>,
) =>
  Effect.fn("SessionInbox.promote")(function* () {
    return yield* serialized(
      sessionID,
      Effect.gen(function* () {
        const steers = yield* pendingSteers(db, sessionID)
        if (steers.length > 0 || scope === "steer") {
          const control = steers.findIndex((row) => row.type === "compaction" || row.type === "move")
          if (control === 0) return undefined
          const rows = control === -1 ? steers : steers.slice(0, control)
          return yield* publish(
            db,
            bus,
            sessionID,
            rows,
            onDelivered,
            membership && rows[0]
              ? { anchorInputID: membership.anchorInputID ?? SessionMessage.ID.make(rows[0].id) }
              : undefined,
            beforeDelivery,
          )
        }

        const queued = yield* db
          .select()
          .from(SessionInboxTable)
          .where(
            and(
              eq(SessionInboxTable.session_id, sessionID),
              eq(SessionInboxTable.delivery, "queue"),
              taskInputAvailable(db),
            ),
          )
          .orderBy(asc(SessionInboxTable.enqueued_seq))
          .limit(1)
          .get()
          .pipe(Effect.orDie)
        if (!queued) return 0
        if (queued.type === "compaction" || queued.type === "move") return undefined
        const joined = membership
          ? { anchorInputID: membership.anchorInputID ?? SessionMessage.ID.make(queued.id) }
          : undefined
        const promoted = yield* publish(db, bus, sessionID, [queued], onDelivered, joined, beforeDelivery)
        const arrivedSteers = yield* pendingSteers(db, sessionID)
        const control = arrivedSteers.findIndex((row) => row.type === "compaction" || row.type === "move")
        return (
          promoted +
          (yield* publish(
            db,
            bus,
            sessionID,
            control === -1 ? arrivedSteers : arrivedSteers.slice(0, control),
            onDelivered,
            joined,
            beforeDelivery,
          ))
        )
      }),
    )
  })()

const pendingSteers = (db: DatabaseService, sessionID: SessionSchema.ID) =>
  db
    .select()
    .from(SessionInboxTable)
    .where(
      and(eq(SessionInboxTable.session_id, sessionID), eq(SessionInboxTable.delivery, "steer"), taskInputAvailable(db)),
    )
    .orderBy(asc(SessionInboxTable.enqueued_seq))
    .all()
    .pipe(
      Effect.orDie,
      Effect.map((rows) => {
        // A move changes the context's Location: never pull compaction across it.
        // Within that boundary, compact before promoting even earlier steers so
        // their text stays verbatim after the checkpoint, not inside its summary.
        const control = rows.findIndex((row) => row.type === "compaction" || row.type === "move")
        if (control > 0 && rows[control].type === "compaction") rows.unshift(...rows.splice(control, 1))
        return rows
      }),
    )

const taskInputAvailable = (db: DatabaseService) =>
  notExists(
    db
      .select({ inputID: TaskOperationTable.input_id })
      .from(TaskOperationTable)
      .where(
        and(
          eq(TaskOperationTable.input_id, SessionInboxTable.id),
          eq(TaskOperationTable.target_session_id, SessionInboxTable.session_id),
          TaskOperation.inputDeferred,
        ),
      ),
  )
