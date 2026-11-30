import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { KBNote } from "@omnixa/schema/kb-note"
import type { Notebook } from "@omnixa/schema/notebook"
import type { SessionID } from "@omnixa/schema/session-id"
import type { SessionMessage } from "@omnixa/schema/session-message"
import { SessionMessageTable, SessionTable } from "./sql"

/** Private native read receipts. Neither original text nor source titles enter the Session journal or forks. */
export const AnswerSourceReadTable = sqliteTable(
  "assistant_source_read",
  {
    session_id: text()
      .$type<SessionID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    message_id: text()
      .$type<SessionMessage.ID>()
      .notNull()
      .references(() => SessionMessageTable.id, { onDelete: "cascade" }),
    call_id: text().notNull(),
    note_id: text().$type<KBNote.NoteID>().notNull(),
    line: integer().notNull(),
    body_hash: text().notNull(),
    line_hash: text().notNull(),
    notebook: text({ mode: "json" }).$type<Notebook.SelectedSegmentRef & { readonly notebookID: Notebook.ID }>(),
  },
  (t) => [primaryKey({ columns: [t.session_id, t.message_id, t.call_id] })],
)
