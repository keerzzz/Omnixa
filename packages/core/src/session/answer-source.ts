import { createHash } from "node:crypto"
import { and, eq, gt, inArray, lt, ne, or } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Notebook } from "@omnixa/schema/notebook"
import type { KBNote } from "@omnixa/schema/kb-note"
import { SessionAnswerSource } from "@omnixa/schema/session-answer-source"
import type { SessionID } from "@omnixa/schema/session-id"
import type { SessionMessage } from "@omnixa/schema/session-message"
import type { Tool } from "@omnixa/schema/tool"
import type { Database } from "../database/database"
import { AnswerSourceReadTable } from "./answer-source.sql"
import { SessionInputResult } from "./input-result"
import { KBNoteTable } from "./kb.sql"
import { citationLookup } from "./notebook-citations"
import { artifactLineSource } from "./notebook-studio"
import { NotebookKBPromotionTable, NotebookStudioArtifactTable } from "./notebook.sql"
import { SessionMessageTable, SessionTable } from "./sql"
import { SessionHistory } from "./history"

const hash = (value: string) => createHash("sha256").update(value).digest("hex")

export const recordAnswerRead = Effect.fn("AnswerSource.record")(function* (
  db: Database.Interface["db"],
  note: KBNote.Note,
  line: number,
  passage: string,
  context: Tool.Context,
) {
  if (note.scope !== "global") return false
  const assistant = yield* db
    .select({ id: SessionTable.id })
    .from(SessionTable)
    .where(and(eq(SessionTable.id, context.sessionID), eq(SessionTable.mode, "assistant")))
    .get()
    .pipe(Effect.orDie)
  if (!assistant) return false
  const promotions = yield* db
    .select({ notebookID: NotebookKBPromotionTable.notebook_id, source: NotebookKBPromotionTable.provenance })
    .from(NotebookKBPromotionTable)
    .where(and(eq(NotebookKBPromotionTable.kb_note_id, note.id), eq(NotebookKBPromotionTable.scope, "global")))
    .limit(2)
    .all()
    .pipe(Effect.orDie)
  const promotion = promotions.length === 1 ? promotions[0] : undefined
  const artifact =
    promotion?.source.sourceKind === "artifact" && Schema.is(Notebook.ArtifactID)(promotion.source.sourceID)
      ? yield* db
          .select()
          .from(NotebookStudioArtifactTable)
          .where(
            and(
              eq(NotebookStudioArtifactTable.notebook_id, promotion.notebookID),
              eq(NotebookStudioArtifactTable.id, promotion.source.sourceID),
            ),
          )
          .get()
          .pipe(Effect.orDie)
      : undefined
  const anchor = artifact && artifactLineSource(artifact, note.content, line)
  yield* db
    .insert(AnswerSourceReadTable)
    .values({
      session_id: context.sessionID,
      message_id: context.messageID,
      call_id: context.id,
      note_id: note.id,
      line,
      body_hash: hash(note.content),
      line_hash: hash(passage),
      notebook:
        anchor && artifact
          ? {
              notebookID: artifact.notebook_id,
              sourceID: anchor.sourceID,
              versionID: anchor.versionID,
              segmentID: anchor.segmentID,
              ordinal: anchor.ordinal,
            }
          : null,
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  return true
})

export const answerSource = Effect.fn("AnswerSource.open")(function* (
  db: Database.Interface["db"],
  input: {
    sessionID: SessionID
    messageID: SessionMessage.ID
    userMessageID: SessionMessage.ID
    readMessageID: SessionMessage.ID
    callID: string
    contentIndex: number
    kind?: SessionAnswerSource.Kind
  },
): Effect.fn.Return<SessionAnswerSource.View> {
  const unavailable = { status: "unavailable" } as const
  const receipt = yield* db
    .select()
    .from(AnswerSourceReadTable)
    .where(
      and(
        eq(AnswerSourceReadTable.session_id, input.sessionID),
        eq(AnswerSourceReadTable.message_id, input.readMessageID),
        eq(AnswerSourceReadTable.call_id, input.callID),
      ),
    )
    .get()
    .pipe(Effect.orDie)
  if (!receipt) return unavailable
  const result = yield* SessionInputResult.read(db, { sessionID: input.sessionID, inputID: input.userMessageID }).pipe(
    Effect.orDie,
  )
  if (
    result.status !== "completed" ||
    result.assistant.id !== input.messageID ||
    result.sharedInputs?.length !== 1 ||
    result.sharedInputs[0] !== input.userMessageID
  )
    return unavailable
  const text = result.assistant.content[input.contentIndex]
  if (text?.type !== "text") return unavailable
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, input.sessionID),
        inArray(SessionMessageTable.id, [input.userMessageID, input.readMessageID, input.messageID]),
      ),
    )
    .all()
    .pipe(Effect.orDie)
  const user = rows.find((row) => row.id === input.userMessageID && row.type === "user")
  const read = rows.find((row) => row.id === input.readMessageID && row.type === "assistant")
  const answer = rows.find((row) => row.id === input.messageID)
  if (!user || !read || !answer || !(user.seq < read.seq && read.seq < answer.seq)) return unavailable
  const between = yield* db
    .select({ id: SessionMessageTable.id })
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, input.sessionID),
        inArray(SessionMessageTable.type, ["user", "synthetic"]),
        gt(SessionMessageTable.seq, user.seq),
        lt(SessionMessageTable.seq, answer.seq),
      ),
    )
    .get()
    .pipe(Effect.orDie)
  if (between) return unavailable
  const message = yield* SessionHistory.decodeMessageRow(read).pipe(Effect.orDie)
  const quote = verifiedLine(message, receipt)
  if (quote === undefined || SessionAnswerSource.quoteIndex(text.text, quote) < 0) return unavailable

  // A quoted string cannot distinguish two origins in the same input. Do not consult current KB text:
  // edits and deletions after the answer must not turn an ambiguous historical quote into a unique one.
  const alternatives = yield* db
    .select({ receipt: AnswerSourceReadTable, message: SessionMessageTable })
    .from(AnswerSourceReadTable)
    .innerJoin(SessionMessageTable, eq(SessionMessageTable.id, AnswerSourceReadTable.message_id))
    .where(
      and(
        eq(AnswerSourceReadTable.session_id, input.sessionID),
        eq(SessionMessageTable.session_id, input.sessionID),
        gt(SessionMessageTable.seq, user.seq),
        lt(SessionMessageTable.seq, answer.seq),
        or(
          ne(AnswerSourceReadTable.note_id, receipt.note_id),
          ne(AnswerSourceReadTable.line, receipt.line),
          ne(AnswerSourceReadTable.body_hash, receipt.body_hash),
        ),
      ),
    )
    .all()
    .pipe(Effect.orDie)
  for (const other of alternatives) {
    const step =
      other.message.id === read.id ? message : yield* SessionHistory.decodeMessageRow(other.message).pipe(Effect.orDie)
    if (verifiedLine(step, other.receipt)?.trim() === quote.trim()) return unavailable
  }
  if (input.kind === undefined) return { status: "listed", kinds: receipt.notebook ? ["kb", "notebook"] : ["kb"] }
  if (input.kind === "notebook") {
    const ref = receipt.notebook
    if (!ref) return unavailable
    const lookup = yield* citationLookup(db, ref.notebookID, [ref])
    const part = lookup(ref)[0]
    if (!part) return unavailable
    if (part.deleted) return { status: "deleted" }
    return { status: "available", title: part.sourceTitle, line: part.ordinal + 1, text: part.excerpt }
  }
  const note = yield* db
    .select({ title: KBNoteTable.title, content: KBNoteTable.content })
    .from(KBNoteTable)
    .where(and(eq(KBNoteTable.id, receipt.note_id), eq(KBNoteTable.scope, "global")))
    .get()
    .pipe(Effect.orDie)
  if (!note) return { status: "deleted" }
  const current = note.content.split("\n")[receipt.line - 1]
  if (hash(note.content) !== receipt.body_hash || current !== quote) return { status: "changed" }
  return { status: "available", title: note.title, line: receipt.line, text: current }
})

function verifiedLine(message: SessionMessage.Info, receipt: typeof AnswerSourceReadTable.$inferSelect) {
  if (message.type !== "assistant") return undefined
  const tool = message.content.find((part) => part.type === "tool" && part.id === receipt.call_id)
  if (
    tool?.type !== "tool" ||
    tool.name !== "kb_read" ||
    tool.state.status !== "completed" ||
    tool.state.input.id !== receipt.note_id ||
    tool.state.input.line !== receipt.line ||
    tool.state.content.length !== 1
  )
    return undefined
  const part = tool.state.content[0]
  return part.type === "text" && hash(part.text) === receipt.line_hash ? part.text : undefined
}
