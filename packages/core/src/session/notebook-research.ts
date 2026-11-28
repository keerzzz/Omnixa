export * as NotebookResearch from "./notebook-research"

import { and, desc, eq, inArray, isNull } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { createHash } from "node:crypto"
import { KBNote } from "@omnixa/schema/kb-note"
import { Notebook } from "@omnixa/schema/notebook"
import type { Location } from "@omnixa/schema/location"
import { NonNegativeInt } from "@omnixa/schema/schema"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Database } from "../database/database"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { KBLink } from "../kb/link"
import type { KBService } from "./kb-service"
import { NotebookService } from "./notebook"
import {
  NotebookKBPromotionTable,
  NotebookNoteTable,
  NotebookResearchRunTable,
  NotebookSegmentTable,
  NotebookSourceTable,
  NotebookStudioArtifactTable,
} from "./notebook.sql"
import { SessionInputResult } from "./input-result"
import { Session } from "../session"
import { SessionExecution } from "./execution"
import { SessionTable } from "./sql"

export class NotebookResearchError extends Schema.TaggedError<NotebookResearchError>()("Notebook.ResearchError", {
  reason: Schema.Literals([
    "notebook_missing",
    "empty_selection",
    "conflicting_intent",
    "source_deleted",
    "source_missing",
    "run_missing",
    "not_studio",
    "not_completed",
    "already_saved",
    "title_conflict",
  ]),
  message: Schema.String,
}) {}

const STUDIO_INSTRUCTIONS: Record<Notebook.StudioFormat, string> = {
  briefing: "Produce a concise briefing document grounded strictly in the provided notebook excerpts.",
  flashcards: "Produce Q&A flashcards grounded strictly in the provided notebook excerpts.",
  audio_script: "Produce a two-host audio overview script grounded strictly in the provided notebook excerpts.",
}

function computeDigest(input: {
  readonly kind: Notebook.ResearchKind
  readonly studioFormat?: Notebook.StudioFormat
  readonly prompt: string
  readonly refs: ReadonlyArray<Notebook.SelectedSegmentRef>
}) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        kind: input.kind,
        studioFormat: input.studioFormat ?? null,
        prompt: input.prompt,
        refs: input.refs.map((ref) => ({
          sourceID: ref.sourceID,
          versionID: ref.versionID,
          segmentID: ref.segmentID,
          ordinal: ref.ordinal,
        })),
      }),
    )
    .digest("hex")
}

function buildRestrictedPrompt(input: {
  readonly kind: Notebook.ResearchKind
  readonly studioFormat?: Notebook.StudioFormat
  readonly prompt: string
  readonly excerpts: ReadonlyArray<{ readonly title: string; readonly ordinal: number; readonly text: string }>
}) {
  const header =
    input.kind === "studio" && input.studioFormat
      ? STUDIO_INSTRUCTIONS[input.studioFormat]
      : "Answer strictly from the selected notebook excerpts. If evidence is missing, state what is missing."
  const context = input.excerpts
    .map((item, idx) => `[${idx + 1}] ${item.title} (#${item.ordinal + 1}):\n${item.text}`)
    .join("\n\n")
  return `${header}\n\nSelected excerpts:\n${context}\n\nRequest:\n${input.prompt}`
}

export interface Interface {
  readonly ask: (input: {
    readonly notebookID: Notebook.ID
    readonly intentID: string
    readonly prompt: string
    readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
    readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
    readonly location?: Location.Ref
  }) => Effect.Effect<Notebook.ResearchRun, NotebookResearchError>
  readonly generateStudio: (input: {
    readonly notebookID: Notebook.ID
    readonly intentID: string
    readonly format: Notebook.StudioFormat
    readonly prompt?: string
    readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
    readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
    readonly location?: Location.Ref
  }) => Effect.Effect<Notebook.ResearchRun, NotebookResearchError>
  readonly getRun: (
    notebookID: Notebook.ID,
    runID: Notebook.RunID,
  ) => Effect.Effect<Notebook.ResearchRun, NotebookResearchError>
  readonly saveArtifact: (input: {
    readonly notebookID: Notebook.ID
    readonly runID: Notebook.RunID
    readonly title: string
  }) => Effect.Effect<Notebook.StudioArtifact, NotebookResearchError>
  readonly listArtifacts: (notebookID: Notebook.ID) => Effect.Effect<ReadonlyArray<Notebook.StudioArtifact>>
  readonly previewPromote: (input: {
    readonly notebookID: Notebook.ID
    readonly sourceKind: Notebook.PromoteSourceKind
    readonly sourceID: string
    readonly title?: string
    readonly scope?: KBNote.NoteScope
    readonly kb: KBService.Interface
  }) => Effect.Effect<Notebook.PromotePreview, NotebookResearchError>
  readonly confirmPromote: (input: {
    readonly notebookID: Notebook.ID
    readonly intentID: string
    readonly sourceKind: Notebook.PromoteSourceKind
    readonly sourceID: string
    readonly title?: string
    readonly scope?: KBNote.NoteScope
    readonly baseDir?: string
    readonly kb: KBService.Interface
  }) => Effect.Effect<Notebook.PromoteResult, NotebookResearchError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/NotebookResearch") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const notebooks = yield* NotebookService.Service
    const sessionsOpt = yield* Effect.serviceOption(Session.Service)
    const executionOpt = yield* Effect.serviceOption(SessionExecution.Service)

    const resolveSelection = Effect.fn("NotebookResearch.resolveSelection")(function* (input: {
      readonly notebookID: Notebook.ID
      readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
      readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
    }) {
      const nb = yield* notebooks.getNotebook(input.notebookID)
      if (!nb)
        return yield* new NotebookResearchError({
          reason: "notebook_missing",
          message: `Notebook ${input.notebookID} not found`,
        })

      const sources = yield* notebooks.listSources(input.notebookID)
      const sourceFilter = input.sourceIDs?.length ? new Set(input.sourceIDs) : undefined
      const segmentFilter = input.segmentIDs?.length ? new Set(input.segmentIDs) : undefined
      if (!sourceFilter && !segmentFilter) {
        return yield* new NotebookResearchError({
          reason: "empty_selection",
          message: "Select at least one source or segment before running notebook research",
        })
      }

      const selected: Array<{
        readonly ref: Notebook.SelectedSegmentRef
        readonly title: string
        readonly text: string
      }> = []

      for (const source of sources) {
        if (sourceFilter && !sourceFilter.has(source.id)) continue
        const detail = yield* notebooks.getSource(input.notebookID, source.id)
        if (!detail) continue
        for (const segment of detail.version.segments) {
          if (segmentFilter && !segmentFilter.has(segment.id)) continue
          selected.push({
            ref: new Notebook.SelectedSegmentRef({
              sourceID: source.id,
              versionID: detail.version.id,
              segmentID: segment.id,
              ordinal: segment.ordinal,
            }),
            title: source.title,
            text: segment.text,
          })
        }
      }

      if (selected.length === 0) {
        return yield* new NotebookResearchError({
          reason: "empty_selection",
          message: "No active notebook segments matched the selection",
        })
      }
      return selected
    })

    const buildCitations = Effect.fn("NotebookResearch.buildCitations")(function* (
      notebookID: Notebook.ID,
      refs: ReadonlyArray<Notebook.SelectedSegmentRef>,
    ) {
      if (refs.length === 0) return []
      const sourceIDs = Array.from(new Set(refs.map((ref) => ref.sourceID)))
      const sourceRows = yield* db
        .select()
        .from(NotebookSourceTable)
        .where(and(eq(NotebookSourceTable.notebook_id, notebookID), inArray(NotebookSourceTable.id, sourceIDs)))
        .all()
        .pipe(Effect.orDie)
      const sourceById = new Map(sourceRows.map((row) => [row.id, row]))

      const segmentIDs = refs.map((ref) => ref.segmentID)
      const segmentRows = yield* db
        .select()
        .from(NotebookSegmentTable)
        .where(and(eq(NotebookSegmentTable.notebook_id, notebookID), inArray(NotebookSegmentTable.id, segmentIDs)))
        .all()
        .pipe(Effect.orDie)
      const segmentById = new Map(segmentRows.map((row) => [row.id, row]))

      return refs.map((ref) => {
        const src = sourceById.get(ref.sourceID)
        const seg = segmentById.get(ref.segmentID)
        const deleted = !src || src.deleted_at !== null
        return new Notebook.Citation({
          sourceID: ref.sourceID,
          sourceTitle: deleted ? "Deleted source" : src.title,
          versionID: ref.versionID,
          segmentID: ref.segmentID,
          ordinal: ref.ordinal,
          excerpt: deleted ? "" : (seg?.text ?? ""),
          deleted,
        })
      })
    })

    const toResearchRun = Effect.fn("NotebookResearch.toResearchRun")(function* (
      row: typeof NotebookResearchRunTable.$inferSelect,
    ) {
      const refs = row.selected_refs.map(
        (ref) =>
          new Notebook.SelectedSegmentRef({
            sourceID: ref.sourceID,
            versionID: ref.versionID,
            segmentID: ref.segmentID,
            ordinal: NonNegativeInt.make(ref.ordinal),
          }),
      )
      const citations = yield* buildCitations(row.notebook_id, refs)
      const inputResult = yield* SessionInputResult.read(db, {
        sessionID: row.session_id,
        inputID: row.input_id,
      }).pipe(Effect.orDie)

      const shared = (inputResult.sharedInputs?.length ?? 0) > 1
      const status: Notebook.ResearchStatus = shared
        ? "shared"
        : inputResult.status === "completed"
          ? "completed"
          : inputResult.status === "failed"
            ? "failed"
            : inputResult.status === "interrupted"
              ? "interrupted"
              : inputResult.status === "unverified"
                ? "unverified"
                : "pending"

      const resultText =
        inputResult.status === "completed" && !shared
          ? inputResult.assistant.content
              .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
              .map((part) => part.text)
              .join("\n")
          : undefined

      return new Notebook.ResearchRun({
        id: row.id,
        notebookID: row.notebook_id,
        intentID: row.intent_id,
        kind: row.kind,
        ...(row.studio_format ? { studioFormat: row.studio_format } : {}),
        prompt: row.prompt,
        sessionID: row.session_id,
        inputID: row.input_id,
        selectedRefs: refs,
        status,
        ...(resultText !== undefined ? { resultText } : {}),
        citations,
        createdAt: row.time_created,
        updatedAt: row.time_updated,
      })
    })

    const ensureDispatched = Effect.fn("NotebookResearch.ensureDispatched")(function* (
      row: typeof NotebookResearchRunTable.$inferSelect,
      excerpts: ReadonlyArray<{ readonly title: string; readonly ordinal: number; readonly text: string }>,
      location?: Location.Ref,
    ) {
      if (Option.isNone(sessionsOpt) || Option.isNone(executionOpt)) return
      const sessions = sessionsOpt.value
      const execution = executionOpt.value

      // 4-point crash recovery:
      // 4. If result is already settled, return without re-admitting or waking.
      const currentResult = yield* SessionInputResult.read(db, {
        sessionID: row.session_id,
        inputID: row.input_id,
      }).pipe(Effect.orDie)
      if (currentResult.status === "completed") return

      // Verify selected sources are still active (not deleted) before any admission or wake.
      const sourceIDs = Array.from(new Set(row.selected_refs.map((ref) => ref.sourceID)))
      const activeSources = yield* db
        .select({ id: NotebookSourceTable.id })
        .from(NotebookSourceTable)
        .where(
          and(
            eq(NotebookSourceTable.notebook_id, row.notebook_id),
            inArray(NotebookSourceTable.id, sourceIDs),
            isNull(NotebookSourceTable.deleted_at),
          ),
        )
        .all()
        .pipe(Effect.orDie)
      if (activeSources.length !== sourceIDs.length) {
        return yield* new NotebookResearchError({
          reason: "source_deleted",
          message: "One or more selected sources were deleted before execution",
        })
      }

      // 1. Ensure session exists with the bound sessionID.
      const existingSession = yield* db
        .select({ id: SessionTable.id })
        .from(SessionTable)
        .where(eq(SessionTable.id, row.session_id))
        .get()
        .pipe(Effect.orDie)
      if (!existingSession && location) {
        yield* sessions
          .create({
            id: row.session_id,
            location,
            mode: "assistant",
            title: row.prompt.slice(0, 60),
          })
          .pipe(Effect.orDie)
      }

      // 2. If input not yet admitted, admit restricted prompt with bound inputID.
      if (currentResult.status === "missing") {
        const restrictedText = buildRestrictedPrompt({
          kind: row.kind,
          studioFormat: row.studio_format ?? undefined,
          prompt: row.prompt,
          excerpts,
        })
        yield* sessions
          .prompt({
            sessionID: row.session_id,
            id: row.input_id,
            text: restrictedText,
            resume: true,
          })
          .pipe(Effect.orDie)
        return
      }

      // 3. Input admitted but not yet settled: wake execution.
      if (currentResult.status === "pending" || currentResult.status === "processing") {
        yield* execution.wake(row.session_id)
      }
    })

    const submit = Effect.fn("NotebookResearch.submit")(function* (input: {
      readonly notebookID: Notebook.ID
      readonly intentID: string
      readonly kind: Notebook.ResearchKind
      readonly studioFormat?: Notebook.StudioFormat
      readonly prompt: string
      readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
      readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
      readonly location?: Location.Ref
    }) {
      const selected = yield* resolveSelection({
        notebookID: input.notebookID,
        sourceIDs: input.sourceIDs,
        segmentIDs: input.segmentIDs,
      })
      const refs = selected.map((item) => item.ref)
      const digest = computeDigest({
        kind: input.kind,
        studioFormat: input.studioFormat,
        prompt: input.prompt,
        refs,
      })

      const existing = yield* db
        .select()
        .from(NotebookResearchRunTable)
        .where(
          and(
            eq(NotebookResearchRunTable.notebook_id, input.notebookID),
            eq(NotebookResearchRunTable.intent_id, input.intentID),
          ),
        )
        .get()
        .pipe(Effect.orDie)

      if (existing) {
        if (existing.digest !== digest) {
          return yield* new NotebookResearchError({
            reason: "conflicting_intent",
            message: `Intent ${input.intentID} already exists with a different prompt or selection`,
          })
        }
        yield* ensureDispatched(
          existing,
          selected.map((item) => ({ title: item.title, ordinal: item.ref.ordinal, text: item.text })),
          input.location,
        )
        return yield* toResearchRun(existing)
      }

      const now = Date.now()
      const row = yield* db
        .insert(NotebookResearchRunTable)
        .values({
          id: Notebook.RunID.create(),
          notebook_id: input.notebookID,
          intent_id: input.intentID,
          kind: input.kind,
          studio_format: input.studioFormat ?? null,
          digest,
          prompt: input.prompt,
          session_id: SessionID.create(),
          input_id: SessionMessage.ID.create(),
          selected_refs: refs.map((ref) => ({
            sourceID: ref.sourceID,
            versionID: ref.versionID,
            segmentID: ref.segmentID,
            ordinal: ref.ordinal,
          })),
          time_created: now,
          time_updated: now,
        })
        .returning()
        .get()
        .pipe(Effect.orDie)

      yield* ensureDispatched(
        row,
        selected.map((item) => ({ title: item.title, ordinal: item.ref.ordinal, text: item.text })),
        input.location,
      )
      return yield* toResearchRun(row)
    })

    const ask: Interface["ask"] = (input) =>
      submit({
        notebookID: input.notebookID,
        intentID: input.intentID,
        kind: "ask",
        prompt: input.prompt,
        sourceIDs: input.sourceIDs,
        segmentIDs: input.segmentIDs,
        location: input.location,
      })

    const generateStudio: Interface["generateStudio"] = (input) =>
      submit({
        notebookID: input.notebookID,
        intentID: input.intentID,
        kind: "studio",
        studioFormat: input.format,
        prompt: input.prompt ?? STUDIO_INSTRUCTIONS[input.format],
        sourceIDs: input.sourceIDs,
        segmentIDs: input.segmentIDs,
        location: input.location,
      })

    const getRun: Interface["getRun"] = (notebookID, runID) =>
      Effect.gen(function* () {
        const row = yield* db
          .select()
          .from(NotebookResearchRunTable)
          .where(and(eq(NotebookResearchRunTable.id, runID), eq(NotebookResearchRunTable.notebook_id, notebookID)))
          .get()
          .pipe(Effect.orDie)
        if (!row) {
          return yield* new NotebookResearchError({
            reason: "run_missing",
            message: `Research run ${runID} not found in notebook ${notebookID}`,
          })
        }
        return yield* toResearchRun(row)
      })

    const saveArtifact: Interface["saveArtifact"] = (input) =>
      Effect.gen(function* () {
        const run = yield* getRun(input.notebookID, input.runID)
        if (run.kind !== "studio" || !run.studioFormat) {
          return yield* new NotebookResearchError({
            reason: "not_studio",
            message: `Run ${input.runID} is not a Studio generation run`,
          })
        }
        if (run.status !== "completed" || run.resultText === undefined) {
          return yield* new NotebookResearchError({
            reason: "not_completed",
            message: `Run ${input.runID} cannot be saved in status ${run.status}`,
          })
        }
        const existing = yield* db
          .select()
          .from(NotebookStudioArtifactTable)
          .where(eq(NotebookStudioArtifactTable.run_id, run.id))
          .get()
          .pipe(Effect.orDie)
        if (existing) {
          return yield* new NotebookResearchError({
            reason: "already_saved",
            message: `Run ${input.runID} has already been saved`,
          })
        }
        const now = Date.now()
        const row = yield* db
          .insert(NotebookStudioArtifactTable)
          .values({
            id: Notebook.ArtifactID.create(),
            notebook_id: input.notebookID,
            run_id: run.id,
            format: run.studioFormat,
            title: input.title,
            content: run.resultText,
            citations: run.citations.map((c) => ({
              sourceID: c.sourceID,
              sourceTitle: c.sourceTitle,
              versionID: c.versionID,
              segmentID: c.segmentID,
              ordinal: c.ordinal,
              excerpt: c.excerpt,
              deleted: c.deleted,
            })),
            time_created: now,
          })
          .returning()
          .get()
          .pipe(Effect.orDie)
        return new Notebook.StudioArtifact({
          id: row.id,
          notebookID: row.notebook_id,
          runID: row.run_id,
          format: row.format,
          title: row.title,
          content: row.content,
          citations: run.citations,
          createdAt: row.time_created,
        })
      })

    const listArtifacts: Interface["listArtifacts"] = (notebookID) =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(NotebookStudioArtifactTable)
          .where(eq(NotebookStudioArtifactTable.notebook_id, notebookID))
          .orderBy(desc(NotebookStudioArtifactTable.time_created))
          .all()
          .pipe(Effect.orDie)
        return rows.map(
          (row) =>
            new Notebook.StudioArtifact({
              id: row.id,
              notebookID: row.notebook_id,
              runID: row.run_id,
              format: row.format,
              title: row.title,
              content: row.content,
              citations: row.citations.map(
                (c) =>
                  new Notebook.Citation({
                    sourceID: c.sourceID,
                    sourceTitle: c.sourceTitle,
                    versionID: c.versionID,
                    segmentID: c.segmentID,
                    ordinal: NonNegativeInt.make(c.ordinal),
                    excerpt: c.excerpt,
                    deleted: c.deleted,
                  }),
              ),
              createdAt: row.time_created,
            }),
        )
      })

    const resolvePromoteSource = Effect.fn("NotebookResearch.resolvePromoteSource")(function* (input: {
      readonly notebookID: Notebook.ID
      readonly sourceKind: Notebook.PromoteSourceKind
      readonly sourceID: string
      readonly title?: string
      readonly scope?: KBNote.NoteScope
      readonly kb: KBService.Interface
    }) {
      const scope: KBNote.NoteScope = input.scope ?? "global"
      if (input.sourceKind === "note") {
        const note = yield* db
          .select()
          .from(NotebookNoteTable)
          .where(and(eq(NotebookNoteTable.id, input.sourceID as Notebook.NoteID), eq(NotebookNoteTable.notebook_id, input.notebookID)))
          .get()
          .pipe(Effect.orDie)
        if (!note) {
          return yield* new NotebookResearchError({
            reason: "source_missing",
            message: `Notebook note ${input.sourceID} not found in notebook ${input.notebookID}`,
          })
        }
        const title = input.title ?? note.title
        const existing = yield* input.kb.list({ scope })
        const conflict = existing.some((item) => item.title === title)
        const provenance = new Notebook.PromoteProvenance({
          notebookID: input.notebookID,
          sourceKind: "note",
          sourceID: note.id,
          sourceIDs: [],
          segmentIDs: [],
        })
        return { title, scope, content: note.content, conflict, provenance }
      }
      const artifact = yield* db
        .select()
        .from(NotebookStudioArtifactTable)
        .where(
          and(
            eq(NotebookStudioArtifactTable.id, input.sourceID as Notebook.ArtifactID),
            eq(NotebookStudioArtifactTable.notebook_id, input.notebookID),
          ),
        )
        .get()
        .pipe(Effect.orDie)
      if (!artifact) {
        return yield* new NotebookResearchError({
          reason: "source_missing",
          message: `Studio artifact ${input.sourceID} not found in notebook ${input.notebookID}`,
        })
      }
      const title = input.title ?? artifact.title
      const existing = yield* input.kb.list({ scope })
      const conflict = existing.some((item) => item.title === title)
      const provenance = new Notebook.PromoteProvenance({
        notebookID: input.notebookID,
        sourceKind: "artifact",
        sourceID: artifact.id,
        sourceIDs: Array.from(new Set(artifact.citations.map((c) => c.sourceID))),
        segmentIDs: Array.from(new Set(artifact.citations.map((c) => c.segmentID))),
      })
      return { title, scope, content: artifact.content, conflict, provenance }
    })

    const previewPromote: Interface["previewPromote"] = (input) =>
      Effect.gen(function* () {
        const resolved = yield* resolvePromoteSource(input)
        return new Notebook.PromotePreview({
          title: resolved.title,
          scope: resolved.scope,
          content: resolved.content,
          wikilinks: KBLink.extractWikilinks(resolved.content),
          conflict: resolved.conflict,
          provenance: resolved.provenance,
        })
      })

    const confirmPromote: Interface["confirmPromote"] = (input) =>
      Effect.gen(function* () {
        const resolved = yield* resolvePromoteSource(input)
        const digest = createHash("sha256")
          .update(
            JSON.stringify({
              sourceKind: input.sourceKind,
              sourceID: input.sourceID,
              title: resolved.title,
              scope: resolved.scope,
              content: resolved.content,
            }),
          )
          .digest("hex")

        const existing = yield* db
          .select()
          .from(NotebookKBPromotionTable)
          .where(
            and(
              eq(NotebookKBPromotionTable.notebook_id, input.notebookID),
              eq(NotebookKBPromotionTable.intent_id, input.intentID),
            ),
          )
          .get()
          .pipe(Effect.orDie)
        if (existing) {
          if (existing.digest !== digest) {
            return yield* new NotebookResearchError({
              reason: "conflicting_intent",
              message: `Promote intent ${input.intentID} already bound with different parameters`,
            })
          }
          return new Notebook.PromoteResult({
            intentID: existing.intent_id,
            kbNoteID: existing.kb_note_id,
            title: existing.title,
            scope: existing.scope,
            created: false,
            provenance: new Notebook.PromoteProvenance(existing.provenance),
          })
        }

        if (resolved.conflict) {
          return yield* new NotebookResearchError({
            reason: "title_conflict",
            message: `A KB note titled "${resolved.title}" already exists in scope "${resolved.scope}"`,
          })
        }

        const created = yield* input.kb.create({
          title: resolved.title,
          content: resolved.content,
          scope: resolved.scope,
          baseDir: input.baseDir,
        })
        yield* db
          .insert(NotebookKBPromotionTable)
          .values({
            id: `nbp_${input.notebookID}_${input.intentID}`,
            notebook_id: input.notebookID,
            intent_id: input.intentID,
            digest,
            kb_note_id: created.id,
            title: created.title,
            scope: created.scope,
            provenance: {
              notebookID: resolved.provenance.notebookID,
              sourceKind: resolved.provenance.sourceKind,
              sourceID: resolved.provenance.sourceID,
              sourceIDs: [...resolved.provenance.sourceIDs],
              segmentIDs: [...resolved.provenance.segmentIDs],
            },
            time_created: Date.now(),
          })
          .run()
          .pipe(Effect.orDie)

        return new Notebook.PromoteResult({
          intentID: input.intentID,
          kbNoteID: created.id,
          title: created.title,
          scope: created.scope,
          created: true,
          provenance: resolved.provenance,
        })
      })

    return Service.of({ ask, generateStudio, getRun, saveArtifact, listArtifacts, previewPromote, confirmPromote })
  }),
)

export const defaultLayer = layer
export const node = LayerNode.make({ name: "NotebookResearch", layer, deps: [Database.node, NotebookService.node] })
