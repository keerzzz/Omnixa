export * as PersonalMemory from "./personal-memory"

import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm"
import { Context, Data, Effect, Layer } from "effect"
import { PersonalMemory as PersonalMemorySchema } from "@omnixa/schema/personal-memory"
import { PositiveInt } from "@omnixa/schema/schema"
import { Database } from "../database/database"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Bus } from "../bus"
import { PersonalMemoryTable } from "./personal-memory.sql"

export class RevisionConflictError extends Data.TaggedError("RevisionConflictError")<{
  readonly id: PersonalMemorySchema.ID
  readonly expectedRevision: number
  readonly actualRevision: number
  readonly message: string
}> {}

// Telemetry (plan §3.8.4): lifecycle markers WITHOUT content.
export const Event = {
  Proposed: Bus.ephemeral({
    type: "assistant_memory_proposed",
    schema: { memoryID: PersonalMemorySchema.ID },
  }),
  Confirmed: Bus.ephemeral({
    type: "assistant_memory_confirmed",
    schema: { memoryID: PersonalMemorySchema.ID },
  }),
  Rejected: Bus.ephemeral({
    type: "assistant_memory_rejected",
    schema: { memoryID: PersonalMemorySchema.ID },
  }),
}

/**
 * User-level personal memory (PRD §9, M2): confirm-first model. The AI only
 * proposes (`propose`); derived entries stay pending and are NEVER injected
 * until the user confirms. Audit: writes leave the row (rejected/deleted are
 * terminal statuses, not row removals).
 */

const toInfo = (row: typeof PersonalMemoryTable.$inferSelect): PersonalMemorySchema.Info =>
  new PersonalMemorySchema.Info({
    id: row.id,
    content: row.content,
    source: row.source,
    trustLevel: row.trust_level,
    sensitivityLevel: row.sensitivity_level,
    status: row.status,
    ...(row.source_session_id ? { sourceSessionID: row.source_session_id } : {}),
    ...(row.source_message_id ? { sourceMessageID: row.source_message_id } : {}),
    ...(row.created_by ? { createdBy: row.created_by } : {}),
    revision: PositiveInt.make(row.revision),
    ...(row.confirmed_at !== null && row.confirmed_at !== undefined ? { confirmedAt: row.confirmed_at } : {}),
    createdAt: row.time_created,
    updatedAt: row.time_updated,
  })

export interface Interface {
  /** AI proposal entry point. Returns the pending candidate for user review. */
  readonly propose: (input: {
    readonly content: string
    readonly source: PersonalMemorySchema.Source
    readonly trustLevel: PersonalMemorySchema.TrustLevel
    readonly sensitivityLevel: PersonalMemorySchema.SensitivityLevel
    readonly sourceSessionID?: string
    readonly sourceMessageID?: string
    readonly createdBy?: string
  }) => Effect.Effect<PersonalMemorySchema.Info>
  /** All entries, newest first (Memory Inspector). */
  readonly list: () => Effect.Effect<ReadonlyArray<PersonalMemorySchema.Info>>
  /** Pending proposals awaiting user review. */
  readonly listPending: () => Effect.Effect<ReadonlyArray<PersonalMemorySchema.Info>>
  /** Confirmed entries only — the injectable set. */
  readonly listConfirmed: () => Effect.Effect<ReadonlyArray<PersonalMemorySchema.Info>>
  /** Confirmed, low/medium-sensitivity entries whose current revision is approved. */
  readonly listInjectable: () => Effect.Effect<ReadonlyArray<PersonalMemorySchema.Info>>
  /** User confirmation: pending → confirmed (stamps confirmedAt). */
  readonly confirm: (
    id: PersonalMemorySchema.ID,
    options?: { readonly expectedRevision?: number },
  ) => Effect.Effect<PersonalMemorySchema.Info | undefined, RevisionConflictError>
  /** User rejection: pending → rejected (terminal). */
  readonly reject: (
    id: PersonalMemorySchema.ID,
    options?: { readonly expectedRevision?: number },
  ) => Effect.Effect<PersonalMemorySchema.Info | undefined, RevisionConflictError>
  /** User edit: content/trust/sensitivity on pending or confirmed entries. */
  readonly edit: (input: {
    readonly id: PersonalMemorySchema.ID
    readonly content?: string
    readonly trustLevel?: PersonalMemorySchema.TrustLevel
    readonly sensitivityLevel?: PersonalMemorySchema.SensitivityLevel
    readonly expectedRevision?: number
  }) => Effect.Effect<PersonalMemorySchema.Info | undefined, RevisionConflictError>
  /** User deletion: status → deleted (audit keeps the row). */
  readonly remove: (
    id: PersonalMemorySchema.ID,
    options?: { readonly expectedRevision?: number },
  ) => Effect.Effect<PersonalMemorySchema.Info | undefined, RevisionConflictError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/PersonalMemory") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* Bus.Service

    const propose = Effect.fn("PersonalMemory.propose")(
      (input: {
        readonly content: string
        readonly source: PersonalMemorySchema.Source
        readonly trustLevel: PersonalMemorySchema.TrustLevel
        readonly sensitivityLevel: PersonalMemorySchema.SensitivityLevel
        readonly sourceSessionID?: string
        readonly sourceMessageID?: string
        readonly createdBy?: string
      }) =>
        Effect.gen(function* () {
          const id = PersonalMemorySchema.ID.create()
          const now = Date.now()
          yield* db
            .insert(PersonalMemoryTable)
            .values({
              id,
              content: input.content,
              source: input.source,
              trust_level: input.trustLevel,
              sensitivity_level: input.sensitivityLevel,
              // Confirm-first (PRD §9): proposals are always pending.
              status: "pending",
              revision: 1,
              ...(input.sourceSessionID ? { source_session_id: input.sourceSessionID } : {}),
              ...(input.sourceMessageID ? { source_message_id: input.sourceMessageID } : {}),
              ...(input.createdBy ? { created_by: input.createdBy } : {}),
              time_created: now,
              time_updated: now,
            })
            .run()
            .pipe(Effect.orDie)
          yield* events.publish(Event.Proposed, { memoryID: id })
          const row = yield* db
            .select()
            .from(PersonalMemoryTable)
            .where(eq(PersonalMemoryTable.id, id))
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* Effect.die(new Error("created memory row vanished"))
          return toInfo(row)
        }),
    )

    const list = Effect.fn("PersonalMemory.list")(() =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(PersonalMemoryTable)
          .orderBy(desc(PersonalMemoryTable.time_created))
          .all()
          .pipe(Effect.orDie)
        return rows.map(toInfo)
      }),
    )

    const listPending = Effect.fn("PersonalMemory.listPending")(() =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(PersonalMemoryTable)
          .where(eq(PersonalMemoryTable.status, "pending"))
          .orderBy(desc(PersonalMemoryTable.time_created))
          .all()
          .pipe(Effect.orDie)
        return rows.map(toInfo)
      }),
    )

    const listConfirmed = Effect.fn("PersonalMemory.listConfirmed")(() =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(PersonalMemoryTable)
          .where(eq(PersonalMemoryTable.status, "confirmed"))
          .orderBy(desc(PersonalMemoryTable.time_created))
          .all()
          .pipe(Effect.orDie)
        return rows.map(toInfo)
      }),
    )

    const listInjectable = Effect.fn("PersonalMemory.listInjectable")(() =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(PersonalMemoryTable)
          .where(
            and(
              eq(PersonalMemoryTable.status, "confirmed"),
              eq(PersonalMemoryTable.approved_revision, PersonalMemoryTable.revision),
              ne(PersonalMemoryTable.sensitivity_level, "high"),
            ),
          )
          .orderBy(desc(PersonalMemoryTable.time_created))
          .all()
          .pipe(Effect.orDie)
        return rows.map(toInfo)
      }),
    )

    const checkConflict = Effect.fn("PersonalMemory.checkConflict")(function* (
      id: PersonalMemorySchema.ID,
      expectedRevision: number | undefined,
      allowedStatuses: ReadonlyArray<PersonalMemorySchema.Status>,
    ) {
      if (expectedRevision === undefined) return undefined
      const current = yield* db
        .select()
        .from(PersonalMemoryTable)
        .where(eq(PersonalMemoryTable.id, id))
        .get()
        .pipe(Effect.orDie)
      if (!current || !allowedStatuses.includes(current.status) || current.revision === expectedRevision)
        return undefined
      return yield* new RevisionConflictError({
        id,
        expectedRevision,
        actualRevision: current.revision,
        message: `Memory ${id} was modified (expected revision ${expectedRevision}, actual ${current.revision})`,
      })
    })

    const setStatus = Effect.fn("PersonalMemory.setStatus")(
      (
        id: PersonalMemorySchema.ID,
        status: PersonalMemorySchema.Status,
        options?: { readonly expectedRevision?: number },
      ) =>
        Effect.gen(function* () {
          const row = yield* db
            .update(PersonalMemoryTable)
            .set({
              status,
              revision: sql`${PersonalMemoryTable.revision} + 1`,
              ...(status === "confirmed" ? { confirmed_at: Date.now() } : {}),
              time_updated: Date.now(),
            })
            .where(
              and(
                eq(PersonalMemoryTable.id, id),
                eq(PersonalMemoryTable.status, "pending"),
                ...(options?.expectedRevision !== undefined
                  ? [eq(PersonalMemoryTable.revision, options.expectedRevision)]
                  : []),
              ),
            )
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* checkConflict(id, options?.expectedRevision, ["pending"])
          yield* events.publish(row.status === "confirmed" ? Event.Confirmed : Event.Rejected, { memoryID: id })
          return toInfo(row)
        }),
    )

    const confirm = Effect.fn("PersonalMemory.confirm")(
      (id: PersonalMemorySchema.ID, options?: { readonly expectedRevision?: number }) =>
        Effect.gen(function* () {
          const now = Date.now()
          const row = yield* db
            .update(PersonalMemoryTable)
            .set({
              status: "confirmed",
              confirmed_at: now,
              approved_revision: sql`${PersonalMemoryTable.revision} + 1`,
              revision: sql`${PersonalMemoryTable.revision} + 1`,
              time_updated: now,
            })
            .where(
              and(
                eq(PersonalMemoryTable.id, id),
                or(
                  eq(PersonalMemoryTable.status, "pending"),
                  and(
                    eq(PersonalMemoryTable.status, "confirmed"),
                    or(
                      isNull(PersonalMemoryTable.approved_revision),
                      ne(PersonalMemoryTable.approved_revision, PersonalMemoryTable.revision),
                    ),
                  ),
                ),
                ...(options?.expectedRevision !== undefined
                  ? [eq(PersonalMemoryTable.revision, options.expectedRevision)]
                  : []),
              ),
            )
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* checkConflict(id, options?.expectedRevision, ["pending"])
          yield* events.publish(Event.Confirmed, { memoryID: id })
          return toInfo(row)
        }),
    )

    const reject = Effect.fn("PersonalMemory.reject")(
      (id: PersonalMemorySchema.ID, options?: { readonly expectedRevision?: number }) =>
        setStatus(id, "rejected", options),
    )

    const edit = Effect.fn("PersonalMemory.edit")(
      (input: {
        readonly id: PersonalMemorySchema.ID
        readonly content?: string
        readonly trustLevel?: PersonalMemorySchema.TrustLevel
        readonly sensitivityLevel?: PersonalMemorySchema.SensitivityLevel
        readonly expectedRevision?: number
      }) =>
        Effect.gen(function* () {
          const requiresReapproval = input.content !== undefined || input.sensitivityLevel !== undefined
          const row = yield* db
            .update(PersonalMemoryTable)
            .set({
              ...(input.content !== undefined ? { content: input.content } : {}),
              ...(input.trustLevel !== undefined ? { trust_level: input.trustLevel } : {}),
              ...(input.sensitivityLevel !== undefined ? { sensitivity_level: input.sensitivityLevel } : {}),
              ...(requiresReapproval
                ? { approved_revision: null }
                : {
                    approved_revision: sql`CASE WHEN ${PersonalMemoryTable.status} = 'confirmed' AND ${PersonalMemoryTable.approved_revision} = ${PersonalMemoryTable.revision} THEN ${PersonalMemoryTable.revision} + 1 ELSE ${PersonalMemoryTable.approved_revision} END`,
                  }),
              revision: sql`${PersonalMemoryTable.revision} + 1`,
              time_updated: Date.now(),
            })
            .where(
              and(
                eq(PersonalMemoryTable.id, input.id),
                or(eq(PersonalMemoryTable.status, "pending"), eq(PersonalMemoryTable.status, "confirmed")),
                ...(input.expectedRevision !== undefined
                  ? [eq(PersonalMemoryTable.revision, input.expectedRevision)]
                  : []),
              ),
            )
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* checkConflict(input.id, input.expectedRevision, ["pending", "confirmed"])
          return toInfo(row)
        }),
    )

    const remove = Effect.fn("PersonalMemory.remove")(
      (id: PersonalMemorySchema.ID, options?: { readonly expectedRevision?: number }) =>
        Effect.gen(function* () {
          const row = yield* db
            .update(PersonalMemoryTable)
            .set({
              status: "deleted",
              revision: sql`${PersonalMemoryTable.revision} + 1`,
              time_updated: Date.now(),
            })
            .where(
              and(
                eq(PersonalMemoryTable.id, id),
                eq(PersonalMemoryTable.status, "confirmed"),
                ...(options?.expectedRevision !== undefined
                  ? [eq(PersonalMemoryTable.revision, options.expectedRevision)]
                  : []),
              ),
            )
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (!row) return yield* checkConflict(id, options?.expectedRevision, ["confirmed"])
          return toInfo(row)
        }),
    )

    return Service.of({ propose, list, listPending, listConfirmed, listInjectable, confirm, reject, edit, remove })
  }),
)

export const defaultLayer = layer
export const node = LayerNode.make({ name: "PersonalMemory", layer, deps: [Database.node, Bus.node] })
