import { expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Notebook } from "@omnixa/schema/notebook"
import { testEffect } from "../../core/test/lib/effect"
import { studioHttp } from "./fixture/studio-http"

const it = testEffect(Layer.empty)

it.live("audio overview scripts retain speaker order and individual citations without creating audio", () =>
  Effect.gen(function* () {
    const fare = { speaker: "A", text: "On Saturday you can visit for free.", passage: 2 }
    const doors = { speaker: "B", text: "The doors open at ten.", passage: 1 }
    const valid = JSON.stringify([fare, doors])
    const replies = new Map([
      ["Visitor guide", valid],
      ["No evidence", "[]"],
      ["No anchor", JSON.stringify([fare, { ...doors, passage: 4 }])],
      ["Unknown speaker", JSON.stringify([{ ...fare, speaker: "C" }])],
      ["Blank line", JSON.stringify([{ ...doors, text: "  " }])],
      ["Plain response", "Speaker A: Unbound words"],
      ["Truncated", valid],
    ])
    const app = yield* studioHttp((focus) => ({
      content: replies.get(focus) ?? "",
      finish: focus === "Truncated" ? "length" : "stop",
    }))
    const book = yield* app.request("/notebook", { body: { title: "Audio overview" } })
    const base = `/notebook/${Schema.decodeUnknownSync(Notebook.Info)(yield* Effect.promise(() => book.json())).id}`
    const source = yield* app.request(`${base}/sources`, {
      body: {
        title: "Visitor notes",
        content: "Opens at ten.\n\nSTAFF_ONLY\n\nFree on Saturdays.\n\nThe café closes at five.",
      },
    })
    const version = Schema.decodeUnknownSync(Notebook.SourceDetail)(yield* Effect.promise(() => source.json())).version
    const segmentIDs = [version.segments[0].id, version.segments[2].id, version.segments[3].id]
    const inventory = () =>
      app.request(`${base}/artifacts`).pipe(
        Effect.flatMap((res) => Effect.promise(() => res.json())),
        Effect.map(Schema.decodeUnknownSync(Schema.Array(Notebook.StudioArtifact))),
      )
    for (const focus of replies.keys()) {
      const payload = { format: "audio_script", intentID: focus, prompt: focus, segmentIDs }
      const ack = yield* app.request(`${base}/studio`, { body: payload })
      expect(ack.status).toBe(200)
      const run = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => ack.json()))
      yield* app.sessions.wait(run.sessionID)
      const res = yield* app.request(`${base}/runs/${run.id}`)
      const preview = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => res.json()))
      const save = () => app.request(`${base}/runs/${run.id}/save`, { body: { title: "Visitor script" } })
      if (focus !== "Visitor guide") {
        expect(preview.status).toBe("failed")
        expect(preview.resultText).toBeUndefined()
        expect(preview.scriptLines).toBeUndefined()
        expect(preview.citations).toEqual([])
        expect((yield* save()).status).toBe(409)
        continue
      }
      const lines = [
        { speaker: "A", text: fare.text, segmentID: segmentIDs[1] },
        { speaker: "B", text: doors.text, segmentID: segmentIDs[0] },
      ]
      const text = `Speaker A: ${fare.text}\n\nSpeaker B: ${doors.text}`
      expect(preview).toMatchObject({
        status: "completed",
        studioFormat: "audio_script",
        scriptLines: lines,
        resultText: text,
      })
      expect(preview.citations.map((c) => c.segmentID)).toEqual(segmentIDs.slice(0, 2))
      expect(yield* inventory()).toEqual([])
      const wire = JSON.parse(app.packets[0])
      expect(wire.messages[0].content).toContain("audio overview script")
      expect(JSON.parse(wire.messages[1].content)).toEqual({
        focus,
        passages: ["Opens at ten.", "Free on Saturdays.", "The café closes at five."],
      })
      expect(app.packets[0]).not.toContain("STAFF_ONLY")
      const retried = yield* app.request(`${base}/studio`, { body: payload })
      expect(Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => retried.json())).id).toBe(
        run.id,
      )
      expect((yield* app.request(`${base}/studio`, { body: { ...payload, format: "briefing" } })).status).toBe(409)
      const first = yield* save()
      expect(first.status).toBe(200)
      const copy = Schema.decodeUnknownSync(Notebook.StudioArtifact)(yield* Effect.promise(() => first.json()))
      expect(copy).toMatchObject({ format: "audio_script", scriptLines: lines, content: text, runID: run.id })
      const again = yield* save()
      expect(Schema.decodeUnknownSync(Notebook.StudioArtifact)(yield* Effect.promise(() => again.json())).id).toBe(
        copy.id,
      )
      const promoted = yield* app.request(`${base}/promote/preview`, {
        body: { sourceKind: "artifact", sourceID: copy.id },
      })
      expect(
        Schema.decodeUnknownSync(Notebook.PromotePreview)(yield* Effect.promise(() => promoted.json())),
      ).toMatchObject({ content: text, provenance: { segmentIDs: segmentIDs.slice(0, 2) } })
    }
    expect((yield* app.request(`${base}/sources/${version.sourceID}`, { body: { content: "New hours" } })).status).toBe(
      200,
    )
    const before = yield* inventory()
    expect(before).toHaveLength(1)
    expect(before[0].citations.map((c) => [c.versionID, c.excerpt])).toEqual([
      [version.id, "Opens at ten."],
      [version.id, "Free on Saturdays."],
    ])
    expect((yield* app.request(`${base}/sources/${version.sourceID}/remove`, { body: {} })).status).toBe(200)
    const after = yield* inventory()
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: before[0].id, content: before[0].content, scriptLines: before[0].scriptLines })
    expect(after[0].citations.map((c) => [c.segmentID, c.deleted, c.excerpt])).toEqual(
      segmentIDs.slice(0, 2).map((id) => [id, true, ""]),
    )
    expect(app.packets).toHaveLength(replies.size)
  }),
)
