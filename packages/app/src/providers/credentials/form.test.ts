import { describe, expect, test } from "bun:test"
import type { ProviderDefinitionInfo } from "@omnixa/client/promise"
import {
  buildProtocolVariants,
  editableProtocolFromPackage,
  protocolFromPackage,
  detectBuiltinProviderMatch,
  suggestBaseURLNormalization,
  suggestProviderID,
  validateCustomProvider,
} from "./form"
import {
  buildSingleModelOverridePatch,
  countModelOverrides,
  createModelOverrideDraft,
  createPriceTierRow,
  emptyModelOverrideDraft,
  modelOverridesFromDefinition,
  toggleModality,
  toModelOverrides,
  validateModelOverrideDraft,
} from "./model-override"

const t = (key: string) => key

describe("validateCustomProvider", () => {
  test("validates a connection preview before a display name or manual model is entered", () => {
    const result = validateCustomProvider({
      intent: "preview",
      form: {
        providerID: "custom-provider",
        name: "",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "create",
        credentialID: "saved-credential",
        apiKey: " new-draft-key ",
        models: [{ row: "m0", id: "", name: "", err: {} }],
        headers: [],
        err: {},
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result?.key).toBe("new-draft-key")
    expect(result.result?.credentialAction).toBe("create")
    expect(result.err.name).toBeUndefined()
    expect(result.models).toEqual([{}])
    expect(result.result?.definition).not.toHaveProperty("models")
  })

  test("builds a trimmed native provider definition and environment reference", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: " Custom Provider ",
        baseURL: "https://api.example.com ",
        protocol: "chat",
        credentialAction: "create",
        credentialID: "",
        apiKey: " {env: CUSTOM_PROVIDER_KEY} ",
        models: [{ row: "m0", id: " model-a ", name: " Model A ", err: {} }],
        headers: [
          { row: "h0", key: " X-Test ", value: " enabled ", err: {} },
          { row: "h1", key: "", value: "", err: {} },
        ],
        err: {},
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result).toEqual({
      providerID: "custom-provider",
      name: "Custom Provider",
      key: undefined,
      credentialAction: "keep",
      credentialID: "",
      definition: {
        package: "@omnixa/ai/providers/openai-compatible",
        name: "Custom Provider",
        env: ["CUSTOM_PROVIDER_KEY"],
        settings: {
          baseURL: "https://api.example.com",
        },
        headers: {
          "X-Test": "enabled",
        },
        models: {
          "model-a": { name: "Model A" },
        },
      },
      unset: [],
    })
  })

  test("flags duplicate rows and allows editing the same provider", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "messages",
        credentialAction: "create",
        credentialID: "",
        apiKey: "secret",
        models: [
          { row: "m0", id: "model-a", name: "Model A", err: {} },
          { row: "m1", id: "model-a", name: "Model A 2", err: {} },
        ],
        headers: [
          { row: "h0", key: "Authorization", value: "one", err: {} },
          { row: "h1", key: "authorization", value: "two", err: {} },
        ],
        err: {},
      },
      t,
      editingProviderID: "custom-provider",
      existingProviderIDs: new Set(["custom-provider"]),
    })

    expect(result.result).toBeUndefined()
    expect(result.err.providerID).toBeUndefined()
    expect(result.models[1]).toEqual({
      id: "provider.custom.error.duplicate",
      name: undefined,
    })
    expect(result.headers[1]).toEqual({
      key: "provider.custom.error.duplicate",
      value: undefined,
    })
  })

  test.each([
    ["chat", "@omnixa/ai/providers/openai-compatible"],
    ["responses", "@omnixa/ai/providers/openai-compatible/responses"],
    ["messages", "@omnixa/ai/providers/anthropic-compatible"],
  ] as const)("uses the native %s package and keeps a blank key", (protocol, packageName) => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol,
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        models: [{ row: "m0", id: "model-a", name: "", err: {} }],
        headers: [],
        err: {},
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result?.definition).toEqual({
      package: packageName,
      name: "Provider",
      settings: { baseURL: "https://api.example.com" },
      models: { "model-a": {} },
    })
    expect(result.result?.credentialAction).toBe("keep")
    expect(result.result?.key).toBeUndefined()
  })

  test("emits explicit deletions for removed authored models and headers", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "use",
        credentialID: "credential-a",
        apiKey: "",
        models: [{ row: "m0", id: "model-a", name: "New name", err: {} }],
        headers: [{ row: "h0", key: "X-Keep", value: "kept", err: {} }],
        err: {},
      },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
      definition: {
        models: { "model-a": { name: "Old name" }, "model-b": { name: "Remove" } },
        headers: { "X-Keep": "kept", "X-Remove": "remove" },
      },
    })

    expect(result.result?.unset).toEqual([
      ["models", "model-b"],
      ["headers", "X-Remove"],
    ])
    expect(result.result?.credentialAction).toBe("use")
    expect(result.result?.credentialID).toBe("credential-a")
  })

  test.each([
    {
      overrides: {
        tools: "unsupported" as const,
        context: "64000",
        compatibility: '{"requireReasoning":false}',
        cost: '{"input":0,"output":0}',
      },
      error: undefined,
    },
    { overrides: { context: "1.5" }, error: "context" as const },
    { overrides: { compatibility: '{"maxTokensField":"invalid"}' }, error: "compatibility" as const },
    { overrides: { cost: '{"input":0}' }, error: "cost" as const },
  ])("parses authored overrides at the form boundary: $error", ({ overrides, error }) => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [{ row: "m0", id: "model-a", name: "", overrides, err: {} }],
      },
      t,
      existingProviderIDs: new Set(),
    })

    if (error) {
      expect(result.result).toBeUndefined()
      expect(result.models[0]?.[error]).toBeDefined()

      return
    }

    expect(result.result?.definition.models?.["model-a"]).toMatchObject({
      capabilities: { tools: false },
      limit: { context: 64000 },
      compatibility: { requireReasoning: false },
      cost: { input: 0, output: 0 },
    })
    expect(result.result?.definition.models?.["model-a"]).not.toHaveProperty("name")
  })

  test("keeps a redacted header and model alias when editing unrelated fields", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Edited Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        models: [{ row: "m0", configID: "friendly-alias", id: "actual-model", name: "Model", err: {} }],
        headers: [{ row: "h0", key: "Authorization", configKey: "Authorization", value: "", redacted: true, err: {} }],
        err: {},
      },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
      definition: { models: { "friendly-alias": { modelID: "actual-model", name: "Model" } } },
      redactedPaths: [["headers", "Authorization"]],
    })

    expect(result.result?.definition.models).toEqual({ "friendly-alias": { modelID: "actual-model", name: "Model" } })
    expect(result.result?.definition).not.toHaveProperty("headers")
    expect(result.result?.unset).toEqual([])
  })

  test("writes a dated quote from authored prices and keeps raw upstream model IDs", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [
          {
            row: "m0",
            configID: "route",
            id: "group/reasoning",
            name: "",
            err: {},
            overrides: {
              cost: '{"input":2,"output":8,"cache":{"read":0.5}}',
              quoteValidFrom: "1970-01-01T00:00:01.000Z",
              quoteValidUntil: "1970-01-01T00:00:02.000Z",
            },
          },
        ],
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result?.definition.models?.route).toEqual({
      modelID: "group/reasoning",
      quote: {
        status: "known",
        prices: [{ input: 2, output: 8, cache: { read: 0.5, write: 0 } }],
        validFrom: 1_000,
        validUntil: 2_000,
      },
    })
  })

  test.each([
    {
      overrides: { cost: '{"input":2,"output":8}', quoteValidFrom: "invalid-date" },
      error: "provider.model.override.invalidQuoteDate",
    },
    { overrides: { quoteValidFrom: "1970-01-01T00:00:01.000Z" }, error: "provider.model.override.quoteNeedsPrice" },
  ])("validates quote dates at the authored form boundary: $error", ({ overrides, error }) => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [{ row: "m0", id: "model", name: "", overrides, err: {} }],
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result).toBeUndefined()
    expect(result.models[0]?.quoteValidFrom).toBe(error)
  })

  test("clears a quote date with the original unset operation and retains unchanged price provenance", () => {
    const prices = [{ input: 2, output: 8, cache: { read: 0.5, write: 1 } }]

    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "responses",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [
          {
            row: "m0",
            configID: "alias",
            id: "provider/model",
            name: "",
            err: {},
            overrides: {
              cost: JSON.stringify(prices, null, 2),
              quoteValidFrom: "1970-01-01T00:00:01.000Z",
              quoteValidUntil: "",
            },
          },
        ],
      },
      definition: {
        models: {
          alias: {
            cost: { input: 99, output: 99 },
            quote: {
              status: "known",
              prices,
              source: "saved-price-source",
              observedAt: 500,
              validFrom: 1_000,
              validUntil: 2_000,
            },
          },
        },
      },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
    })

    expect(result.result?.definition.models?.alias?.quote).toEqual({
      status: "known",
      prices,
      source: "saved-price-source",
      observedAt: 500,
      validFrom: 1_000,
      validUntil: undefined,
    })
    expect(result.result?.definition.models?.alias).not.toHaveProperty("cost")
    expect(result.result?.unset).toEqual([
      ["models", "alias", "cost"],
      ["models", "alias", "quote", "validUntil"],
    ])
  })

  test.each(["known", "free"] as const)(
    "retains the explicit %s status when editing an empty quote's date",
    (status) => {
      const result = validateCustomProvider({
        form: {
          providerID: "custom-provider",
          name: "Provider",
          baseURL: "https://api.example.com",
          protocol: "chat",
          credentialAction: "keep",
          credentialID: "",
          apiKey: "",
          headers: [],
          err: {},
          models: [
            {
              row: "m0",
              id: "model",
              name: "",
              err: {},
              overrides: { cost: "[]", quoteValidFrom: "1970-01-01T00:00:01.000Z" },
            },
          ],
        },
        definition: { models: { model: { quote: { status, prices: [] } } } },
        t,
        existingProviderIDs: new Set(["custom-provider"]),
        editingProviderID: "custom-provider",
      })

      expect(result.models[0]?.quoteValidFrom).toBeUndefined()
      expect(result.result?.definition.models?.model?.quote).toEqual({
        status,
        prices: [],
        validFrom: 1_000,
        validUntil: undefined,
      })
    },
  )

  test("preserves an explicit unknown quote and restores automatic pricing only on request", () => {
    const input = {
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat" as const,
        credentialAction: "keep" as const,
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [
          {
            row: "m0",
            id: "model",
            name: "",
            err: {},
            overrides: { cost: "", quoteValidFrom: "", quoteValidUntil: "" },
          },
        ],
      },
      definition: { models: { model: { quote: { status: "unknown" as const } } } },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
    }

    expect(validateCustomProvider(input).result?.unset).toEqual([])
    expect(
      validateCustomProvider({
        ...input,
        form: {
          ...input.form,
          models: input.form.models.map((model) => ({ ...model, overrides: { ...model.overrides, quoteReset: true } })),
        },
      }).result?.unset,
    ).toEqual([["models", "model", "quote"]])
  })

  test("keeps discovered quote validity in the seed until a date is authored", () => {
    const seed = {
      identity: {
        providerID: "custom-provider",
        listURL: "https://api.example.com/models",
        protocol: "openai" as const,
        auth: "bearer" as const,
        configurationDigest: "source",
      },
      inventoryDigest: "inventory",
      observedAt: 500,
      metadata: {
        quote: {
          status: "known" as const,
          prices: [{ input: 2, output: 8, cache: { read: 0, write: 0 } }],
          validFrom: 1_000,
          validUntil: 2_000,
        },
      },
    }

    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [{ row: "m0", id: "model", name: "", seed, overrides: { context: "64000" }, err: {} }],
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.result?.definition.models?.model).toMatchObject({ seed, limit: { context: 64000 } })
    expect(result.result?.definition.models?.model).not.toHaveProperty("quote")
  })

  test.each([
    {
      models: [
        { configID: "alias-a", id: "same-api" },
        { configID: "alias-b", id: "same-api" },
      ],
      duplicate: false,
    },
    { models: [{ configID: "alias-a", id: "actual-api" }, { id: "alias-a" }], duplicate: true },
  ])("validates the stored model keys: $duplicate", ({ models, duplicate }) => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: models.map((model, index) => ({ ...model, row: String(index), name: "Model", err: {} })),
      },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
    })

    expect(result.models[1]?.id).toBe(duplicate ? "provider.custom.error.duplicate" : undefined)
    expect(result.result !== undefined).toBe(!duplicate)
  })

  test.each([
    { envNames: "FIRST_KEY, SECOND_KEY", env: ["FIRST_KEY", "SECOND_KEY"], unset: [] },
    { envNames: "", env: undefined, unset: [["env"]] },
  ])("edits authored environment references: $envNames", ({ envNames, env, unset }) => {
    const result = validateCustomProvider({
      form: {
        providerID: "custom-provider",
        name: "Provider",
        baseURL: "https://api.example.com",
        protocol: "chat",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        envNames,
        headers: [],
        err: {},
        models: [{ row: "m0", id: "model-a", name: "Model", err: {} }],
      },
      t,
      existingProviderIDs: new Set(["custom-provider"]),
      editingProviderID: "custom-provider",
      definition: { env: ["FIRST_KEY", "SECOND_KEY"] },
    })

    expect(result.result?.definition.env).toEqual(env)
    expect(result.result?.unset).toEqual(unset)
    expect(result.result?.credentialAction).toBe("keep")
  })
})

test("new provider IDs use the display name or host and do not collide with an existing source", () => {
  expect(suggestProviderID("Team gateway", "", new Set(["team-gateway", "team-gateway-2"]))).toBe("team-gateway-3")
  expect(suggestProviderID("网关", "https://example.test/v1", new Set())).toBe("example-test")
  expect(suggestProviderID("网关", "not an address", new Set())).toBe("")
})

describe("suggestBaseURLNormalization", () => {
  test.each([
    {
      url: "https://relay.example.com/v1/chat/completions",
      protocol: "chat" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "endpoint-suffix" },
    },
    {
      url: "https://relay.example.com/v1/responses/",
      protocol: "responses" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "endpoint-suffix" },
    },
    {
      url: "https://relay.example.com/v1/messages",
      protocol: "messages" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "endpoint-suffix" },
    },
    {
      url: "https://relay.example.com/v1/models",
      protocol: "chat" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "endpoint-suffix" },
    },
    {
      url: "https://relay.example.com/v1/",
      protocol: "chat" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "trailing-slash" },
    },
    {
      url: "https://relay.example.com",
      protocol: "chat" as const,
      expected: { suggested: "https://relay.example.com/v1", reason: "missing-v1" },
    },
    {
      url: "https://relay.example.com/v1",
      protocol: "chat" as const,
      expected: undefined,
    },
    {
      url: "https://relay.example.com/v1?api-version=2024",
      protocol: "chat" as const,
      expected: undefined,
    },
    {
      url: "not-a-url",
      protocol: "chat" as const,
      expected: undefined,
    },
  ])("suggests normalization without mutating input: $url", ({ url, protocol, expected }) => {
    expect(suggestBaseURLNormalization(url, protocol)).toEqual(expected)
  })
})

describe("detectBuiltinProviderMatch", () => {
  const available = [
    { id: "openai", name: "OpenAI" },
    { id: "anthropic", name: "Anthropic" },
    { id: "openrouter", name: "OpenRouter" },
  ]

  test("matches known built-in hosts only when available", () => {
    expect(detectBuiltinProviderMatch("https://api.openai.com/v1", available)).toEqual({
      id: "openai",
      name: "OpenAI",
    })
    expect(detectBuiltinProviderMatch("https://api.anthropic.com/v1", available)).toEqual({
      id: "anthropic",
      name: "Anthropic",
    })
    expect(detectBuiltinProviderMatch("https://api.deepseek.com/v1", available)).toBeUndefined()
    expect(detectBuiltinProviderMatch("https://relay.example.com/v1", available)).toBeUndefined()
  })
})

describe("structured zero-JSON model overrides", () => {
  test("round-trips compatibility fields including custom reasoning field without JSON editing", () => {
    const raw = JSON.stringify({
      reasoningField: "custom_thought",
      maxTokensField: "max_tokens",
      requireReasoning: false,
      requireFinishReason: true,
      supportsPromptCacheKey: true,
    })
    const parsed = createModelOverrideDraft("", { compatibility: raw })
    expect(parsed.compatibility).toMatchObject({
      reasoningFieldMode: "custom",
      reasoningFieldCustom: "custom_thought",
      maxTokensField: "max_tokens",
      requireReasoning: "false",
      requireFinishReason: "true",
      requireAssistantAfterTool: "auto",
      supportsPromptCacheKey: "true",
      supportsThinkingBlockBinding: "auto",
      supportsEffortUpdates: "auto",
    })
    expect(JSON.parse(toModelOverrides(parsed).overrides.compatibility ?? "null")).toEqual({
      reasoningField: "custom_thought",
      maxTokensField: "max_tokens",
      requireReasoning: false,
      requireFinishReason: true,
      supportsPromptCacheKey: true,
    })
  })

  test("round-trips single, tiered, and empty pricing structures and validates numeric inputs", () => {
    const single = createModelOverrideDraft("", { cost: '{"input":2,"output":8,"cache":{"read":0.5}}' })
    expect(single.pricing.tiers).toHaveLength(1)
    expect(single.pricing.asArray).toBe(false)
    expect(JSON.parse(toModelOverrides(single).overrides.cost ?? "null")).toEqual({
      input: 2,
      output: 8,
      cache: { read: 0.5 },
    })

    const tiered = createModelOverrideDraft("", {
      cost: '[{"input":2,"output":8},{"tier":{"type":"context","size":200000},"input":4,"output":16}]',
    })
    expect(tiered.pricing.tiers).toHaveLength(2)
    expect(JSON.parse(toModelOverrides(tiered).overrides.cost ?? "null")).toEqual([
      { input: 2, output: 8 },
      { tier: { type: "context", size: 200000 }, input: 4, output: 16 },
    ])

    const emptyArr = createModelOverrideDraft("", { cost: "[]" })
    expect(emptyArr.pricing.explicitEmpty).toBe(true)
    expect(toModelOverrides(emptyArr).overrides.cost).toBe("[]")

    const invalid = validateModelOverrideDraft({
      modelID: "chat",
      protocol: "chat",
      t,
      draft: {
        ...emptyModelOverrideDraft(),
        pricing: {
          tiers: [createPriceTierRow({ input: "-1", output: "abc", tierSize: "1.5" })],
          asArray: true,
          explicitEmpty: false,
        },
      },
    })
    expect(invalid.valid).toBe(false)
    expect(invalid.priceErrors[0]?.input).toBe("provider.model.override.pricing.invalidNumber")
    expect(invalid.priceErrors[0]?.output).toBe("provider.model.override.pricing.invalidNumber")
    expect(invalid.priceErrors[0]?.tierSize).toBe("provider.model.override.pricing.invalidTierSize")
  })

  test("toggles modalities and builds single-model override patches preserving seed on Restore Auto", () => {
    expect(toggleModality("text, image", "pdf")).toBe("text, image, pdf")
    expect(toggleModality("text, image", "image")).toBe("text")

    const seed = {
      identity: {
        providerID: "relay",
        listURL: "https://relay.example.com/v1/models",
        protocol: "openai" as const,
        auth: "bearer" as const,
        configurationDigest: "digest-1",
      },
      inventoryDigest: "inv-1",
      observedAt: 100,
      metadata: { name: "Listed Model" },
    }
    const info = {
      providerID: "relay",
      source: { scope: "global" as const, path: "/home/test/omnixa.jsonc" },
      target: {
        scope: "global" as const,
        path: "/home/test/omnixa.jsonc",
        digest: "rev-1",
        preferred: true,
        writable: true,
      },
      definition: {
        name: "Relay",
        models: {
          "model-b": {
            modelID: "model-b",
            name: "Personal Model B",
            limit: { context: 128000 },
            seed,
          },
        },
      },
      redactedPaths: [],
      inherited: [],
      connections: [],
    }
    const overrides = modelOverridesFromDefinition(info.definition.models["model-b"])
    expect(countModelOverrides("Personal Model B", overrides)).toBe(2)

    const updatedDraft = createModelOverrideDraft("Renamed Model B", overrides)
    updatedDraft.compatibility.requireReasoning = "false"
    const updated = buildSingleModelOverridePatch({ info, modelID: "model-b", draft: updatedDraft, t })
    expect(updated.patch?.set?.models?.["model-b"]).toMatchObject({
      modelID: "model-b",
      name: "Renamed Model B",
      limit: { context: 128000 },
      compatibility: { requireReasoning: false },
      seed,
    })

    const restored = buildSingleModelOverridePatch({
      info,
      modelID: "model-b",
      draft: emptyModelOverrideDraft(),
      t,
    })
    expect(restored.patch?.unset).toContainEqual(["models", "model-b", "name"])
    expect(restored.patch?.unset).toContainEqual(["models", "model-b", "limit", "context"])
    expect(restored.patch?.set?.models?.["model-b"]?.seed).toEqual(seed)
  })

  test("emits leaf unsets for cleared compatibility flags and replaces single-object cost when subfields are removed", () => {
    const info = {
      providerID: "relay",
      source: { scope: "global" as const, path: "/home/test/omnixa.jsonc" },
      target: {
        scope: "global" as const,
        path: "/home/test/omnixa.jsonc",
        digest: "rev-1",
        preferred: true,
        writable: true,
      },
      definition: {
        name: "Relay",
        models: {
          "model-b": {
            compatibility: { requireReasoning: true, requireFinishReason: false },
            cost: { input: 2, output: 8, cache: { read: 5, write: 9 } },
          },
        },
      },
      redactedPaths: [],
      inherited: [],
      connections: [],
    }
    const baseOverrides = modelOverridesFromDefinition(info.definition.models["model-b"])
    const draft = createModelOverrideDraft("", baseOverrides)
    draft.compatibility.requireReasoning = "auto"
    draft.pricing.tiers[0].cacheRead = ""

    const built = buildSingleModelOverridePatch({ info, modelID: "model-b", draft, t })
    expect(built.patch?.set?.models?.["model-b"]?.compatibility).toEqual({ requireFinishReason: false })
    expect(built.patch?.unset).toContainEqual(["models", "model-b", "compatibility", "requireReasoning"])
    expect(built.patch?.set?.models?.["model-b"]?.cost).toEqual([{ input: 2, output: 8, cache: { write: 9 } }])
  })

  test("allows date-only quote edits in draft validation when imported seed provides known prices and rejects missing prices otherwise", () => {
    const seed = {
      identity: {
        providerID: "relay",
        listURL: "https://relay.example.com/v1/models",
        protocol: "openai" as const,
        auth: "none" as const,
        configurationDigest: "digest-1",
      },
      inventoryDigest: "inv-1",
      observedAt: 1,
      metadata: {
        quote: {
          status: "known" as const,
          prices: [{ input: 2, output: 8, cache: { read: 0, write: 0 } }],
        },
      },
    }
    const date = "2026-12-01T00:00:00.000Z"
    const seededDraft = createModelOverrideDraft("", undefined)
    seededDraft.quoteValidFrom = date

    const withSeed = validateModelOverrideDraft({ modelID: "m", draft: seededDraft, seed, t })
    expect(withSeed.valid).toBe(true)
    expect(withSeed.fieldErrors.quoteValidFrom).toBeUndefined()

    const withoutSeed = validateModelOverrideDraft({ modelID: "m", draft: seededDraft, t })
    expect(withoutSeed.valid).toBe(false)
    expect(withoutSeed.fieldErrors.quoteValidFrom).toBe("provider.model.override.quoteNeedsPrice")
  })

  test("rejects a URL entered as a model display name", () => {
    const result = validateCustomProvider({
      form: {
        providerID: "freegg",
        name: "freegg",
        baseURL: "https://freegg.app/v1",
        protocol: "responses",
        credentialAction: "keep",
        credentialID: "",
        apiKey: "",
        headers: [],
        err: {},
        models: [{ row: "m0", id: "gpt-6.1-sol", name: "https://freegg.app/", err: {} }],
      },
      t,
      existingProviderIDs: new Set(),
    })

    expect(result.models[0]?.name).toBe("provider.custom.error.modelName.url")
    expect(result.result).toBeUndefined()
  })
})

describe("custom provider thinking variants and URL protocol inference", () => {
  test("suggests cross-protocol switches and Google /v1beta without rewriting non-root custom paths", () => {
    expect(suggestBaseURLNormalization("https://relay.example.com/v1/chat/completions", "responses")).toEqual({
      suggested: "https://relay.example.com/v1",
      reason: "endpoint-suffix",
      inferredProtocol: "chat",
    })
    expect(suggestBaseURLNormalization("https://relay.example.com/v1/responses", "chat")).toEqual({
      suggested: "https://relay.example.com/v1",
      reason: "endpoint-suffix",
      inferredProtocol: "responses",
    })
    expect(suggestBaseURLNormalization("https://relay.example.com/anthropic", "chat")).toEqual({
      suggested: "https://relay.example.com/anthropic",
      reason: "protocol-switch",
      inferredProtocol: "messages",
    })
    expect(
      suggestBaseURLNormalization(
        "https://relay.example.com/v1beta/models/gemini-2.5-flash:streamGenerateContent",
        "chat",
      ),
    ).toEqual({
      suggested: "https://relay.example.com/v1beta",
      reason: "endpoint-suffix",
      inferredProtocol: "google",
    })
    expect(suggestBaseURLNormalization("https://relay.example.com", "google")).toEqual({
      suggested: "https://relay.example.com/v1beta",
      reason: "missing-v1",
    })
    expect(suggestBaseURLNormalization("https://relay.example.com/anthropic", "messages")).toBeUndefined()
    expect(suggestBaseURLNormalization("https://relay.example.com/v1beta", "google")).toBeUndefined()
  })

  test("maps four provider packages including both Responses aliases and built-in packages", () => {
    expect(protocolFromPackage("@omnixa/ai/providers/openai-compatible")).toBe("chat")
    expect(protocolFromPackage("@omnixa/ai/providers/openai-compatible/responses")).toBe("responses")
    expect(protocolFromPackage("@omnixa/ai/providers/openai-compatible-responses")).toBe("responses")
    expect(protocolFromPackage("@omnixa/ai/providers/anthropic-compatible")).toBe("messages")
    expect(protocolFromPackage("@omnixa/ai/providers/google")).toBe("google")
    expect(protocolFromPackage("@omnixa/ai/providers/openai")).toBe("responses")
    expect(protocolFromPackage("@omnixa/ai/providers/openai/responses")).toBe("responses")
    expect(protocolFromPackage("@omnixa/ai/providers/anthropic")).toBe("messages")
    expect(protocolFromPackage("@omnixa/ai/providers/deepseek")).toBeUndefined()
    expect(editableProtocolFromPackage("@omnixa/ai/providers/openai-compatible")).toBe("chat")
    expect(editableProtocolFromPackage("@omnixa/ai/providers/openai-compatible-responses")).toBe("responses")
    expect(editableProtocolFromPackage("@omnixa/ai/providers/anthropic-compatible")).toBe("messages")
    expect(editableProtocolFromPackage("@omnixa/ai/providers/google")).toBe("google")
    expect(editableProtocolFromPackage("@omnixa/ai/providers/openai")).toBeUndefined()
    expect(editableProtocolFromPackage("@omnixa/ai/providers/openai/responses")).toBeUndefined()
    expect(editableProtocolFromPackage("@omnixa/ai/providers/anthropic")).toBeUndefined()
    expect(editableProtocolFromPackage("@omnixa/ai/providers/deepseek")).toBeUndefined()
  })

  test("keeps the authored alias package when its protocol stays selected and rewrites it on a protocol switch", () => {
    const alias = validateCustomProvider({
      form: baseForm({ protocol: "responses" }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
      definition: { package: "@omnixa/ai/providers/openai-compatible-responses" },
    })
    expect(alias.result?.definition.package).toBe("@omnixa/ai/providers/openai-compatible-responses")

    const switched = validateCustomProvider({
      form: baseForm({ protocol: "messages" }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
      definition: { package: "@omnixa/ai/providers/openai-compatible-responses" },
    })
    expect(switched.result?.definition.package).toBe("@omnixa/ai/providers/anthropic-compatible")
  })

  test("preserves non-editable and undeclared packages when editing an existing provider", () => {
    for (const definition of [{ package: "@omnixa/ai/providers/deepseek" }, { name: "Relay" }]) {
      const output = validateCustomProvider({
        form: baseForm({ protocol: undefined, baseURL: "" }),
        t,
        existingProviderIDs: new Set(["relay"]),
        editingProviderID: "relay",
        definition,
      })
      expect(output.err.baseURL).toBeUndefined()
      expect(output.result).toBeDefined()
      expect(output.result!.definition).not.toHaveProperty("package")
    }
  })

  test("builds low-to-high protocol variants with Responses alignment and Gemini budget zero", () => {
    expect(buildProtocolVariants("chat", ["high", "low"])).toEqual([
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "high", settings: { reasoningEffort: "high" } },
    ])
    expect(buildProtocolVariants("responses", ["none", "high"])).toEqual([
      {
        id: "none",
        settings: { reasoningEffort: "none", reasoningSummary: "auto", include: ["reasoning.encrypted_content"] },
      },
      {
        id: "high",
        settings: { reasoningEffort: "high", reasoningSummary: "auto", include: ["reasoning.encrypted_content"] },
      },
    ])
    expect(buildProtocolVariants("messages", ["none", "max"])).toEqual([
      { id: "none", settings: { thinking: { type: "disabled" } } },
      { id: "max", settings: { thinking: { type: "adaptive", display: "summarized" }, effort: "max" } },
    ])
    expect(buildProtocolVariants("google", ["none", "minimal", "high"])).toEqual([
      { id: "none", settings: { thinkingConfig: { includeThoughts: false, thinkingBudget: 0 } } },
      { id: "minimal", settings: { thinkingConfig: { includeThoughts: true, thinkingLevel: "minimal" } } },
      { id: "high", settings: { thinkingConfig: { includeThoughts: true, thinkingLevel: "high" } } },
    ])
    expect(buildProtocolVariants(undefined, ["low"])).toEqual([])
  })

  const baseForm = (overrides: Record<string, unknown> = {}) => ({
    providerID: "relay",
    name: "Relay",
    baseURL: "https://relay.example.com/v1",
    protocol: "chat" as const,
    credentialAction: "keep" as const,
    credentialID: "",
    apiKey: "",
    models: [{ row: "m0", id: "chat", name: "Chat", err: {}, overrides: {} }],
    headers: [],
    err: {},
    ...overrides,
  })

  test("serializes four thinking states and only unsets when switching back to auto", () => {
    const custom = validateCustomProvider({
      form: baseForm({
        models: [
          {
            row: "m0",
            id: "chat",
            name: "Chat",
            err: {},
            overrides: { thinkingMode: "custom" as const, thinkingLevels: ["high", "low"] },
          },
        ],
      }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
    })
    expect(custom.result?.definition.models?.chat).toMatchObject({
      variants: [
        { id: "low", settings: { reasoningEffort: "low" } },
        { id: "high", settings: { reasoningEffort: "high" } },
      ],
      variantsMode: "replace",
    })

    const hidden = validateCustomProvider({
      form: baseForm({
        models: [{ row: "m0", id: "chat", name: "Chat", err: {}, overrides: { thinkingMode: "hidden" as const } }],
      }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
    })
    expect(hidden.result?.definition.models?.chat).toMatchObject({ variants: [], variantsMode: "replace" })
    expect(hidden.result?.unset).toEqual([])

    const preserve = validateCustomProvider({
      form: baseForm({
        models: [
          {
            row: "m0",
            id: "chat",
            name: "Chat",
            err: {},
            overrides: { thinkingMode: "preserve" as const, preservedVariantCount: 2 },
          },
        ],
      }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
      definition: {
        models: {
          chat: {
            variants: [{ id: "fast", settings: { reasoningEffort: "low" } }],
            variantsMode: "merge" as const,
          },
        },
      },
    })
    expect(preserve.result?.definition.models?.chat).not.toHaveProperty("variants")
    expect(preserve.result?.definition.models?.chat).not.toHaveProperty("variantsMode")
    expect(preserve.result?.unset).toEqual([])

    const auto = validateCustomProvider({
      form: baseForm({
        models: [{ row: "m0", id: "chat", name: "Chat", err: {}, overrides: { thinkingMode: "auto" as const } }],
      }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
      definition: {
        models: {
          chat: {
            variants: [{ id: "fast", settings: { reasoningEffort: "low" } }],
            variantsMode: "replace" as const,
          },
        },
      },
    })
    expect(auto.result?.unset).toEqual([
      ["models", "chat", "variants"],
      ["models", "chat", "variantsMode"],
    ])
    const autoClean = validateCustomProvider({
      form: baseForm({
        models: [{ row: "m0", id: "chat", name: "Chat", err: {}, overrides: { thinkingMode: "auto" as const } }],
      }),
      t,
      existingProviderIDs: new Set(["relay"]),
      editingProviderID: "relay",
    })
    expect(autoClean.result?.unset).toEqual([])
  })

  test("derives a display name and provider ID from the base URL host when left empty on creation", () => {
    const result = validateCustomProvider({
      form: baseForm({ providerID: "", name: "", baseURL: "https://gateway.example.test/v1" }),
      t,
      existingProviderIDs: new Set(["gateway-example-test"]),
    })
    expect(result.result?.name).toBe("gateway.example.test")
    expect(result.result?.providerID).toBe("gateway-example-test-2")
  })

  test("protects legacy variants in preserve mode and only changes them on explicit switches", () => {
    const legacyShape = {
      variants: [{ id: "low", settings: { reasoningEffort: "low" } }],
    }
    expect(modelOverridesFromDefinition(legacyShape, "chat")).toMatchObject({
      thinkingMode: "preserve",
      preservedVariantCount: 1,
    })
    expect(modelOverridesFromDefinition({ variants: [] }, "chat")).toMatchObject({
      thinkingMode: "preserve",
      preservedVariantCount: 0,
    })
    expect(modelOverridesFromDefinition({ variantsMode: "merge", variants: [] }, "chat")).toMatchObject({
      thinkingMode: "preserve",
    })
    expect(modelOverridesFromDefinition({ variantsMode: "replace", variants: [] }, "chat")).toMatchObject({
      thinkingMode: "hidden",
    })
    expect(
      modelOverridesFromDefinition(
        { variantsMode: "replace", variants: [{ id: "low", settings: { reasoningEffort: "low" } }] },
        "chat",
      ),
    ).toMatchObject({ thinkingMode: "custom", thinkingLevels: ["low"] })
    expect(
      modelOverridesFromDefinition(
        { variantsMode: "replace", variants: [{ id: "low", settings: { reasoningEffort: "low" } }] },
        undefined,
      ),
    ).toMatchObject({ thinkingMode: "preserve" })
    expect(
      modelOverridesFromDefinition(
        {
          variantsMode: "replace",
          variants: [
            {
              id: "low",
              settings: { reasoningEffort: "low", thinking: { type: "enabled", budgetTokens: 1024 } },
            },
          ],
        },
        "chat",
      ),
    ).toMatchObject({ thinkingMode: "preserve" })

    const info: ProviderDefinitionInfo = {
      providerID: "relay",
      definition: { package: "@omnixa/ai/providers/openai-compatible", models: { chat: legacyShape } },
      source: { scope: "global", path: "/tmp/omnixa.jsonc" },
      redactedPaths: [],
      inherited: [],
      connections: [],
    }
    const draftFromLegacy = createModelOverrideDraft("Chat", modelOverridesFromDefinition(legacyShape, "chat"))
    const keep = buildSingleModelOverridePatch({
      info,
      modelID: "chat",
      draft: draftFromLegacy,
      protocol: "chat",
      t,
    })
    expect(keep.patch?.set?.models?.chat).not.toHaveProperty("variants")
    expect(keep.patch?.set?.models?.chat).not.toHaveProperty("variantsMode")
    expect(keep.patch?.unset).toBeUndefined()

    const switchedAuto = buildSingleModelOverridePatch({
      info,
      modelID: "chat",
      draft: { ...draftFromLegacy, thinkingMode: "auto" },
      protocol: "chat",
      t,
    })
    expect(switchedAuto.patch?.unset).toEqual([
      ["models", "chat", "variants"],
      ["models", "chat", "variantsMode"],
    ])

    const switchedCustom = buildSingleModelOverridePatch({
      info,
      modelID: "chat",
      draft: { ...draftFromLegacy, thinkingMode: "custom", thinkingLevels: ["low", "high"] },
      protocol: "chat",
      t,
    })
    expect(switchedCustom.patch?.set?.models?.chat).toMatchObject({
      variantsMode: "replace",
      variants: [
        { id: "low", settings: { reasoningEffort: "low" } },
        { id: "high", settings: { reasoningEffort: "high" } },
      ],
    })
  })

  test("counts thinking mode overrides", () => {
    expect(countModelOverrides("", { tools: "auto", thinkingMode: "hidden" })).toBe(1)
    expect(countModelOverrides("", { tools: "auto", thinkingMode: "auto" })).toBe(0)
  })
})
