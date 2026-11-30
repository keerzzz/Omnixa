export * as NotebookResearch from "./notebook-research"

import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm"
import { Context, Effect, Layer, Schema, Semaphore } from "effect"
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
import { artifactBody, bindStudioOutput } from "./notebook-studio"
import { citationLookup } from "./notebook-citations"
import { notebookModel } from "./notebook-model"
import type { LocationServiceMap } from "../location-service-map"
import { notebookExecutionUnavailable, notebookTask } from "./notebook-execution"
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

export class NotebookResearchError extends Schema.TaggedError<NotebookResearchError>()("Notebook.ResearchError", {
  reason: Schema.Literals([
    "restricted_execution_unavailable",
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
    "stale_preview",
  ]),
  message: Schema.String,
}) {}

export type Intent = {
  readonly notebookID: Notebook.ID
  readonly intentID: string
  readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
  readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
} & (
  | { readonly kind: "ask"; readonly prompt: string }
  | { readonly kind: "studio"; readonly format: Notebook.StudioFormat; readonly prompt?: string }
)

type Placement = { readonly location: Location.Ref; readonly locations: typeof LocationServiceMap.Service.Service }

function computeDigest(input: Intent) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        kind: input.kind,
        studioFormat: input.kind === "studio" ? input.format : null,
        prompt: input.prompt ?? "",
        sourceIDs: [...new Set(input.sourceIDs)].sort(),
        segmentIDs: [...new Set(input.segmentIDs)].sort(),
      }),
    )
    .digest("hex")
}

function readArtifact(
  row: typeof NotebookStudioArtifactTable.$inferSelect,
  resolve: Effect.Success<ReturnType<typeof citationLookup>>,
) {
  return new Notebook.StudioArtifact({
    id: row.id,
    notebookID: row.notebook_id,
    runID: row.run_id,
    format: row.format,
    title: row.title,
    ...artifactBody(row),
    citations: row.citations.flatMap(resolve),
    createdAt: row.time_created,
  })
}

export interface Interface {
  readonly reserve: (input: Intent, at?: Placement) => Effect.Effect<Notebook.ResearchRun, NotebookResearchError>
  readonly listRuns: (notebookID: Notebook.ID) => Effect.Effect<ReadonlyArray<Notebook.RunSummary>>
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
    readonly expectedRevision: string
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

    const resolveSelection = Effect.fn("NotebookResearch.resolveSelection")(function* (input: {
      readonly notebookID: Notebook.ID
      readonly sourceIDs?: ReadonlyArray<Notebook.SourceID>
      readonly segmentIDs?: ReadonlyArray<Notebook.SegmentID>
    }) {
      // Bind identities, not text. A stale/mixed selection must never shrink silently.
      const sourceIDs = new Set(input.sourceIDs)
      const segmentIDs = new Set(input.segmentIDs)
      const rows = yield* db
        .select({
          sourceID: NotebookSegmentTable.source_id,
          versionID: NotebookSegmentTable.version_id,
          segmentID: NotebookSegmentTable.id,
          ordinal: NotebookSegmentTable.ordinal,
        })
        .from(NotebookSegmentTable)
        .innerJoin(
          NotebookSourceTable,
          and(
            eq(NotebookSourceTable.id, NotebookSegmentTable.source_id),
            eq(NotebookSourceTable.current_version_id, NotebookSegmentTable.version_id),
          ),
        )
        .where(
          and(
            eq(NotebookSourceTable.notebook_id, input.notebookID),
            eq(NotebookSegmentTable.notebook_id, input.notebookID),
            isNull(NotebookSourceTable.deleted_at),
            sourceIDs.size ? inArray(NotebookSourceTable.id, [...sourceIDs]) : undefined,
            segmentIDs.size ? inArray(NotebookSegmentTable.id, [...segmentIDs]) : undefined,
          ),
        )
        .orderBy(desc(NotebookSourceTable.time_updated), asc(NotebookSourceTable.id), asc(NotebookSegmentTable.ordinal))
        .all()
        .pipe(Effect.orDie)
      if (
        !rows.length ||
        (segmentIDs.size && rows.length !== segmentIDs.size) ||
        (sourceIDs.size && new Set(rows.map((r) => r.sourceID)).size !== sourceIDs.size)
      )
        return yield* new NotebookResearchError({
          reason: "source_missing",
          message: "One or more selected passages are unavailable in this notebook",
        })
      return rows.map((row) => new Notebook.SelectedSegmentRef({ ...row, ordinal: NonNegativeInt.make(row.ordinal) }))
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
      const inputResult = yield* SessionInputResult.read(db, {
        sessionID: row.session_id,
        inputID: row.input_id,
      }).pipe(Effect.orDie)

      const shared = (inputResult.sharedInputs?.length ?? 0) > 1
      const executionStatus: Notebook.ResearchStatus = row.ask_target?.cancelled
        ? "interrupted"
        : shared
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

      const text =
        inputResult.status === "completed" && executionStatus === "completed"
          ? inputResult.assistant.content
              .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
              .map((part) => part.text)
              .join("\n")
          : undefined

      // Unbound historical script text remains user data. Only pinned executions produced structured dialogue.
      const format =
        row.studio_format === "flashcards" || (row.studio_format === "audio_script" && row.ask_target)
          ? row.studio_format
          : undefined
      const body = format && text !== undefined ? bindStudioOutput(format, text, refs) : undefined
      const status = format && executionStatus === "completed" && !body ? "failed" : executionStatus
      const items = body?.cards ?? body?.scriptLines
      const used = items && new Set(items.map((item) => item.segmentID))
      const cited = used ? refs.filter((ref) => used.has(ref.segmentID)) : refs
      const artifact =
        row.kind === "studio"
          ? yield* db
              .select({ id: NotebookStudioArtifactTable.id })
              .from(NotebookStudioArtifactTable)
              .where(eq(NotebookStudioArtifactTable.run_id, row.id))
              .get()
              .pipe(Effect.orDie)
          : undefined
      return new Notebook.ResearchRun({
        artifactID: artifact?.id,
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
        cards: body?.cards,
        scriptLines: body?.scriptLines,
        resultText: format ? body?.content : text,
        citations:
          (!row.ask_target && !format) || status === "completed"
            ? cited.flatMap(yield* citationLookup(db, row.notebook_id, cited))
            : [],
        createdAt: row.time_created,
        updatedAt: row.time_updated,
      })
    })

    const reserve = Effect.fn("NotebookResearch.reserve")(function* (input: Intent, at?: Placement) {
      const format = input.kind === "studio" ? input.format : undefined
      if (!(yield* notebooks.getNotebook(input.notebookID))) {
        return yield* new NotebookResearchError({
          reason: "notebook_missing",
          message: `Notebook ${input.notebookID} not found`,
        })
      }
      if (!input.sourceIDs?.length && !input.segmentIDs?.length) {
        return yield* new NotebookResearchError({
          reason: "empty_selection",
          message: "Select at least one source or segment",
        })
      }
      const unavailable = () =>
        new NotebookResearchError({ reason: "restricted_execution_unavailable", message: notebookExecutionUnavailable })
      // The intent describes the user's request. Only the first admission resolves its immutable version IDs.
      const digest = computeDigest(input)
      const readIntent = () =>
        db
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

      const receipt = (existing: typeof NotebookResearchRunTable.$inferSelect) =>
        Effect.gen(function* () {
          if (existing.digest !== digest) {
            return yield* new NotebookResearchError({
              reason: "conflicting_intent",
              message: `Intent ${input.intentID} already exists with a different prompt or selection`,
            })
          }
          if (
            at &&
            (!notebookTask(input.kind, format) ||
              !existing.ask_target ||
              existing.ask_target.location.directory !== at.location.directory ||
              existing.ask_target.location.workspaceID !== at.location.workspaceID)
          )
            return yield* unavailable()
          return yield* toResearchRun(existing)
        })
      const existing = yield* readIntent()
      if (existing) return yield* receipt(existing)
      const refs = yield* resolveSelection(input)
      const binding =
        at && notebookTask(input.kind, format)
          ? yield* notebookModel.pipe(
              Effect.map((candidate) => candidate?.target),
              Effect.provide(at.locations.get(at.location)),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined
      if (at && !binding) return yield* unavailable()
      const now = Date.now()
      const row = yield* db
        .insert(NotebookResearchRunTable)
        .values({
          id: Notebook.RunID.create(),
          notebook_id: input.notebookID,
          intent_id: input.intentID,
          kind: input.kind,
          studio_format: format ?? null,
          digest,
          prompt: input.prompt ?? "",
          session_id: SessionID.create(),
          input_id: SessionMessage.ID.create(),
          ask_target: binding,
          selected_refs: refs,
          time_created: now,
          time_updated: now,
        })
        .onConflictDoNothing({ target: [NotebookResearchRunTable.notebook_id, NotebookResearchRunTable.intent_id] })
        .returning()
        .all()
        .pipe(Effect.orDie)
      const winner = row[0] ?? (yield* readIntent())
      if (!winner)
        return yield* new NotebookResearchError({
          reason: "notebook_missing",
          message: "Notebook research receipt is unavailable",
        })
      return yield* receipt(winner)
    })

    const listRuns: Interface["listRuns"] = (notebookID) =>
      db
        .select({
          id: NotebookResearchRunTable.id,
          prompt: NotebookResearchRunTable.prompt,
          kind: NotebookResearchRunTable.kind,
          format: NotebookResearchRunTable.studio_format,
        })
        .from(NotebookResearchRunTable)
        .where(eq(NotebookResearchRunTable.notebook_id, notebookID))
        .orderBy(desc(NotebookResearchRunTable.time_created), desc(NotebookResearchRunTable.id))
        .all()
        .pipe(
          Effect.orDie,
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              prompt: row.prompt,
              kind: row.kind,
              studioFormat: row.format ?? undefined,
            })),
          ),
        )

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
        const findSaved = () =>
          db
            .select()
            .from(NotebookStudioArtifactTable)
            .where(
              and(
                eq(NotebookStudioArtifactTable.notebook_id, input.notebookID),
                eq(NotebookStudioArtifactTable.run_id, input.runID),
              ),
            )
            .get()
            .pipe(Effect.orDie)
        const receipt = Effect.fnUntraced(function* (row: typeof NotebookStudioArtifactTable.$inferSelect) {
          if (row.title !== input.title)
            return yield* new NotebookResearchError({
              reason: "already_saved",
              message: `Run ${input.runID} was saved with another title`,
            })
          return readArtifact(row, yield* citationLookup(db, input.notebookID, row.citations))
        })
        const saved = yield* findSaved()
        if (saved) return yield* receipt(saved)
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
        const items = run.cards ?? run.scriptLines
        const now = Date.now()
        const [created] = yield* db
          .insert(NotebookStudioArtifactTable)
          .values({
            id: Notebook.ArtifactID.create(),
            notebook_id: input.notebookID,
            run_id: run.id,
            format: run.studioFormat,
            title: input.title,
            content: items ? JSON.stringify(items) : run.resultText,
            citations: run.citations.map((c) => ({
              sourceID: c.sourceID,
              versionID: c.versionID,
              segmentID: c.segmentID,
              ordinal: c.ordinal,
            })),
            time_created: now,
          })
          .onConflictDoNothing({ target: NotebookStudioArtifactTable.run_id })
          .returning()
          .all()
          .pipe(Effect.orDie)
        const winner = created ?? (yield* findSaved())
        if (!winner)
          return yield* new NotebookResearchError({
            reason: "run_missing",
            message: "Saved Studio artifact is unavailable",
          })
        return yield* receipt(winner)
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
        // A saved answer is independent. Its historical citation snapshot is not a grant to read the source.
        const resolve = yield* citationLookup(
          db,
          notebookID,
          rows.flatMap((row) => row.citations),
        )
        return rows.map((row) => readArtifact(row, resolve))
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
        if (!Schema.is(Notebook.NoteID)(input.sourceID))
          return yield* new NotebookResearchError({ reason: "source_missing", message: "Notebook note not found" })
        const note = yield* db
          .select()
          .from(NotebookNoteTable)
          .where(and(eq(NotebookNoteTable.id, input.sourceID), eq(NotebookNoteTable.notebook_id, input.notebookID)))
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
      if (!Schema.is(Notebook.ArtifactID)(input.sourceID))
        return yield* new NotebookResearchError({ reason: "source_missing", message: "Studio artifact not found" })
      const artifact = yield* db
        .select()
        .from(NotebookStudioArtifactTable)
        .where(
          and(
            eq(NotebookStudioArtifactTable.id, input.sourceID),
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
      return { title, scope, content: artifactBody(artifact).content, conflict, provenance }
    })

    const previewPromote: Interface["previewPromote"] = (input) =>
      Effect.gen(function* () {
        const resolved = yield* resolvePromoteSource(input)
        const ids = resolved.provenance.sourceIDs
        const sources = ids.length
          ? yield* db
              .select({
                id: NotebookSourceTable.id,
                version: NotebookSourceTable.current_version_id,
                deleted: NotebookSourceTable.deleted_at,
              })
              .from(NotebookSourceTable)
              .where(
                and(eq(NotebookSourceTable.notebook_id, input.notebookID), inArray(NotebookSourceTable.id, [...ids])),
              )
              .orderBy(asc(NotebookSourceTable.id))
              .all()
              .pipe(Effect.orDie)
          : []
        // A KB title collision is not a source revision. An acknowledged copy can still be retried after the title is taken.
        const revision = createHash("sha256")
          .update(JSON.stringify([resolved.provenance, resolved.title, resolved.scope, resolved.content, sources]))
          .digest("hex")
        return new Notebook.PromotePreview({
          revision,
          unavailableSourceCount: NonNegativeInt.make(
            ids.length - sources.filter((row) => row.deleted === null).length,
          ),
          title: resolved.title,
          scope: resolved.scope,
          content: resolved.content,
          wikilinks: KBLink.extractWikilinks(resolved.content),
          conflict: resolved.conflict,
          provenance: resolved.provenance,
        })
      })

    // A single local owner commits a promotion before another confirmation can claim its intent or title.
    // Only explicit copies take the permit; reads, previews and model work never wait for it.
    const promotion = yield* Semaphore.make(1)
    const confirmPromote: Interface["confirmPromote"] = (input) =>
      Effect.gen(function* () {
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
          if (
            existing.digest !== input.expectedRevision ||
            existing.provenance.sourceKind !== input.sourceKind ||
            existing.provenance.sourceID !== input.sourceID ||
            (input.title !== undefined && existing.title !== input.title) ||
            existing.scope !== (input.scope ?? "global")
          ) {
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

        const resolved = yield* previewPromote(input)
        if (resolved.revision !== input.expectedRevision)
          return yield* new NotebookResearchError({
            reason: "stale_preview",
            message: "The source has changed. Review the current preview before copying.",
          })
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
            digest: resolved.revision,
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
      }).pipe(Effect.uninterruptible, (effect) => promotion.withPermit(effect))

    return Service.of({
      reserve,
      listRuns,
      getRun,
      saveArtifact,
      listArtifacts,
      previewPromote,
      confirmPromote,
    })
  }),
)

export const defaultLayer = layer
export const node = LayerNode.make({ name: "NotebookResearch", layer, deps: [Database.node, NotebookService.node] })
