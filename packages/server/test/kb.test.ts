import { expect } from "bun:test"
import { cp } from "node:fs/promises"
import { sql } from "drizzle-orm"
import { KBService } from "@omnixa/core/session/kb-service"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { KBNote } from "@omnixa/schema/kb-note"
import { Context, Effect, Layer, Schema } from "effect"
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

it.live(
  "repairs a copied KB after a mirror-only edit and a torn search/backlink index without changing the original",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const options = { prefix: "omnixa-kb-copy-", assetDirectory: ".omnixa", files: [], model }
      const original = yield* AssetHttpFixture.setup(options)
      const note = Effect.fnUntraced(function* (title: string, content: string) {
        const response = yield* original.request("/kb", { body: { title, content, scope: "global" } })
        expect(response.status).toBe(200)
        return Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => response.json()))
      })
      const target = yield* note("旅程", "Target content")
      const external = yield* note("行程表", "Prior content")
      const retained = yield* note("原稿", "Retained text [[旅程]]")
      const snapshot = `${dir.path}/backup.sqlite`
      yield* original.database.db.run(sql`VACUUM INTO ${snapshot}`)
      const copiedDB = `${dir.path}/recovery.sqlite`
      yield* Effect.promise(() => cp(snapshot, copiedDB))
      const copy = yield* AssetHttpFixture.setup({ ...options, databasePath: copiedDB })
      expect(copy.global.config).not.toBe(original.global.config)
      const mirror = `${copy.global.config}/knowledge-base`
      yield* Effect.promise(() => cp(`${original.global.config}/knowledge-base`, mirror, { recursive: true }))
      const edited = "从东门出发 [[旅程]]\n再次参照 [[旅程|日程]]"
      yield* Effect.promise(() => Bun.write(`${mirror}/行程表.md`, edited))
      for (const [suffix, payload] of [
        ["", { content: "stale change" }],
        ["", { title: "stale rename" }],
        ["/remove", {}],
      ] as const) {
        const rejected = yield* copy.request(`/kb/${external.id}${suffix}`, { body: payload })
        expect(rejected.status).toBe(409)
      }
      expect(yield* Effect.promise(() => Bun.file(`${mirror}/行程表.md`).text())).toBe(edited)

      yield* copy.database.db.run(sql`DELETE FROM kb_note_fts WHERE note_id = ${retained.id}`)
      yield* copy.database.db.run(sql`DELETE FROM kb_link WHERE source_note_id = ${retained.id}`)
      const kb = Context.get(copy.local, KBService.Service)
      for (const _pass of [1, 2]) {
        expect(yield* kb.syncFromDirectory(mirror, "global")).toBe(3)
        const search = yield* copy.request(`/kb/search?scope=global&query=${encodeURIComponent("东门")}`)
        expect(
          Schema.decodeUnknownSync(Schema.Array(KBNote.Note))(yield* Effect.promise(() => search.json())).map(
            (n) => n.id,
          ),
        ).toEqual([external.id])
        const response = yield* copy.request(`/kb/${target.id}/backlinks?scope=global`)
        const backlinks = Schema.decodeUnknownSync(Schema.Array(KBNote.Backlink))(
          yield* Effect.promise(() => response.json()),
        )
        expect(backlinks.map((n) => n.id).sort()).toEqual([retained.id, external.id].sort())
        expect(backlinks.find((n) => n.id === external.id)?.occurrences?.map((o) => o.line)).toEqual([1, 2])
        expect(yield* copy.database.db.all(sql`SELECT content FROM kb_note_fts WHERE note_id=${retained.id}`)).toEqual([
          { content: retained.content },
        ])
      }
      expect(yield* copy.database.db.all(sql`PRAGMA foreign_key_check`)).toEqual([])
      expect(yield* Effect.promise(() => Bun.file(`${mirror}/行程表.md`).text())).toBe(edited)
      expect(yield* Effect.promise(() => Bun.file(`${original.global.config}/knowledge-base/行程表.md`).text())).toBe(
        external.content,
      )
      const old = yield* original.request(`/kb/${external.id}?scope=global`)
      expect(Schema.decodeUnknownSync(KBNote.Note)(yield* Effect.promise(() => old.json())).content).toBe(
        external.content,
      )
    }),
)
