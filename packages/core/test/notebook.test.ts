import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { NotebookService } from "@omnixa/core/session/notebook"
import { testEffect } from "./lib/effect"

const it = testEffect(
  NotebookService.layer.pipe(Layer.provideMerge(AppNodeBuilder.build(LayerNode.group([Database.node])))),
)

describe("NotebookService (AC07)", () => {
  it.effect("isolates same-named sources across notebooks, preserves immutable versions, and enforces D4 delete", () =>
    Effect.gen(function* () {
      const notebooks = yield* NotebookService.Service
      const nb1 = yield* notebooks.createNotebook({ title: "Project Alpha" })
      const nb2 = yield* notebooks.createNotebook({ title: "Project Beta" })
      expect(nb1.id).toStartWith("nb_")
      expect(nb2.id).not.toBe(nb1.id)

      const added1 = yield* notebooks.addTextSource({
        notebookID: nb1.id,
        title: "Meeting Notes",
        content: "10:00 kickoff decision\n\nFollow up on Friday",
      })
      const added2 = yield* notebooks.addTextSource({
        notebookID: nb2.id,
        title: "Meeting Notes",
        content: "Beta secret material",
      })
      expect(added1?.source.id).toStartWith("nbs_")
      expect(added2?.source.id).not.toBe(added1?.source.id)
      expect(added1?.version.segments).toHaveLength(2)

      // Cross-notebook isolation: nb1 cannot read or search nb2's source.
      expect(yield* notebooks.getSource(nb1.id, added2!.source.id)).toBeUndefined()
      expect(yield* notebooks.searchSources(nb1.id, "Beta secret")).toEqual([])
      expect((yield* notebooks.listSources(nb1.id)).map((item) => item.id)).toEqual([added1!.source.id])

      // Revision creates a new immutable version without mutating old segments.
      const v1Segments = added1!.version.segments
      const revised = yield* notebooks.reviseSource({
        notebookID: nb1.id,
        sourceID: added1!.source.id,
        content: "11:00 updated decision",
      })
      expect(revised?.version.version).toBe(2)
      expect(revised?.version.segments).toHaveLength(1)
      const oldVersion = yield* notebooks.getVersion(nb1.id, added1!.version.id)
      expect(oldVersion?.segments).toEqual(v1Segments)

      // Manual note is persisted per notebook.
      const note = yield* notebooks.saveNote({
        notebookID: nb1.id,
        title: "Synthesis",
        content: "Summary of kickoff",
      })
      expect(note?.id).toStartWith("nbn_")
      expect(yield* notebooks.listNotes(nb1.id)).toHaveLength(1)
      expect(yield* notebooks.listNotes(nb2.id)).toHaveLength(0)

      // D4 delete hides source & versions from list, get, version, and search; re-import gets new ID.
      expect(yield* notebooks.removeSource(nb1.id, added1!.source.id)).toBe(true)
      expect(yield* notebooks.listSources(nb1.id)).toEqual([])
      expect(yield* notebooks.getSource(nb1.id, added1!.source.id)).toBeUndefined()
      expect(yield* notebooks.getVersion(nb1.id, added1!.version.id)).toBeUndefined()
      expect(yield* notebooks.searchSources(nb1.id, "updated decision")).toEqual([])

      const reimported = yield* notebooks.addTextSource({
        notebookID: nb1.id,
        title: "Meeting Notes",
        content: "11:00 updated decision",
      })
      expect(reimported?.source.id).not.toBe(added1!.source.id)
    }),
  )
})
