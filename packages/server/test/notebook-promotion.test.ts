import { expect } from "bun:test"
import { NotebookKBPromotionTable } from "@omnixa/core/session/notebook.sql"
import { KBNote } from "@omnixa/schema/kb-note"
import { Model } from "@omnixa/schema/model"
import { Notebook } from "@omnixa/schema/notebook"
import { Provider } from "@omnixa/schema/provider"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)

it.live("AC13: overlapping confirmations share one receipt and one mirror, and a lost reply can be recovered", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-promote-",
      assetDirectory: ".omnixa",
      files: [],
      model: Model.Ref.make({ id: Model.ID.make("fixture"), providerID: Provider.ID.make("test") }),
    })
    const bookRes = yield* fixture.request("/notebook", { body: { title: "Book" } })
    const book = Schema.decodeUnknownSync(Notebook.Info)(yield* Effect.promise(() => bookRes.json()))
    const noteRes = yield* fixture.request(`/notebook/${book.id}/notes`, {
      body: { title: "Saved note", content: "Independent copy." },
    })
    const note = Schema.decodeUnknownSync(Notebook.Note)(yield* Effect.promise(() => noteRes.json()))
    const path = `/notebook/${book.id}/promote`
    const body = { sourceKind: "note", sourceID: note.id, title: "Saved copy", scope: "global" }
    const preview = yield* fixture.request(`${path}/preview`, { body })
    expect(preview.status).toBe(200)
    const reviewed = Schema.decodeUnknownSync(Notebook.PromotePreview)(yield* Effect.promise(() => preview.json()))
    const confirm = fixture.request(path, {
      body: { ...body, expectedRevision: reviewed.revision, intentID: "one-confirmation" },
    })
    const responses = yield* Effect.all([confirm, confirm], { concurrency: 2 })
    expect(responses.map((r) => r.status)).toEqual([200, 200])
    const receipts = yield* Effect.forEach(responses, (r) =>
      Effect.promise(() => r.json()).pipe(Effect.map(Schema.decodeUnknownSync(Notebook.PromoteResult))),
    )
    expect(receipts.map((r) => r.created).sort()).toEqual([false, true])
    expect(receipts[0]!.kbNoteID).toBe(receipts[1]!.kbNoteID)
    const retried = yield* confirm
    expect(Schema.decodeUnknownSync(Notebook.PromoteResult)(yield* Effect.promise(() => retried.json()))).toMatchObject(
      { kbNoteID: receipts[0]!.kbNoteID, created: false },
    )
    expect(yield* fixture.database.db.select().from(NotebookKBPromotionTable)).toHaveLength(1)
    const list = yield* fixture.request("/kb?scope=global")
    const entries = Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => list.json()))
    expect(entries).toHaveLength(1)
    expect(receipts[0]!.kbNoteID).toBe(entries[0]!.id)
    expect(yield* Effect.promise(() => Bun.file(`${fixture.global.config}/knowledge-base/Saved copy.md`).text())).toBe(
      note.content,
    )
    const other = { ...body, title: "Another title" }
    const next = yield* fixture.request(`${path}/preview`, { body: other })
    const another = Schema.decodeUnknownSync(Notebook.PromotePreview)(yield* Effect.promise(() => next.json()))
    const competing = yield* Effect.forEach(
      ["separate-one", "separate-two"],
      (intentID) => fixture.request(path, { body: { ...other, expectedRevision: another.revision, intentID } }),
      { concurrency: 2 },
    )
    expect(competing.map((response) => response.status).sort()).toEqual([200, 409])
    expect(yield* fixture.database.db.select().from(NotebookKBPromotionTable)).toHaveLength(2)
  }),
)
