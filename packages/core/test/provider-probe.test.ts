import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { LLMClient } from "@omnixa/ai"
import { RequestExecutor } from "@omnixa/ai/route"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { llmClient } from "@omnixa/core/effect/app-node-platform"
import { Schema } from "effect"
import { Document, Info } from "@omnixa/schema/config"
import { ProviderDiscovery } from "@omnixa/schema/provider-discovery"
import { Config } from "@omnixa/core/config"
import { Credential } from "@omnixa/core/credential"
import { Integration } from "@omnixa/core/integration"
import { ManagedPolicy } from "@omnixa/core/managed-policy"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { Provider } from "@omnixa/core/provider"
import { ProviderProbe } from "@omnixa/core/provider/probe"
import { testEffect } from "./lib/effect"
import { makePluginTestLayerWith } from "./plugin/fixture"

type Recorded = { url: string; headers: Headers; body: string }
const state: {
  requests: Recorded[]
  respond: (request: HttpClientRequest.HttpClientRequest, web: Request) => Promise<Response>
} = {
  requests: [],
  respond: () => Promise.resolve(Response.json({ data: [] })),
}

const fakeHttp = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.gen(function* () {
      const web = yield* HttpClientRequest.toWeb(request).pipe(Effect.orDie)
      const body = yield* Effect.promise(() => web.text())
      state.requests.push({ url: web.url, headers: web.headers, body })
      const response = yield* Effect.tryPromise(() => state.respond(request, web)).pipe(Effect.orDie)
      return HttpClientResponse.fromWeb(request, response)
    }),
  ),
)

const llmClientNode = makeGlobalNode({
  service: LLMClient.Service,
  layer: LLMClient.layer.pipe(Layer.provide(RequestExecutor.layer.pipe(Layer.provide(fakeHttp)))),
  deps: [],
})

const it = testEffect(
  makePluginTestLayerWith(LayerNode.group([ModelResolver.node, llmClient]), undefined, [
    llmClient.replace(llmClientNode),
  ]),
)

const providerID = Provider.ID.make("probe-provider")
const modelID = Model.ID.make("chat")

const chatSSE = () =>
  new Response(
    [
      {
        id: "probe-chat",
        object: "chat.completion.chunk",
        model: "api-model",
        choices: [{ index: 0, delta: { role: "assistant", content: "Hi" }, finish_reason: "stop" }],
      },
    ]
      .map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n")
      .join("") + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  )

const geminiSSE = () =>
  new Response(
    "data: " +
      JSON.stringify({
        candidates: [{ content: { role: "model", parts: [{ text: "Hi" }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 1, totalTokenCount: 2 },
      }) +
      "\n\n",
    { headers: { "content-type": "text/event-stream" } },
  )

const newDefinition = (
  overrides: {
    readonly package?: string
    readonly baseURL?: string
    readonly settings?: Record<string, unknown>
    readonly headers?: Record<string, string>
    readonly models?: Record<string, Record<string, unknown>>
    readonly disabled?: boolean
    readonly adoption?: Record<string, unknown>
  } = {},
): ProviderDiscovery.ProbeInput["definition"] =>
  Schema.decodeUnknownSync(ProviderDiscovery.ProbeInput.fields.definition)({
    type: "new",
    definition: {
      package: overrides.package ?? "@omnixa/ai/providers/openai-compatible",
      settings: { ...overrides.settings, baseURL: overrides.baseURL ?? "https://relay.example/v1" },
      ...(overrides.headers === undefined ? {} : { headers: overrides.headers }),
      ...(overrides.disabled === undefined ? {} : { disabled: overrides.disabled }),
      ...(overrides.adoption === undefined ? {} : { adoption: overrides.adoption }),
      models: {
        [modelID]: { modelID: "api-model", ...overrides.models?.[modelID] },
      },
    },
  })

const probe = (input: Partial<ProviderDiscovery.ProbeInput> = {}) =>
  ProviderProbe.probe({
    providerID,
    definition: newDefinition(),
    credential: { type: "key", key: "probe-key" },
    modelID,
    ...input,
  })

describe("ProviderProbe", () => {
  it.live("serializes automatic, high and disabled settings through each protocol adapter", () =>
    Effect.gen(function* () {
      const before = { respond: state.respond, requests: state.requests.length }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          state.respond = before.respond
          state.requests.splice(before.requests)
        }),
      )
      // Reject after serialization. Only the outgoing wire body proves the requested mapping.
      state.respond = () => Promise.resolve(Response.json({ error: { message: "fixture" } }, { status: 400 }))
      const responses = { reasoningSummary: "auto", include: ["reasoning.encrypted_content"] }
      const adaptive = { type: "adaptive", display: "summarized" }
      const disabled = { type: "disabled" }
      const high = { includeThoughts: true, thinkingLevel: "high" }
      const off = { includeThoughts: false, thinkingBudget: 0 }
      for (const adapter of [
        {
          name: "openai-compatible",
          field: "reasoning_effort",
          high: { reasoningEffort: "deep-v2" },
          none: { reasoningEffort: "none" },
          enabled: { reasoning_effort: "deep-v2" },
          disabled: { reasoning_effort: "none" },
        },
        {
          name: "openai-compatible/responses",
          field: "reasoning.effort",
          high: { ...responses, reasoningEffort: "high" },
          none: { ...responses, reasoningEffort: "none" },
          enabled: { reasoning: { effort: "high", summary: "auto" }, include: responses.include },
          disabled: { reasoning: { effort: "none" } },
        },
        {
          name: "anthropic-compatible",
          field: "thinking",
          high: { thinking: adaptive, effort: "high" },
          none: { thinking: disabled },
          enabled: { thinking: adaptive, output_config: { effort: "high" } },
          disabled: { thinking: disabled },
        },
        {
          name: "google",
          field: "generationConfig.thinkingConfig.thinkingLevel",
          high: { thinkingConfig: high },
          none: { thinkingConfig: off },
          enabled: { generationConfig: { thinkingConfig: high } },
          disabled: { generationConfig: { thinkingConfig: off } },
        },
      ]) {
        const definition = newDefinition({
          package: "@omnixa/ai/providers/" + adapter.name,
          models: {
            [modelID]: {
              variants: [
                { id: "high", settings: adapter.high },
                { id: "none", settings: adapter.none },
              ],
            },
          },
        })
        const start = state.requests.length
        for (const level of [undefined, "high", "none"]) {
          const result = yield* probe({ definition, variant: level ? Model.VariantID.make(level) : undefined })
          expect(result.httpStatus).toBe(400)
        }
        const invalid = yield* probe({ definition, variant: Model.VariantID.make("missing") }).pipe(Effect.flip)
        expect(invalid._tag).toBe("ProviderProbe.Invalid")
        const bodies = state.requests
          .slice(start)
          .map((request) => Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(request.body))
        expect(bodies).toHaveLength(3)
        expect(bodies[0]).not.toHaveProperty(adapter.field)
        expect(bodies[1]).toMatchObject(adapter.enabled)
        expect(bodies[2]).toMatchObject(adapter.disabled)
        if (adapter.name !== "openai-compatible") {
          for (const body of bodies) expect(body).not.toHaveProperty("reasoning_effort")
        }
      }
    }),
  )

  it.live("keeps inactive credentials out of active probes while explicit account probes still work", () =>
    Effect.gen(function* () {
      const before = { respond: state.respond, requests: state.requests.length }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          state.respond = before.respond
          state.requests.splice(before.requests)
        }),
      )
      const integrations = yield* Integration.Service
      const credentials = yield* Credential.Service
      const integrationID = Integration.ID.make(providerID)
      yield* integrations.transform((editor) => editor.method.update({ integrationID, method: { type: "key" } }))
      const inactive = yield* credentials.create({
        integrationID,
        activate: false,
        value: Credential.Key.make({ type: "key", key: "probe-inactive-fixture" }),
      })
      state.respond = () => Promise.resolve(chatSSE())
      expect((yield* probe({ credential: { type: "active" } })).ok).toBe(true)
      expect(state.requests.at(-1)!.headers.get("authorization")).toBeNull()
      const active = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "probe-active-fixture" }),
      })
      expect((yield* probe({ credential: { type: "active" } })).ok).toBe(true)
      expect(state.requests.at(-1)!.headers.get("authorization")).toBe("Bearer probe-active-fixture")
      expect(
        (yield* probe({ credential: { type: "connection", connection: { type: "credential", id: inactive.id } } })).ok,
      ).toBe(true)
      expect(state.requests.at(-1)!.headers.get("authorization")).toBe("Bearer probe-inactive-fixture")
      expect(state.requests).toHaveLength(before.requests + 3)
      yield* credentials.remove(active.id)
      yield* credentials.remove(inactive.id)
    }),
  )

  it.live("rejects aisdk, file and third-party packages at provider and model level without requests", () =>
    Effect.gen(function* () {
      for (const raw of [
        "aisdk:@omnixa/ai/providers/google",
        "aisdk:custom-sdk",
        "file:///tmp/evil.js",
        "@omnixa/ai/internal/x",
        "@evil/pkg",
      ]) {
        const providerLevel = yield* probe({ definition: newDefinition({ package: raw }) }).pipe(Effect.flip)
        expect(providerLevel._tag).toBe("ProviderProbe.Invalid")
        const modelLevel = yield* probe({
          definition: newDefinition({ models: { [modelID]: { package: raw } } }),
        }).pipe(Effect.flip)
        expect(modelLevel._tag).toBe("ProviderProbe.Invalid")
      }
      expect(state.requests).toHaveLength(0)
    }),
  )

  it.live("rejects draft base URLs with environment interpolation or non-HTTP schemes", () =>
    Effect.gen(function* () {
      for (const baseURL of [
        "https://relay.example/\${OPENAI_API_KEY}/v1",
        "file:///tmp/v1",
        "ftp://relay.example/v1",
      ]) {
        const failure = yield* probe({ definition: newDefinition({ baseURL }) }).pipe(Effect.flip)
        expect(failure._tag).toBe("ProviderProbe.Invalid")
      }
      const modelLevel = yield* probe({
        definition: newDefinition({
          models: { [modelID]: { settings: { baseURL: "https://relay.example/\${GOOGLE_API_KEY}/v1" } } },
        }),
      }).pipe(Effect.flip)
      expect(modelLevel._tag).toBe("ProviderProbe.Invalid")
      for (const variantBaseURL of [
        "https://relay.example/\${OPENAI_API_KEY}/v1",
        "file:///tmp/v1",
        "ftp://relay.example/v1",
      ]) {
        const variantLevel = yield* probe({
          definition: newDefinition({
            models: {
              [modelID]: { variants: [{ id: "v", settings: { baseURL: variantBaseURL } }] },
            },
          }),
          variant: Model.VariantID.make("v"),
        }).pipe(Effect.flip)
        expect(variantLevel._tag).toBe("ProviderProbe.Invalid")
      }
      expect(state.requests).toHaveLength(0)
    }),
  )

  it.live("denies providers by authored and organization policy", () =>
    Effect.gen(function* () {
      yield* (yield* Config.Test).setEntries([
        new Document({
          type: "document",
          info: Schema.decodeUnknownSync(Info)({
            experimental: {
              policies: [{ effect: "deny", action: "provider.use", resource: "probe-provider" }],
            },
          }),
        }),
      ])
      const authored = yield* probe().pipe(Effect.flip)
      expect(authored._tag).toBe("ProviderProbe.PolicyDenied")
      yield* (yield* Config.Test).setEntries([])
      const managed = yield* ManagedPolicy.Service
      yield* managed.set({
        statements: [{ effect: "deny", action: "provider.use", resource: "probe-*" }],
      })
      const organization = yield* probe().pipe(Effect.flip)
      expect(organization._tag).toBe("ProviderProbe.PolicyDenied")
      yield* managed.set({ statements: [] })
      expect(state.requests).toHaveLength(0)
    }),
  )

  it.live("rejects pending adoption and disabled providers or models", () =>
    Effect.gen(function* () {
      yield* (yield* Config.Test).setEntries([
        new Document({
          type: "document",
          info: Schema.decodeUnknownSync(Info)({
            providers: {
              [providerID]: {
                package: "@omnixa/ai/providers/openai-compatible",
                adoption: {
                  phase: "applying",
                  submissionID: "sub",
                  targetDefinitionDigest: "d",
                  stage: "credential",
                  credentialAction: "create",
                  activate: true,
                  addedModelIDs: [],
                },
              },
            },
          }),
        }),
      ])
      const adoption = yield* probe().pipe(Effect.flip)
      expect(adoption._tag).toBe("ProviderProbe.Conflict")
      yield* (yield* Config.Test).setEntries([])
      const disabledProvider = yield* probe({ definition: newDefinition({ disabled: true }) }).pipe(Effect.flip)
      expect(disabledProvider._tag).toBe("ProviderProbe.Conflict")
      const disabledModel = yield* probe({
        definition: newDefinition({ models: { [modelID]: { disabled: true } } }),
      }).pipe(Effect.flip)
      expect(disabledModel._tag).toBe("ProviderProbe.Conflict")
      expect(state.requests).toHaveLength(0)
    }),
  )

  it.live("rejects connections belonging to another provider and external credentials", () =>
    Effect.gen(function* () {
      const foreign = yield* probe({
        credential: { type: "connection", connection: { type: "credential", id: Credential.ID.make("cred_foreign") } },
      }).pipe(Effect.flip)
      expect(foreign._tag).toBe("ProviderProbe.Invalid")

      const integration = yield* Integration.Service
      const credentials = yield* Credential.Service
      yield* integration.transform((editor) => {
        editor.method.update({
          integrationID: Integration.ID.make(providerID),
          method: { id: Integration.MethodID.make("external-method"), type: "external", label: "External" },
        })
      })
      const external = yield* credentials.create({
        integrationID: Integration.ID.make(providerID),
        value: Credential.External.make({
          type: "external",
          methodID: Integration.MethodID.make("external-method"),
        }),
      })
      const rejected = yield* probe({
        credential: { type: "connection", connection: { type: "credential", id: external.id } },
      }).pipe(Effect.flip)
      expect(rejected._tag).toBe("ProviderProbe.Invalid")
      expect(state.requests).toHaveLength(0)
      yield* credentials.remove(external.id)
    }),
  )

  it.live("reads expiring OAuth credentials without refreshing or writing back", () =>
    Effect.gen(function* () {
      const integration = yield* Integration.Service
      const credentials = yield* Credential.Service
      const methodID = Integration.MethodID.make("probe-oauth")
      let refreshes = 0
      yield* integration.transform((editor) => {
        editor.method.update({
          integrationID: Integration.ID.make(providerID),
          method: { id: methodID, type: "oauth", label: "OAuth" },
          authorize: () =>
            Effect.succeed({
              mode: "auto" as const,
              url: "https://relay.example/auth",
              instructions: "Authorize",
              callback: Effect.succeed(
                Credential.OAuth.make({
                  type: "oauth",
                  methodID,
                  refresh: "refresh-token",
                  access: "expiring-access",
                  expires: 0,
                }),
              ),
            }),
          refresh: (credential) =>
            Effect.sync(() => {
              refreshes++
              return credential
            }),
        })
      })
      const account = yield* credentials.create({
        integrationID: Integration.ID.make(providerID),
        value: Credential.OAuth.make({
          type: "oauth",
          methodID,
          refresh: "refresh-token",
          access: "expiring-access",
          expires: 0,
        }),
      })
      state.respond = () => Promise.resolve(chatSSE())
      const result = yield* probe({
        credential: { type: "connection", connection: { type: "credential", id: account.id } },
      })
      expect(result.ok).toBe(true)
      expect(refreshes).toBe(0)
      expect(state.requests).toHaveLength(1)
      expect(state.requests[0].headers.get("authorization")).toBe("Bearer expiring-access")
      const stored = yield* credentials.get(account.id)
      expect(stored?.value).toEqual(account.value)
      yield* credentials.remove(account.id)
    }),
  )

  it.live("never sends ambient environment credentials when credential is none", () =>
    Effect.gen(function* () {
      const previousGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY
      const previousOpenAI = process.env.OPENAI_API_KEY
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = "ambient-google-key"
      process.env.OPENAI_API_KEY = "ambient-openai-key"
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (previousGoogle === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY
          else process.env.GOOGLE_GENERATIVE_AI_API_KEY = previousGoogle
          if (previousOpenAI === undefined) delete process.env.OPENAI_API_KEY
          else process.env.OPENAI_API_KEY = previousOpenAI
        }),
      )
      state.respond = () => Promise.resolve(geminiSSE())
      const google = yield* probe({
        credential: { type: "none" },
        definition: newDefinition({
          package: "@omnixa/ai/providers/google",
          baseURL: "https://generativelanguage.googleapis.com/v1beta",
          headers: { "x-goog-api-key": "draft-key", authorization: "Bearer draft" },
          models: { [modelID]: { settings: { apiKey: "draft-key" } } },
        }),
      })
      expect(google.ok).toBe(true)
      const googleRequest = state.requests.at(-1)!
      expect(googleRequest.headers.get("x-goog-api-key")).toBeNull()
      expect(googleRequest.headers.get("authorization")).toBeNull()
      expect(googleRequest.url).not.toContain("ambient-google-key")

      state.respond = () => Promise.resolve(chatSSE())
      const chat = yield* probe({
        credential: { type: "none" },
        definition: newDefinition({ headers: { Authorization: "Bearer draft" } }),
      })
      expect(chat.ok).toBe(true)
      const chatRequest = state.requests.at(-1)!
      expect(chatRequest.headers.get("authorization")).toBeNull()
      expect(chatRequest.headers.get("x-api-key")).toBeNull()
      expect(chatRequest.url).not.toContain("ambient-openai-key")

      state.respond = () => Promise.resolve(geminiSSE())
      const activeGoogle = yield* probe({
        credential: { type: "active" },
        definition: newDefinition({
          package: "@omnixa/ai/providers/google",
          baseURL: "https://generativelanguage.googleapis.com/v1beta",
        }),
      })
      expect(activeGoogle.ok).toBe(true)
      const activeGoogleRequest = state.requests.at(-1)!
      expect(activeGoogleRequest.headers.get("x-goog-api-key")).toBeNull()
      expect(activeGoogleRequest.headers.get("authorization")).toBeNull()
      expect(activeGoogleRequest.url).not.toContain("ambient-google-key")

      state.respond = () => Promise.resolve(chatSSE())
      const activeChat = yield* probe({
        credential: { type: "active" },
        definition: newDefinition(),
      })
      expect(activeChat.ok).toBe(true)
      const activeChatRequest = state.requests.at(-1)!
      expect(activeChatRequest.headers.get("authorization")).toBeNull()
      expect(activeChatRequest.headers.get("x-api-key")).toBeNull()
      expect(activeChatRequest.url).not.toContain("ambient-openai-key")

      const explicitNone = yield* probe({
        credential: { type: "none" },
        definition: newDefinition({
          settings: { apiKey: "explicit-draft-key" },
          headers: { Authorization: "Bearer explicit-draft" },
        }),
      })
      expect(explicitNone.ok).toBe(true)
      const explicitNoneRequest = state.requests.at(-1)!
      expect(explicitNoneRequest.headers.get("authorization")).toBeNull()
      expect(explicitNoneRequest.url).not.toContain("explicit-draft-key")
      expect(explicitNoneRequest.url).not.toContain("explicit-draft")

      state.respond = () => Promise.resolve(chatSSE())
      const activeHeader = yield* probe({
        credential: { type: "active" },
        definition: newDefinition({ headers: { Authorization: "Bearer explicit-active" } }),
      })
      expect(activeHeader.ok).toBe(true)
      const activeHeaderRequest = state.requests.at(-1)!
      expect(activeHeaderRequest.headers.get("authorization")).toBe("Bearer explicit-active")
      expect(activeHeaderRequest.url).not.toContain("ambient-openai-key")
    }),
  )

  it.live("strips variant auth overrides under credential none and redacts configuration errors", () =>
    Effect.gen(function* () {
      state.respond = () => Promise.resolve(chatSSE())
      const definition = newDefinition({
        models: {
          [modelID]: {
            modelID: "api-model",
            variants: [
              {
                id: "leaky",
                settings: { apiKey: "variant-secret-key" },
                headers: { Authorization: "Bearer variant-secret-key", "X-Custom": "kept" },
              },
            ],
          },
        },
      })
      const none = yield* probe({ definition, variant: Model.VariantID.make("leaky"), credential: { type: "none" } })
      expect(none.ok).toBe(true)
      const noneRequest = state.requests.at(-1)!
      expect(noneRequest.headers.get("authorization")).toBeNull()
      expect(noneRequest.headers.get("x-custom")).toBe("kept")
      expect(noneRequest.url).not.toContain("variant-secret-key")
      expect(noneRequest.body).not.toContain("variant-secret-key")

      const draftVariantEnv = yield* probe({
        definition: newDefinition({
          models: {
            [modelID]: {
              modelID: "api-model",
              variants: [{ id: "env", settings: { baseURL: "https://relay.example/${MISSING_PROBE_VAR}/v1" } }],
            },
          },
        }),
        credential: { type: "none" },
        variant: Model.VariantID.make("env"),
      }).pipe(Effect.flip)
      expect(draftVariantEnv._tag).toBe("ProviderProbe.Invalid")

      const redactedVariant = yield* probe({
        credential: { type: "key", key: "probe-secret-key-123456" },
        definition: newDefinition(),
        variant: Model.VariantID.make("probe-secret-key-123456"),
      }).pipe(Effect.flip)
      expect(redactedVariant._tag).toBe("ProviderProbe.Invalid")
      expect(redactedVariant.message).not.toContain("probe-secret-key-123456")

      const keyed = yield* probe({
        credential: { type: "key", key: "probe-secret-key-123456" },
        definition: newDefinition({ baseURL: "https://relay.example/secret-path-token/v1" }),
        variant: Model.VariantID.make("missing"),
      }).pipe(Effect.flip)
      expect(keyed._tag).toBe("ProviderProbe.Invalid")
      expect(keyed.message).not.toContain("probe-secret-key-123456")
      expect(keyed.message).not.toContain("secret-path-token")

      const headerVariant = yield* probe({
        definition: newDefinition({ headers: { "x-api-key": "header-secret-token" } }),
        variant: Model.VariantID.make("header-secret-token"),
      }).pipe(Effect.flip)
      expect(headerVariant._tag).toBe("ProviderProbe.Invalid")
      expect(headerVariant.message).not.toContain("header-secret-token")

      const pathVariant = yield* probe({
        definition: newDefinition({ baseURL: "https://relay.example/path-secret-token/v1" }),
        variant: Model.VariantID.make("path-secret-token"),
      }).pipe(Effect.flip)
      expect(pathVariant._tag).toBe("ProviderProbe.Invalid")
      expect(pathVariant.message).not.toContain("path-secret-token")
    }),
  )

  it.live("redacts long secrets, short secrets, URL path tokens, userinfo and query values", () =>
    Effect.gen(function* () {
      state.respond = () =>
        Promise.resolve(
          Response.json(
            {
              error: {
                message:
                  "Rejected key probe-secret-key-123456 for https://relay.example/key/tok-path-999/v1 with user:hunter2?api_key=query-secret",
              },
            },
            { status: 401 },
          ),
        )
      const result = yield* probe({
        credential: { type: "key", key: "probe-secret-key-123456" },
        definition: newDefinition({
          baseURL: "https://user:hunter2@relay.example/key/tok-path-999/v1?api_key=query-secret",
        }),
      })
      expect(result.ok).toBe(false)
      if (result.ok) return yield* Effect.die(new Error("unauthorized probe unexpectedly succeeded"))
      expect(result.httpStatus).toBe(401)
      expect(result.errorKind).toBe("auth")
      const serialized = JSON.stringify(result)
      for (const secret of ["probe-secret-key-123456", "tok-path-999", "hunter2", "query-secret", "user"]) {
        expect(serialized).not.toContain(secret)
      }
      expect(result.endpoint).not.toContain("tok-path-999")
      expect(result.endpoint).toContain("[REDACTED]")

      state.respond = () =>
        Promise.resolve(
          Response.json({ error: { message: "Bad key ab at https://relay.example/v1/chat" } }, { status: 403 }),
        )
      const short = yield* probe({ credential: { type: "key", key: "ab" } })
      expect(short.ok).toBe(false)
      if (short.ok) return yield* Effect.die(new Error("short-key probe unexpectedly succeeded"))
      expect(short.message).toBe("Access forbidden (HTTP 403)")
      expect(JSON.stringify(short)).not.toContain('"ab"')

      state.respond = () =>
        Promise.resolve(
          Response.json({ error: { message: "Rejected aBc for https://relay.example/v1/chat" } }, { status: 400 }),
        )
      const mixedCase = yield* probe({ credential: { type: "key", key: "AbC" } })
      expect(mixedCase.ok).toBe(false)
      if (mixedCase.ok) return yield* Effect.die(new Error("short mixed-case probe unexpectedly succeeded"))
      expect(mixedCase.message).toBe("Upstream request failed (HTTP 400)")
      expect(JSON.stringify(mixedCase)).not.toContain("aBc")

      state.respond = () =>
        Promise.resolve(
          Response.json({ error: { message: "Bad request for https://relay.example/api/v1/chat" } }, { status: 400 }),
        )
      const shortPath = yield* probe({
        credential: { type: "key", key: "probe-key" },
        definition: newDefinition({ baseURL: "https://relay.example/api/v1" }),
      })
      expect(shortPath.ok).toBe(false)
      if (shortPath.ok) return yield* Effect.die(new Error("short-path probe unexpectedly succeeded"))
      expect(shortPath.message).toContain("Bad request")
      expect(shortPath.message).toContain("https://relay.example/[REDACTED]/v1/chat")
      expect(shortPath.endpoint).toBe("https://relay.example/[REDACTED]/v1/chat/completions")

      state.respond = () =>
        Promise.resolve(Response.json({ error: { message: "Unknown route tok-path-999" } }, { status: 400 }))
      const pathTokenMessage = yield* probe({
        credential: { type: "key", key: "probe-key" },
        definition: newDefinition({ baseURL: "https://relay.example/key/tok-path-999/v1" }),
      })
      expect(pathTokenMessage.ok).toBe(false)
      if (pathTokenMessage.ok) return yield* Effect.die(new Error("path-token probe unexpectedly succeeded"))
      expect(pathTokenMessage.message).not.toContain("tok-path-999")
      return undefined
    }),
  )

  it.live("probes successfully with modelID alias, variant overlay, custom User-Agent, and maps 400/timeout", () =>
    Effect.gen(function* () {
      state.respond = () => Promise.resolve(chatSSE())
      const definition = newDefinition({
        headers: { "User-Agent": "custom-ua/1.0" },
        models: {
          [modelID]: {
            modelID: "api-model",
            variants: [{ id: "high", settings: { reasoningEffort: "high" } }],
          },
        },
      })
      const ok = yield* probe({ definition, variant: Model.VariantID.make("high") })
      expect(ok.ok).toBe(true)
      expect(ok.httpStatus).toBe(200)
      const request = state.requests.at(-1)!
      expect(request.headers.get("user-agent")).toBe("custom-ua/1.0")
      expect(request.url).toContain("/v1/chat/completions")
      expect(request.body).toContain('"reasoning_effort":"high"')
      expect(request.body).toContain('"max_completion_tokens":1')

      const invalidVariant = yield* probe({ definition, variant: Model.VariantID.make("missing") }).pipe(Effect.flip)
      expect(invalidVariant._tag).toBe("ProviderProbe.Invalid")

      state.respond = () => Promise.resolve(Response.json({ error: { message: "Bad model" } }, { status: 400 }))
      const badRequest = yield* probe({ definition })
      expect(badRequest.ok).toBe(false)
      if (badRequest.ok) return yield* Effect.die(new Error("bad-request probe unexpectedly succeeded"))
      expect(badRequest.httpStatus).toBe(400)
      expect(badRequest.errorKind).toBe("invalid")

      state.respond = () => new Promise<Response>(() => {})
      const timedOut = yield* probe({ definition }).pipe(
        Effect.timeoutOrElse({
          duration: "16 seconds",
          orElse: () =>
            Effect.succeed({ ok: true as const, latencyMs: 0, message: "probe did not honor its own timeout" }),
        }),
      )
      expect(timedOut.ok).toBe(false)
      if (timedOut.ok) return yield* Effect.die(new Error("timeout probe unexpectedly succeeded"))
      expect(timedOut.errorKind).toBe("timeout")
      expect(timedOut.message).toBe("Upstream request timed out")
      return undefined
    }),
  )
})
