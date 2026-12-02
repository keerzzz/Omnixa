export * as WorkArtifact from "./artifact"

import { and, desc, eq, max, sql } from "drizzle-orm"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import path from "path"
import { WorkArtifact as WorkArtifactSchema } from "@omnixa/schema/work-artifact"
import { WorkContract } from "@omnixa/schema/work-contract"
import { WorkReview } from "@omnixa/schema/work-review"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Hash } from "@omnixa/util/hash"
import { Bus } from "../bus"
import { Database } from "../database/database"
import { KeyedMutex } from "../effect/keyed-mutex"
import { Environment } from "../environment/index"
import { FileMutation } from "../file-mutation"
import { Identifier } from "../id/id"
import { Location } from "../location"
import { LocationMutation } from "../location-mutation"
import { SessionHistory } from "./history"
import { SessionSchema } from "./schema"
import { SessionMessageTable, SessionTable, WorkArtifactIntentTable, WorkArtifactTable } from "./sql"
import { WorkReviewMachine } from "./work-review"

export const ArtifactRecord = WorkArtifactSchema.ArtifactRecord
export type ArtifactRecord = WorkArtifactSchema.ArtifactRecord

export const Event = {
  ArtifactApplied: Bus.ephemeral({
    type: "work.artifact_applied",
    schema: {
      sessionID: SessionSchema.ID,
      artifactID: Schema.String,
    },
  }),
}

export class PathValidationError extends Schema.TaggedError<PathValidationError>()("WorkArtifact.PathValidation", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

export class ConflictError extends Schema.TaggedError<ConflictError>()("WorkArtifact.Conflict", {
  relativePath: Schema.String,
  reason: Schema.optional(Schema.String),
}) {
  override get message() {
    return this.reason ?? `Conflict applying artifact at ${this.relativePath}`
  }
}

export class CandidateError extends Schema.TaggedError<CandidateError>()("WorkArtifact.Candidate", {
  messageID: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

export class ReviewBlockedError extends Schema.TaggedError<ReviewBlockedError>()("WorkArtifact.ReviewBlocked", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

export class ReviewTransitionError extends Schema.TaggedError<ReviewTransitionError>()(
  "WorkArtifact.ReviewTransition",
  {
    reason: Schema.String,
  },
) {
  override get message() {
    return this.reason
  }
}

export type ApplyInput = WorkArtifactSchema.ApplyInput & {
  readonly sessionID: SessionSchema.ID
}

export interface ApplyResult {
  readonly artifact: ArtifactRecord
  readonly existed: boolean
}

/** The persisted artifact owner's current identity for a Session: record plus content revision. */
export interface ArtifactSnapshot {
  readonly artifact: ArtifactRecord
  readonly revision: WorkflowAsset.Revision
}

export type ApplyError =
  | PathValidationError
  | ConflictError
  | CandidateError
  | ReviewBlockedError
  | FSUtil.Error
  | Environment.Failed
  | Environment.WrongKind
  | Environment.NotFound

export type ReviewError = CandidateError | ReviewTransitionError

export interface Interface {
  readonly apply: (input: ApplyInput) => Effect.Effect<ApplyResult, ApplyError>
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<ArtifactSnapshot | undefined>
  readonly status: (sessionID: SessionSchema.ID) => Effect.Effect<WorkArtifactSchema.StatusResult, CandidateError>
  readonly review: (input: {
    readonly sessionID: SessionSchema.ID
    readonly transition: WorkReview.TransitionInput
  }) => Effect.Effect<WorkReview.Review, ReviewError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/WorkArtifact") {}

const PendingIntentRecord = Schema.Struct({
  phase: Schema.Literal("pending"),
  existed: Schema.Boolean,
  artifact: ArtifactRecord,
})
const IntentRecord = Schema.Union([PendingIntentRecord, ArtifactRecord])

const decodeRecord = Schema.decodeUnknownSync(ArtifactRecord)
const encodeRecord = Schema.encodeSync(ArtifactRecord)
const decodeIntentRecord = Schema.decodeUnknownSync(IntentRecord)
const encodeIntentRecord = Schema.encodeSync(IntentRecord)
const decodeContract = Schema.decodeUnknownSync(WorkContract.Snapshot)
const decodeReview = Schema.decodeUnknownSync(WorkReview.Review)
const encodeReview = Schema.encodeSync(WorkReview.Review)

function computeIntentRequestDigest(input: ApplyInput) {
  return Hash.sha256(
    JSON.stringify({
      messageID: input.messageID,
      expectedContentDigest: input.expectedContentDigest,
      title: input.title,
      relativePath: input.relativePath,
      overwrite: input.overwrite,
      expectedFileDigest: input.expectedFileDigest ?? null,
      expectedReviewRevision: input.expectedReviewRevision ?? null,
    }),
  )
}

// Apply and review share a Session lock even across Location service graphs.
const sessionLocks = KeyedMutex.makeUnsafe<SessionSchema.ID>()

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const locationMutation = yield* LocationMutation.Service
    const fileMutation = yield* FileMutation.Service
    const events = yield* Bus.Service
    const fs = yield* FSUtil.Service
    const { db } = yield* Database.Service
    const locationOpt = yield* Effect.serviceOption(Location.Service)

    const validate = Effect.fnUntraced(function* (relativePath: string) {
      if (relativePath.trim() === "") {
        return yield* new PathValidationError({ relativePath, reason: "Path must not be empty" })
      }
      if (path.isAbsolute(relativePath)) {
        return yield* new PathValidationError({ relativePath, reason: "Path must be relative to the location" })
      }
      if (relativePath.split(/[\\/]/).includes("..")) {
        return yield* new PathValidationError({ relativePath, reason: "Path must not escape the location" })
      }
      return relativePath
    })

    const readCandidateByMessageID = Effect.fnUntraced(function* (
      sessionID: SessionSchema.ID,
      messageID: ApplyInput["messageID"],
    ) {
      const msgRow = yield* db
        .select()
        .from(SessionMessageTable)
        .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.id, messageID)))
        .get()
        .pipe(Effect.orDie)
      if (!msgRow) {
        return yield* new CandidateError({ messageID, reason: "Candidate message not found in session" })
      }
      const message = yield* SessionHistory.decodeMessageRow(msgRow).pipe(
        Effect.mapError(() => new CandidateError({ messageID, reason: "Failed to decode candidate message" })),
      )
      const extracted = WorkReviewMachine.extractCandidate(message)
      if (!extracted) {
        return yield* new CandidateError({
          messageID,
          reason: "Candidate message must be a completed assistant message with text content",
        })
      }
      return extracted
    })

    const findLatestCandidate = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      const rows = yield* db
        .select()
        .from(SessionMessageTable)
        .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.type, "assistant")))
        .orderBy(desc(SessionMessageTable.seq))
        .all()
        .pipe(Effect.orDie)
      for (const row of rows) {
        const decoded = yield* SessionHistory.decodeMessageRow(row).pipe(Effect.option)
        if (Option.isNone(decoded)) continue
        const extracted = WorkReviewMachine.extractCandidate(decoded.value)
        if (extracted) return { messageID: decoded.value.id, ...extracted }
      }
      return undefined
    })

    const loadSessionRow = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, refID: string) {
      const row = yield* db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get().pipe(Effect.orDie)
      if (!row) {
        return yield* new CandidateError({ messageID: refID, reason: `Session not found: ${sessionID}` })
      }
      if (
        Option.isSome(locationOpt) &&
        (row.directory !== locationOpt.value.directory ||
          (row.workspace_id ?? undefined) !== locationOpt.value.workspaceID)
      ) {
        return yield* new CandidateError({
          messageID: refID,
          reason: "Session does not belong to the active Location",
        })
      }
      return row
    })

    const apply = Effect.fn("WorkArtifact.apply")((input: ApplyInput) =>
      sessionLocks.withLock(input.sessionID)(
        Effect.gen(function* () {
          yield* validate(input.relativePath)
          const initialTarget = yield* locationMutation
            .resolve({ path: input.relativePath })
            .pipe(
              Effect.mapError(
                (error) => new PathValidationError({ relativePath: input.relativePath, reason: String(error) }),
              ),
            )

          const requestDigest = computeIntentRequestDigest(input)
          const existingIntent = yield* db
            .select()
            .from(WorkArtifactIntentTable)
            .where(
              and(
                eq(WorkArtifactIntentTable.session_id, input.sessionID),
                eq(WorkArtifactIntentTable.client_intent_id, input.clientIntentID),
              ),
            )
            .get()
            .pipe(Effect.orDie)

          let pendingIntent: typeof PendingIntentRecord.Type | undefined
          if (existingIntent) {
            if (existingIntent.request_digest !== requestDigest) {
              return yield* new ConflictError({
                relativePath: input.relativePath,
                reason: `clientIntentID "${input.clientIntentID}" already used with different parameters`,
              })
            }
            const decodedIntent = decodeIntentRecord(existingIntent.record)
            if (!("phase" in decodedIntent)) {
              return {
                artifact: decodedIntent,
                existed: input.overwrite,
              }
            }
            pendingIntent = decodedIntent
          }

          const sessionRow = yield* loadSessionRow(input.sessionID, input.messageID)
          const contract = sessionRow.work_contract ? decodeContract(sessionRow.work_contract) : undefined
          const currentReview = sessionRow.work_review ? decodeReview(sessionRow.work_review) : undefined
          const candidate = yield* readCandidateByMessageID(input.sessionID, input.messageID)

          if (candidate.digest !== input.expectedContentDigest) {
            return yield* new ConflictError({
              relativePath: input.relativePath,
              reason: "Candidate content digest does not match expectedContentDigest",
            })
          }

          if (input.expectedReviewRevision !== undefined) {
            if (!currentReview || currentReview.artifactRevision !== input.expectedReviewRevision) {
              return yield* new ReviewBlockedError({ reason: "Review revision mismatch" })
            }
          }

          const requireReview = contract?.requireReview ?? false
          if (requireReview) {
            if (!currentReview || currentReview.state !== "resolved") {
              return yield* new ReviewBlockedError({
                reason: "Review approval (resolved) is required before applying this deliverable",
              })
            }
            if (!WorkReviewMachine.isVerdictCurrent(currentReview, candidate.digest)) {
              return yield* new ReviewBlockedError({
                reason: "Review verdict is stale for the current candidate; re-approve before applying",
              })
            }
          }

          if (!requireReview && currentReview) {
            if (currentReview.state === "fix_requested") {
              return yield* new ReviewBlockedError({
                reason: "Changes were requested in review; address and resolve review before applying",
              })
            }
            if (
              currentReview.state === "resolved" &&
              !WorkReviewMachine.isVerdictCurrent(currentReview, candidate.digest)
            ) {
              return yield* new ReviewBlockedError({
                reason: "Candidate content changed after review approval; re-approve before applying",
              })
            }
          }

          return yield* fileMutation.withLock([initialTarget.absolute])(
            Effect.gen(function* () {
              const target = yield* locationMutation
                .resolve({ path: input.relativePath })
                .pipe(
                  Effect.mapError(
                    (error) => new PathValidationError({ relativePath: input.relativePath, reason: String(error) }),
                  ),
                )

              const existingBytes = yield* fs
                .readFile(target.absolute)
                .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))
              const diskDigest = existingBytes === null ? null : Hash.sha256(Buffer.from(existingBytes))
              const alreadyWritten = pendingIntent !== undefined && diskDigest === candidate.digest

              if (!alreadyWritten && !input.overwrite && existingBytes !== null) {
                return yield* new ConflictError({
                  relativePath: input.relativePath,
                  reason: "A file already exists at this path",
                })
              }
              if (
                !alreadyWritten &&
                input.overwrite &&
                (existingBytes === null || input.expectedFileDigest !== diskDigest)
              ) {
                return yield* new ConflictError({
                  relativePath: input.relativePath,
                  reason: "Disk file changed before overwrite (expectedFileDigest mismatch)",
                })
              }

              const previousRow = yield* db
                .select()
                .from(WorkArtifactTable)
                .where(eq(WorkArtifactTable.session_id, input.sessionID))
                .get()
                .pipe(Effect.orDie)

              // Order deliveries at intent admission, not receipt recovery. Include pending writes
              // and keep the stamp increasing even within a clock tick or after a clock rollback.
              const latestAdmission = pendingIntent
                ? undefined
                : yield* db
                    .select({ time: max(WorkArtifactIntentTable.time_created) })
                    .from(WorkArtifactIntentTable)
                    .where(eq(WorkArtifactIntentTable.session_id, input.sessionID))
                    .get()
                    .pipe(Effect.orDie)
              const updatedAt =
                pendingIntent?.artifact.updatedAt ??
                Math.max(
                  (yield* DateTime.nowAsDate).getTime(),
                  (latestAdmission?.time ?? 0) + 1,
                  (previousRow?.time_updated ?? 0) + 1,
                )
              const becomesCurrent = !previousRow || updatedAt > previousRow.time_updated
              if (!becomesCurrent && !alreadyWritten) {
                return yield* new ConflictError({
                  relativePath: input.relativePath,
                  reason: "A newer artifact was delivered; the earlier write cannot be resumed",
                })
              }

              const existed = pendingIntent ? pendingIntent.existed : existingBytes !== null
              const artifactID = pendingIntent?.artifact.id ?? previousRow?.id ?? Identifier.create("art", "ascending")
              const artifact: ArtifactRecord = pendingIntent
                ? pendingIntent.artifact
                : {
                    id: artifactID,
                    sessionID: input.sessionID,
                    messageID: input.messageID,
                    contentDigest: candidate.digest,
                    fileDigest: candidate.digest,
                    kind: "document",
                    title: input.title,
                    mediaType: "text/markdown",
                    relativePath: target.resource,
                    status: "available",
                    createdAt: previousRow?.time_created ?? updatedAt,
                    updatedAt,
                  }
              const encodedArtifact = encodeRecord(artifact)

              // Record a durable write-ahead intent before mutating disk so commit failures stay retry-recoverable.
              if (!pendingIntent) {
                const pendingPayload = encodeIntentRecord({ phase: "pending", existed, artifact })
                yield* db
                  .insert(WorkArtifactIntentTable)
                  .values({
                    session_id: input.sessionID,
                    client_intent_id: input.clientIntentID,
                    request_digest: requestDigest,
                    artifact_id: artifact.id,
                    record: pendingPayload,
                    time_created: updatedAt,
                  })
                  .run()
                  .pipe(Effect.orDie)
              }

              if (!alreadyWritten) {
                yield* fileMutation.writeAtomic({ target, content: candidate.content }).pipe(
                  Effect.tapError(() =>
                    db
                      .delete(WorkArtifactIntentTable)
                      .where(
                        and(
                          eq(WorkArtifactIntentTable.session_id, input.sessionID),
                          eq(WorkArtifactIntentTable.client_intent_id, input.clientIntentID),
                        ),
                      )
                      .run()
                      .pipe(Effect.ignore),
                  ),
                )
              }

              yield* db
                .transaction(() =>
                  Effect.gen(function* () {
                    if (becomesCurrent) {
                      const record = {
                        id: artifact.id,
                        message_id: artifact.messageID,
                        content_digest: artifact.contentDigest,
                        file_digest: artifact.fileDigest,
                        kind: artifact.kind,
                        title: artifact.title,
                        media_type: artifact.mediaType,
                        relative_path: artifact.relativePath,
                        status: artifact.status,
                        time_created: artifact.createdAt,
                        time_updated: artifact.updatedAt,
                      }
                      yield* db
                        .insert(WorkArtifactTable)
                        .values({ session_id: input.sessionID, ...record })
                        .onConflictDoUpdate({ target: WorkArtifactTable.session_id, set: record })
                        .run()
                      yield* db
                        .update(SessionTable)
                        .set({ time_updated: sql`max(${SessionTable.time_updated}, ${artifact.updatedAt})` })
                        .where(eq(SessionTable.id, input.sessionID))
                        .run()
                    }
                    yield* db
                      .update(WorkArtifactIntentTable)
                      .set({
                        artifact_id: artifact.id,
                        record: encodedArtifact,
                      })
                      .where(
                        and(
                          eq(WorkArtifactIntentTable.session_id, input.sessionID),
                          eq(WorkArtifactIntentTable.client_intent_id, input.clientIntentID),
                        ),
                      )
                      .run()
                  }),
                )
                .pipe(Effect.orDie)

              if (becomesCurrent)
                yield* events.publish(Event.ArtifactApplied, { sessionID: input.sessionID, artifactID })
              return { artifact, existed }
            }).pipe(Effect.uninterruptible),
          )
        }),
      ),
    )

    const get = Effect.fn("WorkArtifact.get")(function* (sessionID: SessionSchema.ID) {
      const row = yield* db
        .select()
        .from(WorkArtifactTable)
        .where(eq(WorkArtifactTable.session_id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (!row) return undefined

      const target = yield* locationMutation.resolve({ path: row.relative_path }).pipe(Effect.option)
      const existsOnDisk = Option.isSome(target)
        ? yield* fs.stat(target.value.absolute).pipe(
            Effect.map((info) => info.type === "File"),
            Effect.orElseSucceed(() => false),
          )
        : false

      const artifact = decodeRecord({
        id: row.id,
        sessionID: row.session_id,
        messageID: row.message_id,
        contentDigest: row.content_digest,
        fileDigest: row.file_digest,
        kind: row.kind,
        title: row.title,
        mediaType: row.media_type,
        relativePath: row.relative_path,
        status: existsOnDisk ? "available" : "missing",
        createdAt: row.time_created,
        updatedAt: row.time_updated,
      })
      return { artifact, revision: artifact.contentDigest }
    })

    const status = Effect.fn("WorkArtifact.status")(function* (sessionID: SessionSchema.ID) {
      const row = yield* loadSessionRow(sessionID, sessionID)
      const contract = row.work_contract ? decodeContract(row.work_contract) : undefined
      const review = row.work_review ? decodeReview(row.work_review) : undefined
      const snapshot = yield* get(sessionID)
      return {
        ...(snapshot ? { artifact: snapshot.artifact } : {}),
        ...(review ? { review } : {}),
        requireReview: contract?.requireReview ?? false,
      }
    })

    const review = Effect.fn("WorkArtifact.review")(
      (input: { readonly sessionID: SessionSchema.ID; readonly transition: WorkReview.TransitionInput }) =>
        sessionLocks.withLock(input.sessionID)(
          Effect.gen(function* () {
            const row = yield* loadSessionRow(input.sessionID, input.transition.messageID ?? input.sessionID)
            const currentReview = row.work_review ? decodeReview(row.work_review) : undefined
            const now = (yield* DateTime.nowAsDate).getTime()

            const resolveRevision = Effect.fnUntraced(function* () {
              if (input.transition.messageID !== undefined) {
                const candidate = yield* readCandidateByMessageID(input.sessionID, input.transition.messageID)
                if (
                  input.transition.expectedCandidateDigest !== undefined &&
                  input.transition.expectedCandidateDigest !== candidate.digest
                ) {
                  return yield* new ReviewTransitionError({
                    reason: "Candidate digest does not match expectedCandidateDigest",
                  })
                }
                return candidate.digest
              }
              const latest = yield* findLatestCandidate(input.sessionID)
              if (!latest) {
                return yield* new CandidateError({
                  messageID: input.sessionID,
                  reason: "No completed assistant candidate message found in session",
                })
              }
              if (
                input.transition.expectedCandidateDigest !== undefined &&
                input.transition.expectedCandidateDigest !== latest.digest
              ) {
                return yield* new ReviewTransitionError({
                  reason: "Candidate digest does not match expectedCandidateDigest",
                })
              }
              return latest.digest
            })

            const buildEvent = Effect.fnUntraced(function* (): Effect.fn.Return<WorkReviewMachine.Event, ReviewError> {
              const action = input.transition.action
              if (action === "submit" || action === "request_changes" || action === "approve") {
                const artifactRevision = yield* resolveRevision()
                return { kind: action, artifactRevision, at: now }
              }
              if (
                input.transition.expectedCandidateDigest !== undefined &&
                currentReview?.artifactRevision !== input.transition.expectedCandidateDigest
              ) {
                return yield* new ReviewTransitionError({
                  reason: "Review artifact revision does not match expectedCandidateDigest",
                })
              }
              return { kind: action, at: now }
            })

            const event = yield* buildEvent()

            const result = WorkReviewMachine.transition(currentReview, event)
            if (!result.ok) {
              return yield* new ReviewTransitionError({
                reason: `Illegal review transition from "${result.error.from}" via "${result.error.event}"`,
              })
            }

            yield* db
              .update(SessionTable)
              .set({
                work_review: encodeReview(result.review),
                time_updated: now,
              })
              .where(eq(SessionTable.id, input.sessionID))
              .run()
              .pipe(Effect.orDie)

            return result.review
          }),
        ),
    )

    return Service.of({ apply, get, status, review })
  }),
)

export const locationLayer = layer.pipe(
  Layer.provide(LocationMutation.locationLayer),
  Layer.provide(FileMutation.layer),
  Layer.provide(FSUtil.layer),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [LocationMutation.node, FileMutation.node, Bus.node, FSUtil.node, Database.node, Location.node],
})
