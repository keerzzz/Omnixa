export * as NotebookService from "./notebook"

import { and, asc, desc, eq, isNull } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { Notebook } from "@omnixa/schema/notebook"
import { NonNegativeInt, PositiveInt } from "@omnixa/schema/schema"
import { Database } from "../database/database"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import {
  NotebookNoteTable,
  NotebookSegmentTable,
  NotebookSourceTable,
  NotebookSourceVersionTable,
  NotebookTable,
} from "./notebook.sql"

function splitSegments(content: string): string[] {
  const parts = content
    .split(/\r?\n\s*\r?\n+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
  return parts.length > 0 ? parts : [content.trim()]
}

const toNotebook = (row: typeof NotebookTable.$inferSelect): Notebook.Info =>
  new Notebook.Info({
    id: row.id,
    title: row.title,
    createdAt: row.time_created,
    updatedAt: row.time_updated,
  })

const toSource = (row: typeof NotebookSourceTable.$inferSelect, segmentCount: number): Notebook.Source =>
  new Notebook.Source({
    id: row.id,
    notebookID: row.notebook_id,
    title: row.title,
    currentVersionID: row.current_version_id,
    currentVersion: PositiveInt.make(row.current_version),
    segmentCount: NonNegativeInt.make(segmentCount),
    createdAt: row.time_created,
    updatedAt: row.time_updated,
  })

const toNote = (row: typeof NotebookNoteTable.$inferSelect): Notebook.Note =>
  new Notebook.Note({
    id: row.id,
    notebookID: row.notebook_id,
    title: row.title,
    content: row.content,
    createdAt: row.time_created,
    updatedAt: row.time_updated,
  })

export interface Interface {
  readonly createNotebook: (input: { readonly title: string }) => Effect.Effect<Notebook.Info>
  readonly listNotebooks: () => Effect.Effect<ReadonlyArray<Notebook.Info>>
  readonly getNotebook: (id: Notebook.ID) => Effect.Effect<Notebook.Info | undefined>
  readonly addTextSource: (input: {
    readonly notebookID: Notebook.ID
    readonly title: string
    readonly content: string
  }) => Effect.Effect<Notebook.SourceDetail | undefined>
  readonly reviseSource: (input: {
    readonly notebookID: Notebook.ID
    readonly sourceID: Notebook.SourceID
    readonly content: string
    readonly title?: string
  }) => Effect.Effect<Notebook.SourceDetail | undefined>
  readonly listSources: (notebookID: Notebook.ID) => Effect.Effect<ReadonlyArray<Notebook.Source>>
  readonly getSource: (
    notebookID: Notebook.ID,
    sourceID: Notebook.SourceID,
  ) => Effect.Effect<Notebook.SourceDetail | undefined>
  readonly getVersion: (
    notebookID: Notebook.ID,
    versionID: Notebook.VersionID,
  ) => Effect.Effect<Notebook.SourceVersion | undefined>
  readonly searchSources: (notebookID: Notebook.ID, query: string) => Effect.Effect<ReadonlyArray<Notebook.Source>>
  readonly removeSource: (notebookID: Notebook.ID, sourceID: Notebook.SourceID) => Effect.Effect<boolean>
  readonly saveNote: (input: {
    readonly notebookID: Notebook.ID
    readonly title: string
    readonly content: string
  }) => Effect.Effect<Notebook.Note | undefined>
  readonly listNotes: (notebookID: Notebook.ID) => Effect.Effect<ReadonlyArray<Notebook.Note>>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/NotebookService") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service

    const readVersion = Effect.fn("NotebookService.readVersion")(function* (
      notebookID: Notebook.ID,
      versionID: Notebook.VersionID,
    ) {
      const versionRow = yield* db
        .select()
        .from(NotebookSourceVersionTable)
        .where(
          and(eq(NotebookSourceVersionTable.id, versionID), eq(NotebookSourceVersionTable.notebook_id, notebookID)),
        )
        .get()
        .pipe(Effect.orDie)
      if (!versionRow) return undefined
      const sourceRow = yield* db
        .select()
        .from(NotebookSourceTable)
        .where(
          and(
            eq(NotebookSourceTable.id, versionRow.source_id),
            eq(NotebookSourceTable.notebook_id, notebookID),
            isNull(NotebookSourceTable.deleted_at),
          ),
        )
        .get()
        .pipe(Effect.orDie)
      if (!sourceRow) return undefined
      const segmentRows = yield* db
        .select()
        .from(NotebookSegmentTable)
        .where(eq(NotebookSegmentTable.version_id, versionID))
        .orderBy(asc(NotebookSegmentTable.ordinal))
        .all()
        .pipe(Effect.orDie)
      return new Notebook.SourceVersion({
        id: versionRow.id,
        sourceID: versionRow.source_id,
        notebookID: versionRow.notebook_id,
        version: PositiveInt.make(versionRow.version),
        content: versionRow.content,
        segments: segmentRows.map(
          (row) =>
            new Notebook.Segment({
              id: row.id,
              versionID: row.version_id,
              ordinal: NonNegativeInt.make(row.ordinal),
              text: row.text,
            }),
        ),
        createdAt: versionRow.time_created,
      })
    })

    const createNotebook = Effect.fn("NotebookService.createNotebook")((input: { readonly title: string }) =>
      Effect.gen(function* () {
        const id = Notebook.ID.create()
        const now = Date.now()
        const row = yield* db
          .insert(NotebookTable)
          .values({ id, title: input.title, time_created: now, time_updated: now })
          .returning()
          .get()
          .pipe(Effect.orDie)
        return toNotebook(row)
      }),
    )

    const listNotebooks = Effect.fn("NotebookService.listNotebooks")(() =>
      Effect.gen(function* () {
        const rows = yield* db.select().from(NotebookTable).orderBy(desc(NotebookTable.time_updated)).all().pipe(Effect.orDie)
        return rows.map(toNotebook)
      }),
    )

    const getNotebook = Effect.fn("NotebookService.getNotebook")((id: Notebook.ID) =>
      Effect.gen(function* () {
        const row = yield* db.select().from(NotebookTable).where(eq(NotebookTable.id, id)).get().pipe(Effect.orDie)
        return row ? toNotebook(row) : undefined
      }),
    )

    const insertVersionAndSegments = Effect.fn("NotebookService.insertVersionAndSegments")(function* (input: {
      readonly tx: Pick<Database.Interface["db"], "insert">
      readonly notebookID: Notebook.ID
      readonly sourceID: Notebook.SourceID
      readonly versionID: Notebook.VersionID
      readonly version: number
      readonly content: string
      readonly now: number
    }) {
      const texts = splitSegments(input.content)
      yield* input.tx
        .insert(NotebookSourceVersionTable)
        .values({
          id: input.versionID,
          source_id: input.sourceID,
          notebook_id: input.notebookID,
          version: input.version,
          content: input.content,
          time_created: input.now,
        })
        .run()
        .pipe(Effect.orDie)
      const segments = texts.map((text, ordinal) => ({
        id: Notebook.SegmentID.create(),
        version_id: input.versionID,
        notebook_id: input.notebookID,
        source_id: input.sourceID,
        ordinal,
        text,
      }))
      if (segments.length > 0) {
        yield* input.tx.insert(NotebookSegmentTable).values(segments).run().pipe(Effect.orDie)
      }
      return segments.length
    })

    const addTextSource = Effect.fn("NotebookService.addTextSource")(
      (input: { readonly notebookID: Notebook.ID; readonly title: string; readonly content: string }) =>
        Effect.gen(function* () {
          const nb = yield* getNotebook(input.notebookID)
          if (!nb) return undefined
          const sourceID = Notebook.SourceID.create()
          const versionID = Notebook.VersionID.create()
          const now = Date.now()
          yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* tx
                  .insert(NotebookSourceTable)
                  .values({
                    id: sourceID,
                    notebook_id: input.notebookID,
                    title: input.title,
                    current_version_id: versionID,
                    current_version: 1,
                    time_created: now,
                    time_updated: now,
                  })
                  .run()
                  .pipe(Effect.orDie)
                yield* insertVersionAndSegments({
                  tx,
                  notebookID: input.notebookID,
                  sourceID,
                  versionID,
                  version: 1,
                  content: input.content,
                  now,
                })
              }),
            )
            .pipe(Effect.orDie)
          return yield* getSource(input.notebookID, sourceID)
        }),
    )

    const reviseSource = Effect.fn("NotebookService.reviseSource")(
      (input: {
        readonly notebookID: Notebook.ID
        readonly sourceID: Notebook.SourceID
        readonly content: string
        readonly title?: string
      }) =>
        Effect.gen(function* () {
          const existing = yield* db
            .select()
            .from(NotebookSourceTable)
            .where(
              and(
                eq(NotebookSourceTable.id, input.sourceID),
                eq(NotebookSourceTable.notebook_id, input.notebookID),
                isNull(NotebookSourceTable.deleted_at),
              ),
            )
            .get()
            .pipe(Effect.orDie)
          if (!existing) return undefined
          const versionID = Notebook.VersionID.create()
          const nextVersion = existing.current_version + 1
          const now = Date.now()
          yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* insertVersionAndSegments({
                  tx,
                  notebookID: input.notebookID,
                  sourceID: input.sourceID,
                  versionID,
                  version: nextVersion,
                  content: input.content,
                  now,
                })
                yield* tx
                  .update(NotebookSourceTable)
                  .set({
                    ...(input.title !== undefined ? { title: input.title } : {}),
                    current_version_id: versionID,
                    current_version: nextVersion,
                    time_updated: now,
                  })
                  .where(eq(NotebookSourceTable.id, input.sourceID))
                  .run()
                  .pipe(Effect.orDie)
              }),
            )
            .pipe(Effect.orDie)
          return yield* getSource(input.notebookID, input.sourceID)
        }),
    )

    const listSources = Effect.fn("NotebookService.listSources")((notebookID: Notebook.ID) =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(NotebookSourceTable)
          .where(and(eq(NotebookSourceTable.notebook_id, notebookID), isNull(NotebookSourceTable.deleted_at)))
          .orderBy(desc(NotebookSourceTable.time_updated))
          .all()
          .pipe(Effect.orDie)
        return yield* Effect.forEach(rows, (row) =>
          Effect.gen(function* () {
            const segments = yield* db
              .select({ id: NotebookSegmentTable.id })
              .from(NotebookSegmentTable)
              .where(eq(NotebookSegmentTable.version_id, row.current_version_id))
              .all()
              .pipe(Effect.orDie)
            return toSource(row, segments.length)
          }),
        )
      }),
    )

    const getSource = Effect.fn("NotebookService.getSource")(
      (notebookID: Notebook.ID, sourceID: Notebook.SourceID) =>
        Effect.gen(function* () {
          const row = yield* db
            .select()
            .from(NotebookSourceTable)
            .where(
              and(
                eq(NotebookSourceTable.id, sourceID),
                eq(NotebookSourceTable.notebook_id, notebookID),
                isNull(NotebookSourceTable.deleted_at),
              ),
            )
            .get()
            .pipe(Effect.orDie)
          if (!row) return undefined
          const version = yield* readVersion(notebookID, row.current_version_id)
          if (!version) return undefined
          return new Notebook.SourceDetail({
            source: toSource(row, version.segments.length),
            version,
          })
        }),
    )

    const getVersion = Effect.fn("NotebookService.getVersion")(
      (notebookID: Notebook.ID, versionID: Notebook.VersionID) => readVersion(notebookID, versionID),
    )

    const searchSources = Effect.fn("NotebookService.searchSources")(
      (notebookID: Notebook.ID, query: string) =>
        Effect.gen(function* () {
          const trimmed = query.trim().toLowerCase()
          if (!trimmed) return yield* listSources(notebookID)
          const sources = yield* listSources(notebookID)
          return yield* Effect.forEach(sources, (source) =>
            Effect.gen(function* () {
              if (source.title.toLowerCase().includes(trimmed)) return source
              const version = yield* readVersion(notebookID, source.currentVersionID)
              return version?.content.toLowerCase().includes(trimmed) ? source : undefined
            }),
          ).pipe(Effect.map((items) => items.filter((item): item is Notebook.Source => item !== undefined)))
        }),
    )

    const removeSource = Effect.fn("NotebookService.removeSource")(
      (notebookID: Notebook.ID, sourceID: Notebook.SourceID) =>
        Effect.gen(function* () {
          const updated = yield* db
            .update(NotebookSourceTable)
            .set({ deleted_at: Date.now(), time_updated: Date.now() })
            .where(
              and(
                eq(NotebookSourceTable.id, sourceID),
                eq(NotebookSourceTable.notebook_id, notebookID),
                isNull(NotebookSourceTable.deleted_at),
              ),
            )
            .returning({ id: NotebookSourceTable.id })
            .get()
            .pipe(Effect.orDie)
          return updated !== undefined
        }),
    )

    const saveNote = Effect.fn("NotebookService.saveNote")(
      (input: { readonly notebookID: Notebook.ID; readonly title: string; readonly content: string }) =>
        Effect.gen(function* () {
          const nb = yield* getNotebook(input.notebookID)
          if (!nb) return undefined
          const now = Date.now()
          const row = yield* db
            .insert(NotebookNoteTable)
            .values({
              id: Notebook.NoteID.create(),
              notebook_id: input.notebookID,
              title: input.title,
              content: input.content,
              time_created: now,
              time_updated: now,
            })
            .returning()
            .get()
            .pipe(Effect.orDie)
          return toNote(row)
        }),
    )

    const listNotes = Effect.fn("NotebookService.listNotes")((notebookID: Notebook.ID) =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(NotebookNoteTable)
          .where(eq(NotebookNoteTable.notebook_id, notebookID))
          .orderBy(desc(NotebookNoteTable.time_updated))
          .all()
          .pipe(Effect.orDie)
        return rows.map(toNote)
      }),
    )

    return Service.of({
      createNotebook,
      listNotebooks,
      getNotebook,
      addTextSource,
      reviseSource,
      listSources,
      getSource,
      getVersion,
      searchSources,
      removeSource,
      saveNote,
      listNotes,
    })
  }),
)

export const defaultLayer = layer
export const node = LayerNode.make({ name: "NotebookService", layer, deps: [Database.node] })
