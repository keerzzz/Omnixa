import { describe, expect } from "bun:test"
import { Option, Effect, Layer, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { LLMClient } from "@omnixa/ai"
import { RequestExecutor } from "@omnixa/ai/route"
import { Agent } from "@omnixa/schema/agent"
import { Money } from "@omnixa/schema/money"
import { Session } from "@omnixa/schema/session"
import { Credential } from "@omnixa/core/credential"
import { Integration } from "@omnixa/core/integration"
import { Location } from "@omnixa/core/location"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Project } from "@omnixa/core/project"
import { Provider } from "@omnixa/core/provider"
import { AbsolutePath } from "@omnixa/core/schema"
import { SessionModelRequest } from "@omnixa/core/session/model-request"
import { SessionModelTransport } from "@omnixa/core/session/model-transport"
import { Tool } from "@omnixa/core/tool"
import { DateTime } from "effect"
import { ModelSource } from "@omnixa/plugin"
import { define } from "@omnixa/plugin/promise/plugin"
import { fromPromise } from "@omnixa/plugin/promise/adapter"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { testEffect } from "../lib/effect"
import { makePluginTestLayerWith } from "./fixture"

const it = testEffect(makePluginTestLayerWith(LayerNode.group([ModelResolver.node])))

const transport = SessionModelTransport.Service.of({
  bind: () => ({ execute: () => Effect.die(new Error("unused WebSocket execution")) }),
  close: () => Effect.void,
  closeAll: Effect.void,
})

const session = Session.Info.make({
  id: Session.ID.make("ses_native_routing"),
  projectID: Project.ID.global,
  cost: Money.USD.zero,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
  location: Location.Ref.make({ directory: AbsolutePath.make("/project") }),
})

/** Transforms WorkBuddy SSE streams (HTTP 200 error codes 11128/11140 and missing finish_reason) without resending HTTP. */
function adaptWorkBuddyResponse(response: Response): Response {
  const contentType = response.headers.get("content-type") ?? ""
  if (response.status !== 200 || !contentType.includes("text/event-stream") || !response.body) {
    return response
  }
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const reader = response.body.getReader()
  let buffer = ""
  let sawFinish = false

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await reader.read()
      if (next.done) {
        if (!sawFinish) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ id: "wb-synth", object: "chat.completion.chunk", created: 1, model: "wb", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
            ),
          )
        }
        controller.close()
        return
      }
      buffer += decoder.decode(next.value, { stream: true })
      const frames = buffer.split("\n\n")
      buffer = frames.pop() ?? ""
      for (const frame of frames) {
        const dataLine = frame
          .split("\n")
          .find((line) => line.startsWith("data:"))
          ?.slice(5)
          .trim()
        if (!dataLine) continue
        if (dataLine === "[DONE]") {
          if (!sawFinish) {
            sawFinish = true
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ id: "wb-synth", object: "chat.completion.chunk", created: 1, model: "wb", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
              ),
            )
          }
          controller.enqueue(encoder.encode("data: [DONE]\n\n"))
          continue
        }
        const sseFrameSchema = Schema.Struct({
          code: Schema.optional(Schema.Number),
          error: Schema.optional(
            Schema.Struct({
              code: Schema.optional(Schema.Number),
              message: Schema.optional(Schema.String),
            }),
          ),
          choices: Schema.optional(
            Schema.Array(
              Schema.Struct({
                finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
          ),
        })
        const parsed = Option.getOrUndefined(
          Schema.decodeUnknownOption(Schema.fromJsonString(sseFrameSchema))(dataLine),
        )
        const bizCode = parsed?.code ?? parsed?.error?.code
        if (bizCode === 11128 || bizCode === 11140) {
          controller.error(
            new Error(`WorkBuddy upstream business error ${bizCode}: ${parsed?.error?.message ?? "quota or auth"}`),
          )
          await reader.cancel()
          return
        }
        if (parsed?.choices?.some((choice) => choice.finish_reason)) {
          sawFinish = true
        }
        controller.enqueue(encoder.encode(`${frame}\n\n`))
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })

  return new Response(stream, { status: response.status, headers: response.headers })
}

describe("Native multi-connection routing, WorkBuddy hooks, R5 offline, and R6 counting", () => {
  it.live(
    "R5/R6 + WorkBuddy direct loopback: zero offline traffic, per-connection routing, 11128/11140 SSE error, missing finish_reason, and pre-output 401 refresh vs permanent 403",
    () =>
      Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        const models = yield* Model.Service
        const credentials = yield* Credential.Service
        const hooks = yield* PluginHooks.Service
        const tools = yield* Tool.Service
        const resolver = yield* ModelResolver.Service
        const requests = yield* SessionModelRequest.Service.pipe(
          Effect.provide(SessionModelRequest.layer.pipe(Layer.fresh)),
        )

        // Separate counters across the 5 external categories (R5) plus R6 request accounting.
        const externalAttempts = {
          login: 0,
          renewal: 0,
          catalog: 0,
          balance: 0,
          inference: 0,
        }
        const receivedRequests: Array<{ path: string; auth: string | null; rateRecheck: string | null; body: string }> =
          []
        let mode: "normal" | "missing_finish" | "sse_11128" | "sse_11140" | "retryable_401" | "permanent_403" = "normal"
        let retryable401Hits = 0

        const upstream = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          async fetch(req) {
            const url = new URL(req.url)
            const body = await req.text()
            if (url.pathname === "/oauth/login") {
              externalAttempts.login += 1
              return Response.json({ access: "synthetic-login-token" })
            }
            if (url.pathname === "/oauth/refresh") {
              externalAttempts.renewal += 1
              return Response.json({ access: `renewed-token-${externalAttempts.renewal}` })
            }
            if (url.pathname === "/v1/models") {
              externalAttempts.catalog += 1
              return Response.json({ data: [] })
            }
            if (url.pathname === "/v1/balance") {
              externalAttempts.balance += 1
              return Response.json({ remaining: 80 })
            }
            if (url.pathname.endsWith("/chat/completions")) {
              externalAttempts.inference += 1
              receivedRequests.push({
                path: url.pathname,
                auth: req.headers.get("authorization"),
                rateRecheck: req.headers.get("x-workbuddy-rate-recheck"),
                body,
              })
              if (mode === "permanent_403") {
                return Response.json({ error: { message: "account suspended", type: "forbidden" } }, { status: 403 })
              }
              if (mode === "retryable_401") {
                retryable401Hits += 1
                if (retryable401Hits === 1) {
                  return Response.json({ error: { message: "token expired" } }, { status: 401 })
                }
              }
              if (mode === "sse_11128" || mode === "sse_11140") {
                const code = mode === "sse_11128" ? 11128 : 11140
                const payload = `data: ${JSON.stringify({ code, error: { code, message: `biz-${code}` } })}\n\n`
                return new Response(payload, {
                  status: 200,
                  headers: { "content-type": "text/event-stream" },
                })
              }
              if (mode === "missing_finish") {
                const payload = [
                  `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "wb-alpha", choices: [{ index: 0, delta: { content: "hello-no-finish" }, finish_reason: null }] })}`,
                  "",
                  "data: [DONE]",
                  "",
                  "",
                ].join("\n")
                return new Response(payload, {
                  status: 200,
                  headers: { "content-type": "text/event-stream" },
                })
              }
              const payload = [
                `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "wb-alpha", choices: [{ index: 0, delta: { content: `reply-from-${url.pathname}` }, finish_reason: null }] })}`,
                "",
                `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "wb-alpha", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}`,
                "",
                "data: [DONE]",
                "",
                "",
              ].join("\n")
              return new Response(payload, {
                status: 200,
                headers: { "content-type": "text/event-stream" },
              })
            }
            return new Response("not found", { status: 404 })
          },
        })

        yield* Effect.gen(function* () {
          const baseOrigin = `http://127.0.0.1:${upstream.port}`
          const integrationID = Integration.ID.make("pool-wb")
          const providerID = Provider.ID.make("pool-wb")
          const modelAlpha = Model.ID.make("wb-alpha")
          const modelBeta = Model.ID.make("wb-beta")
          let serviceEnabled = false

          const poolPlugin = define({
            id: "model-pool.native",
            async setup(ctx) {
              await ctx.integration.transform((editor) => {
                editor.update("pool-wb", (item) => {
                  item.name = "Synthetic Pool"
                })
                editor.method.update({
                  integrationID: "pool-wb",
                  method: { id: "oauth", type: "oauth", label: "Synthetic OAuth" },
                  authorize: async () => ({
                    url: `${baseOrigin}/oauth/login`,
                    instructions: "synthetic",
                    mode: "auto",
                    callback: Promise.resolve(
                      Credential.OAuth.make({
                        type: "oauth",
                        methodID: Integration.MethodID.make("oauth"),
                        refresh: "ref-init",
                        access: "tok-init",
                        expires: Date.now() + 3_600_000,
                      }),
                    ),
                  }),
                  refresh: async (cred) => {
                    const res = await fetch(`${baseOrigin}/oauth/refresh`, { method: "POST" })
                    const data = Schema.decodeUnknownSync(Schema.Struct({ access: Schema.String }))(await res.json())
                    return Credential.OAuth.make({
                      ...cred,
                      access: data.access,
                      expires: Date.now() + 3_600_000,
                    })
                  },
                })
              })

              await ctx.provider.transform((editor) => {
                if (!serviceEnabled) return
                const conn = editor.connection("pool-wb")
                if (!conn || conn.type !== "credential") return
                const acctA = conn.label === "Acct A"
                const endpoint = acctA ? `${baseOrigin}/acct-a/v1` : `${baseOrigin}/acct-b/v1`
                const base = {
                  ...Provider.Info.empty(providerID),
                  integrationID,
                  package: "@omnixa/ai/providers/openai-compatible",
                  settings: { baseURL: endpoint },
                }
                const list = acctA
                  ? [
                      {
                        ...Model.Info.default(providerID, modelAlpha),
                        package: "@omnixa/ai/providers/openai-compatible",
                        settings: { baseURL: endpoint },
                      },
                    ]
                  : [
                      {
                        ...Model.Info.default(providerID, modelAlpha),
                        package: "@omnixa/ai/providers/openai-compatible",
                        settings: { baseURL: endpoint },
                      },
                      {
                        ...Model.Info.default(providerID, modelBeta),
                        package: "@omnixa/ai/providers/openai-compatible",
                        settings: { baseURL: endpoint },
                      },
                    ]
                editor.add({ info: base, models: list, sourceConnection: conn })
              })

              await ctx.session.hook(
                "model.quota",
                async (evt) => {
                  if (!evt.connection) return
                  const integration = await ctx.integration.get({ integrationID: "pool-wb" })
                  const matched = integration.data.connections.find(
                    (c) =>
                      c.type === "credential" && evt.connection?.type === "credential" && c.id === evt.connection.id,
                  )
                  const isA = matched?.type === "credential" && matched.label === "Acct A"
                  evt.quota = {
                    status: "known",
                    source: "pool-wb",
                    connection: evt.connection,
                    windows: [{ id: "daily", unit: "request", scope: "account", remaining: isA ? 95 : 15, total: 100 }],
                  }
                },
                { providerID },
              )

              await ctx.session.hook(
                "http.request",
                async (evt) => {
                  if (!evt.connection) return
                  const cred = await ctx.integration.connection.resolve(evt.connection)
                  const headers = new Headers(evt.request.headers)
                  headers.set("x-workbuddy-rate-recheck", "free-verified")
                  if (cred?.type === "oauth") {
                    headers.set("authorization", `Bearer ${cred.access}`)
                  }
                  const body = await evt.request.clone().text()
                  evt.request = new Request(evt.request.url, {
                    method: evt.request.method,
                    headers,
                    body,
                  })
                },
                { providerID },
              )

              await ctx.session.hook(
                "http.response",
                (evt) => {
                  // Never re-send HTTP requests here; adapt SSE error payloads and missing finish_reason only.
                  evt.response = adaptWorkBuddyResponse(evt.response)
                },
                { providerID },
              )
            },
          })

          // R5 verification across 4 account states while offline (serviceEnabled = false):
          // State 1: Empty accounts -> activate plugin.
          yield* plugins.activate([{ ...fromPromise(poolPlugin), revision: "r5-1" }])
          expect(yield* models.available()).toEqual([])
          expect(externalAttempts).toEqual({ login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 })

          // State 2 & 3: Selected healthy account A + expired account B -> cold reload & repeat enable still emit 0 external requests.
          const credA = yield* credentials.create({
            integrationID,
            label: "Acct A",
            value: Credential.OAuth.make({
              type: "oauth",
              methodID: Integration.MethodID.make("oauth"),
              refresh: "ref-a",
              access: "tok-a-fresh",
              expires: Date.now() + 3_600_000,
            }),
          })
          const credB = yield* credentials.create({
            integrationID,
            label: "Acct B",
            value: Credential.OAuth.make({
              type: "oauth",
              methodID: Integration.MethodID.make("oauth"),
              refresh: "ref-b",
              access: "tok-b-expired",
              expires: Date.now() - 10_000,
            }),
          })
          yield* plugins.activate([])
          yield* plugins.activate([{ ...fromPromise(poolPlugin), revision: "r5-2" }])
          expect(externalAttempts).toEqual({ login: 0, renewal: 0, catalog: 0, balance: 0, inference: 0 })

          // Positive control proving our external request counter works when user initiates a synthetic login.
          const loginRes = yield* Effect.promise(() => fetch(`${baseOrigin}/oauth/login`))
          expect(loginRes.status).toBe(200)
          expect(externalAttempts.login).toBe(1)

          // Explicitly enable simulated model service -> models appear per connection, STILL 0 renewal/catalog/balance/inference.
          serviceEnabled = true
          yield* plugins.activate([{ ...fromPromise(poolPlugin), revision: "r5-3" }])
          const refA: ModelSource.ConnectionRef = { type: "credential", id: credA.id }
          const refB: ModelSource.ConnectionRef = { type: "credential", id: credB.id }
          expect(yield* models.get(providerID, modelAlpha, refA)).toBeDefined()
          expect(yield* models.get(providerID, modelBeta, refA)).toBeUndefined()
          expect(yield* models.get(providerID, modelBeta, refB)).toBeDefined()
          expect(externalAttempts).toEqual({ login: 1, renewal: 0, catalog: 0, balance: 0, inference: 0 })

          // Quota hook returns distinct per-connection quotas without external balance traffic.
          const qA = yield* hooks.trigger("session", "model.quota", {
            sessionID: session.id,
            model: { providerID, id: modelAlpha },
            connection: refA,
          })
          const qB = yield* hooks.trigger("session", "model.quota", {
            sessionID: session.id,
            model: { providerID, id: modelAlpha },
            connection: refB,
          })
          expect(qA.quota?.windows[0]?.remaining).toBe(95)
          expect(qB.quota?.windows[0]?.remaining).toBe(15)

          // Helper executing one real Physical Attempt via SessionModelRequest + LLMClient.stream over loopback HTTP.
          let llmStreamCalls = 0
          const observations: Array<{ delivery?: string; url?: string }> = []
          const executeOnce = (ref: ModelSource.ConnectionRef, modelID: Model.ID) =>
            Effect.gen(function* () {
              const runnerModel = yield* resolver.resolve({ providerID, id: modelID }, ref)
              expect(runnerModel).toBeDefined()
              const prepared = yield* requests.primary({
                session,
                agent: Agent.ID.make("build"),
                model: runnerModel!,
                tools: yield* tools.snapshot(),
                system: [],
                messages: [{ role: "user", content: [{ type: "text", text: "ping" }] }],
              })
              llmStreamCalls += 1
              const client = yield* LLMClient.Service
              const options = prepared.optionsForAttempt?.((obs) =>
                Effect.sync(() => {
                  if (obs.delivery) observations.push({ delivery: obs.delivery, url: obs.deployment?.endpoint })
                }),
              )
              const chunks = yield* Stream.runCollect(client.stream(prepared.request, options))
              return chunks
            }).pipe(
              Effect.provide(LLMClient.layer),
              Effect.provide(RequestExecutor.layer),
              Effect.provide(FetchHttpClient.layer),
            )

          // 1. Standard direct loopback streaming on Account A (R6: 1 attempt, 1 llm.stream, 1 primary request).
          mode = "normal"
          const startInf = externalAttempts.inference
          const chunksA = yield* executeOnce(refA, modelAlpha)
          const textA = chunksA
            .filter((part) => part.type === "text-delta")
            .map((part) => part.text)
            .join("")
          expect(textA).toBe("reply-from-/acct-a/v1/chat/completions")
          expect(externalAttempts.inference - startInf).toBe(1)
          expect(llmStreamCalls).toBe(1)
          expect(receivedRequests.at(-1)).toMatchObject({
            path: "/acct-a/v1/chat/completions",
            auth: "Bearer tok-a-fresh",
            rateRecheck: "free-verified",
          })

          // 2. Missing finish_reason in WorkBuddy SSE is cleanly synthesized by http.response hook.
          mode = "missing_finish"
          const chunksNoFinish = yield* executeOnce(refA, modelAlpha)
          const textNoFinish = chunksNoFinish
            .filter((part) => part.type === "text-delta")
            .map((part) => part.text)
            .join("")
          expect(textNoFinish).toBe("hello-no-finish")
          expect(chunksNoFinish.some((part) => part.type === "finish")).toBe(true)

          // 3. HTTP 200 SSE business errors 11128 and 11140 fail cleanly WITHOUT http.response resending any HTTP request.
          for (const errMode of ["sse_11128", "sse_11140"] as const) {
            mode = errMode
            const before = externalAttempts.inference
            const beforeObs = observations.length
            const exit = yield* Effect.exit(executeOnce(refA, modelAlpha))
            expect(exit._tag).toBe("Failure")
            expect(externalAttempts.inference - before).toBe(1)
            // Transport observation recorded HTTP 200 accepted before http.response turned the SSE error into a stream failure.
            expect(observations.slice(beforeObs).some((item) => item.delivery === "accepted")).toBe(true)
          }

          // 4. Permanent 403 rejection fails immediately with 1 request, rejected transport observation, and 0 renewals.
          mode = "permanent_403"
          const before403 = externalAttempts.inference
          const beforeRenew403 = externalAttempts.renewal
          const beforeObs403 = observations.length
          const exit403 = yield* Effect.exit(executeOnce(refA, modelAlpha))
          expect(exit403._tag).toBe("Failure")
          expect(externalAttempts.inference - before403).toBe(1)
          expect(externalAttempts.renewal).toBe(beforeRenew403)
          expect(observations.slice(beforeObs403).some((item) => item.delivery === "rejected")).toBe(true)

          // 5. Controlled pre-output 401 refresh + single retry on expired Account B (R6: 2 attempts, 2 llm.stream, 2 primary HTTP).
          mode = "retryable_401"
          retryable401Hits = 0
          const beforeRetryInf = externalAttempts.inference
          const beforeRetryStream = llmStreamCalls
          const firstAttempt = yield* Effect.exit(executeOnce(refB, modelBeta))
          expect(firstAttempt._tag).toBe("Failure")
          // Trigger one controlled renewal on attempt 2 (Core's Integration.connection.resolve already persisted renewed token).
          const secondAttempt = yield* executeOnce(refB, modelBeta)
          const textB = secondAttempt
            .filter((part) => part.type === "text-delta")
            .map((part) => part.text)
            .join("")
          expect(textB).toBe("reply-from-/acct-b/v1/chat/completions")
          expect(externalAttempts.inference - beforeRetryInf).toBe(2)
          expect(llmStreamCalls - beforeRetryStream).toBe(2)
          expect(externalAttempts.renewal).toBe(1)
          expect(receivedRequests.at(-1)).toMatchObject({
            path: "/acct-b/v1/chat/completions",
            auth: "Bearer renewed-token-1",
          })

          // Disabling service withdraws provider models while keeping R5 offline invariant.
          serviceEnabled = false
          yield* plugins.activate([{ ...fromPromise(poolPlugin), revision: "r5-4" }])
          expect(yield* models.available()).toEqual([])
        }).pipe(Effect.ensuring(Effect.promise(() => upstream.stop(true))))
      }).pipe(Effect.provideService(SessionModelTransport.Service, transport)),
  )
})
