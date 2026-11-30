import { expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Notebook } from "@omnixa/schema/notebook"
import { testEffect } from "../../core/test/lib/effect"
import { studioHttp } from "./fixture/studio-http"

const it = testEffect(Layer.empty)

it.live("flashcards bind each face pair to a selected passage and reject the entire malformed deck", () =>
  Effect.gen(function* () {
    const ticket = { front: "What does Saturday cost?", back: "Admission is free.", passage: 2 }
    const hours = { front: "When do doors open?", back: "At ten.", passage: 1 }
    const replies = new Map([
      ["Visitor desk", JSON.stringify([ticket, hours])],
      ["Wrong passage", JSON.stringify([hours, { ...ticket, passage: 4 }])],
      ["No support", "[]"],
      ["Blank back", JSON.stringify([{ ...hours, back: "  " }])],
      ["Prose", "Unable to make a deck."],
      ["Truncated", JSON.stringify([ticket])],
    ])
    const fixture = yield* studioHttp((focus) => ({
      content: replies.get(focus) ?? "",
      finish: focus === "Truncated" ? "length" : "stop",
    }))
    const book = yield* fixture.request("/notebook", { body: { title: "Gallery" } })
    const base = `/notebook/${Schema.decodeUnknownSync(Notebook.Info)(yield* Effect.promise(() => book.json())).id}`
    const pasted = yield* fixture.request(`${base}/sources`, {
      body: {
        title: "Hours",
        content: "Doors open at ten.\n\nSTAFF_ONLY\n\nSaturday is free.\n\nThe café closes at five.",
      },
    })
    const source = Schema.decodeUnknownSync(Notebook.SourceDetail)(yield* Effect.promise(() => pasted.json()))
    const segmentIDs = [source.version.segments[0].id, source.version.segments[2].id, source.version.segments[3].id]
    const submit = (focus: string) =>
      fixture.request(`${base}/studio`, { body: { format: "flashcards", intentID: focus, prompt: focus, segmentIDs } })
    const inventory = () =>
      fixture.request(`${base}/artifacts`).pipe(
        Effect.flatMap((res) => Effect.promise(() => res.json())),
        Effect.map(Schema.decodeUnknownSync(Schema.Array(Notebook.StudioArtifact))),
      )
    for (const focus of replies.keys()) {
      const ack = yield* submit(focus)
      expect(ack.status).toBe(200)
      const run = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => ack.json()))
      yield* fixture.sessions.wait(run.sessionID)
      const read = yield* fixture.request(`${base}/runs/${run.id}`)
      const result = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => read.json()))
      if (focus !== "Visitor desk") {
        expect(result.status).toBe("failed")
        expect(result.cards).toBeUndefined()
        expect(result.resultText).toBeUndefined()
        expect(result.citations).toEqual([])
        expect((yield* fixture.request(`${base}/runs/${run.id}/save`, { body: { title: focus } })).status).toBe(409)
        continue
      }
      const cards = [
        { front: ticket.front, back: ticket.back, segmentID: segmentIDs[1] },
        { front: hours.front, back: hours.back, segmentID: segmentIDs[0] },
      ]
      expect(result.status).toBe("completed")
      expect(result.cards).toEqual(cards)
      expect(result.citations.map((c) => c.segmentID)).toEqual(segmentIDs.slice(0, 2))
      expect(yield* inventory()).toEqual([])
      expect(fixture.packets).toHaveLength(1)
      const wire = JSON.parse(fixture.packets[0])
      expect(wire.messages[0].content).toContain("flashcards")
      expect(JSON.parse(wire.messages[1].content)).toEqual({
        focus,
        passages: ["Doors open at ten.", "Saturday is free.", "The café closes at five."],
      })
      expect(fixture.packets[0]).not.toContain("STAFF_ONLY")
      const retry = yield* submit(focus)
      expect(Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => retry.json())).id).toBe(run.id)
      const save = () => fixture.request(`${base}/runs/${run.id}/save`, { body: { title: "Desk deck" } })
      const stored = yield* save()
      expect(stored.status).toBe(200)
      const copy = Schema.decodeUnknownSync(Notebook.StudioArtifact)(yield* Effect.promise(() => stored.json()))
      expect(copy.cards).toEqual(cards)
      expect(result.resultText).toBe(copy.content)
      expect(copy.content).toContain(ticket.back)
      expect(copy.content).not.toContain("segmentID")
      const again = yield* save()
      expect(Schema.decodeUnknownSync(Notebook.StudioArtifact)(yield* Effect.promise(() => again.json())).id).toBe(
        copy.id,
      )
      const preview = yield* fixture.request(`${base}/promote/preview`, {
        body: { sourceKind: "artifact", sourceID: copy.id },
      })
      expect(preview.status).toBe(200)
      const promotion = Schema.decodeUnknownSync(Notebook.PromotePreview)(yield* Effect.promise(() => preview.json()))
      expect(promotion.content).toBe(copy.content)
      expect(promotion.provenance.segmentIDs).toEqual(segmentIDs.slice(0, 2))
    }
    const revision = yield* fixture.request(`${base}/sources/${source.source.id}`, {
      body: { content: "Doors now open at noon." },
    })
    expect(revision.status).toBe(200)
    const before = yield* inventory()
    expect(before).toHaveLength(1)
    expect(before[0].citations.map((c) => [c.versionID, c.excerpt])).toEqual([
      [source.version.id, "Doors open at ten."],
      [source.version.id, "Saturday is free."],
    ])
    expect((yield* fixture.request(`${base}/sources/${source.source.id}/remove`, { body: {} })).status).toBe(200)
    const after = yield* inventory()
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: before[0].id, content: before[0].content, cards: before[0].cards })
    expect(after[0].citations.map((c) => [c.segmentID, c.deleted, c.excerpt])).toEqual(
      segmentIDs.slice(0, 2).map((id) => [id, true, ""]),
    )
    expect(fixture.packets).toHaveLength(replies.size)
  }),
)
