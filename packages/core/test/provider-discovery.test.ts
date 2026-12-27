import { describe, expect, test } from "bun:test"
import { Cause, Clock, Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from "effect"
import { SqlError, ConnectionError } from "effect/sql/SqlError"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { AIClient, LLM, ModelID } from "@omnixa/ai"
import { Config } from "@omnixa/core/config"
import { Bus } from "@omnixa/core/bus"
import { ConfigProviderPlugin } from "@omnixa/core/config/plugin/provider"
import { ConfigPolicyPlugin } from "@omnixa/core/config/plugin/policy"
import { Credential } from "@omnixa/core/credential"
import { Integration } from "@omnixa/core/integration"
import { KV } from "@omnixa/core/kv"
import { ManagedPolicy } from "@omnixa/core/managed-policy"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { ModelsDev } from "@omnixa/core/models-dev"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHost } from "@omnixa/core/plugin/host"
import { Provider } from "@omnixa/core/provider"
import { ProviderDiscovery } from "@omnixa/core/provider/discovery"
import { ProviderDiscoveryHTTP } from "@omnixa/core/provider/discovery-http"
import { SessionUsage } from "@omnixa/core/session/usage"
import { isRecord } from "@omnixa/util/record"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Document, Info } from "@omnixa/schema/config"
import { Money } from "@omnixa/schema/money"
import { awaitWithTimeout, testEffect } from "./lib/effect"
import { makePluginTestLayerWith } from "./plugin/fixture"

const http = testEffect(FetchHttpClient.layer)
const it = testEffect(
  ModelResolver.layer.pipe(
    Layer.provideMerge(
      ProviderDiscovery.layer.pipe(
        Layer.provideMerge(makePluginTestLayerWith(ModelsDev.configured({ fetch: false, snapshot: false }))),
      ),
    ),
    Layer.provideMerge(AIClient.layer),
  ),
)
const providerID = Provider.ID.make("directory-fixture")
const modelID = Model.ID.make("managed")
const integrationID = Integration.ID.make(providerID)

const server = (fetch: (request: Request) => Response | Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch })),
    (running) => Effect.promise(() => running.stop(true)),
  )

const definition = (baseURL: string, extra: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(ConfigProvider.Info)({
    package: "@omnixa/ai/providers/openai-compatible",
    settings: { baseURL },
    models: { managed: { modelID: "api-model" } },
    ...extra,
  })

const configure = Effect.fnUntraced(function* (value: ConfigProvider.Info) {
  yield* (yield* Config.Test).setEntries([
    new Document({ type: "document", info: Schema.decodeUnknownSync(Info)({ providers: { [providerID]: value } }) }),
  ])
  yield* (yield* ProviderDiscovery.Service).sync()
})

const setup = Effect.fnUntraced(function* (value: ConfigProvider.Info) {
  yield* configure(value)
  const host = yield* PluginHost.make(yield* Plugin.Service)
  yield* ConfigProviderPlugin.Plugin.effect(host)
  const credential = yield* (yield* Credential.Service).create({
    integrationID,
    value: Credential.Key.make({ type: "key", key: "account-a" }),
  })
  const discovery = yield* ProviderDiscovery.Service
  yield* discovery.start()
  yield* (yield* Model.Service).reload()
  return { discovery, credential }
})

describe("ProviderDiscovery metadata", () => {
  test("merges each observed field in user/live/public/seed order and keeps false", () => {
    const costs = [
      {
        input: Money.USDPerMillionTokens.make(1),
        output: Money.USDPerMillionTokens.make(2),
        cache: { read: Money.USDPerMillionTokens.zero, write: Money.USDPerMillionTokens.zero },
      },
    ]
    const result = ProviderDiscovery.resolveMetadata({
      runtime: Model.Info.default(providerID, modelID),
      user: Schema.decodeUnknownSync(ConfigProvider.Model)({
        name: "Personal",
        capabilities: { tools: false },
        compatibility: { requireReasoning: false },
        limit: { output: 100 },
      }),
      live: {
        name: "Live",
        compatibility: { supportsEffortUpdates: false },
        capabilities: { tools: true, input: ["audio"] },
        limit: { context: 20_000 },
        quote: { status: "unknown" },
      },
      public: {
        name: "Public",
        family: Model.Family.make("public-family"),
        capabilities: { output: ["audio"] },
        quote: { status: "known", prices: costs },
      },
      seed: { limit: { context: 40_000, input: 10_000, output: 2_000 } },
    })
    expect(result.metadata).toMatchObject({
      name: "Personal",
      family: "public-family",
      compatibility: { requireReasoning: false, supportsEffortUpdates: false },
      capabilities: { tools: false, input: ["audio"], output: ["audio"] },
      limit: { context: 20_000, input: 10_000, output: 100 },
      quote: { status: "known", prices: costs },
    })
    expect(result.origins).toEqual({
      name: "user",
      family: "public",
      compatibility: { requireReasoning: "user", supportsEffortUpdates: "live" },
      capabilities: { tools: "user", input: "live", output: "public" },
      limit: { context: "live", input: "seed", output: "user" },
      quote: "public",
    })
    const unknown = ProviderDiscovery.resolveMetadata({ runtime: Model.Info.default(providerID, modelID) })
    expect(unknown.metadata.quote).toEqual({ status: "unknown" })
    expect(unknown.origins.limit.context).toBe("runtime-default")
    const free = ProviderDiscovery.resolveMetadata({
      runtime: Model.Info.default(providerID, modelID),
      user: Schema.decodeUnknownSync(ConfigProvider.Model)({ cost: { input: 0, output: 0 } }),
    })
    expect(free.metadata.quote.status).toBe("free")
    expect(free.origins.quote).toBe("user")
    const timed = { status: "known" as const, prices: costs, validFrom: 100, validUntil: 200, source: "contract" }
    const quota = {
      status: "known" as const,
      source: "copilot",
      observedAt: 100,
      freshUntil: 200,
      windows: [{ id: "premium", unit: "requests", scope: "model" as const, modelIDs: ["one"], usedRatio: 0.2 }],
    }
    const authored = ProviderDiscovery.resolveMetadata({
      runtime: Model.Info.default(providerID, modelID),
      user: Schema.decodeUnknownSync(ConfigProvider.Model)({ quote: timed }),
      live: { quote: { status: "free", prices: [] }, quota },
    })
    expect(authored.metadata.quote).toEqual(timed)
    expect(authored.metadata.quota).toEqual(quota)
    expect(authored.origins.quote).toBe("user")
    expect(SessionUsage.currentQuote(timed, 99)).toEqual({ status: "unknown" })
    expect(SessionUsage.currentQuote(timed, 100)).toEqual(timed)
    expect(SessionUsage.currentQuote(timed, 199)).toEqual(timed)
    expect(SessionUsage.currentQuote(timed, 200)).toEqual({ status: "unknown" })
    expect(
      SessionUsage.quotedCost(SessionUsage.currentQuote(timed, 200), {
        input: 1,
        output: 1,
        reasoning: 0,
        cache: { read: 0, write: 0 },
      }),
    ).toBeUndefined()
    expect(
      ProviderDiscovery.resolveMetadata({
        runtime: Model.Info.default(providerID, modelID),
        user: Schema.decodeUnknownSync(ConfigProvider.Model)({ cost: [] }),
        public: { quote: timed },
      }).metadata.quote,
    ).toEqual({ status: "unknown" })
    expect(
      ProviderDiscovery.resolveMetadata({
        runtime: Model.Info.default(providerID, modelID),
        user: Schema.decodeUnknownSync(ConfigProvider.Model)({ quote: { status: "unknown" } }),
        public: { quote: timed },
      }).metadata.quote,
    ).toEqual({ status: "unknown" })
  })
})

describe("ProviderDiscovery HTTP adapters", () => {
  http.live("reads OpenAI IDs without inventing capabilities, detects partial and invalid listings", () =>
    Effect.gen(function* () {
      let response: unknown = { data: [{ id: "api-model" }, { id: "api-model" }] }
      const requests: { url: string; headers: Headers }[] = []
      const running = yield* server((request) => {
        requests.push({ url: request.url, headers: new Headers(request.headers) })
        return Response.json(response)
      })
      const input = { url: `${running.url}prefix/v1/models`, headers: { authorization: "Bearer fixture-key" } }
      const result = yield* ProviderDiscoveryHTTP.openai(input)
      expect(result).toEqual({
        complete: true,
        models: [{ id: Model.ID.make("api-model"), metadata: {} }],
        latencyMs: expect.any(Number),
      })
      expect(Number.isInteger(result.latencyMs) && result.latencyMs >= 0).toBe(true)
      expect(new URL(requests[0].url).pathname).toBe("/prefix/v1/models")
      expect(requests[0].headers.get("authorization")).toBe("Bearer fixture-key")
      response = { data: [], has_more: true }
      const partial = yield* ProviderDiscoveryHTTP.openai(input)
      expect(partial.complete).toBe(false)
      expect(Number.isInteger(partial.latencyMs) && partial.latencyMs >= 0).toBe(true)
      response = { data: [{ id: 7 }] }
      const invalid = yield* ProviderDiscoveryHTTP.openai(input).pipe(Effect.flip)
      expect(invalid.kind).toBe("invalid")
      expect(invalid.httpStatus).toBeUndefined()
      expect(Number.isInteger(invalid.latencyMs) && (invalid.latencyMs ?? -1) >= 0).toBe(true)
      response = { data: [] }
      const empty = yield* ProviderDiscoveryHTTP.openai(input)
      expect(empty).toEqual({ complete: true, models: [], latencyMs: expect.any(Number) })
      expect(Number.isInteger(empty.latencyMs) && empty.latencyMs >= 0).toBe(true)
      const oversized = yield* ProviderDiscoveryHTTP.openai({ ...input, maxBytes: 1 }).pipe(Effect.flip)
      expect(oversized.kind).toBe("incomplete")
      expect(oversized.httpStatus).toBeUndefined()
      expect(Number.isInteger(oversized.latencyMs) && (oversized.latencyMs ?? -1) >= 0).toBe(true)
    }),
  )

  http.live("follows Anthropic after_id and refuses nonadvancing or excessive pagination", () =>
    Effect.gen(function* () {
      let repeat = false
      const requests: { url: string; headers: Headers }[] = []
      const running = yield* server((request) => {
        requests.push({ url: request.url, headers: new Headers(request.headers) })
        const after = new URL(request.url).searchParams.get("after_id")
        return Response.json(
          after && !repeat
            ? {
                data: [{ id: "second", display_name: "Second", max_input_tokens: 12_000, max_tokens: 2_000 }],
                has_more: false,
                last_id: "second",
              }
            : {
                data: [
                  {
                    id: "first",
                    capabilities: { image_input: { supported: false }, pdf_input: { supported: true } },
                    metadata: { capabilities: { tools: false } },
                  },
                ],
                has_more: true,
                last_id: "first",
              },
        )
      })
      const input = {
        url: `${running.url}gateway/v1/models`,
        headers: { "x-api-key": "fixture-key", "anthropic-version": "2023-06-01" },
      }
      const result = yield* ProviderDiscoveryHTTP.anthropic(input)
      expect(result.complete).toBe(true)
      expect(Number.isInteger(result.latencyMs) && result.latencyMs >= 0).toBe(true)
      expect(result.models.map((model) => model.id)).toEqual([Model.ID.make("first"), Model.ID.make("second")])
      expect(result.models[0].metadata.capabilities).toEqual({ input: ["text", "pdf"], tools: false })
      expect(result.models[1].metadata.limit).toEqual({ context: 12_000, input: 12_000, output: 2_000 })
      expect(new URL(requests[1].url).pathname).toBe("/gateway/v1/models")
      expect(new URL(requests[1].url).searchParams.get("after_id")).toBe("first")
      expect(requests[1].headers.get("x-api-key")).toBe("fixture-key")
      repeat = true
      const stalled = yield* ProviderDiscoveryHTTP.anthropic(input)
      expect(stalled.error?.kind).toBe("incomplete")
      expect(Number.isInteger(stalled.latencyMs) && stalled.latencyMs >= 0).toBe(true)
      const capped = yield* ProviderDiscoveryHTTP.anthropic({ ...input, maxPages: 1 })
      expect(capped.complete).toBe(false)
      expect(Number.isInteger(capped.latencyMs) && capped.latencyMs >= 0).toBe(true)
      const oversized = yield* ProviderDiscoveryHTTP.anthropic({ ...input, maxBytes: 2 }).pipe(Effect.flip)
      expect(oversized.kind).toBe("incomplete")
      expect(oversized.httpStatus).toBeUndefined()
      expect(Number.isInteger(oversized.latencyMs) && (oversized.latencyMs ?? -1) >= 0).toBe(true)
    }),
  )

  http.live("follows Google pageToken, strips models/ prefixes, filters non-generating models, and maps metadata", () =>
    Effect.gen(function* () {
      const requests: { url: string; headers: Headers }[] = []
      const running = yield* server((request) => {
        requests.push({ url: request.url, headers: new Headers(request.headers) })
        const token = new URL(request.url).searchParams.get("pageToken")
        return Response.json(
          token
            ? {
                models: [
                  {
                    name: "models/gemini-2.5-pro",
                    displayName: "Gemini 2.5 Pro",
                    supportedGenerationMethods: ["generateContent", "countTokens"],
                    inputTokenLimit: 1_048_576,
                    outputTokenLimit: 65_536,
                  },
                ],
              }
            : {
                models: [
                  {
                    name: "models/gemini-2.5-flash",
                    displayName: "Gemini 2.5 Flash",
                    supportedGenerationMethods: ["generateContent", "streamGenerateContent"],
                    inputTokenLimit: 1_000_000,
                    outputTokenLimit: 8_192,
                  },
                  {
                    name: "models/text-embedding-004",
                    supportedGenerationMethods: ["embedContent"],
                  },
                ],
                nextPageToken: "page-two",
              },
        )
      })
      const input = {
        url: `${running.url}v1beta/models`,
        headers: { "x-goog-api-key": "google-fixture-key" },
      }
      const result = yield* ProviderDiscoveryHTTP.google(input)
      expect(result.complete).toBe(true)
      expect(Number.isInteger(result.latencyMs) && result.latencyMs >= 0).toBe(true)
      expect(result.models.map((model) => model.id)).toEqual([
        Model.ID.make("gemini-2.5-flash"),
        Model.ID.make("gemini-2.5-pro"),
      ])
      expect(result.models[0].metadata).toEqual({
        name: "Gemini 2.5 Flash",
        limit: { context: 1_000_000, output: 8_192 },
      })
      expect(result.models[1].metadata.limit).toEqual({ context: 1_048_576, output: 65_536 })
      expect(new URL(requests[0].url).pathname).toBe("/v1beta/models")
      expect(new URL(requests[1].url).searchParams.get("pageToken")).toBe("page-two")
      expect(requests.every((item) => item.headers.get("x-goog-api-key") === "google-fixture-key")).toBe(true)
    }),
  )

  http.live("times out a stalled external request at its declared boundary", () =>
    Effect.gen(function* () {
      const release = Promise.withResolvers<Response>()
      const running = yield* server(() => release.promise)
      const error = yield* ProviderDiscoveryHTTP.openai({
        url: `${running.url}models`,
        headers: {},
        timeoutMs: 30,
      }).pipe(Effect.flip)
      release.resolve(Response.json({ data: [] }))
      expect(error.kind).toBe("timeout")
      expect(error.httpStatus).toBeUndefined()
      expect(Number.isInteger(error.latencyMs) && (error.latencyMs ?? -1) >= 0).toBe(true)
    }),
  )

  http.effect("records TestClock latencyMs and httpStatus across complete, paginated, error, and timeout paths", () =>
    Effect.gen(function* () {
      const runWithDelay = <A, E>(delayMs: number, effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(effect)
          yield* TestClock.adjust(`${delayMs} millis`)
          return yield* Fiber.join(fiber)
        })

      const openaiClient = HttpClient.make((request) =>
        Effect.sleep("125 millis").pipe(
          Effect.as(HttpClientResponse.fromWeb(request, Response.json({ data: [{ id: "m1" }] }))),
        ),
      )
      const openaiResult = yield* runWithDelay(
        125,
        ProviderDiscoveryHTTP.openai({ url: "https://relay.example/v1/models", headers: {} }).pipe(
          Effect.provideService(HttpClient.HttpClient, openaiClient),
        ),
      )
      expect(openaiResult.complete).toBe(true)
      expect(openaiResult.latencyMs).toBe(125)

      let anthropicMode: "complete" | "stalled" = "complete"
      const anthropicClient = HttpClient.make((request) => {
        const after = new URL(request.url).searchParams.get("after_id")
        if (!after) {
          return Effect.sleep("40 millis").pipe(
            Effect.as(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ data: [{ id: "first" }], has_more: true, last_id: "first" }),
              ),
            ),
          )
        }
        if (anthropicMode === "stalled") {
          return Effect.sleep("60 millis").pipe(
            Effect.as(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ data: [{ id: "first" }], has_more: true, last_id: "first" }),
              ),
            ),
          )
        }
        return Effect.sleep("85 millis").pipe(
          Effect.as(
            HttpClientResponse.fromWeb(
              request,
              Response.json({ data: [{ id: "second" }], has_more: false, last_id: "second" }),
            ),
          ),
        )
      })
      const anthropicFiber = yield* Effect.forkChild(
        ProviderDiscoveryHTTP.anthropic({ url: "https://relay.example/v1/models", headers: {} }).pipe(
          Effect.provideService(HttpClient.HttpClient, anthropicClient),
        ),
      )
      yield* TestClock.adjust("40 millis")
      yield* TestClock.adjust("85 millis")
      const anthropicResult = yield* Fiber.join(anthropicFiber)
      expect(anthropicResult.complete).toBe(true)
      expect(anthropicResult.latencyMs).toBe(125)

      anthropicMode = "stalled"
      const partialFiber = yield* Effect.forkChild(
        ProviderDiscoveryHTTP.anthropic({ url: "https://relay.example/v1/models", headers: {} }).pipe(
          Effect.provideService(HttpClient.HttpClient, anthropicClient),
        ),
      )
      yield* TestClock.adjust("40 millis")
      yield* TestClock.adjust("60 millis")
      const partialResult = yield* Fiber.join(partialFiber)
      expect(partialResult.complete).toBe(false)
      expect(partialResult.error?.kind).toBe("incomplete")
      expect(partialResult.latencyMs).toBe(100)

      const authClient = HttpClient.make((request) =>
        Effect.sleep("35 millis").pipe(
          Effect.as(HttpClientResponse.fromWeb(request, Response.json({ error: "unauthorized" }, { status: 401 }))),
        ),
      )
      const authError = yield* runWithDelay(
        35,
        ProviderDiscoveryHTTP.openai({ url: "https://relay.example/v1/models", headers: {} }).pipe(
          Effect.provideService(HttpClient.HttpClient, authClient),
          Effect.flip,
        ),
      )
      expect(authError.kind).toBe("auth")
      expect(authError.httpStatus).toBe(401)
      expect(authError.latencyMs).toBe(35)

      const notFoundClient = HttpClient.make((request) =>
        Effect.sleep("50 millis").pipe(
          Effect.as(HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 }))),
        ),
      )
      const notFoundError = yield* runWithDelay(
        50,
        ProviderDiscoveryHTTP.openai({ url: "https://relay.example/v1/models", headers: {} }).pipe(
          Effect.provideService(HttpClient.HttpClient, notFoundClient),
          Effect.flip,
        ),
      )
      expect(notFoundError.kind).toBe("network")
      expect(notFoundError.httpStatus).toBe(404)
      expect(notFoundError.latencyMs).toBe(50)

      const hungClient = HttpClient.make(() => Effect.never)
      const timeoutError = yield* runWithDelay(
        300,
        ProviderDiscoveryHTTP.openai({ url: "https://relay.example/v1/models", headers: {}, timeoutMs: 300 }).pipe(
          Effect.provideService(HttpClient.HttpClient, hungClient),
          Effect.flip,
        ),
      )
      expect(timeoutError.kind).toBe("timeout")
      expect(timeoutError.httpStatus).toBeUndefined()
      expect(timeoutError.latencyMs).toBe(300)
    }),
  )

  http.effect("measures monotonic latencyMs regardless of wall-clock jumps across OpenAI and Anthropic", () =>
    Effect.gen(function* () {
      const baseClock = yield* Clock.Clock
      const jumps = [0, -3_600_000, 3_600_000]
      for (const wallJumpMs of jumps) {
        let wallMs = 1_700_000_000_000
        let monotonicNanos = 10_000_000_000n
        const controlledClock: Clock.Clock = {
          currentTimeMillisUnsafe: () => wallMs,
          currentTimeMillis: Effect.sync(() => wallMs),
          currentTimeNanosUnsafe: () => BigInt(wallMs) * 1_000_000n,
          currentTimeNanos: Effect.sync(() => BigInt(wallMs) * 1_000_000n),
          monotonicTimeNanosUnsafe: () => monotonicNanos,
          monotonicTimeNanos: Effect.sync(() => monotonicNanos),
          sleep: (duration) => baseClock.sleep(duration),
        }
        const advance = () =>
          Effect.sync(() => {
            monotonicNanos += 125_000_000n
            wallMs += 125 + wallJumpMs
          })
        const openaiOK = HttpClient.make((request) =>
          advance().pipe(Effect.as(HttpClientResponse.fromWeb(request, Response.json({ data: [{ id: "m1" }] })))),
        )
        const openaiRes = yield* ProviderDiscoveryHTTP.openai({
          url: "https://relay.example/v1/models",
          headers: {},
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, openaiOK),
          Effect.provideService(Clock.Clock, controlledClock),
        )
        expect(openaiRes.latencyMs).toBe(125)

        const anthropicOK = HttpClient.make((request) =>
          advance().pipe(
            Effect.as(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ data: [{ id: "m1" }], has_more: false, last_id: "m1" }),
              ),
            ),
          ),
        )
        const anthropicRes = yield* ProviderDiscoveryHTTP.anthropic({
          url: "https://relay.example/v1/models",
          headers: {},
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, anthropicOK),
          Effect.provideService(Clock.Clock, controlledClock),
        )
        expect(anthropicRes.latencyMs).toBe(125)

        const openai404 = HttpClient.make((request) =>
          advance().pipe(Effect.as(HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 })))),
        )
        const openaiErr = yield* ProviderDiscoveryHTTP.openai({
          url: "https://relay.example/v1/models",
          headers: {},
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, openai404),
          Effect.provideService(Clock.Clock, controlledClock),
          Effect.flip,
        )
        expect(openaiErr.httpStatus).toBe(404)
        expect(openaiErr.latencyMs).toBe(125)

        const anthropic401 = HttpClient.make((request) =>
          advance().pipe(
            Effect.as(HttpClientResponse.fromWeb(request, Response.json({ error: "unauthorized" }, { status: 401 }))),
          ),
        )
        const anthropicErr = yield* ProviderDiscoveryHTTP.anthropic({
          url: "https://relay.example/v1/models",
          headers: {},
        }).pipe(
          Effect.provideService(HttpClient.HttpClient, anthropic401),
          Effect.provideService(Clock.Clock, controlledClock),
          Effect.flip,
        )
        expect(anthropicErr.httpStatus).toBe(401)
        expect(anthropicErr.latencyMs).toBe(125)
      }
    }),
  )
})

describe("ProviderDiscovery connection ownership", () => {
  it.live("does not restore capabilities cached for a replaced credential instance or generation", () =>
    Effect.gen(function* () {
      let requests = 0
      const running = yield* server(() => {
        requests++
        return Response.json({
          data: [{ id: "api-model", metadata: { limit: { context: 900_000 }, capabilities: { tools: false } } }],
        })
      })
      const ctx = yield* setup(definition(`${running.url}v1`))
      const first = yield* ctx.discovery.refresh({ providerID })
      expect(first.managed[0].metadata.limit?.context).toBe(900_000)
      const credentials = yield* Credential.Service
      yield* credentials.update(ctx.credential.id, {
        value: Credential.Key.make({ type: "key", key: "account-replaced" }),
      })
      const cold = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
      const changed = yield* cold.get({ providerID })
      expect(changed.inventory).toBeUndefined()
      expect(changed.managed[0].origins.limit?.context).toBe("runtime-default")
      expect(changed.status.identity).not.toEqual(first.status.identity)
      yield* credentials.remove(ctx.credential.id)
      yield* credentials.create({
        id: ctx.credential.id,
        integrationID,
        value: Credential.Key.make({ type: "key", key: "account-a" }),
      })
      const recreated = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
      expect((yield* recreated.get({ providerID })).inventory).toBeUndefined()
      expect(requests).toBe(1)
    }),
  )

  it.live(
    "routes concurrent explicit account views through their own catalogs and credentials without switching active",
    () =>
      Effect.gen(function* () {
        const requests: { path: string; authorization: string | null; body?: unknown }[] = []
        const running = yield* server(async (request) => {
          const path = new URL(request.url).pathname
          const alternate = path.startsWith("/alternate/")
          const authorization = request.headers.get("authorization")
          if (path.endsWith("/models")) {
            requests.push({ path, authorization })
            return Response.json({
              data: [
                {
                  id: alternate ? "account-b-model" : "api-model",
                  metadata: {
                    name: alternate ? "Live B" : "Live A",
                    capabilities: { tools: alternate, input: alternate ? ["text", "image"] : ["text"] },
                    limit: { context: alternate ? 500_000 : 128_000 },
                  },
                },
              ],
            })
          }
          requests.push({ path, authorization, body: await request.json() })
          return new Response(
            [
              {
                id: "chatcmpl_fixture",
                choices: [{ delta: { role: "assistant", content: "OK" }, finish_reason: null }],
                usage: null,
              },
              { id: "chatcmpl_fixture", choices: [{ delta: {}, finish_reason: "stop" }], usage: null },
              {
                id: "chatcmpl_fixture",
                choices: [],
                usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
              },
            ]
              .map((value) => `data: ${JSON.stringify(value)}\n\n`)
              .join("") + "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          )
        })
        const ctx = yield* setup(
          definition(`${running.url}prefix/v1`, {
            models: {
              managed: { modelID: "api-model", limit: { output: 100 } },
              alternate: { modelID: "account-b-model", name: "User B", limit: { output: 200 } },
            },
          }),
        )
        const credentials = yield* Credential.Service
        const alternate = yield* credentials.create({
          integrationID,
          activate: false,
          value: Credential.Key.make({
            type: "key",
            key: "account-b",
            configuration: { baseURL: `${running.url}alternate/v1` },
          }),
        })
        const connectionA = { type: "credential" as const, id: ctx.credential.id }
        const connectionB = { type: "credential" as const, id: alternate.id }
        const integrations = yield* Integration.Service
        expect(yield* integrations.connection.active(integrationID)).toMatchObject(connectionA)
        const catalogs = yield* Effect.all(
          {
            a: ctx.discovery.refresh({ providerID, connection: connectionA }),
            b: ctx.discovery.refresh({ providerID, connection: connectionB }),
          },
          { concurrency: "unbounded" },
        )
        expect(catalogs.a.inventory?.models.map((model) => model.id)).toEqual([Model.ID.make("api-model")])
        expect(catalogs.b.inventory?.models.map((model) => model.id)).toEqual([Model.ID.make("account-b-model")])
        const models = yield* Model.Service
        const selected = yield* Effect.all(
          {
            a: models.get(providerID, modelID, connectionA),
            b: models.get(providerID, Model.ID.make("alternate"), connectionB),
            stale: models.get(providerID, Model.ID.make("alternate")),
          },
          { concurrency: "unbounded" },
        )
        expect(selected.a).toMatchObject({
          name: "Live A",
          capabilities: { tools: false, input: ["text"] },
          limit: { context: 128_000, output: 100 },
        })
        expect(selected.b).toMatchObject({
          name: "User B",
          capabilities: { tools: true, input: ["text", "image"] },
          limit: { context: 500_000, output: 200 },
        })
        expect(selected.stale?.limit.context).not.toBe(500_000)
        if (!selected.stale) throw new Error("The configured alternate model must exist in the active fixture")
        const resolver = yield* ModelResolver.Service
        const resolved = yield* Effect.all(
          {
            a: resolver.resolve(Model.Ref.make({ providerID, id: modelID }), connectionA),
            b: resolver.resolveModel(selected.stale, undefined, connectionB),
          },
          { concurrency: "unbounded" },
        )
        if (!resolved.a) throw new Error("The active fixture model must resolve")
        expect(resolved.a).toMatchObject({
          ref: { providerID, id: modelID },
          connection: connectionA,
          capabilities: { tools: false },
          limit: { context: 128_000, output: 100 },
        })
        expect(resolved.b).toMatchObject({
          ref: { providerID, id: "alternate" },
          connection: connectionB,
          capabilities: { input: ["text", "image"] },
          limit: { context: 500_000, output: 200 },
        })
        expect(String(resolved.a.model.id)).toBe("api-model")
        expect(String(resolved.b.model.id)).toBe("account-b-model")
        expect(resolved.a.model.route.endpoint.baseURL).toBe(`${running.url}prefix/v1`)
        expect(resolved.b.model.route.endpoint.baseURL).toBe(`${running.url}alternate/v1`)
        const responses = yield* Effect.all(
          [
            LLM.generate({ model: resolved.a.model, prompt: "Account A" }),
            LLM.generate({ model: resolved.b.model, prompt: "Account B" }),
          ],
          { concurrency: "unbounded" },
        )
        expect(responses).toHaveLength(2)
        expect(
          requests.filter((request) => request.body !== undefined).sort((a, b) => a.path.localeCompare(b.path)),
        ).toEqual([
          {
            path: "/alternate/v1/chat/completions",
            authorization: "Bearer account-b",
            body: expect.objectContaining({ model: "account-b-model" }),
          },
          {
            path: "/prefix/v1/chat/completions",
            authorization: "Bearer account-a",
            body: expect.objectContaining({ model: "api-model" }),
          },
        ])
        expect(
          requests.filter((request) => request.body === undefined).sort((a, b) => a.path.localeCompare(b.path)),
        ).toEqual([
          { path: "/alternate/v1/models", authorization: "Bearer account-b" },
          { path: "/prefix/v1/models", authorization: "Bearer account-a" },
        ])
        expect(yield* integrations.connection.active(integrationID)).toMatchObject(connectionA)
        expect((yield* models.get(providerID, modelID))?.capabilities.tools).toBe(false)
      }),
  )

  it.live("isolates account inventories and preserves last complete success on failure and partial", () =>
    Effect.gen(function* () {
      const requests: { url: string; headers: Headers }[] = []
      let phase: "ready" | "failed" | "partial" | "empty" = "ready"
      const running = yield* server((request) => {
        requests.push({ url: request.url, headers: new Headers(request.headers) })
        if (phase === "failed") return Response.json({ error: "Do not expose fixture-secret" }, { status: 401 })
        if (phase === "partial") return Response.json({ data: [{ id: "partial-model" }], has_more: true })
        if (phase === "empty") return Response.json({ data: [] })
        return Response.json({
          data: [
            {
              id: request.headers.get("authorization") === "Bearer account-a" ? "api-model" : "account-b-model",
              metadata: { capabilities: { tools: false }, limit: { context: 500_000 } },
            },
          ],
        })
      })
      const ctx = yield* setup(definition(`${running.url}prefix/v1`))
      const alternate = yield* (yield* Credential.Service).create({
        integrationID,
        activate: false,
        value: Credential.Key.make({ type: "key", key: "account-b" }),
      })
      expect((yield* ctx.discovery.get({ providerID })).status.phase).toBe("idle")
      expect(requests).toHaveLength(0)
      const first = yield* ctx.discovery.refresh({ providerID })
      expect(first.inventory?.models[0].id).toBe(Model.ID.make("api-model"))
      expect(first.status.cachePersisted).toBe(true)
      const second = yield* ctx.discovery.refresh({ providerID, connection: { type: "credential", id: alternate.id } })
      expect(second.inventory?.models[0].id).toBe(Model.ID.make("account-b-model"))
      expect((yield* ctx.discovery.get({ providerID })).inventory?.models[0].id).toBe(Model.ID.make("api-model"))
      const runtime = yield* (yield* Model.Service).get(providerID, modelID)
      expect(runtime?.capabilities.tools).toBe(false)
      expect(runtime?.origins?.limit?.context).toBe("live")
      phase = "failed"
      const failed = yield* ctx.discovery.refresh({ providerID })
      expect(failed.status.phase).toBe("failed")
      expect(failed.inventory?.digest).toBe(first.inventory?.digest)
      expect(JSON.stringify(failed)).not.toContain("fixture-secret")
      phase = "partial"
      const partial = yield* ctx.discovery.refresh({ providerID })
      expect(partial.inventory?.digest).toBe(first.inventory?.digest)
      expect(partial.managed[0].membership).toBe("present")
      const partialPreview = yield* ctx.discovery.preview({
        providerID,
        definition: {
          type: "new",
          definition: definition(`${running.url}prefix/v1`, {
            models: { managed: { modelID: "api-model" }, partial: { modelID: "partial-model" } },
          }),
        },
        credential: { type: "key", key: "account-a" },
      })
      expect(partialPreview.status.phase).toBe("partial")
      expect(partialPreview.inventory?.complete).toBe(false)
      expect(partialPreview.managed.map((member) => [member.modelID, member.membership])).toEqual([
        [Model.ID.make("api-model"), "unknown"],
        [Model.ID.make("partial-model"), "present"],
      ])
      expect(partialPreview.candidates[0].membership).toBe("present")
      phase = "empty"
      const empty = yield* ctx.discovery.refresh({ providerID })
      expect(empty.inventory?.models).toEqual([])
      expect(empty.managed[0].membership).toBe("absent")
      expect(yield* (yield* Model.Service).get(providerID, modelID)).toBeDefined()
      phase = "ready"
      const googleRequests: { url: string; headers: Headers }[] = []
      const googleRunning = yield* server((request) => {
        googleRequests.push({ url: request.url, headers: new Headers(request.headers) })
        return Response.json({
          models: [
            {
              name: "models/gemini-2.5-flash",
              displayName: "Gemini 2.5 Flash",
              supportedGenerationMethods: ["generateContent"],
              inputTokenLimit: 1_000_000,
              outputTokenLimit: 8_192,
            },
          ],
        })
      })
      const googlePreview = yield* ctx.discovery.preview({
        providerID,
        definition: {
          type: "new",
          definition: definition(`${googleRunning.url}v1beta`, {
            package: "@omnixa/ai/providers/google",
            headers: { "x-goog-api-key": "stale-key" },
          }),
        },
        credential: { type: "key", key: "google-key" },
      })
      expect(googlePreview.status.identity?.protocol).toBe("google")
      expect(googlePreview.status.phase).toBe("ready")
      expect(googlePreview.inventory?.proofID).toBeString()
      expect(googlePreview.candidates.map((candidate) => candidate.id)).toEqual([Model.ID.make("gemini-2.5-flash")])
      expect(googleRequests[0].headers.get("x-goog-api-key")).toBe("google-key")
      expect(googleRequests[0].headers.get("authorization")).toBeNull()
      const googleNoKey = yield* ctx.discovery.preview({
        providerID,
        definition: {
          type: "new",
          definition: definition(`${googleRunning.url}v1beta`, {
            package: "@omnixa/ai/providers/google",
            headers: { "x-goog-api-key": "stale-key" },
          }),
        },
        credential: { type: "none" },
      })
      expect(googleNoKey.status.phase).toBe("ready")
      expect(googleNoKey.inventory?.proofID).toBeUndefined()
      expect(googleRequests[1].headers.get("x-goog-api-key")).toBeNull()
      for (const packageName of [
        "@omnixa/ai/providers/openai-compatible/responses",
        "@omnixa/ai/providers/openai-compatible-responses",
      ]) {
        const preview = yield* ctx.discovery.preview({
          providerID,
          definition: { type: "new", definition: definition(`${running.url}prefix/v1`, { package: packageName }) },
          credential: { type: "key", key: "account-a" },
        })
        expect(preview.status.identity?.protocol).toBe("openai")
        expect(preview.status.phase).toBe("ready")
        yield* configure(definition(`${running.url}prefix/v1`, { package: packageName }))
        expect((yield* ctx.discovery.refresh({ providerID })).status.phase).toBe("ready")
      }
    }),
  )

  it.live("shares a simultaneous listing but rejects a late result from an older auth generation", () =>
    Effect.gen(function* () {
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<Response>()
      const requests: { url: string; headers: Headers }[] = []
      let hold = true
      const running = yield* server((request) => {
        requests.push({ url: request.url, headers: new Headers(request.headers) })
        if (hold && request.headers.get("authorization") === "Bearer account-a") {
          entered.resolve()
          return release.promise
        }
        return Response.json({ data: [{ id: "renewed-model" }] })
      })
      const ctx = yield* setup(definition(`${running.url}v1`))
      const secondEntered = yield* Deferred.make<void>()
      let attempts = 0
      yield* (yield* Bus.Service).subscribe(ProviderDiscovery.Event.Updated).pipe(
        Stream.runForEach(() =>
          Effect.gen(function* () {
            if ((yield* ctx.discovery.get({ providerID })).status.phase !== "fetching") return
            attempts++
            if (attempts >= 2) yield* Deferred.succeed(secondEntered, undefined)
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
      const first = yield* ctx.discovery.refresh({ providerID }).pipe(Effect.forkScoped)
      yield* awaitWithTimeout(
        Effect.promise(() => entered.promise),
        "Initial directory request did not start",
      )
      const second = yield* ctx.discovery.refresh({ providerID }).pipe(Effect.forkScoped)
      yield* awaitWithTimeout(Deferred.await(secondEntered), "Concurrent request did not enter")
      expect(requests).toHaveLength(1)
      hold = false
      yield* (yield* Credential.Service).update(ctx.credential.id, {
        value: Credential.Key.make({ type: "key", key: "renewed-key" }),
      })
      const renewed = yield* ctx.discovery.refresh({ providerID })
      expect(renewed.inventory?.models[0].id).toBe(Model.ID.make("renewed-model"))
      release.resolve(Response.json({ data: [{ id: "old-model" }] }))
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      expect(requests).toHaveLength(2)
      expect((yield* ctx.discovery.get({ providerID })).inventory?.models[0].id).toBe(Model.ID.make("renewed-model"))
      const cold = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
      expect((yield* cold.get({ providerID })).inventory?.models[0].id).toBe(Model.ID.make("renewed-model"))
    }),
  )

  it.live("separates routing header identities and cold cache from historical import seeds", () =>
    Effect.gen(function* () {
      const tenants: string[] = []
      const recorded: { url: string; headers: Headers }[] = []
      const running = yield* server((request) => {
        recorded.push({ url: request.url, headers: new Headers(request.headers) })
        const tenant = request.headers.get("x-tenant") ?? "missing"
        tenants.push(tenant)
        return Response.json({
          data: [
            {
              id: "api-model",
              metadata: { name: tenant, limit: { context: tenant === "tenant-a" ? 700_000 : 900_000 } },
            },
          ],
        })
      })
      const ctx = yield* setup(definition(`${running.url}gateway/v1`, { headers: { "X-Tenant": "tenant-a" } }))
      const first = yield* ctx.discovery.refresh({ providerID })
      const inventory = first.inventory!
      const seed = {
        identity: inventory.identity,
        inventoryDigest: inventory.digest,
        observedAt: inventory.observedAt,
        metadata: inventory.models[0].metadata,
      }
      yield* configure(
        definition(`${running.url}gateway/v1`, {
          headers: { "X-Tenant": "tenant-b" },
          models: { managed: { modelID: "api-model", seed } },
        }),
      )
      const cold = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
      const before = yield* cold.get({ providerID })
      expect(before.inventory).toBeUndefined()
      expect(before.managed[0].origins.limit?.context).toBe("runtime-default")
      const second = yield* cold.refresh({ providerID })
      expect(second.inventory?.identity.configurationDigest).not.toBe(inventory.identity.configurationDigest)
      expect(second.managed[0].origins.limit?.context).toBe("live")
      expect(second.managed[0].metadata.limit?.context).toBe(900_000)
      expect(tenants).toEqual(["tenant-a", "tenant-b"])
      expect(JSON.stringify(second.status.identity)).not.toContain("account-a")
      yield* configure(
        definition(`${running.url}gateway/v1`, {
          package: "@omnixa/ai/providers/openai/chat",
          settings: {
            baseURL: `${running.url}gateway/v1`,
            organization: "org-default",
            project: "project-a",
            queryParams: { region: "west", limit: "10" },
          },
          headers: { "OpenAI-Organization": "org-explicit" },
        }),
      )
      const native = yield* ctx.discovery.refresh({ providerID })
      expect(recorded[2].headers.get("openai-organization")).toBe("org-explicit")
      expect(recorded[2].headers.get("openai-project")).toBe("project-a")
      expect(new URL(recorded[2].url).searchParams.get("region")).toBe("west")
      expect(new URL(native.status.identity!.listURL).searchParams.get("limit")).toBe("10")
      yield* configure(
        definition(`${running.url}gateway/v1`, {
          package: "@omnixa/ai/providers/openai/chat",
          settings: {
            baseURL: `${running.url}gateway/v1`,
            organization: "org-default",
            project: "project-b",
            queryParams: { region: "east", limit: "10" },
          },
          headers: { "OpenAI-Organization": "org-explicit" },
        }),
      )
      const changed = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
      const miss = yield* changed.get({ providerID })
      expect(miss.inventory).toBeUndefined()
      expect(miss.status.identity?.configurationDigest).not.toBe(native.status.identity?.configurationDigest)
      const updated = yield* changed.refresh({ providerID })
      expect(recorded[3].headers.get("openai-project")).toBe("project-b")
      expect(new URL(recorded[3].url).searchParams.get("region")).toBe("east")
      expect(updated.status.phase).toBe("ready")
    }),
  )

  it.live("withdraws live contributions on source off while a matching seed and user choice remain", () =>
    Effect.gen(function* () {
      const running = yield* server(() =>
        Response.json({
          data: [
            {
              id: "api-model",
              metadata: { name: "Live", capabilities: { tools: false }, limit: { context: 600_000 } },
            },
          ],
        }),
      )
      const ctx = yield* setup(definition(`${running.url}v1`))
      const inventory = (yield* ctx.discovery.refresh({ providerID })).inventory!
      const seed = {
        identity: inventory.identity,
        inventoryDigest: inventory.digest,
        observedAt: inventory.observedAt,
        metadata: { name: "Seed", limit: { context: 400_000 }, capabilities: { tools: false } },
      }
      yield* configure(
        definition(`${running.url}v1`, {
          discovery: { enabled: false },
          models: { managed: { modelID: "api-model", seed, name: "Personal" } },
        }),
      )
      yield* (yield* Model.Service).reload()
      const disabled = yield* ctx.discovery.get({ providerID })
      expect(disabled.status.phase).toBe("disabled")
      expect(disabled.inventory?.digest).toBe(inventory.digest)
      expect(disabled.managed[0].metadata.name).toBe("Personal")
      expect(disabled.managed[0].origins.name).toBe("user")
      expect(disabled.managed[0].metadata.limit?.context).toBe(400_000)
      expect(disabled.managed[0].origins.limit?.context).toBe("seed")
      expect((yield* (yield* Model.Service).get(providerID, modelID))?.name).toBe("Personal")
      yield* configure(
        definition(`${running.url}v1`, {
          discovery: { enabled: true },
          models: { managed: { modelID: "api-model", seed } },
        }),
      )
      yield* (yield* Model.Service).reload()
      expect((yield* ctx.discovery.get({ providerID })).managed[0].metadata.limit?.context).toBe(600_000)
      expect((yield* (yield* Model.Service).get(providerID, modelID))?.name).toBe("Live")
      yield* ConfigPolicyPlugin.Plugin.effect(yield* PluginHost.make(yield* Plugin.Service))
      yield* (yield* ManagedPolicy.Service).set({
        statements: [{ action: "provider.use", effect: "deny", resource: providerID }],
      })
      yield* ctx.discovery.sync()
      yield* ctx.discovery.refresh({ providerID })
      expect(yield* (yield* Provider.Service).get(providerID)).toBeUndefined()
      expect(yield* (yield* Model.Service).get(providerID, modelID)).toBeUndefined()
    }),
  )

  it.live("cancels an automatic fetch when auto sync is switched off", () =>
    Effect.gen(function* () {
      const entered = Promise.withResolvers<void>()
      const aborted = yield* Deferred.make<void>()
      const release = Promise.withResolvers<Response>()
      const running = yield* server(() => {
        entered.resolve()
        return release.promise
      })
      yield* setup(definition(`${running.url}v1`))
      const client = yield* HttpClient.HttpClient
      const observed = HttpClient.transform(client, (response) =>
        response.pipe(Effect.onInterrupt(() => Deferred.succeed(aborted, undefined))),
      )
      const automatic = Context.get(
        yield* Layer.build(
          Layer.fresh(ProviderDiscovery.layer).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, observed))),
        ),
        ProviderDiscovery.Service,
      )
      yield* (yield* Config.Test).setEntries([
        new Document({
          type: "document",
          info: Schema.decodeUnknownSync(Info)({
            providers: {
              [providerID]: definition(`${running.url}v1`, {
                discovery: { enabled: true, autoSync: true, intervalMs: 60_000 },
              }),
            },
          }),
        }),
      ])
      yield* automatic.start()
      yield* awaitWithTimeout(
        Effect.promise(() => entered.promise),
        "Automatic fetch did not start",
      )
      yield* (yield* Config.Test).setEntries([
        new Document({
          type: "document",
          info: Schema.decodeUnknownSync(Info)({
            providers: {
              [providerID]: definition(`${running.url}v1`, { discovery: { enabled: true, autoSync: false } }),
            },
          }),
        }),
      ])
      yield* automatic.sync()
      yield* awaitWithTimeout(Deferred.await(aborted), "Automatic request was not cancelled")
      release.resolve(Response.json({ data: [{ id: "late-model" }] }))
      expect((yield* automatic.get({ providerID })).inventory).toBeUndefined()
    }),
  )

  it.live("isolates an inactive connection's automatic fetch and cancellation from the active account", () =>
    Effect.gen(function* () {
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<Response>()
      const cancelled = yield* Deferred.make<void>()
      const requests: { account: string; path: string }[] = []
      const running = yield* server((request) => {
        const account =
          request.headers.get("authorization") === "Bearer account-a"
            ? "A"
            : request.headers.get("authorization") === "Bearer account-b"
              ? "B"
              : "unknown"
        requests.push({ account, path: new URL(request.url).pathname })
        if (account === "B") {
          entered.resolve()
          return release.promise
        }
        return Response.json({ data: [{ id: "api-model", metadata: { limit: { context: 128_000 } } }] })
      })
      const ctx = yield* setup(definition(running.url + "v1"))
      const credentials = yield* Credential.Service
      const inactive = yield* credentials.create({
        integrationID,
        activate: false,
        value: Credential.Key.make({ type: "key", key: "account-b" }),
      })
      const connection = { type: "credential" as const, id: inactive.id }
      const client = yield* HttpClient.HttpClient
      const automatic = Context.get(
        yield* Layer.build(
          Layer.fresh(ProviderDiscovery.layer).pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.transform(client, (response) =>
                  response.pipe(Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined))),
                ),
              ),
            ),
          ),
        ),
        ProviderDiscovery.Service,
      )
      const configureAutomatic = (enabled: boolean) =>
        Effect.gen(function* () {
          const config = yield* Config.Test
          yield* config.setEntries([
            new Document({
              type: "document",
              info: Schema.decodeUnknownSync(Info)({
                providers: {
                  [providerID]: definition(running.url + "v1", {
                    discovery: { autoSync: false },
                    connections: {
                      ["credential:" + inactive.id]: {
                        discovery: {
                          enabled,
                          autoSync: true,
                          intervalMs: 60_000,
                          list: { url: running.url + "b/models" },
                        },
                      },
                    },
                  }),
                },
              }),
            }),
          ])
        })
      yield* configureAutomatic(true)
      yield* automatic.start()
      yield* awaitWithTimeout(
        Effect.promise(() => entered.promise),
        "Inactive automatic fetch did not start",
      )
      expect(requests).toEqual([{ account: "B", path: "/b/models" }])
      const active = yield* automatic.refresh({ providerID, connection: { type: "credential", id: ctx.credential.id } })
      expect(active.inventory?.models[0].metadata.limit?.context).toBe(128_000)
      yield* configureAutomatic(false)
      yield* automatic.sync()
      yield* awaitWithTimeout(Deferred.await(cancelled), "Disabling B did not cancel only its automatic fetch")
      release.resolve(Response.json({ data: [{ id: "late-b" }] }))
      expect((yield* automatic.get({ providerID, connection })).status.phase).toBe("disabled")
      expect((yield* automatic.get({ providerID, connection })).inventory).toBeUndefined()
      expect((yield* automatic.get({ providerID })).inventory?.models[0].id).toBe(Model.ID.make("api-model"))
      expect((yield* automatic.get({ providerID })).status.phase).toBe("ready")
      expect(requests).toEqual([
        { account: "B", path: "/b/models" },
        { account: "A", path: "/v1/models" },
      ])
    }),
  )

  it.live("downgrades only a declared SqlError at the KV write boundary", () =>
    Effect.gen(function* () {
      const running = yield* server(() => Response.json({ data: [{ id: "api-model" }] }))
      yield* setup(definition(`${running.url}v1`))
      const kv = yield* KV.Service
      const sqlite = new SqlError({ reason: new ConnectionError({ cause: new Error("fixture storage failure") }) })
      const unavailable = Context.get(
        yield* Layer.build(
          Layer.fresh(ProviderDiscovery.layer).pipe(
            Layer.provide(Layer.mock(KV.Service)({ ...kv, set: () => Effect.die(sqlite) })),
          ),
        ),
        ProviderDiscovery.Service,
      )
      const read = yield* unavailable.refresh({ providerID })
      expect(read.status.phase).toBe("ready")
      expect(read.status.cachePersisted).toBe(false)
      expect(read.status.error?.kind).toBe("cache")
      expect(read.status.error?.httpStatus).toBeUndefined()
      expect(Number.isInteger(read.status.latencyMs) && (read.status.latencyMs ?? -1) >= 0).toBe(true)
      expect(read.inventory?.models[0].id).toBe(Model.ID.make("api-model"))
      const sentinel = new Error("undeclared cache defect")
      const broken = Context.get(
        yield* Layer.build(
          Layer.fresh(ProviderDiscovery.layer).pipe(
            Layer.provide(Layer.mock(KV.Service)({ ...kv, set: () => Effect.die(sentinel) })),
          ),
        ),
        ProviderDiscovery.Service,
      )
      const unknown = yield* broken.refresh({ providerID }).pipe(Effect.exit)
      expect(
        Exit.isFailure(unknown) &&
          unknown.cause.reasons.some((reason) => Cause.isDieReason(reason) && reason.defect === sentinel),
      ).toBe(true)
      const interrupted = Context.get(
        yield* Layer.build(
          Layer.fresh(ProviderDiscovery.layer).pipe(
            Layer.provide(Layer.mock(KV.Service)({ ...kv, set: () => Effect.interrupt })),
          ),
        ),
        ProviderDiscovery.Service,
      )
      const cancelled = yield* interrupted.refresh({ providerID }).pipe(Effect.exit)
      expect(Exit.isFailure(cancelled) && Cause.hasInterrupts(cancelled.cause)).toBe(true)
    }),
  )

  it.live("suspends all pending adoption layers before using a new endpoint and resumes with its new key", () =>
    Effect.gen(function* () {
      const initial = Promise.withResolvers<void>()
      const resumed = Promise.withResolvers<void>()
      const oldKeys: (string | null)[] = []
      const newKeys: (string | null)[] = []
      const previous = yield* server((request) => {
        oldKeys.push(request.headers.get("authorization"))
        initial.resolve()
        return Response.json({ data: [{ id: "api-model", metadata: { limit: { context: 700_000 } } }] })
      })
      const next = yield* server((request) => {
        newKeys.push(request.headers.get("authorization"))
        resumed.resolve()
        return Response.json({ data: [{ id: "api-model", metadata: { limit: { context: 800_000 } } }] })
      })
      const ctx = yield* setup(definition(`${previous.url}v1`, { discovery: { autoSync: true, intervalMs: 60_000 } }))
      yield* awaitWithTimeout(
        Effect.promise(() => initial.promise),
        "Initial automatic listing did not start",
      )
      const adoption = {
        phase: "applying",
        submissionID: "pending-switch",
        targetDefinitionDigest: "fixture-digest",
        stage: "credential",
        credentialAction: "create",
        credentialID: Credential.ID.create(),
        activate: true,
        addedModelIDs: [],
      } as const
      const pending = definition(`${next.url}v1`, { discovery: { autoSync: true, intervalMs: 60_000 }, adoption })
      const higher = Schema.decodeUnknownSync(ConfigProvider.Info)({
        adoption: { ...adoption, phase: "ready", stage: "complete" },
        name: "Higher ready layer",
      })
      const document = (value: ConfigProvider.Info) =>
        new Document({ type: "document", info: Schema.decodeUnknownSync(Info)({ providers: { [providerID]: value } }) })
      yield* (yield* Config.Test).setEntries([document(pending), document(higher)])
      yield* ctx.discovery.sync()
      expect((yield* ctx.discovery.refresh({ providerID })).status.phase).toBe("disabled")
      expect(newKeys).toEqual([])
      expect(oldKeys).toEqual(["Bearer account-a"])
      yield* (yield* Model.Service).reload()
      expect((yield* (yield* Model.Service).get(providerID, modelID))?.origins?.limit?.context).not.toBe("live")
      yield* (yield* Credential.Service).create({
        id: adoption.credentialID,
        integrationID,
        value: Credential.Key.make({ type: "key", key: "new-endpoint-key" }),
      })
      yield* (yield* Config.Test).setEntries([
        document(
          definition(`${next.url}v1`, {
            discovery: { autoSync: true, intervalMs: 60_000 },
            adoption: { ...adoption, phase: "ready", stage: "complete" },
          }),
        ),
        document(higher),
      ])
      yield* ctx.discovery.sync()
      yield* awaitWithTimeout(
        Effect.promise(() => resumed.promise),
        "Ready adoption did not resume automatic listing",
      )
      expect(newKeys).toEqual(["Bearer new-endpoint-key"])
    }),
  )

  it.live("cancels the complete saved refresh when source off happens during OAuth renewal", () =>
    Effect.gen(function* () {
      const requests: string[] = []
      const running = yield* server((request) => {
        requests.push(request.url)
        return Response.json({ data: [{ id: "api-model" }] })
      })
      const ctx = yield* setup(definition(`${running.url}v1`))
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const cancelled = yield* Deferred.make<void>()
      const methodID = Integration.MethodID.make("source-renewal-fixture")
      const original = Credential.OAuth.make({
        type: "oauth",
        methodID,
        access: "original-oauth",
        refresh: "original-refresh",
        expires: 0,
      })
      yield* (yield* Integration.Service).transform((editor) =>
        editor.method.update({
          integrationID,
          method: { id: methodID, type: "oauth", label: "Local renewal fixture" },
          authorize: () =>
            Effect.succeed({
              mode: "auto" as const,
              url: running.url.href,
              instructions: "Local fixture",
              callback: Effect.succeed(original),
            }),
          refresh: (credential) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
              return Credential.OAuth.make({
                ...credential,
                access: "renewed-oauth",
                expires: (yield* DateTime.nowAsDate).getTime() + 3_600_000,
              })
            }).pipe(Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined))),
        }),
      )
      const account = yield* (yield* Credential.Service).create({ integrationID, value: original })
      yield* ctx.discovery.sync()
      const work = yield* ctx.discovery
        .refresh({ providerID, connection: { type: "credential", id: account.id } })
        .pipe(Effect.forkScoped)
      yield* awaitWithTimeout(Deferred.await(started), "OAuth renewal did not start")
      yield* configure(definition(`${running.url}v1`, { discovery: { enabled: false } }))
      yield* awaitWithTimeout(Deferred.await(cancelled), "Source off did not cancel its OAuth renewal")
      yield* Deferred.succeed(release, undefined)
      const result = yield* Fiber.await(work)
      expect(Exit.isFailure(result) && Cause.hasInterrupts(result.cause)).toBe(true)
      expect(requests).toEqual([])
      expect((yield* (yield* Credential.Service).get(account.id))?.value).toEqual(original)
      expect((yield* ctx.discovery.get({ providerID })).status.phase).toBe("disabled")
    }),
  )

  it.live(
    "propagates latencyMs and httpStatus across refresh/preview outcomes and clears them on fetching, cache read, disabled, and header reset",
    () =>
      Effect.gen(function* () {
        let mode: "ready" | "404" | "401" | "hold" = "ready"
        const entered = Promise.withResolvers<void>()
        const release = Promise.withResolvers<Response>()
        const running = yield* server(() => {
          if (mode === "404") return new Response("Not Found", { status: 404 })
          if (mode === "401") return Response.json({ error: "Unauthorized" }, { status: 401 })
          if (mode === "hold") {
            entered.resolve()
            return release.promise
          }
          return Response.json({ data: [{ id: "api-model" }] })
        })
        const ctx = yield* setup(definition(`${running.url}v1`))
        const initial = yield* ctx.discovery.get({ providerID })
        expect(initial.status.phase).toBe("idle")
        expect(initial.status.latencyMs).toBeUndefined()
        expect(initial.status.error).toBeUndefined()

        const ready = yield* ctx.discovery.refresh({ providerID })
        expect(ready.status.phase).toBe("ready")
        expect(Number.isInteger(ready.status.latencyMs) && (ready.status.latencyMs ?? -1) >= 0).toBe(true)
        expect(ready.status.error).toBeUndefined()

        mode = "404"
        const notFound = yield* ctx.discovery.refresh({ providerID })
        expect(notFound.status.phase).toBe("failed")
        expect(notFound.status.error?.kind).toBe("network")
        expect(notFound.status.error?.httpStatus).toBe(404)
        expect(Number.isInteger(notFound.status.latencyMs) && (notFound.status.latencyMs ?? -1) >= 0).toBe(true)

        const notFoundPreview = yield* ctx.discovery.preview({
          providerID,
          definition: { type: "new", definition: definition(`${running.url}v1`) },
          credential: { type: "key", key: "account-a" },
        })
        expect(notFoundPreview.status.phase).toBe("failed")
        expect(notFoundPreview.status.error?.kind).toBe("network")
        expect(notFoundPreview.status.error?.httpStatus).toBe(404)
        expect(
          Number.isInteger(notFoundPreview.status.latencyMs) && (notFoundPreview.status.latencyMs ?? -1) >= 0,
        ).toBe(true)

        mode = "401"
        const unauthorized = yield* ctx.discovery.refresh({ providerID })
        expect(unauthorized.status.phase).toBe("failed")
        expect(unauthorized.status.error?.kind).toBe("auth")
        expect(unauthorized.status.error?.httpStatus).toBe(401)
        expect(Number.isInteger(unauthorized.status.latencyMs) && (unauthorized.status.latencyMs ?? -1) >= 0).toBe(true)

        mode = "hold"
        const inflight = yield* ctx.discovery.refresh({ providerID }).pipe(Effect.forkScoped)
        yield* awaitWithTimeout(
          Effect.promise(() => entered.promise),
          "Held directory refresh did not start",
        )
        const fetching = yield* ctx.discovery.get({ providerID })
        expect(fetching.status.phase).toBe("fetching")
        expect(fetching.status.latencyMs).toBeUndefined()
        expect(fetching.status.error).toBeUndefined()

        release.resolve(Response.json({ data: [{ id: "api-model" }] }))
        const recovered = yield* Fiber.join(inflight)
        expect(recovered.status.phase).toBe("ready")
        expect(Number.isInteger(recovered.status.latencyMs) && (recovered.status.latencyMs ?? -1) >= 0).toBe(true)
        expect(recovered.status.error).toBeUndefined()

        const cold = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
        const cached = yield* cold.get({ providerID })
        expect(cached.status.phase).toBe("ready")
        expect(cached.status.cachePersisted).toBe(true)
        expect(cached.status.latencyMs).toBeUndefined()
        expect(cached.status.error).toBeUndefined()

        const credentials = yield* Credential.Service
        yield* credentials.update(ctx.credential.id, {
          value: Credential.Key.make({ type: "key", key: "account-rotated" }),
        })
        const reset = yield* ctx.discovery.get({ providerID })
        expect(reset.status.phase).toBe("idle")
        expect(reset.status.latencyMs).toBeUndefined()
        expect(reset.status.error).toBeUndefined()

        mode = "ready"
        const afterReset = yield* ctx.discovery.refresh({ providerID })
        expect(afterReset.status.phase).toBe("ready")
        expect(Number.isInteger(afterReset.status.latencyMs) && (afterReset.status.latencyMs ?? -1) >= 0).toBe(true)

        yield* configure(definition(`${running.url}v1`, { discovery: { enabled: false } }))
        const disabled = yield* ctx.discovery.get({ providerID })
        expect(disabled.status.phase).toBe("disabled")
        expect(disabled.status.latencyMs).toBeUndefined()
        expect(disabled.status.error).toBeUndefined()
      }),
  )
})

describe("P5 Magpie standard protocols", () => {
  const cases = [
    {
      name: "Chat",
      package: "openai-compatible",
      path: "/chat/completions",
      frames: [
        {
          id: "chat_1",
          model: "upstream/final",
          choices: [{ delta: { role: "assistant", content: "OK" }, finish_reason: null }],
        },
        { id: "chat_1", choices: [{ delta: {}, finish_reason: "stop" }] },
        { id: "chat_1", choices: [], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } },
      ],
    },
    {
      name: "Responses",
      package: "openai-compatible-responses",
      path: "/responses",
      frames: [
        { type: "response.created", response: { id: "resp_1", model: "upstream/final" } },
        { type: "response.output_item.added", item: { type: "message", id: "msg_1" } },
        { type: "response.output_text.delta", item_id: "msg_1", delta: "OK" },
        {
          type: "response.output_item.done",
          item: { type: "message", id: "msg_1", content: [{ type: "output_text", text: "OK" }] },
        },
        {
          type: "response.completed",
          response: {
            id: "resp_1",
            status: "completed",
            usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
          },
        },
      ],
    },
    {
      name: "Messages",
      package: "anthropic-compatible",
      path: "/messages",
      frames: [
        { type: "message_start", message: { id: "msg_1", model: "upstream/final", usage: { input_tokens: 3 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } },
        { type: "message_stop" },
      ],
    },
  ]
  cases.forEach((item) =>
    it.live(`preserves Magpie catalog and group IDs through ${item.name}, standard usage and errors`, () =>
      Effect.gen(function* () {
        let fail = false
        const requests: { path: string; model: unknown }[] = []
        const running = yield* server(async (request) => {
          const path = new URL(request.url).pathname
          if (path.endsWith("/models")) return Response.json({ data: [{ id: "openai/test" }, { id: "group/fast" }] })
          const body = await request.json()
          if (!isRecord(body)) throw new TypeError("Expected model request object")
          requests.push({ path, model: body.model })
          if (fail)
            return Response.json(
              { error: { type: "rate_limit_error", code: "rate_limit_exceeded", message: "Fixture rate limit" } },
              { status: 429 },
            )
          return new Response(
            item.frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("") +
              (item.name === "Chat" ? "data: [DONE]\n\n" : ""),
            {
              headers: {
                "content-type": "text/event-stream",
                "x-magpie-provider": "upstream",
                "x-magpie-model": "early-candidate",
              },
            },
          )
        })
        const ctx = yield* setup(
          definition(`${running.url}v1`, {
            package: `@omnixa/ai/providers/${item.package}`,
            discovery: { list: { protocol: "openai", url: `${running.url}v1/models` } },
            models: { managed: { modelID: "group/fast", limit: { output: 100 } } },
          }),
        )
        expect((yield* ctx.discovery.refresh({ providerID })).inventory?.models.map((model) => model.id)).toEqual([
          Model.ID.make("openai/test"),
          Model.ID.make("group/fast"),
        ])
        const resolved = yield* (yield* ModelResolver.Service).resolve(Model.Ref.make({ providerID, id: modelID }))
        if (!resolved) throw new Error("Expected the saved Magpie group model")
        expect(resolved.ref).toEqual(Model.Ref.make({ providerID, id: modelID }))
        expect(resolved.model.id).toBe(ModelID.make("group/fast"))
        const response = yield* LLM.generate({ model: resolved.model, prompt: "Protocol fixture" })
        expect(response.text).toBe("OK")
        expect(response.usage).toMatchObject({ nonCachedInputTokens: 3, visibleOutputTokens: 2 })
        fail = true
        const rejected = yield* LLM.generate({ model: resolved.model, prompt: "Rejected fixture" }).pipe(Effect.exit)
        expect(Option.getOrUndefined(Exit.findErrorOption(rejected))).toMatchObject({ reason: { _tag: "RateLimit" } })
        expect(requests).toEqual([
          { path: `/v1${item.path}`, model: "group/fast" },
          { path: `/v1${item.path}`, model: "group/fast" },
        ])
      }),
    ),
  )
})
