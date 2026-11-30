export * as NotebookSQL from "./notebook.sql"

import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Location } from "@omnixa/schema/location"
import type { Model } from "@omnixa/schema/model"
import { KBNote } from "@omnixa/schema/kb-note"
import { Notebook } from "@omnixa/schema/notebook"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Timestamps } from "../database/schema.sql"

/**
 * Personal research notebook tables (D2/D3/D4, AC07):
 * machine-local to the current OS user (no project foreign key), storing
 * pasted text sources with immutable versions and stable paragraph segments.
 */

export const NotebookTable = sqliteTable("notebook", {
  id: text().$type<Notebook.ID>().primaryKey(),
  title: text().notNull(),
  ...Timestamps,
})

export const NotebookSourceTable = sqliteTable(
  "notebook_source",
  {
    id: text().$type<Notebook.SourceID>().primaryKey(),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    title: text().notNull(),
    current_version_id: text().$type<Notebook.VersionID>().notNull(),
    current_version: integer().notNull().default(1),
    deleted_at: integer(),
    ...Timestamps,
  },
  (table) => [index("notebook_source_notebook_idx").on(table.notebook_id, table.deleted_at)],
)

export const NotebookSourceVersionTable = sqliteTable(
  "notebook_source_version",
  {
    id: text().$type<Notebook.VersionID>().primaryKey(),
    source_id: text()
      .$type<Notebook.SourceID>()
      .notNull()
      .references(() => NotebookSourceTable.id, { onDelete: "cascade" }),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    content: text().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [index("notebook_source_version_source_idx").on(table.source_id, table.version)],
)

export const NotebookSegmentTable = sqliteTable(
  "notebook_segment",
  {
    id: text().$type<Notebook.SegmentID>().primaryKey(),
    version_id: text()
      .$type<Notebook.VersionID>()
      .notNull()
      .references(() => NotebookSourceVersionTable.id, { onDelete: "cascade" }),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    source_id: text()
      .$type<Notebook.SourceID>()
      .notNull()
      .references(() => NotebookSourceTable.id, { onDelete: "cascade" }),
    ordinal: integer().notNull(),
    text: text().notNull(),
  },
  (table) => [index("notebook_segment_version_idx").on(table.version_id, table.ordinal)],
)

export const NotebookNoteTable = sqliteTable(
  "notebook_note",
  {
    id: text().$type<Notebook.NoteID>().primaryKey(),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    title: text().notNull(),
    content: text().notNull(),
    ...Timestamps,
  },
  (table) => [index("notebook_note_notebook_idx").on(table.notebook_id)],
)

/** A null target is a local reservation, not permission to execute. No credentials or source bodies live here. */
export type NotebookExecutionTarget = {
  readonly location: Location.Ref
  readonly model: Model.Ref
  readonly apiModelID: string
  readonly baseURL: string
}

export const NotebookResearchRunTable = sqliteTable(
  "notebook_research_run",
  {
    id: text().$type<Notebook.RunID>().primaryKey(),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    intent_id: text().notNull(),
    kind: text().$type<Notebook.ResearchKind>().notNull(),
    studio_format: text().$type<Notebook.StudioFormat>(),
    digest: text().notNull(),
    prompt: text().notNull(),
    session_id: text().$type<SessionID>().notNull(),
    input_id: text().$type<SessionMessage.ID>().notNull(),
    // Both asks and Studio runs pin their verified route here.
    ask_target: text({ mode: "json" }).$type<NotebookExecutionTarget & { readonly cancelled?: true }>(),
    selected_refs: text({ mode: "json" }).$type<Array<typeof Notebook.SelectedSegmentRef.Type>>().notNull(),
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("notebook_research_intent_unique").on(table.notebook_id, table.intent_id),
    uniqueIndex("notebook_research_session_unique").on(table.session_id),
  ],
)

export const NotebookStudioArtifactTable = sqliteTable(
  "notebook_studio_artifact",
  {
    id: text().$type<Notebook.ArtifactID>().primaryKey(),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    run_id: text()
      .$type<Notebook.RunID>()
      .notNull()
      .references(() => NotebookResearchRunTable.id, { onDelete: "cascade" }),
    format: text().$type<Notebook.StudioFormat>().notNull(),
    title: text().notNull(),
    content: text().notNull(),
    citations: text({ mode: "json" }).$type<Array<typeof Notebook.SelectedSegmentRef.Type>>().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [
    uniqueIndex("notebook_studio_artifact_run_unique").on(table.run_id),
    index("notebook_studio_artifact_notebook_idx").on(table.notebook_id),
  ],
)

export const NotebookKBPromotionTable = sqliteTable(
  "notebook_kb_promotion",
  {
    id: text().primaryKey(),
    notebook_id: text()
      .$type<Notebook.ID>()
      .notNull()
      .references(() => NotebookTable.id, { onDelete: "cascade" }),
    intent_id: text().notNull(),
    digest: text().notNull(),
    kb_note_id: text().$type<KBNote.NoteID>().notNull(),
    title: text().notNull(),
    scope: text().$type<KBNote.NoteScope>().notNull(),
    provenance: text({ mode: "json" }).$type<typeof Notebook.PromoteProvenance.Type>().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [uniqueIndex("notebook_kb_promotion_intent_unique").on(table.notebook_id, table.intent_id)],
)
