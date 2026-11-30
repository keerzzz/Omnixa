import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect, Layer, Result, Schema } from "effect"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { SessionInputResultTable, SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { NotebookService } from "@omnixa/core/session/notebook"
import { NotebookResearchRunTable, NotebookStudioArtifactTable } from "@omnixa/core/session/notebook.sql"
import { Notebook } from "@omnixa/schema/notebook"
import { artifactBody, artifactLineSource } from "@omnixa/core/session/notebook-studio"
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
  it.effect("rejects the whole selection when one requested segment is outside the book or no longer current", () =>
    Effect.gen(function* () {
      const books = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const a = yield* books.createNotebook({ title: "A" })
      const b = yield* books.createNotebook({ title: "B" })
      const picked = yield* books.addTextSource({ notebookID: a.id, title: "Minutes", content: "10:00" })
      const other = yield* books.addTextSource({ notebookID: b.id, title: "Minutes", content: "private" })
      const changed = yield* books.addTextSource({ notebookID: a.id, title: "Hours", content: "old" })
      yield* books.reviseSource({ notebookID: a.id, sourceID: changed!.source.id, content: "new" })
      for (const bad of [other!, changed!]) {
        const res = yield* research
          .reserve({
            kind: "ask",
            notebookID: a.id,
            intentID: "mixed",
            prompt: "When?",
            segmentIDs: [picked!.version.segments[0]!.id, bad.version.segments[0]!.id],
          })
          .pipe(Effect.result)
        expect(Result.isFailure(res) && res.failure.reason).toBe("source_missing")
      }
      const studio = yield* research
        .reserve({
          kind: "studio",
          notebookID: a.id,
          intentID: "mixed-studio",
          format: "briefing",
          sourceIDs: [picked!.source.id, other!.source.id],
        })
        .pipe(Effect.result)
      expect(Result.isFailure(studio) && studio.failure.reason).toBe("source_missing")
      expect(yield* research.listRuns(a.id)).toEqual([])
    }),
  )

  it.effect("simultaneous retries of one research intent receive the original binding", () =>
    Effect.gen(function* () {
      const books = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const book = yield* books.createNotebook({ title: "Concurrent" })
      const source = yield* books.addTextSource({ notebookID: book.id, title: "Hours", content: "10:00" })
      const input = {
        kind: "ask" as const,
        notebookID: book.id,
        intentID: "same-click",
        prompt: "When?",
        segmentIDs: [source!.version.segments[0]!.id],
      }
      const [first, next] = yield* Effect.all([research.reserve(input), research.reserve(input)], {
        concurrency: 2,
      })
      expect(next.id).toBe(first.id)
      expect(next.inputID).toBe(first.inputID)
      expect(yield* research.listRuns(book.id)).toHaveLength(1)
    }),
  )

  it.effect("reconciles a lost receipt against the submitted selection instead of today's source versions", () =>
    Effect.gen(function* () {
      const books = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const book = yield* books.createNotebook({ title: "Minutes" })
      const source = yield* books.addTextSource({ notebookID: book.id, title: "Hours", content: "10:00" })
      const input = {
        kind: "ask" as const,
        notebookID: book.id,
        intentID: "one-click",
        prompt: "When?",
        sourceIDs: [source!.source.id],
      }
      const first = yield* research.reserve(input)
      yield* books.reviseSource({ notebookID: book.id, sourceID: source!.source.id, content: "11:00" })
      const retry = yield* research.reserve(input)
      expect(retry.id).toBe(first.id)
      expect(retry.citations[0]?.excerpt).toBe("10:00")
      yield* books.removeSource(book.id, source!.source.id)
      const removed = yield* research.reserve(input)
      expect(removed.inputID).toBe(first.inputID)
      expect(removed.citations[0]).toMatchObject({ deleted: true, excerpt: "" })
      expect((yield* research.reserve({ ...input, prompt: "Another question" }).pipe(Effect.flip)).reason).toBe(
        "conflicting_intent",
      )
      expect(yield* research.listRuns(book.id)).toHaveLength(1)
    }),
  )

  it.effect(
    "a mismatched stored anchor never borrows a passage from another source, including in batched Studio reads",
    () =>
      Effect.gen(function* () {
        const books = yield* NotebookService.Service
        const research = yield* NotebookResearch.Service
        const db = (yield* Database.Service).db
        const book = yield* books.createNotebook({ title: "Records" })
        const a = yield* books.addTextSource({ notebookID: book.id, title: "Same", content: "Public passage" })
        const b = yield* books.addTextSource({ notebookID: book.id, title: "Same", content: "Private passage" })
        const runs = []
        for (const [intentID, source] of [
          ["a", a!],
          ["b", b!],
        ] as const) {
          runs.push(
            yield* research.reserve({
              kind: "studio",
              notebookID: book.id,
              intentID,
              format: "briefing",
              sourceIDs: [source.source.id],
            }),
          )
        }
        const good = runs[1]!.citations[0]!
        const wrong = { ...good, sourceID: a!.source.id }
        yield* db
          .update(NotebookResearchRunTable)
          .set({ selected_refs: [wrong] })
          .where(eq(NotebookResearchRunTable.id, runs[0]!.id))
          .run()
          .pipe(Effect.orDie)
        for (const [index, citation] of [wrong, good].entries()) {
          yield* db
            .insert(NotebookStudioArtifactTable)
            .values({
              id: Notebook.ArtifactID.create(),
              notebook_id: book.id,
              run_id: runs[index]!.id,
              format: "briefing",
              title: `Saved ${index}`,
              content: "Saved answer",
              citations: [citation],
              time_created: index,
            })
            .run()
            .pipe(Effect.orDie)
        }
        expect((yield* research.getRun(book.id, runs[0]!.id)).citations).toEqual([])
        const artifacts = yield* research.listArtifacts(book.id)
        expect(artifacts.find((item) => item.title === "Saved 0")).toMatchObject({
          content: "Saved answer",
          citations: [],
        })
        expect(artifacts.find((item) => item.title === "Saved 1")?.citations[0]?.excerpt).toBe("Private passage")
      }),
  )

  it.effect("rejects empty selection with zero model work and isolates concurrent research bindings", () =>
    Effect.gen(function* () {
      const notebooks = yield* NotebookService.Service
      const research = yield* NotebookResearch.Service
      const nb = yield* notebooks.createNotebook({ title: "Research Notebook" })

      const empty = yield* research
        .reserve({ kind: "ask", notebookID: nb.id, intentID: "intent_empty", prompt: "What happened?" })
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

      const runA = yield* research.reserve({
        kind: "ask",
        notebookID: nb.id,
        intentID: "intent_ask_a",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      const runB = yield* research.reserve({
        kind: "ask",
        notebookID: nb.id,
        intentID: "intent_ask_b",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      const studio = yield* research.reserve({
        kind: "studio",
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
      const retried = yield* research.reserve({
        kind: "ask",
        notebookID: nb.id,
        intentID: "intent_ask_a",
        prompt: "When was kickoff?",
        segmentIDs: [s1!.version.segments[0]!.id],
      })
      expect(retried.id).toBe(runA.id)
      expect(retried.sessionID).toBe(runA.sessionID)

      const conflict = yield* research
        .reserve({
          kind: "ask",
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
      const run = yield* research.reserve({
        kind: "studio",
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
      yield* database.db
        .delete(SessionInputResultTable)
        .where(eq(SessionInputResultTable.input_id, extraInput))
        .run()
        .pipe(Effect.orDie)

      const artifact = yield* research.saveArtifact({ notebookID: nb.id, runID: run.id, title: "Briefing" })
      expect(artifact.id).toStartWith("nba_")
      expect(artifact.content).toBe("Kickoff approved at 10:00.")
      expect(artifact.citations[0]?.deleted).toBe(false)

      const stored = yield* database.db
        .select()
        .from(NotebookStudioArtifactTable)
        .where(eq(NotebookStudioArtifactTable.id, artifact.id))
        .get()
        .pipe(Effect.orDie)
      expect(stored?.citations).toEqual(
        run.selectedRefs.map((ref) => ({
          sourceID: ref.sourceID,
          versionID: ref.versionID,
          segmentID: ref.segmentID,
          ordinal: ref.ordinal,
        })),
      )
      const retried = yield* research.saveArtifact({ notebookID: nb.id, runID: run.id, title: "Briefing" })
      expect(retried.id).toBe(artifact.id)
      // Deleting the source preserves the saved artifact, while live run citations mark source deleted (D4).
      yield* notebooks.removeSource(nb.id, src!.source.id)
      expect(yield* research.listArtifacts(nb.id)).toHaveLength(1)
      expect((yield* research.getRun(nb.id, run.id)).citations[0]?.deleted).toBe(true)
    }),
  )
})

test("lineage requires a saved card or script-line anchor, including when only one passage was selected", () => {
  const ref = () => new Notebook.SelectedSegmentRef({ sourceID: Notebook.SourceID.create(), versionID: Notebook.VersionID.create(), segmentID: Notebook.SegmentID.create(), ordinal: 0 })
  const a = ref(), b = ref()
  const script = { format: "audio_script" as const, content: JSON.stringify([{speaker:"A",text:"First line\ncontinued",segmentID:b.segmentID}, {speaker:"B",text:"Second line",segmentID:a.segmentID}]), citations: [a,b] }
  const body = artifactBody(script).content
  expect(artifactLineSource(script, body, 2)).toEqual(b)
  expect(artifactLineSource(script, body, 3)).toBeUndefined()
  expect(artifactLineSource(script, body, 4)).toEqual(a)
  expect(artifactLineSource(script, body + "!", 1)).toBeUndefined()
  for (const format of ["flashcards", "audio_script", "briefing"] as const) {
    const row = {format, content:"Previously saved text", citations:[a]}
    expect(artifactBody(row).content).toBe(row.content)
    expect(artifactLineSource(row, row.content, 1)).toBeUndefined()
  }
})
