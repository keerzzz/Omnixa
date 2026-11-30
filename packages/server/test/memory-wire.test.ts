import { expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Model } from "@omnixa/schema/model"
import { PersonalMemory } from "@omnixa/schema/personal-memory"
import { Provider } from "@omnixa/schema/provider"
import { testEffect } from "../../core/test/lib/effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)
const packet = Schema.decodeUnknownSync(
  Schema.Struct({
    messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.optional(Schema.Unknown) })),
  }),
)

it.live(
  "memory_propose, two reviewers and fresh assistant sessions agree on the version sent over HTTP",
  () =>
    Effect.gen(function* () {
      const proposed = "fixture_preference_v1"
      const reviewed = "fixture_preference_reviewed_v2"
      const changed = "fixture_preference_unreviewed_v3"
      const packets: string[] = []
      const receiver = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            async fetch(req) {
              const wire = await req.text()
              packets.push(wire)
              const last = packet(JSON.parse(wire)).messages.at(-1)
              const propose = last?.role === "user" && JSON.stringify(last.content).includes("WIRE_PROPOSE")
              const delta = propose
                ? {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "memory_proposal",
                        type: "function",
                        function: {
                          name: "memory_propose",
                          arguments: JSON.stringify({
                            content: proposed,
                            source: "explicit",
                            trustLevel: "high",
                            sensitivityLevel: "low",
                          }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "Fixture acknowledged." }
              return new Response(
                [
                  { index: 0, delta, finish_reason: null },
                  { index: 0, delta: {}, finish_reason: propose ? "tool_calls" : "stop" },
                ]
                  .map((choice) => `data: ${JSON.stringify({ id: "wire", model: "local", choices: [choice] })}\n\n`)
                  .join("") + "data: [DONE]\n\n",
                { headers: { "content-type": "text/event-stream" } },
              )
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const model = Model.Ref.make({ id: Model.ID.make("local"), providerID: Provider.ID.make("desk") })
      const app = yield* AssetHttpFixture.setup({
        prefix: "pa-memory-wire-",
        assetDirectory: ".omnixa",
        model,
        loopbackPort: Number(receiver.url.port),
        files: [
          {
            relativePath: "omnixa.jsonc",
            content: JSON.stringify({
              model: "desk/local",
              providers: {
                desk: {
                  package: "@omnixa/ai/providers/openai-compatible",
                  settings: { baseURL: `${receiver.url.origin}/v1` },
                  models: { local: { modelID: "local" } },
                },
              },
            }),
          },
        ],
      })
      const ask = Effect.fnUntraced(function* (marker: string, mode: "assistant" | "coding" = "assistant") {
        const session = yield* app.sessions.create({
          title: "Reviewed memory fixture",
          mode,
          location: locationRefForRoute({ directory: app.directory }),
          model,
          permissions: [{ action: "memory_propose", resource: "*", effect: "allow" }],
        })
        const start = packets.length
        yield* app.sessions.prompt({ sessionID: session.id, text: marker, resume: true })
        yield* app.sessions.wait(session.id)
        const requests = packets.slice(start).filter((w) => w.includes(marker))
        expect(requests.length).toBeGreaterThan(0)
        return { session, requests }
      })
      const first = yield* ask("WIRE_PROPOSE")
      expect(first.requests).toHaveLength(2)
      const pending = Effect.gen(function* () {
        const res = yield* app.request("/memory/pending")
        expect(res.status).toBe(200)
        return Schema.decodeUnknownSync(Schema.Array(PersonalMemory.Info))(yield* Effect.promise(() => res.json()))
      })
      const [windowA] = yield* pending
      const [windowB] = yield* pending
      expect(windowA).toMatchObject({ content: proposed, status: "pending", sourceSessionID: first.session.id })
      expect(windowB.id).toBe(windowA.id)
      const url = `/memory/${windowA.id}`
      const edit = yield* app.request(url, { body: { content: reviewed, expectedRevision: windowB.revision } })
      expect(edit.status).toBe(200)
      const updated = Schema.decodeUnknownSync(PersonalMemory.Info)(yield* Effect.promise(() => edit.json()))
      expect(
        (yield* app.request(`${url}/confirm?expectedRevision=${windowA.revision}`, { method: "POST" })).status,
      ).toBe(409)
      const before = yield* ask("WIRE_BEFORE_REVIEW")
      expect(before.requests).toHaveLength(1)
      expect(before.requests[0]).not.toContain(proposed)
      expect(before.requests[0]).not.toContain(reviewed)
      expect(
        (yield* app.request(`${url}/confirm?expectedRevision=${updated.revision}`, { method: "POST" })).status,
      ).toBe(200)
      const after = yield* ask("WIRE_AFTER_REVIEW")
      expect(after.requests).toHaveLength(1)
      expect(after.requests[0]).toContain(reviewed)
      expect(after.requests[0]).not.toContain(proposed)
      const coding = yield* ask("WIRE_CODING", "coding")
      expect(coding.requests[0]).not.toContain(reviewed)
      const accepted = yield* app.request("/memory")
      const [confirmed] = Schema.decodeUnknownSync(Schema.Array(PersonalMemory.Info))(
        yield* Effect.promise(() => accepted.json()),
      )
      expect(
        (yield* app.request(url, { body: { content: changed, expectedRevision: confirmed.revision } })).status,
      ).toBe(200)
      const amended = yield* ask("WIRE_AMENDED")
      expect(amended.requests[0]).not.toContain(reviewed)
      expect(amended.requests[0]).not.toContain(changed)
    }),
  { timeout: 30_000 },
)
