import { expect } from "bun:test"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Notebook } from "@omnixa/schema/notebook"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)

it.live("AC07 serves authenticated local personal notebooks without cross-notebook leaks or LLM calls", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-notebook-http-",
      assetDirectory: ".omnixa",
      files: [],
      model: Model.Ref.make({ id: Model.ID.make("notebook-fixture"), providerID: Provider.ID.make("test") }),
    })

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
  }),
)
