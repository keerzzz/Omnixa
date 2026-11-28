import { expect } from "bun:test"
import { TestLLM } from "@omnixa/ai/testing"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { KBNote } from "@omnixa/schema/kb-note"
import { Notebook } from "@omnixa/schema/notebook"
import { Effect, Layer, Schema } from "effect"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)
const model = Model.Ref.make({ id: Model.ID.make("notebook-fixture"), providerID: Provider.ID.make("test") })

it.live("AC07 serves authenticated local personal notebooks without cross-notebook leaks or LLM calls", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-notebook-http-",
      assetDirectory: ".omnixa",
      files: [],
      model,
    })
    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          ...Provider.Info.empty(model.providerID),
          activation: "enabled",
          package: "@omnixa/ai/providers/openai/responses",
        }),
        models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
      },
    ]).pipe(Effect.provideContext(fixture.local))

    // Unauthenticated requests are rejected before touching local notebook data.
    expect((yield* fixture.request("/notebook", { authenticated: false })).status).toBe(401)

    // D3: local user can create notebook and save pasted text without any admin approval.
    const nb1Res = yield* fixture.request("/notebook", { body: { title: "Notebook One" } })
    expect(nb1Res.status).toBe(200)
    const nb1 = Schema.decodeUnknownSync(Notebook.Info)(yield* Effect.promise(() => nb1Res.json()))

    const nb2Res = yield* fixture.request("/notebook", { body: { title: "Notebook Two" } })
    expect(nb2Res.status).toBe(200)
    const nb2 = Schema.decodeUnknownSync(Notebook.Info)(yield* Effect.promise(() => nb2Res.json()))

    const s1Res = yield* fixture.request(`/notebook/${nb1.id}/sources`, {
      body: { title: "Shared Title", content: "10:00 alpha\n\nSecond paragraph" },
    })
    expect(s1Res.status).toBe(200)
    const s1 = Schema.decodeUnknownSync(Notebook.SourceDetail)(yield* Effect.promise(() => s1Res.json()))

    const s2Res = yield* fixture.request(`/notebook/${nb2.id}/sources`, {
      body: { title: "Shared Title", content: "Beta private text" },
    })
    expect(s2Res.status).toBe(200)
    const s2 = Schema.decodeUnknownSync(Notebook.SourceDetail)(yield* Effect.promise(() => s2Res.json()))

    // Switching project directory still reads the same user-local notebook (D3).
    const otherDirList = yield* fixture.request(`/notebook/${nb1.id}/sources`, { directory: fixture.other })
    expect(otherDirList.status).toBe(200)
    expect(
      Schema.decodeUnknownSync(Schema.Array(Notebook.Source))(yield* Effect.promise(() => otherDirList.json())).map(
        (item) => item.id,
      ),
    ).toEqual([s1.source.id])

    // Cross-notebook direct ID & search return 404 / empty.
    expect((yield* fixture.request(`/notebook/${nb1.id}/sources/${s2.source.id}`)).status).toBe(404)
    const crossSearch = yield* fixture.request(`/notebook/${nb1.id}/sources/search?query=Beta`)
    expect(
      Schema.decodeUnknownSync(Schema.Array(Notebook.Source))(yield* Effect.promise(() => crossSearch.json())),
    ).toEqual([])

    // Revise preserves old version segments.
    const revRes = yield* fixture.request(`/notebook/${nb1.id}/sources/${s1.source.id}`, {
      body: { content: "11:00 revised" },
    })
    expect(revRes.status).toBe(200)
    const oldVerRes = yield* fixture.request(`/notebook/${nb1.id}/versions/${s1.version.id}`)
    expect(oldVerRes.status).toBe(200)
    expect(
      Schema.decodeUnknownSync(Notebook.SourceVersion)(yield* Effect.promise(() => oldVerRes.json())).segments,
    ).toEqual(s1.version.segments)

    // D4 remove hides source & versions from list, direct get, version get, and search.
    expect((yield* fixture.request(`/notebook/${nb1.id}/sources/${s1.source.id}/remove`, { body: {} })).status).toBe(200)
    expect((yield* fixture.request(`/notebook/${nb1.id}/sources/${s1.source.id}`)).status).toBe(404)
    expect((yield* fixture.request(`/notebook/${nb1.id}/versions/${s1.version.id}`)).status).toBe(404)
    expect(yield* fixture.llm.requests()).toHaveLength(0)

    // AC08: empty selection -> 400 and zero LLM requests; ask & studio with selected segment -> 409 on conflict.
    expect(
      (yield* fixture.request(`/notebook/${nb2.id}/ask`, { body: { intentID: "empty_1", prompt: "What?" } })).status,
    ).toBe(400)
    expect(yield* fixture.llm.requests()).toHaveLength(0)

    yield* fixture.llm.push(TestLLM.text("Grounded answer from Second.", "ask-1"))
    const askRes = yield* fixture.request(`/notebook/${nb2.id}/ask`, {
      body: {
        intentID: "ask_1",
        prompt: "Summarize",
        segmentIDs: [s2.version.segments[0]!.id],
      },
    })
    expect(askRes.status).toBe(200)
    const run = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => askRes.json()))
    expect(run.citations.map((c) => c.segmentID)).toEqual([s2.version.segments[0]!.id])
    yield* fixture.llm.wait(1)
    expect((yield* fixture.request(`/api/experimental/session/${run.sessionID}/wait`, { method: "POST" })).status).toBe(
      204,
    )

    const conflictRes = yield* fixture.request(`/notebook/${nb2.id}/ask`, {
      body: { intentID: "ask_1", prompt: "Changed prompt", segmentIDs: [s2.version.segments[0]!.id] },
    })
    expect(conflictRes.status).toBe(409)

    const requests = yield* fixture.llm.requests()
    const serialized = JSON.stringify(requests)
    expect(serialized).toContain("Beta private text")
    expect(serialized).not.toContain("10:00 alpha")

    yield* fixture.llm.push(TestLLM.text("Audio script from Second.", "studio-1"))
    const studioRes = yield* fixture.request(`/notebook/${nb2.id}/studio`, {
      body: {
        intentID: "studio_1",
        format: "audio_script",
        segmentIDs: [s2.version.segments[0]!.id],
      },
    })
    expect(studioRes.status).toBe(200)
    const studioRun = Schema.decodeUnknownSync(Notebook.ResearchRun)(yield* Effect.promise(() => studioRes.json()))
    expect(studioRun.kind).toBe("studio")
    yield* fixture.llm.wait(2)
    expect(
      (yield* fixture.request(`/api/experimental/session/${studioRun.sessionID}/wait`, { method: "POST" })).status,
    ).toBe(204)

    const savedRes = yield* fixture.request(`/notebook/${nb2.id}/runs/${studioRun.id}/save`, {
      body: { title: "Saved Script" },
    })
    expect(savedRes.status).toBe(200)
    const duplicateSave = yield* fixture.request(`/notebook/${nb2.id}/runs/${studioRun.id}/save`, {
      body: { title: "Saved Script" },
    })
    expect(duplicateSave.status).toBe(409)
    expect((yield* fixture.request(`/notebook/${nb2.id}/runs/${run.id}/save`, { body: { title: "Bad" } })).status).toBe(
      400,
    )
    expect((yield* fixture.request(`/notebook/${nb2.id}/runs/${run.id}`)).status).toBe(200)
    const artifactsRes = yield* fixture.request(`/notebook/${nb2.id}/artifacts`)
    expect(artifactsRes.status).toBe(200)
    const artifacts = Schema.decodeUnknownSync(Schema.Array(Notebook.StudioArtifact))(
      yield* Effect.promise(() => artifactsRes.json()),
    )
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]!.content).toBe("Audio script from Second.")

    // AC13: Saved Studio artifact is NOT searchable in KB before explicit promotion.
    const kbBefore = yield* fixture.request("/kb/search?query=Audio%20script&scope=global")
    expect(kbBefore.status).toBe(200)
    expect(
      Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => kbBefore.json())),
    ).toHaveLength(0)

    // Preview promotion produces zero writes.
    const previewRes = yield* fixture.request(`/notebook/${nb2.id}/promote/preview`, {
      body: {
        sourceKind: "artifact",
        sourceID: artifacts[0]!.id,
        title: "Promoted Script",
        scope: "global",
      },
    })
    expect(previewRes.status).toBe(200)
    const kbAfterPreview = yield* fixture.request("/kb/search?query=Audio%20script&scope=global")
    expect(
      Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => kbAfterPreview.json())),
    ).toHaveLength(0)

    // Confirm promotion creates KB note once (idempotent on same intentID, 409 on conflict).
    const promoteRes = yield* fixture.request(`/notebook/${nb2.id}/promote`, {
      body: {
        intentID: "promote_1",
        sourceKind: "artifact",
        sourceID: artifacts[0]!.id,
        title: "Promoted Script",
        scope: "global",
      },
    })
    expect(promoteRes.status).toBe(200)
    const promoted = Schema.decodeUnknownSync(Notebook.PromoteResult)(yield* Effect.promise(() => promoteRes.json()))
    expect(promoted.created).toBe(true)

    const retryPromote = yield* fixture.request(`/notebook/${nb2.id}/promote`, {
      body: {
        intentID: "promote_1",
        sourceKind: "artifact",
        sourceID: artifacts[0]!.id,
        title: "Promoted Script",
        scope: "global",
      },
    })
    expect(retryPromote.status).toBe(200)
    const retried = Schema.decodeUnknownSync(Notebook.PromoteResult)(yield* Effect.promise(() => retryPromote.json()))
    expect(retried.kbNoteID).toBe(promoted.kbNoteID)
    expect(retried.created).toBe(false)

    expect(
      (
        yield* fixture.request(`/notebook/${nb2.id}/promote`, {
          body: {
            intentID: "promote_1",
            sourceKind: "artifact",
            sourceID: artifacts[0]!.id,
            title: "Different Title",
            scope: "global",
          },
        })
      ).status,
    ).toBe(409)

    const kbAfterPromote = yield* fixture.request("/kb/search?query=Audio%20script&scope=global")
    expect(
      Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => kbAfterPromote.json())),
    ).toHaveLength(1)
  }),
)
