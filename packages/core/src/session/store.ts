export * as SessionStore from "./store.js"

import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm"
import { Context, Effect, Layer, Schema } from "effect"
import { Project } from "@omnixa/schema/project"
import { ProductMode } from "@omnixa/schema/product-mode"
import { Workspace } from "@omnixa/schema/workspace"
import { AbsolutePath, PositiveInt, RelativePath } from "@omnixa/schema/schema"
import { Database } from "../database/database.js"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { SessionHistory } from "./history.js"
import { MessageDecodeError } from "./error.js"
import { SessionMessage } from "./message.js"
import { Session } from "@omnixa/schema/session"
import { WorkContract } from "@omnixa/schema/work-contract"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { SessionCompositionSnapshotTable, SessionMessageTable, SessionTable, WorkArtifactTable } from "./sql.js"
import { fromRow } from "./info.js"
import { WorkReviewMachine } from "./work-review.js"

const ListInputBase = {
  workspaceID: Workspace.ID.pipe(Schema.optional),
  mode: ProductMode.ID.pipe(Schema.optional),
  search: Schema.String.pipe(Schema.optional),
  limit: PositiveInt.pipe(Schema.optional),
  order: Schema.Literals(["asc", "desc"]).pipe(Schema.optional),
  parentID: Schema.NullOr(Session.ID).pipe(Schema.optional),
  anchor: Session.ListAnchor.pipe(Schema.optional),
}

const ListDirectoryInput = Schema.Struct({
  ...ListInputBase,
  directory: AbsolutePath,
})

const ListProjectInput = Schema.Struct({
  ...ListInputBase,
  project: Project.ID,
  subpath: RelativePath.pipe(Schema.optional),
})

const ListAllInput = Schema.Struct(ListInputBase)

export const ListInput = Schema.Union([ListDirectoryInput, ListProjectInput, ListAllInput])
export type ListInput = typeof ListInput.Type

export type MessagesInput = {
  sessionID: Session.ID
  limit?: number
  order?: "asc" | "desc"
  type?: SessionMessage.Type
  cursor?: {
    id: SessionMessage.ID
    direction: "previous" | "next"
  }
}

export interface Interface {
  readonly get: (sessionID: Session.ID) => Effect.Effect<Session.Info | undefined>
  readonly list: (input?: ListInput) => Effect.Effect<Session.Info[]>
  readonly messages: (input: MessagesInput) => Effect.Effect<SessionMessage.Info[], MessageDecodeError>
  readonly context: (sessionID: Session.ID) => Effect.Effect<SessionMessage.Info[], MessageDecodeError>
  readonly message: (
    messageID: SessionMessage.ID,
  ) => Effect.Effect<
    { readonly sessionID: Session.ID; readonly seq: number; readonly message: SessionMessage.Info } | undefined
  >
  /**
   * Top-level Sessions holding an execution claim. Recoverable background
   * children are resumed separately through their durable Job records.
   */
  readonly listSuspended: () => Effect.Effect<ReadonlyArray<Session.ID>>
  /**
   * Records the execution claim: the durable write-ahead intent that a turn is
   * (or was) in flight. Set when execution starts; a claim that survives to the
   * next boot marks a turn that never completed — its process crashed or shut
   * down mid-turn.
   */
  readonly claim: (sessionID: Session.ID) => Effect.Effect<void>
  /** Releases the claim and resets resume accounting. Terminal events call this on commit. */
  readonly release: (sessionID: Session.ID) => Effect.Effect<void>
  /**
   * Clears orphaned child claims except children owned by recoverable
   * background subagent jobs.
   */
  readonly releaseChildClaims: (
    recoverable: ReadonlyArray<Session.ID>,
    options?: { readonly preserveCustom?: boolean },
  ) => Effect.Effect<void>
  /**
   * Durably counts one more resume of an orphaned claim, returning the new
   * total — or undefined when the Session no longer exists.
   */
  readonly countResume: (sessionID: Session.ID) => Effect.Effect<number | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/SessionStore") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const fields = {
      ...getTableColumns(SessionTable),
      last_message: sql<number>`coalesce((
        select max(${SessionMessageTable.time_created}) from ${SessionMessageTable}
        where ${SessionMessageTable.session_id} = ${SessionTable.id}
          and ${SessionMessageTable.type} in ('user', 'assistant')
      ), ${SessionTable.time_created})`,
      has_composition_snapshot: sql<number>`exists (
        select 1 from ${SessionCompositionSnapshotTable}
        where ${SessionCompositionSnapshotTable.session_id} = ${SessionTable.id}
      )`,
    }

    const decodeWorkContract = Schema.decodeUnknownSync(WorkContract.Snapshot)

    const attachWorkSummaries = Effect.fnUntraced(function* (
      rows: ReadonlyArray<typeof SessionTable.$inferSelect & { last_message?: number | null }>,
    ) {
      const workIDs = rows.filter((row) => row.mode === "work").map((row) => row.id)
      if (workIDs.length === 0) return rows.map((row) => fromRow(row))

      const [artifactRows, candidateRows] = yield* Effect.all(
        [
          db
            .select()
            .from(WorkArtifactTable)
            .where(inArray(WorkArtifactTable.session_id, workIDs))
            .all()
            .pipe(Effect.orDie),
          db
            .select()
            .from(SessionMessageTable)
            .where(
              and(
                inArray(SessionMessageTable.session_id, workIDs),
                eq(SessionMessageTable.type, "assistant"),
                sql`json_extract(${SessionMessageTable.data}, '$.time.completed') is not null`,
                sql`json_extract(${SessionMessageTable.data}, '$.error') is null`,
                sql`${SessionMessageTable.seq} = (
                  select max(m2.seq) from session_message m2
                  where m2.session_id = ${SessionMessageTable.session_id}
                    and m2.type = 'assistant'
                    and json_extract(m2.data, '$.time.completed') is not null
                    and json_extract(m2.data, '$.error') is null
                    and exists (
                      select 1 from json_each(json_extract(m2.data, '$.content'))
                      where json_extract(value, '$.type') = 'text'
                        and length(json_extract(value, '$.text')) > 0
                    )
                )`,
              ),
            )
            .all()
            .pipe(Effect.orDie),
        ],
        { concurrency: "unbounded" },
      )

      const artifactBySession = new Map(artifactRows.map((row) => [row.session_id, row]))
      const candidateBySession = new Map<
        string,
        { readonly id: SessionMessage.ID; readonly digest: WorkflowAsset.Revision }
      >()
      for (const candidateRow of candidateRows) {
        const decoded = yield* SessionHistory.decodeMessageRow(candidateRow).pipe(Effect.option)
        if (decoded._tag === "None") continue
        const extracted = WorkReviewMachine.extractCandidate(decoded.value)
        if (!extracted) continue
        candidateBySession.set(candidateRow.session_id, { id: decoded.value.id, digest: extracted.digest })
      }

      return rows.map((row) => {
        if (row.mode !== "work") return fromRow(row)
        const artifact = artifactBySession.get(row.id)
        const candidate = candidateBySession.get(row.id)
        const contract = row.work_contract ? decodeWorkContract(row.work_contract) : undefined
        const deliveryState =
          artifact?.status === "available" && (candidate === undefined || artifact.content_digest === candidate.digest)
            ? ("applied" as const)
            : candidate !== undefined
              ? ("review_pending" as const)
              : artifact !== undefined
                ? ("applied" as const)
                : ("none" as const)
        const summary: Session.WorkSummary = {
          deliveryState,
          ...(candidate ? { candidateMessageID: candidate.id, candidateDigest: candidate.digest } : {}),
          ...(artifact ? { artifactPath: artifact.relative_path, artifactStatus: artifact.status } : {}),
          ...(contract?.requireReview !== undefined ? { requireReview: contract.requireReview } : {}),
        }
        return fromRow({ ...row, work_summary: summary })
      })
    })

    return Service.of({
      get: Effect.fnUntraced(function* (sessionID) {
        const row = yield* db
          .select(fields)
          .from(SessionTable)
          .where(eq(SessionTable.id, sessionID))
          .get()
          .pipe(Effect.orDie)
        if (!row) return undefined
        const [session] = yield* attachWorkSummaries([row])
        return session
      }),
      list: Effect.fn("SessionStore.list")(function* (input = {}) {
        const direction = input.anchor?.direction ?? "next"
        const requestedOrder = input.order ?? "desc"
        const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
        const sortColumn = SessionTable.time_updated
        const conditions: SQL[] = []
        if ("directory" in input) conditions.push(eq(SessionTable.directory, input.directory))
        if (input.workspaceID) conditions.push(eq(SessionTable.workspace_id, input.workspaceID))

        if (input.mode !== undefined) conditions.push(eq(SessionTable.mode, input.mode))

        if ("project" in input) conditions.push(eq(SessionTable.project_id, input.project))
        if ("project" in input && input.subpath !== undefined) conditions.push(eq(SessionTable.path, input.subpath))
        if (input.search) conditions.push(like(SessionTable.title, `%${input.search}%`))
        if (input.parentID !== undefined)
          conditions.push(
            input.parentID === null ? isNull(SessionTable.parent_id) : eq(SessionTable.parent_id, input.parentID),
          )
        if (input.anchor) {
          conditions.push(
            order === "asc"
              ? or(
                  gt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), gt(SessionTable.id, input.anchor.id)),
                )!
              : or(
                  lt(sortColumn, input.anchor.time),
                  and(eq(sortColumn, input.anchor.time), lt(SessionTable.id, input.anchor.id)),
                )!,
          )
        }
        const query = db
          .select(fields)
          .from(SessionTable)
          .where(conditions.length > 0 ? and(...conditions) : undefined)
          .orderBy(
            order === "asc" ? asc(sortColumn) : desc(sortColumn),
            order === "asc" ? asc(SessionTable.id) : desc(SessionTable.id),
          )
        const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(
          Effect.orDie,
        )
        return yield* attachWorkSummaries(direction === "previous" ? rows.toReversed() : rows)
      }),
      messages: Effect.fn("SessionStore.messages")(function* (input) {
        const direction = input.cursor?.direction ?? "next"
        const requestedOrder = input.order ?? "desc"
        const order = direction === "previous" ? (requestedOrder === "asc" ? "desc" : "asc") : requestedOrder
        const anchor = input.cursor
          ? yield* db
              .select({ seq: SessionMessageTable.seq })
              .from(SessionMessageTable)
              .where(
                and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.id, input.cursor.id)),
              )
              .get()
              .pipe(Effect.orDie)
          : undefined
        if (input.cursor && !anchor) return []
        const boundary = anchor
          ? order === "asc"
            ? gt(SessionMessageTable.seq, anchor.seq)
            : lt(SessionMessageTable.seq, anchor.seq)
          : undefined
        const query = db
          .select()
          .from(SessionMessageTable)
          .where(
            and(
              eq(SessionMessageTable.session_id, input.sessionID),
              boundary,
              input.type === undefined ? undefined : eq(SessionMessageTable.type, input.type),
            ),
          )
          .orderBy(order === "asc" ? asc(SessionMessageTable.seq) : desc(SessionMessageTable.seq))
        const rows = yield* (input.limit === undefined ? query.all() : query.limit(input.limit).all()).pipe(
          Effect.orDie,
        )
        return yield* Effect.forEach(
          direction === "previous" ? rows.toReversed() : rows,
          SessionHistory.decodeMessageRow,
        )
      }),
      context: Effect.fn("SessionStore.context")((sessionID) => SessionHistory.load(db, sessionID, "latest")),
      message: Effect.fn("SessionStore.message")(function* (messageID) {
        const row = yield* db
          .select()
          .from(SessionMessageTable)
          .where(eq(SessionMessageTable.id, messageID))
          .get()
          .pipe(Effect.orDie)
        return row
          ? {
              sessionID: Session.ID.make(row.session_id),
              seq: row.seq,
              message: yield* SessionHistory.decodeMessageRow(row).pipe(Effect.orDie),
            }
          : undefined
      }),
      listSuspended: Effect.fn("SessionStore.listSuspended")(function* () {
        return yield* db
          .select({ sessionID: SessionTable.id })
          .from(SessionTable)
          .where(and(isNotNull(SessionTable.time_suspended), isNull(SessionTable.parent_id)))
          .all()
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => row.sessionID)),
          )
      }),
      claim: Effect.fn("SessionStore.claim")(function* (sessionID) {
        // The null guard makes re-claiming a still-claimed Session a zero-row
        // no-op (a resumed turn re-claims through the same started hook).
        // Claim bookkeeping never counts as user activity: time_updated is
        // pinned so session ordering only moves on real changes.
        yield* db
          .update(SessionTable)
          .set({ time_suspended: Date.now(), time_updated: sql`${SessionTable.time_updated}` })
          .where(and(eq(SessionTable.id, sessionID), isNull(SessionTable.time_suspended)))
          .run()
          .pipe(Effect.orDie)
      }),
      release: Effect.fn("SessionStore.release")(function* (sessionID) {
        yield* db
          .update(SessionTable)
          .set({ time_suspended: null, resume_attempts: 0, time_updated: sql`${SessionTable.time_updated}` })
          .where(eq(SessionTable.id, sessionID))
          .run()
          .pipe(Effect.orDie)
      }),
      releaseChildClaims: Effect.fn("SessionStore.releaseChildClaims")((recoverable, options) =>
        db
          .update(SessionTable)
          .set({ time_suspended: null, resume_attempts: 0, time_updated: sql`${SessionTable.time_updated}` })
          .where(
            and(
              isNotNull(SessionTable.time_suspended),
              isNotNull(SessionTable.parent_id),
              options?.preserveCustom
                ? or(isNull(SessionTable.mode), notInArray(SessionTable.mode, ["custom"]))
                : undefined,
              recoverable.length > 0 ? notInArray(SessionTable.id, Array.from(recoverable)) : undefined,
            ),
          )
          .run()
          .pipe(Effect.orDie, Effect.asVoid),
      ),
      countResume: Effect.fn("SessionStore.countResume")(function* (sessionID) {
        const row = yield* db
          .update(SessionTable)
          .set({
            resume_attempts: sql`${SessionTable.resume_attempts} + 1`,
            time_updated: sql`${SessionTable.time_updated}`,
          })
          .where(eq(SessionTable.id, sessionID))
          .returning({ attempts: SessionTable.resume_attempts })
          .get()
          .pipe(Effect.orDie)
        return row?.attempts
      }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node] })
