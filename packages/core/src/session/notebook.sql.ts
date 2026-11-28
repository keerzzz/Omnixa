export * as NotebookSQL from "./notebook.sql"

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { Notebook } from "@omnixa/schema/notebook"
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
