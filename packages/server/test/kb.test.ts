import { expect } from "bun:test"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { KBNote } from "@omnixa/schema/kb-note"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)
const model = Model.Ref.make({ id: Model.ID.make("kb-fixture"), providerID: Provider.ID.make("test") })

it.live("AC10 & AC11 serves all 8 /kb endpoints with personal-scope isolation and zero LLM calls", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-kb-http-",
      assetDirectory: ".omnixa",
      files: [],
      model,
    })

    // Unauthenticated requests are rejected.
    expect((yield* fixture.request("/kb", { authenticated: false })).status).toBe(401)

    // Create personal and project notes with overlapping title and FTS terms.
    const proj1Res = yield* fixture.request("/kb", {
      body: { title: "Roadmap", content: "alpha roadmap project one", scope: "project" },
    })
    expect(proj1Res.status).toBe(200)
    const proj1 = Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => proj1Res.json()))

    const proj2Res = yield* fixture.request("/kb", {
      body: { title: "ProjectOnly", content: "alpha roadmap [[MissingProject]]", scope: "project" },
    })
    expect(proj2Res.status).toBe(200)

    const pers1Res = yield* fixture.request("/kb", {
      body: {
        title: "Roadmap",
        content:
          "alpha roadmap personal note linking [[Target]] and [[MissingPersonal]]\n`[[Target]]`\nAgain: [[Target|there]].",
        scope: "global",
        tags: ["personal"],
      },
    })
    expect(pers1Res.status).toBe(200)
    const pers1 = Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => pers1Res.json()))

    const mirror = Bun.file(`${fixture.global.config}/knowledge-base/Roadmap.md`)
    expect(yield* Effect.promise(() => mirror.exists())).toBe(true)
    expect(yield* Effect.promise(() => mirror.text())).toBe(pers1.content)

    const targetRes = yield* fixture.request("/kb", {
      body: { title: "Target", content: "Personal target body", scope: "global" },
    })
    expect(targetRes.status).toBe(200)
    const target = Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => targetRes.json()))

    // Duplicate title in same scope returns 409.
    expect(
      (yield* fixture.request("/kb", { body: { title: "Roadmap", content: "dup", scope: "global" } })).status,
    ).toBe(409)

    // List and search scoped to global are never crowded out or polluted by project notes.
    const listRes = yield* fixture.request("/kb?scope=global")
    expect(listRes.status).toBe(200)
    const listed = Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => listRes.json()))
    expect(listed.map((n) => n.id).sort()).toEqual([pers1.id, target.id].sort())

    const searchRes = yield* fixture.request("/kb/search?query=alpha%20roadmap&scope=global&limit=1")
    expect(searchRes.status).toBe(200)
    const searched = Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => searchRes.json()))
    expect(searched.map((n) => n.id)).toEqual([pers1.id])

    // Cross-scope get with scope=global rejects project note ID with 404.
    expect((yield* fixture.request(`/kb/${proj1.id}?scope=global`)).status).toBe(404)
    expect((yield* fixture.request(`/kb/${pers1.id}?scope=global`)).status).toBe(200)

    // Backlinks and dangling respect scope isolation.
    const backlinksRes = yield* fixture.request(`/kb/${target.id}/backlinks?scope=global`)
    expect(backlinksRes.status).toBe(200)
    const wire = yield* Effect.promise(() => backlinksRes.json())
    const backlinks = Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(wire)
    expect(backlinks.map((n) => n.id)).toEqual([pers1.id])
    expect(wire).toMatchObject([
      {
        id: pers1.id,
        occurrences: [
          { line: 1, excerpt: "alpha roadmap personal note linking [[Target]] and [[MissingPersonal]]" },
          { line: 3, excerpt: "Again: [[Target|there]]." },
        ],
      },
    ])

    const danglingRes = yield* fixture.request("/kb/dangling?scope=global")
    expect(danglingRes.status).toBe(200)
    const dangling = Schema.decodeUnknownSync(Schema.Array(KBNote.DanglingLink))(
      yield* Effect.promise(() => danglingRes.json()),
    )
    expect(dangling.map((d) => d.targetTitle)).toEqual(["MissingPersonal"])

    // Update and remove work over HTTP without invoking any LLM.
    const updRes = yield* fixture.request(`/kb/${pers1.id}`, {
      body: { content: "Updated personal content [[Target]]" },
    })
    expect(updRes.status).toBe(200)
    const updated = Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => updRes.json()))
    expect(updated.content).toBe("Updated personal content [[Target]]")

    expect((yield* fixture.request(`/kb/${pers1.id}/remove`, { body: {} })).status).toBe(200)
    expect((yield* fixture.request(`/kb/${pers1.id}`)).status).toBe(404)
    expect(yield* fixture.llm.requests()).toHaveLength(0)
  }),
)
