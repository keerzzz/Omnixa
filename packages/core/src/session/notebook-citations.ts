import { and, eq, inArray, sql } from "drizzle-orm"
import { Effect } from "effect"
import { Notebook } from "@omnixa/schema/notebook"
import type { Database } from "../database/database"
import { NotebookSegmentTable, NotebookSourceTable } from "./notebook.sql"

export const citationLookup = Effect.fn("NotebookResearch.citationLookup")(function* (
  db: Database.Interface["db"],
  notebookID: Notebook.ID,
  refs: ReadonlyArray<Notebook.SelectedSegmentRef>,
) {
  const ids = [...new Set(refs.map((ref) => ref.segmentID))]
  const rows = ids.length
    ? yield* db
        .select({
          segmentID: NotebookSegmentTable.id,
          sourceID: NotebookSegmentTable.source_id,
          versionID: NotebookSegmentTable.version_id,
          ordinal: NotebookSegmentTable.ordinal,
          deletedAt: NotebookSourceTable.deleted_at,
          sourceTitle: NotebookSourceTable.title,
          excerpt: sql<string>`case when ${NotebookSourceTable.deleted_at} is null then ${NotebookSegmentTable.text} else '' end`,
        })
        .from(NotebookSegmentTable)
        .innerJoin(NotebookSourceTable, eq(NotebookSourceTable.id, NotebookSegmentTable.source_id))
        .where(
          and(
            eq(NotebookSegmentTable.notebook_id, notebookID),
            eq(NotebookSourceTable.notebook_id, notebookID),
            inArray(NotebookSegmentTable.id, ids),
          ),
        )
        .all()
        .pipe(Effect.orDie)
    : []
  const segments = new Map(rows.map((row) => [row.segmentID, row]))
  // Look up each caller's full anchor, even when multiple saved results share the same segment index.
  return (ref: Notebook.SelectedSegmentRef) => {
    const seg = segments.get(ref.segmentID)
    if (!seg || seg.sourceID !== ref.sourceID || seg.versionID !== ref.versionID || seg.ordinal !== ref.ordinal)
      return []
    const deleted = seg.deletedAt !== null
    return [
      new Notebook.Citation({
        sourceID: ref.sourceID,
        versionID: ref.versionID,
        segmentID: ref.segmentID,
        ordinal: ref.ordinal,
        sourceTitle: deleted ? "Deleted source" : seg.sourceTitle,
        excerpt: seg.excerpt,
        deleted,
      }),
    ]
  }
})
