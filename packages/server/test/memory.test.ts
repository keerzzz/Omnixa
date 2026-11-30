import { expect } from "bun:test"
import { TestLLM } from "@omnixa/ai/testing"
import { Omnixa } from "@omnixa/client"
import { Database } from "@omnixa/core/database/database"
import { Bus } from "@omnixa/core/bus"
import { Model } from "@omnixa/core/model"
import { PersonalMemory } from "@omnixa/core/session/personal-memory"
import { PersonalMemoryTable } from "@omnixa/core/session/personal-memory.sql"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
// Core service and public schema share the PersonalMemory name.
import { PersonalMemory as PersonalMemorySchema } from "@omnixa/schema/personal-memory"
import { Context, Effect, Layer, Schema } from "effect"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)

it.live("serves authenticated personal memory lifecycle using the existing generated client", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-personal-memory-http-",
      assetDirectory: ".omnixa",
      files: [],
      model: Model.Ref.make({ id: Model.ID.make("memory-fixture"), providerID: Provider.ID.make("test") }),
    })
    const memories = Context.get(
      yield* Layer.build(
        PersonalMemory.layer.pipe(
          Layer.provide([Layer.succeed(Database.Service, fixture.database), Layer.succeed(Bus.Service, fixture.bus)]),
        ),
      ),
      PersonalMemory.Service,
    )
    const first = yield* memories.propose({
      content: "Prefers concise project updates",
      source: "explicit",
      trustLevel: "high",
      sensitivityLevel: "low",
    })
    const second = yield* memories.propose({
      content: "Potential user preference",
      source: "derived",
      trustLevel: "low",
      sensitivityLevel: "medium",
    })
    const statuses: number[] = []
    const api = Omnixa.make({
      baseUrl: "http://omnixa.local",
      headers: { authorization: `Basic ${btoa("omnixa:secret")}`, "x-omnixa-directory": fixture.directory },
      fetch: Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const response = await fixture.handler(new Request(input, init))
          statuses.push(response.status)
          return response
        },
        { preconnect: fetch.preconnect },
      ),
    })
    const listed = yield* Effect.promise(() => api.memory.list())
    expect(
      Schema.decodeUnknownSync(Schema.Array(PersonalMemorySchema.Info))(listed)
        .map((item) => item.id)
        .sort(),
    ).toEqual([first.id, second.id].sort())
    expect((yield* Effect.promise(() => api.memory.pending())).map((item) => item.id).sort()).toEqual(
      [first.id, second.id].sort(),
    )
    expect((yield* fixture.request(`/memory/${second.id}/remove`, { body: {} })).status).toBe(400)
    expect((yield* memories.listPending()).map((item) => item.id).sort()).toEqual([first.id, second.id].sort())
    expect((yield* Effect.promise(() => api.memory.confirm({ id: first.id }))).status).toBe("confirmed")
    expect(
      yield* Effect.promise(() =>
        api.memory.edit({
          id: first.id,
          content: "Updated personal preference",
          trustLevel: "medium",
          sensitivityLevel: "low",
        }),
      ),
    ).toMatchObject({ id: first.id, content: "Updated personal preference", status: "confirmed", trustLevel: "medium" })
    expect((yield* Effect.promise(() => api.memory.reject({ id: second.id }))).status).toBe("rejected")
    expect((yield* Effect.promise(() => api.memory.remove({ id: first.id }))).status).toBe("deleted")
    expect(yield* Effect.promise(() => api.memory.pending())).toEqual([])
    expect((yield* Effect.promise(() => api.memory.list())).map((item) => item.status).sort()).toEqual([
      "deleted",
      "rejected",
    ])
    expect(statuses).toEqual(Array(8).fill(200))
    expect(yield* memories.listConfirmed()).toEqual([])
    const rows = yield* fixture.database.db.select().from(PersonalMemoryTable).all()
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.id === first.id)?.content).toBe("Updated personal preference")
    for (const operation of ["confirm", "reject", "remove"] as const) {
      const response = yield* fixture.request(`/memory/${first.id}/${operation}`, { body: {} })
      expect(response.status).toBe(400)
    }
    const invalid = yield* fixture.request(`/memory/${second.id}`, { body: { trustLevel: "invalid" } })
    expect(invalid.status).toBe(400)
    expect((yield* fixture.request(`/memory/${second.id}`, { body: { content: "terminal edit" } })).status).toBe(400)
    expect((yield* fixture.request("/memory/not-memory-id/confirm", { body: {} })).status).toBe(400)
    expect((yield* fixture.request("/memory", { authenticated: false })).status).toBe(401)
    expect((yield* fixture.request("/memory", { directory: fixture.other })).status).toBe(200)
    expect(yield* memories.list()).toHaveLength(2)
    expect(yield* fixture.llm.requests()).toHaveLength(0)
  }),
)

it.live("rejects stale expectedRevision with 409 conflict without promoting or mutating", () =>
  Effect.gen(function* () {
    const fixture = yield* AssetHttpFixture.setup({
      prefix: "omnixa-personal-memory-cas-http-",
      assetDirectory: ".omnixa",
      files: [],
      model: Model.Ref.make({ id: Model.ID.make("memory-fixture"), providerID: Provider.ID.make("test") }),
    })
    const memories = Context.get(
      yield* Layer.build(
        PersonalMemory.layer.pipe(
          Layer.provide([Layer.succeed(Database.Service, fixture.database), Layer.succeed(Bus.Service, fixture.bus)]),
        ),
      ),
      PersonalMemory.Service,
    )
    const v1 = yield* memories.propose({
      content: "v1 preference",
      source: "explicit",
      trustLevel: "high",
      sensitivityLevel: "low",
    })
    const v2Response = yield* fixture.request(`/memory/${v1.id}`, {
      body: { content: "v2 sensitive preference", sensitivityLevel: "high", expectedRevision: v1.revision },
    })
    expect(v2Response.status).toBe(200)
    const v2 = Schema.decodeUnknownSync(PersonalMemorySchema.Info)(yield* Effect.promise(() => v2Response.json()))
    expect(v2.revision).toBe(2)
    expect(v2.status).toBe("pending")

    const staleConfirm = yield* fixture.request(`/memory/${v1.id}/confirm?expectedRevision=${v1.revision}`, {
      method: "POST",
    })
    expect(staleConfirm.status).toBe(409)
    expect(yield* memories.listConfirmed()).toEqual([])
    expect((yield* memories.listPending())[0]?.content).toBe("v2 sensitive preference")

    const freshConfirm = yield* fixture.request(`/memory/${v1.id}/confirm?expectedRevision=${v2.revision}`, {
      method: "POST",
    })
    expect(freshConfirm.status).toBe(200)
    const confirmed = Schema.decodeUnknownSync(PersonalMemorySchema.Info)(
      yield* Effect.promise(() => freshConfirm.json()),
    )
    expect(confirmed.status).toBe("confirmed")
    expect(confirmed.revision).toBe(3)
  }),
)

it.live(
  "AC04 injects only confirmed low/medium memories into assistant sessions and never into coding or edited unreviewed entries",
  () =>
    Effect.gen(function* () {
      const model = Model.Ref.make({ id: Model.ID.make("memory-ac04"), providerID: Provider.ID.make("test") })
      const fixture = yield* AssetHttpFixture.setup({
        prefix: "omnixa-personal-memory-ac04-",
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

      const memories = Context.get(
        yield* Layer.build(
          PersonalMemory.layer.pipe(
            Layer.provide([Layer.succeed(Database.Service, fixture.database), Layer.succeed(Bus.Service, fixture.bus)]),
          ),
        ),
        PersonalMemory.Service,
      )

      const low = yield* memories.propose({
        content: "User prefers concise TypeScript",
        source: "explicit",
        trustLevel: "high",
        sensitivityLevel: "low",
      })
      yield* memories.confirm(low.id, { expectedRevision: low.revision })

      const high = yield* memories.propose({
        content: "User secret token 999",
        source: "explicit",
        trustLevel: "high",
        sensitivityLevel: "high",
      })
      yield* memories.confirm(high.id, { expectedRevision: high.revision })

      yield* memories.propose({
        content: "Unreviewed preference",
        source: "derived",
        trustLevel: "medium",
        sensitivityLevel: "low",
      })
      const rejected = yield* memories.propose({
        content: "Rejected preference",
        source: "derived",
        trustLevel: "medium",
        sensitivityLevel: "low",
      })
      yield* memories.reject(rejected.id, { expectedRevision: rejected.revision })

      const createAndPrompt = Effect.fnUntraced(function* (
        mode: "assistant" | "coding",
        agent: string,
        replyText: string,
        waitCount: number,
      ) {
        const createdRes = yield* fixture.request("/api/session", {
          body: {
            title: `AC04 ${mode}`,
            location: { directory: fixture.directory },
            mode,
            agent,
            model,
          },
        })
        expect(createdRes.status).toBe(200)
        const session = Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
          yield* Effect.promise(() => createdRes.json()),
        ).data
        yield* fixture.llm.push(TestLLM.text(replyText, `ac04-${waitCount}`))
        const promptRes = yield* fixture.request(`/api/session/${session.id}/prompt`, { body: { text: "Hi" } })
        expect(promptRes.status).toBe(200)
        expect(
          (yield* fixture.request(`/api/experimental/session/${session.id}/wait`, { method: "POST" })).status,
        ).toBe(204)
        const reqs = yield* fixture.llm.requests()
        if (reqs.length < waitCount) {
          const s = yield* fixture.request(`/api/session/${session.id}/message`)
          throw new Error(
            `Expected ${waitCount} LLM requests, got ${reqs.length}: ${yield* Effect.promise(() => s.text())}`,
          )
        }
      })

      // 1. Assistant session receives confirmed low-sensitivity memory only.
      yield* createAndPrompt("assistant", "meta", "ok1", 1)
      const req1 = JSON.stringify((yield* fixture.llm.requests())[0])
      expect(req1).toContain("User prefers concise TypeScript")
      expect(req1).not.toContain("User secret token 999")
      expect(req1).not.toContain("Unreviewed preference")
      expect(req1).not.toContain("Rejected preference")

      // 2. Editing confirmed content resets approval -> unreviewed edit is NOT sent.
      const edited = yield* memories.edit({
        id: low.id,
        content: "Edited unreviewed TypeScript",
        expectedRevision: 2,
      })
      yield* createAndPrompt("assistant", "meta", "ok2", 2)
      const req2 = JSON.stringify((yield* fixture.llm.requests())[1])
      expect(req2).not.toContain("Edited unreviewed TypeScript")
      expect(req2).not.toContain("User prefers concise TypeScript")

      // 3. Re-confirming allows assistant mode, but coding mode never receives personal memory.
      yield* memories.confirm(low.id, { expectedRevision: edited!.revision })
      yield* createAndPrompt("coding", "build", "ok3", 3)
      const req3 = JSON.stringify((yield* fixture.llm.requests())[2])
      expect(req3).not.toContain("Edited unreviewed TypeScript")
    }),
  { timeout: 20_000 },
)
