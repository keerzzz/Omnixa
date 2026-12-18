import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Model } from "../src/model.js"
import { ModelSource } from "../src/model-source.js"
import { Provider } from "../src/provider.js"
import { ProviderDiscovery } from "../src/provider-discovery.js"
import { ProviderDefinition } from "../src/provider-definition.js"
import { ConfigProvider } from "../src/config/provider.js"

const identity = {
  providerID: "relay",
  connection: { type: "credential", id: "cred_account" },
  listURL: "https://relay.example/gateway/v1/models",
  protocol: "openai",
  auth: "bearer",
  configurationDigest: "configuration-one",
} as const

describe("ProviderDiscovery", () => {
  test("retains the canonical Model metadata values through its facade", () => {
    expect(Model.Family).toBe(ModelSource.Family)
    expect(Model.ReasoningField).toBe(ModelSource.ReasoningField)
    expect(Model.MaxTokensField).toBe(ModelSource.MaxTokensField)
    expect(Model.Compatibility).toBe(ModelSource.Compatibility)
    expect(Model.Capabilities).toBe(ModelSource.Capabilities)
    expect(Model.Cost).toBe(ModelSource.Cost)
    expect(Model.Compatibility.ast.annotations?.identifier).toBe("Model.Compatibility")
    expect(ModelSource.Identity.ast.annotations?.identifier).toBe("ModelSource.Identity")
    expect(ProviderDiscovery.Read.ast.annotations?.identifier).toBe("ProviderDiscovery.Read")
  })

  test("omits absent metadata and retains false and unknown price", () => {
    const input = {
      compatibility: { requireReasoning: false },
      capabilities: { tools: false },
      quote: { status: "unknown" },
    } as const
    const decoded = Schema.decodeUnknownSync(ModelSource.Metadata)(input)
    expect(Schema.encodeSync(ModelSource.Metadata)(decoded)).toEqual(input)
    expect(Schema.encodeSync(ModelSource.Metadata)(ModelSource.Metadata.make({}))).toEqual({})
    expect(Schema.decodeUnknownSync(ModelSource.Quote)({ status: "free", prices: [] })).toEqual({
      status: "free",
      prices: [],
    })
    expect(() => Schema.decodeUnknownSync(ModelSource.Quote)({ status: "known" })).toThrow()
    expect(() => Schema.decodeUnknownSync(ModelSource.Quote)({ status: "free" })).toThrow()
  })

  test("distinguishes new drafts from stored patches and rejects unintended fields", () => {
    const stored = {
      providerID: "relay",
      definition: {
        type: "stored",
        target: { scope: "project", path: "/project/omnixa.jsonc" },
        expectedDigest: "file-one",
        patch: {
          set: { settings: { baseURL: "https://relay.example/gateway/v1" } },
          unset: [["discovery", "list", "url"]],
        },
      },
      credential: { type: "active" },
    } as const
    expect(Schema.encodeSync(ProviderDiscovery.PreviewInput)(ProviderDiscovery.decodePreview(stored))).toEqual(stored)
    const draft = {
      providerID: "relay",
      definition: {
        type: "new",
        definition: {
          package: "@omnixa/ai/providers/openai-compatible",
          settings: { baseURL: "https://relay.example/v1" },
        },
      },
      credential: { type: "key", key: "draft-key" },
    } as const
    expect(Schema.encodeSync(ProviderDiscovery.PreviewInput)(ProviderDiscovery.decodePreview(draft))).toEqual(draft)
    expect(() => ProviderDiscovery.decodePreview({ ...draft, extra: true })).toThrow()
    expect(() => ProviderDiscovery.decodePreview({ ...draft, definition: draft.definition.definition })).toThrow()
    expect(() =>
      ProviderDiscovery.decodePreview({ ...draft, definition: { type: "new", definition: { adoption: {} } } }),
    ).toThrow()
  })

  test("accepts google as a discovery protocol and decodes probes strictly", () => {
    expect(Schema.decodeUnknownSync(ModelSource.Protocol)("google")).toBe("google")
    const probe = {
      providerID: "relay",
      definition: {
        type: "new",
        definition: { package: "@omnixa/ai/providers/google", settings: { baseURL: "https://relay.example/v1beta" } },
      },
      credential: { type: "key", key: "draft-key" },
      modelID: "gemini-2.5-flash",
      variant: "high",
    } as const
    expect(Schema.encodeSync(ProviderDiscovery.ProbeInput)(ProviderDiscovery.decodeProbe(probe))).toEqual(probe)
    expect(() => ProviderDiscovery.decodeProbe({ ...probe, extra: true })).toThrow()
    expect(() => ProviderDiscovery.decodeProbe({ ...probe, credential: { type: "unknown" } })).toThrow()
    expect(() => ProviderDiscovery.decodeProbe({ ...probe, definition: probe.definition.definition })).toThrow()
    const result = {
      ok: false,
      latencyMs: 12,
      httpStatus: 403,
      endpoint: "https://relay.example/[REDACTED]",
      errorKind: "forbidden",
      message: "Access forbidden (HTTP 403)",
    } as const
    expect(
      Schema.encodeSync(ProviderDiscovery.ProbeResult)(Schema.decodeUnknownSync(ProviderDiscovery.ProbeResult)(result)),
    ).toEqual(result)
    expect(() =>
      Schema.decodeUnknownSync(ProviderDiscovery.ProbeResult)({ ok: true, latencyMs: 1, errorKind: "not-real" }),
    ).toThrow()
  })

  test("preserves multiple managed aliases for one discovered API model", () => {
    const input = {
      status: { providerID: "relay", identity, phase: "ready", cachePersisted: true, generation: 2 },
      inventory: {
        identity,
        complete: true,
        digest: "inventory-one",
        observedAt: 1,
        models: [{ id: "api-model", metadata: {} }],
      },
      candidates: [
        {
          id: "api-model",
          metadata: {},
          managedRefs: [
            { providerID: "relay", id: "chat" },
            { providerID: "relay", id: "reasoning" },
          ],
          membership: "present",
        },
      ],
      managed: [
        {
          ref: { providerID: "relay", id: "chat" },
          modelID: "api-model",
          metadata: { capabilities: { tools: false } },
          origins: { capabilities: { tools: "live" } },
          membership: "present",
        },
      ],
    } as const
    const decoded = Schema.decodeUnknownSync(ProviderDiscovery.Read)(input)
    expect(Schema.encodeSync(ProviderDiscovery.Read)(decoded)).toEqual(input)
    expect(decoded.candidates[0].managedRefs).toHaveLength(2)
  })

  test("persists discovery controls and an identity-bound import seed", () => {
    const input = {
      discovery: { enabled: false, autoSync: false },
      models: {
        chat: {
          modelID: "api-model",
          seed: { identity, inventoryDigest: "inventory-one", observedAt: 1, metadata: { name: "Live model" } },
        },
      },
    } as const
    expect(Schema.encodeSync(ConfigProvider.Info)(Schema.decodeUnknownSync(ConfigProvider.Info)(input))).toEqual(input)
    expect(() => Schema.decodeUnknownSync(ConfigProvider.Info)({ discovery: { intervalMs: 0 } })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ProviderDefinition.UnsetPath)(["models", "chat", "seed", "identity"]),
    ).toThrow()
  })

  test("encodes status latencyMs and error.httpStatus, rejects invalid values, and omits undefined keys", () => {
    const failed = {
      providerID: "relay",
      identity,
      phase: "failed",
      lastAttemptAt: 100,
      latencyMs: 42,
      cachePersisted: false,
      error: { kind: "auth", message: "Rejected", httpStatus: 401 },
      generation: 1,
    } as const
    const decodedFailed = Schema.decodeUnknownSync(ProviderDiscovery.Status)(failed)
    expect(decodedFailed.latencyMs).toBe(42)
    expect(decodedFailed.error?.httpStatus).toBe(401)
    expect(Schema.encodeSync(ProviderDiscovery.Status)(decodedFailed)).toEqual(failed)

    const zeroLatency = {
      providerID: "relay",
      identity,
      phase: "failed",
      latencyMs: 0,
      cachePersisted: false,
      error: { kind: "network", message: "HTTP 404", httpStatus: 404 },
      generation: 1,
    } as const
    expect(
      Schema.encodeSync(ProviderDiscovery.Status)(Schema.decodeUnknownSync(ProviderDiscovery.Status)(zeroLatency)),
    ).toEqual(zeroLatency)

    const omitted = Schema.encodeSync(ProviderDiscovery.Status)({
      providerID: Provider.ID.make("relay"),
      phase: "failed",
      latencyMs: undefined,
      cachePersisted: false,
      error: { kind: "timeout", message: "Timed out", httpStatus: undefined },
      generation: 1,
    })
    expect("latencyMs" in omitted).toBe(false)
    expect(omitted.error && "httpStatus" in omitted.error).toBe(false)
    expect(omitted).toEqual({
      providerID: "relay",
      phase: "failed",
      cachePersisted: false,
      error: { kind: "timeout", message: "Timed out" },
      generation: 1,
    })

    expect(() =>
      Schema.decodeUnknownSync(ProviderDiscovery.Status)({
        providerID: "relay",
        phase: "ready",
        latencyMs: -1,
        cachePersisted: true,
        generation: 1,
      }),
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ProviderDiscovery.Status)({
        providerID: "relay",
        phase: "ready",
        latencyMs: 1.5,
        cachePersisted: true,
        generation: 1,
      }),
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ProviderDiscovery.Status)({
        providerID: "relay",
        phase: "failed",
        cachePersisted: false,
        error: { kind: "network", message: "Bad status", httpStatus: 404.5 },
        generation: 1,
      }),
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ProviderDiscovery.Status)({
        providerID: "relay",
        phase: "failed",
        cachePersisted: false,
        error: { kind: "not-supported", message: "Not supported" },
        generation: 1,
      }),
    ).toThrow()
  })
})
