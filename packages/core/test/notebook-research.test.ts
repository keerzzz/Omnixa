import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { SessionInputResultTable, SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { NotebookService } from "@omnixa/core/session/notebook"
import { NotebookResearch } from "@omnixa/core/session/notebook-research"
import { Event } from "@omnixa/schema/event"
import { SessionMessage } from "@omnixa/schema/session-message"
import { testEffect } from "./lib/effect"

const it = testEffect(
  NotebookResearch.layer.pipe(
    Layer.provideMerge(NotebookService.layer),
    Layer.provideMerge(AppNodeBuilder.build(LayerNode.group([Database.node]))),
  ),
)

describe("NotebookResearch (AC08, AC09)", () => {
  it.effect("rejects empty selection with zero model work and isolates concurrent research bindings", () =>
    Effect.gen(function* () {
      const notebooks = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const nb = yield* notebooks.createNotebook({ title: "Research Notebook" })

      const empty = yield* research
        .ask({ notebookID: nb.id, intentID: "intent_empty", prompt: "What happened?" })
        .pipe(Effect.flip)
      expect(empty.reason).toBe("empty_selection")

      const s1 = yield* notebooks.addTextSource({
        notebookID: nb.id,
        title: "Open Notes",
        content: "10:00 kickoff approved\n\n11:00 lunch break",
      })
      const s2 = yield* notebooks.addTextSource({
        notebookID: nb.id,
        title: "Private Notes",
        content: "Secret unselected line",
      })

      const runA = yield* research.ask({
        notebookID: nb.id,
        intentID: "intent_ask_a",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      const runB = yield* research.ask({
        notebookID: nb.id,
        intentID: "intent_ask_b",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      const studio = yield* research.generateStudio({
        notebookID: nb.id,
        intentID: "intent_studio_1",
        format: "audio_script",
        segmentIDs: [s1!.version.segments[0]!.id],
      })

      // Distinct sessions & inputs even for identical segment selection.
      expect(runA.sessionID).not.toBe(runB.sessionID)
      expect(runA.sessionID).not.toBe(studio.sessionID)
      expect(runA.inputID).not.toBe(runB.inputID)
      expect(runA.citations.map((c) => c.segmentID)).toEqual([s1!.version.segments[0]!.id])
      expect(runA.citations.some((c) => c.sourceID === s2!.source.id)).toBe(false)

      // Same intent + same selection returns the same binding; changed prompt conflicts.
      const retried = yield* research.ask({
        notebookID: nb.id,
        intentID: "intent_ask_a",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      expect(retried.id).toBe(runA.id)
      expect(retried.sessionID).toBe(runA.sessionID)

      const conflict = yield* research
        .ask({
          notebookID: nb.id,
          intentID: "intent_ask_a",
          prompt: "Different question",
          segmentIDs: [s1!.version.segments[0]!.id],
        })
        .pipe(Effect.flip)
      expect(conflict.reason).toBe("conflicting_intent")
    }),
  )

  it.effect("saveArtifact requires unique-ownership completed result and preserves D4 deleted-source citations", () =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      const notebooks = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const nb = yield* notebooks.createNotebook({ title: "Studio Save Notebook" })
      const src = yield* notebooks.addTextSource({
        notebookID: nb.id,
        title: "Meeting Minutes",
        content: "10:00 kickoff approved",
      })
      const run = yield* research.generateStudio({
        notebookID: nb.id,
        intentID: "intent_studio_save",
        format: "briefing",
        segmentIDs: [src!.version.segments[0]!.id],
      })

      // Pending / missing result cannot be saved.
      const pendingSave = yield* research
        .saveArtifact({ notebookID: nb.id, runID: run.id, title: "Briefing" })
        .pipe(Effect.flip)
      expect(pendingSave.reason).toBe("not_completed")

      yield* database.db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      yield* database.db
        .insert(SessionTable)
        .values({
          id: run.sessionID,
          project_id: Project.ID.global,
          slug: "notebook-studio",
          directory: "/project",
          title: "studio",
          version: "test",
        })
        .run()
        .pipe(Effect.orDie)

      const assistantID = SessionMessage.ID.create()
      const extraInput = SessionMessage.ID.create()
      const completionID = Event.ID.create()
      const now = Date.now()
      yield* database.db
        .insert(SessionMessageTable)
        .values([
          {
            id: run.inputID,
            session_id: run.sessionID,
            type: "user",
            seq: 1,
            time_created: now,
            data: {
              id: run.inputID,
              sessionID: run.sessionID,
              type: "user",
              seq: 1,
              agent: "build",
              model: { providerID: "p", modelID: "m" },
              time: { created: now },
              content: [{ type: "text", text: "briefing" }],
            } as never,
          },
          {
            id: extraInput,
            session_id: run.sessionID,
            type: "user",
            seq: 2,
            time_created: now,
            data: {
              id: extraInput,
              sessionID: run.sessionID,
              type: "user",
              seq: 2,
              agent: "build",
              model: { providerID: "p", modelID: "m" },
              time: { created: now },
              content: [{ type: "text", text: "steer" }],
            } as never,
          },
          {
            id: assistantID,
            session_id: run.sessionID,
            type: "assistant",
            seq: 3,
            time_created: now,
            data: Schema.encodeSync(SessionMessage.Assistant)(
              Schema.decodeUnknownSync(SessionMessage.Assistant)({
                id: assistantID,
                type: "assistant",
                agent: "build",
                model: { providerID: "p", id: "m" },
                unknownPriceAttempts: 0,
                missingUsageAttempts: 0,
                content: [{ type: "text", text: "Kickoff approved at 10:00." }],
                finish: "stop",
                needsContinuation: false,
                completion: { id: completionID, seq: 3 },
                time: { created: now, completed: now },
              }),
            ),
          },
        ])
        .run()
        .pipe(Effect.orDie)

      // Shared input membership (2 inputs sharing 1 result) must be rejected.
      yield* database.db
        .insert(SessionInputResultTable)
        .values([
          {
            input_id: run.inputID,
            session_id: run.sessionID,
            anchor_input_id: run.inputID,
            joined_event_id: Event.ID.create(),
            joined_event_seq: 1,
            status: "completed",
            assistant_message_id: assistantID,
            terminal_event_id: completionID,
            terminal_event_seq: 3,
          },
          {
            input_id: extraInput,
            session_id: run.sessionID,
            anchor_input_id: run.inputID,
            joined_event_id: Event.ID.create(),
            joined_event_seq: 2,
            status: "completed",
            assistant_message_id: assistantID,
            terminal_event_id: completionID,
            terminal_event_seq: 3,
          },
        ])
        .run()
        .pipe(Effect.orDie)

      const sharedRun = yield* research.getRun(nb.id, run.id)
      expect(sharedRun.status).toBe("shared")
      const sharedSave = yield* research
        .saveArtifact({ notebookID: nb.id, runID: run.id, title: "Briefing" })
        .pipe(Effect.flip)
      expect(sharedSave.reason).toBe("not_completed")

      // Remove shared extra input -> unique ownership -> save succeeds.
      const { eq } = yield* Effect.promise(() => import("drizzle-orm"))
      yield* database.db
        .delete(SessionInputResultTable)
        .where(eq(SessionInputResultTable.input_id, extraInput))
        .run()
        .pipe(Effect.orDie)

      const artifact = yield* research.saveArtifact({ notebookID: nb.id, runID: run.id, title: "Briefing" })
      expect(artifact.id).toStartWith("nba_")
      expect(artifact.content).toBe("Kickoff approved at 10:00.")
      expect(artifact.citations[0]?.deleted).toBe(false)

      // Deleting the source preserves the saved artifact, while live run citations mark source deleted (D4).
      yield* notebooks.removeSource(nb.id, src!.source.id)
      expect(yield* research.listArtifacts(nb.id)).toHaveLength(1)
      expect((yield* research.getRun(nb.id, run.id)).citations[0]?.deleted).toBe(true)
    }),
  )
})
