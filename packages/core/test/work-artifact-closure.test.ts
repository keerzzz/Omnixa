import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { DateTime, Effect, Exit, Layer, Schema } from "effect"
import { sql } from "drizzle-orm"
import { NodeFileSystem } from "@effect/platform-node"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionMessageTable, SessionTable, WorkArtifactIntentTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { Agent } from "@omnixa/schema/agent"
import { Model } from "@omnixa/schema/model"
import { PermissionTier } from "@omnixa/schema/permission-tier"
import { Project } from "@omnixa/schema/project"
import { Provider } from "@omnixa/schema/provider"
import { WorkContract } from "@omnixa/schema/work-contract"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { WorkArtifact } from "../src/session/artifact"
import { hostEnvironmentLayer } from "./fixture/environment"
import { location } from "./fixture/location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it } from "./lib/effect"

const fsLayer = FSUtil.layer.pipe(Layer.provide(NodeFileSystem.layer))

function buildLayers(directory: string, dbPath: string) {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: directory }))
  const databaseLayer = Database.layer({ path: dbPath }).pipe(Layer.provide(globalLayer))
  const busLayer = AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node]), [
    Database.node.replace(databaseLayer),
  ])
  const resolution = LocationMutation.layer.pipe(Layer.provide(fsLayer), Layer.provide(activeLocation))
  const mutation = FileMutation.layer.pipe(Layer.provide(fsLayer), Layer.provide(hostEnvironmentLayer))
  const artifact = WorkArtifact.layer.pipe(
    Layer.provide(resolution),
    Layer.provide(mutation),
    Layer.provide(busLayer),
    Layer.provide(fsLayer),
    Layer.provide(databaseLayer),
    Layer.provide(activeLocation),
  )
  const store = AppNodeBuilder.build(LayerNode.group([Database.node, SessionStore.node]), [
    Database.node.replace(databaseLayer),
    Global.node.replace(globalLayer),
  ])
  return Layer.mergeAll(activeLocation, globalLayer, databaseLayer, busLayer, resolution, mutation, artifact, store)
}

const seedSession = Effect.fnUntraced(function* (options: {
  readonly directory: string
  readonly sessionID: Session.ID
  readonly requireReview: boolean
}) {
  const { db } = yield* Database.Service
  const projectID = Project.ID.make("proj_work_closure")
  yield* db
    .insert(ProjectTable)
    .values({ id: projectID, worktree: AbsolutePath.make(options.directory), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)

  const contract: typeof WorkContract.Snapshot.Encoded = {
    source: "ad-hoc",
    contractVersion: 1,
    requireReview: options.requireReview,
    output: {
      outputType: "markdown",
      artifact: { title: "ADR", filename: "ADR.md" },
    },
  }
  yield* db
    .insert(SessionTable)
    .values({
      id: options.sessionID,
      project_id: projectID,
      mode: "work",
      work_contract: contract,
      slug: options.sessionID,
      directory: AbsolutePath.make(options.directory),
      version: "test",
      permission_tier: PermissionTier.Default,
      time_created: 1,
      time_updated: 1,
    })
    .run()
    .pipe(Effect.orDie)
})

const insertAssistantCandidate = Effect.fnUntraced(function* (
  sessionID: Session.ID,
  seq: number,
  text: string,
  messageID = SessionMessage.ID.create(),
) {
  const { db } = yield* Database.Service
  const encoded = Schema.encodeSync(SessionMessage.Info)({
    id: messageID,
    type: "assistant",
    agent: Agent.ID.make("work-orchestrator"),
    model: { id: Model.ID.make("test"), providerID: Provider.ID.make("test") },
    content: [{ type: "text", text }],
    time: { created: DateTime.makeUnsafe(seq * 10), completed: DateTime.makeUnsafe(seq * 10 + 1) },
  })
  const { id, type, ...data } = encoded
  yield* db
    .insert(SessionMessageTable)
    .values({
      id: SessionMessage.ID.make(id),
      session_id: sessionID,
      seq,
      type,
      time_created: seq * 10,
      time_updated: seq * 10 + 1,
      data,
    })
    .run()
    .pipe(Effect.orDie)
  return {
    messageID,
    digest: WorkflowAsset.Revision.make(Hash.sha256(Buffer.from(text))),
  }
})

describe("WorkArtifact & WorkReview closure (AC04)", () => {
  it.live("enforces review gating, stale verdict rejection, digest verification, and cold reopen", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const dbPath = path.join(tmp.path, "closure.db")
      const sessionID = Session.ID.make("ses_closure_review")

      const firstBoot = buildLayers(tmp.path, dbPath)
      const persisted = yield* Effect.gen(function* () {
        yield* seedSession({ directory: tmp.path, sessionID, requireReview: true })
        const c1 = yield* insertAssistantCandidate(sessionID, 1, "# ADR v1\n\nInitial draft")
        const service = yield* WorkArtifact.Service

        // Blocks apply before review approval when requireReview is true.
        const blockedBefore = yield* service
          .apply({
            sessionID,
            messageID: c1.messageID,
            expectedContentDigest: c1.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            clientIntentID: "intent-before-review",
          })
          .pipe(Effect.flip)
        expect(blockedBefore._tag).toBe("WorkArtifact.ReviewBlocked")

        // Illegal transition from none -> approve is rejected.
        const illegalErr = yield* service
          .review({ sessionID, transition: { action: "approve", messageID: c1.messageID } })
          .pipe(Effect.flip)
        expect(illegalErr._tag).toBe("WorkArtifact.ReviewTransition")

        // Full review cycle: submit -> request_changes -> respond -> re_review -> approve.
        const submitted = yield* service.review({
          sessionID,
          transition: { action: "submit", messageID: c1.messageID },
        })
        expect(submitted.state).toBe("open")
        const requested = yield* service.review({
          sessionID,
          transition: { action: "request_changes", messageID: c1.messageID },
        })
        expect(requested.state).toBe("fix_requested")
        const responded = yield* service.review({ sessionID, transition: { action: "respond" } })
        expect(responded.state).toBe("responded")
        const reReviewed = yield* service.review({ sessionID, transition: { action: "re_review" } })
        expect(reReviewed.state).toBe("open")
        const approvedV1 = yield* service.review({
          sessionID,
          transition: { action: "approve", messageID: c1.messageID },
        })
        expect(approvedV1.state).toBe("resolved")

        // New candidate revision invalidates the prior resolved verdict.
        const c2 = yield* insertAssistantCandidate(sessionID, 2, "# ADR v2\n\nRevised draft")
        const staleReviewErr = yield* service
          .apply({
            sessionID,
            messageID: c2.messageID,
            expectedContentDigest: c2.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            clientIntentID: "intent-stale-review",
          })
          .pipe(Effect.flip)
        expect(staleReviewErr._tag).toBe("WorkArtifact.ReviewBlocked")

        // Reopen and re-approve c2.
        yield* service.review({ sessionID, transition: { action: "reopen" } })
        const approvedV2 = yield* service.review({
          sessionID,
          transition: { action: "approve", messageID: c2.messageID },
        })
        expect(approvedV2.artifactRevision).toBe(c2.digest)

        // Wrong expectedContentDigest is rejected.
        const badDigestErr = yield* service
          .apply({
            sessionID,
            messageID: c2.messageID,
            expectedContentDigest: WorkflowAsset.Revision.make("f".repeat(64)),
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            clientIntentID: "intent-bad-digest",
          })
          .pipe(Effect.flip)
        expect(badDigestErr._tag).toBe("WorkArtifact.Conflict")

        // Apply succeeds and reads markdown directly from c2.
        const applied = yield* service.apply({
          sessionID,
          messageID: c2.messageID,
          expectedContentDigest: c2.digest,
          title: "ADR",
          relativePath: "ADR.md",
          overwrite: false,
          expectedReviewRevision: approvedV2.artifactRevision,
          clientIntentID: "intent-apply-v2",
        })
        expect(applied.artifact.contentDigest).toBe(c2.digest)
        expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "ADR.md"), "utf8"))).toBe(
          "# ADR v2\n\nRevised draft",
        )

        // External disk edit causes overwrite with stale expectedFileDigest to fail with Conflict.
        yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "ADR.md"), "external disk edit"))
        const overwriteConflict = yield* service
          .apply({
            sessionID,
            messageID: c2.messageID,
            expectedContentDigest: c2.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: true,
            expectedFileDigest: applied.artifact.fileDigest,
            clientIntentID: "intent-overwrite-stale-file",
          })
          .pipe(Effect.flip)
        expect(overwriteConflict._tag).toBe("WorkArtifact.Conflict")

        // Retrying the same clientIntentID returns persisted record without rewriting disk.
        const retried = yield* service.apply({
          sessionID,
          messageID: c2.messageID,
          expectedContentDigest: c2.digest,
          title: "ADR",
          relativePath: "ADR.md",
          overwrite: false,
          expectedReviewRevision: approvedV2.artifactRevision,
          clientIntentID: "intent-apply-v2",
        })
        expect(retried.artifact.id).toBe(applied.artifact.id)
        expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "ADR.md"), "utf8"))).toBe(
          "external disk edit",
        )

        yield* Effect.promise(() => fs.unlink(path.join(tmp.path, "ADR.md")))
        const deleted = yield* service
          .apply({
            sessionID,
            messageID: c2.messageID,
            expectedContentDigest: c2.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: true,
            expectedFileDigest: applied.artifact.fileDigest,
            clientIntentID: "intent-overwrite-deleted-file",
          })
          .pipe(Effect.flip)
        expect(deleted._tag).toBe("WorkArtifact.Conflict")
        expect(yield* Effect.promise(() => Bun.file(path.join(tmp.path, "ADR.md")).exists())).toBe(false)

        // Reusing clientIntentID with different parameters fails with Conflict.
        const mismatchIntent = yield* service
          .apply({
            sessionID,
            messageID: c2.messageID,
            expectedContentDigest: c2.digest,
            title: "ADR Renamed",
            relativePath: "ADR.md",
            overwrite: false,
            expectedReviewRevision: approvedV2.artifactRevision,
            clientIntentID: "intent-apply-v2",
          })
          .pipe(Effect.flip)
        expect(mismatchIntent._tag).toBe("WorkArtifact.Conflict")

        return { artifactID: applied.artifact.id, reviewDigest: approvedV2.artifactRevision }
      }).pipe(Effect.provide(firstBoot))

      // Cold reopen against the same SQLite DB file still reads persisted WorkArtifact and WorkReview.
      const secondBoot = buildLayers(tmp.path, dbPath)
      yield* Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const store = yield* SessionStore.Service
        const status = yield* service.status(sessionID)
        expect(status.requireReview).toBe(true)
        expect(status.artifact?.id).toBe(persisted.artifactID)
        expect(status.review?.state).toBe("resolved")
        expect(status.review?.artifactRevision).toBe(persisted.reviewDigest)

        const session = yield* store.get(sessionID)
        expect(session?.workReview?.state).toBe("resolved")
        expect(session?.workSummary?.deliveryState).toBe("applied")
      }).pipe(Effect.provide(secondBoot))
    }),
  )

  it.live("blocks apply when review is fix_requested even if requireReview is false", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const dbPath = path.join(tmp.path, "no-require-review.db")
      const sessionID = Session.ID.make("ses_fix_requested")

      yield* Effect.gen(function* () {
        yield* seedSession({ directory: tmp.path, sessionID, requireReview: false })
        const c1 = yield* insertAssistantCandidate(sessionID, 1, "# Draft\n\nNeeds fixes")
        const service = yield* WorkArtifact.Service
        yield* service.review({ sessionID, transition: { action: "submit", messageID: c1.messageID } })
        yield* service.review({ sessionID, transition: { action: "request_changes", messageID: c1.messageID } })

        const blocked = yield* service
          .apply({
            sessionID,
            messageID: c1.messageID,
            expectedContentDigest: c1.digest,
            title: "Draft",
            relativePath: "Draft.md",
            overwrite: false,
            clientIntentID: "intent-fix-requested",
          })
          .pipe(Effect.flip)
        expect(blocked._tag).toBe("WorkArtifact.ReviewBlocked")
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))
    }),
  )

  it.live("recovers an unacknowledged disk write after post-write commit failure and cold reopen", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const dbPath = path.join(tmp.path, "receipt-recovery.db")
      const sessionID = Session.ID.make("ses_receipt_recovery")
      const candidateBody = "# Unacknowledged ADR\n\nWritten before commit failure."

      const setupInfo = yield* Effect.gen(function* () {
        yield* seedSession({ directory: tmp.path, sessionID, requireReview: false })
        const candidate = yield* insertAssistantCandidate(sessionID, 1, candidateBody)
        const { db } = yield* Database.Service
        // Abort after pending intent + atomic disk write, when inserting final work_artifact row.
        yield* db
          .run(
            sql.raw(`CREATE TRIGGER test_fail_artifact_commit BEFORE INSERT ON work_artifact
              WHEN NEW.session_id = '${sessionID}' BEGIN
                SELECT RAISE(ABORT, 'synthetic commit failure after disk write');
              END`),
          )
          .pipe(Effect.orDie)

        const service = yield* WorkArtifact.Service
        const firstExit = yield* service
          .apply({
            sessionID,
            messageID: candidate.messageID,
            expectedContentDigest: candidate.digest,
            title: "ADR",
            relativePath: "wk-unacked.md",
            overwrite: false,
            clientIntentID: "intent-post-write-recovery",
          })
          .pipe(Effect.exit)
        expect(Exit.isFailure(firstExit)).toBe(true)

        yield* db.run(sql.raw("DROP TRIGGER test_fail_artifact_commit")).pipe(Effect.orDie)
        expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "wk-unacked.md"), "utf8"))).toBe(
          candidateBody,
        )
        expect(yield* service.get(sessionID)).toBeUndefined()

        // Different clientIntentID must still be rejected while overwrite is false.
        const foreignConflict = yield* service
          .apply({
            sessionID,
            messageID: candidate.messageID,
            expectedContentDigest: candidate.digest,
            title: "ADR",
            relativePath: "wk-unacked.md",
            overwrite: false,
            clientIntentID: "intent-foreign",
          })
          .pipe(Effect.flip)
        expect(foreignConflict._tag).toBe("WorkArtifact.Conflict")

        return candidate
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))

      // Cold reopen: retrying with the same clientIntentID reconciles the written file and commits DB receipt.
      yield* Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const { db } = yield* Database.Service
        const recovered = yield* service.apply({
          sessionID,
          messageID: setupInfo.messageID,
          expectedContentDigest: setupInfo.digest,
          title: "ADR",
          relativePath: "wk-unacked.md",
          overwrite: false,
          clientIntentID: "intent-post-write-recovery",
        })
        expect(recovered.existed).toBe(false)
        expect(recovered.artifact.relativePath).toBe("wk-unacked.md")
        expect(recovered.artifact.fileDigest).toBe(setupInfo.digest)

        const status = yield* service.status(sessionID)
        expect(status.artifact?.id).toBe(recovered.artifact.id)
        const intents = yield* db.select().from(WorkArtifactIntentTable).all().pipe(Effect.orDie)
        expect(intents).toHaveLength(1)
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))
    }),
  )

  it.live("recovers an older receipt after cold reopen without replacing the newer delivery", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const dbPath = path.join(tmp.path, "ordered-receipts.db")
      const sessionID = Session.ID.make("ses_ordered_receipts")
      const oldBody = "# Earlier delivery"
      const newBody = "# Current delivery"

      const delivered = yield* Effect.gen(function* () {
        yield* seedSession({ directory: tmp.path, sessionID, requireReview: false })
        const original = yield* insertAssistantCandidate(sessionID, 1, oldBody)
        const old = {
          sessionID,
          messageID: original.messageID,
          expectedContentDigest: original.digest,
          title: "Earlier delivery",
          relativePath: "earlier.md",
          overwrite: false,
          clientIntentID: "earlier-receipt",
        }
        const service = yield* WorkArtifact.Service
        const { db } = yield* Database.Service
        yield* db
          .run(
            sql`CREATE TRIGGER test_fail_old_receipt BEFORE UPDATE ON work_artifact_intent
            WHEN NEW.client_intent_id = 'earlier-receipt' BEGIN
              SELECT RAISE(ABORT, 'synthetic receipt commit failure');
            END`,
          )
          .pipe(Effect.orDie)
        expect(Exit.isFailure(yield* service.apply(old).pipe(Effect.exit))).toBe(true)
        expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, old.relativePath), "utf8"))).toBe(oldBody)
        yield* db.run(sql`DROP TRIGGER test_fail_old_receipt`).pipe(Effect.orDie)

        const newer = yield* insertAssistantCandidate(sessionID, 2, newBody)
        const current = yield* service.apply({
          ...old,
          messageID: newer.messageID,
          expectedContentDigest: newer.digest,
          title: "Current delivery",
          relativePath: "current.md",
          clientIntentID: "current-receipt",
        })
        return { old, current: current.artifact }
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))

      const recovered = yield* Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const applied = yield* service.apply(delivered.old)
        expect(applied.artifact).toMatchObject({
          relativePath: "earlier.md",
          fileDigest: delivered.old.expectedContentDigest,
        })
        expect((yield* service.status(sessionID)).artifact).toEqual(delivered.current)
        return applied.artifact
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))

      yield* Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        expect((yield* service.apply(delivered.old)).artifact).toEqual(recovered)
        expect((yield* service.status(sessionID)).artifact).toEqual(delivered.current)
        expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "current.md"), "utf8"))).toBe(newBody)
      }).pipe(Effect.provide(buildLayers(tmp.path, dbPath)))
    }),
  )
})
