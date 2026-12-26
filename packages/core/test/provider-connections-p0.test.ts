import { expect } from "bun:test"
import { Config } from "@omnixa/core/config"
import { ConfigProviderPlugin } from "@omnixa/core/config/plugin/provider"
import { Credential } from "@omnixa/core/credential"
import { Bus } from "@omnixa/core/bus"
import { Integration } from "@omnixa/core/integration"
import { Model } from "@omnixa/core/model"
import { ModelsDev } from "@omnixa/core/models-dev"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHost } from "@omnixa/core/plugin/host"
import { Provider } from "@omnixa/core/provider"
import { ProviderDiscovery } from "@omnixa/core/provider/discovery"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Document, Info } from "@omnixa/schema/config"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "./lib/effect"
import { makePluginTestLayerWith } from "./plugin/fixture"

const it = testEffect(
  ProviderDiscovery.layer.pipe(
    Layer.provideMerge(makePluginTestLayerWith(ModelsDev.configured({ fetch: false, snapshot: false }))),
  ),
)

const providerID = Provider.ID.make("p0-connection-fixture")
const integrationID = Integration.ID.make(providerID)

const authorizationA = "Bearer p0-account-a"
const authorizationB = "Bearer p0-account-b"

const accountOf = (authorization: string | null) =>
  authorization === authorizationA ? ("A" as const) : authorization === authorizationB ? ("B" as const) : undefined

const server = (fetch: (request: Request) => Response | Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch })),
    (running) => Effect.promise(() => running.stop(true)),
  )

const definition = (baseURL: string, extra: Record<string, unknown> = {}) =>
  Schema.decodeUnknownSync(ConfigProvider.Info)({
    package: "@omnixa/ai/providers/openai-compatible",
    settings: { baseURL },
    ...extra,
  })

const configure = Effect.fnUntraced(function* (value: ConfigProvider.Info) {
  const config = yield* Config.Test
  yield* config.setEntries([
    new Document({ type: "document", info: Schema.decodeUnknownSync(Info)({ providers: { [providerID]: value } }) }),
  ])
  const discovery = yield* ProviderDiscovery.Service
  yield* discovery.sync()
})

it.live("connection model membership round-trips without changing the platform or another account", () =>
  Effect.gen(function* () {
    const baseURL = "http://127.0.0.1:9/v1"
    const ctx = yield* setup(definition(baseURL, { discovery: { enabled: false }, models: { shared: {} } }))
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    yield* configure(
      definition(baseURL, {
        discovery: { enabled: false },
        models: { shared: {} },
        connections: {
          ["credential:" + ctx.credentialA.id]: { models: { shared: {}, "a-only": {} } },
          ["credential:" + ctx.credentialB.id]: { models: { shared: {}, "b-only": {} } },
        },
      }),
    )
    yield* providers.reload()
    yield* models.reload()
    expect(
      (yield* models.available({ providerID, connection: ctx.connectionA })).map((model) => model.id).sort(),
    ).toEqual([Model.ID.make("a-only"), Model.ID.make("shared")])
    expect(
      (yield* models.available({ providerID, connection: ctx.connectionB })).map((model) => model.id).sort(),
    ).toEqual([Model.ID.make("b-only"), Model.ID.make("shared")])
    expect(
      (yield* models.available())
        .filter((model) => model.providerID === providerID)
        .map((model) => model.id)
        .sort(),
    ).toEqual([Model.ID.make("a-only"), Model.ID.make("shared")])

    yield* configure(
      definition(baseURL, {
        discovery: { enabled: false },
        models: { shared: {} },
        connections: {
          ["credential:" + ctx.credentialA.id]: { models: { "a-only": {} } },
          ["credential:" + ctx.credentialB.id]: { models: { "b-only": {} } },
        },
      }),
    )
    yield* providers.reload()
    yield* models.reload()
    expect((yield* models.available({ providerID, connection: ctx.connectionA })).map((model) => model.id)).toEqual([
      Model.ID.make("a-only"),
    ])
    expect((yield* models.available({ providerID, connection: ctx.connectionB })).map((model) => model.id)).toEqual([
      Model.ID.make("b-only"),
    ])

    yield* configure(
      definition(baseURL, {
        discovery: { enabled: false },
        models: { shared: {} },
        connections: { ["credential:" + ctx.credentialB.id]: { models: {} } },
      }),
    )
    yield* providers.reload()
    yield* models.reload()
    expect((yield* models.available({ providerID, connection: ctx.connectionA })).map((model) => model.id)).toEqual([
      Model.ID.make("shared"),
    ])
    expect(yield* models.available({ providerID, connection: ctx.connectionB })).toEqual([])
    const config = yield* Config.Service
    const document = (yield* config.entries()).find((entry) => entry.type === "document")
    expect(document?.type === "document" && Object.keys(document.info.providers?.[providerID]?.models ?? {})).toEqual([
      "shared",
    ])
  }),
)

it.live("connection model overrides keep same-ID capabilities limits and variants independent", () =>
  Effect.gen(function* () {
    const baseURL = "http://127.0.0.1:9/v1"
    const ctx = yield* setup(definition(baseURL, { discovery: { enabled: false }, models: { shared: {} } }))
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    yield* configure(
      definition(baseURL, {
        discovery: { enabled: false },
        models: { shared: { limit: { context: 64_000 } } },
        connections: {
          ["credential:" + ctx.credentialA.id]: {
            models: {
              shared: {
                limit: { context: 128_000, output: 16_000 },
                capabilities: { input: ["text"], tools: false },
                variantsMode: "replace",
                variants: [{ id: "low", settings: { reasoningEffort: "low" } }],
              },
            },
          },
          ["credential:" + ctx.credentialB.id]: {
            models: {
              shared: {
                limit: { context: 1_000_000, output: 128_000 },
                capabilities: { input: ["text", "image"], tools: true },
                variantsMode: "replace",
                variants: [{ id: "high", settings: { reasoningEffort: "deep-v2" } }],
              },
            },
          },
        },
      }),
    )
    yield* providers.reload()
    yield* models.reload()
    const a = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA)
    const b = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionB)
    expect(a?.limit).toMatchObject({ context: 128_000, output: 16_000 })
    expect(b?.limit).toMatchObject({ context: 1_000_000, output: 128_000 })
    expect(a?.capabilities).toMatchObject({ input: ["text"], tools: false })
    expect(b?.capabilities).toMatchObject({ input: ["text", "image"], tools: true })
    expect(a?.variants).toMatchObject([{ id: "low", settings: { reasoningEffort: "low" } }])
    expect(b?.variants).toMatchObject([{ id: "high", settings: { reasoningEffort: "deep-v2" } }])
    expect(b?.sourceRevision).not.toBe(a?.sourceRevision)
    expect((yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision).toBe(
      a?.sourceRevision,
    )
  }),
)

const setup = Effect.fnUntraced(function* (value: ConfigProvider.Info) {
  yield* configure(value)
  const plugins = yield* Plugin.Service
  const credentials = yield* Credential.Service
  const models = yield* Model.Service
  const host = yield* PluginHost.make(plugins)
  yield* ConfigProviderPlugin.Plugin.effect(host)
  const credentialA = yield* credentials.create({
    integrationID,
    value: Credential.Key.make({ type: "key", key: "p0-account-a" }),
  })
  const credentialB = yield* credentials.create({
    integrationID,
    activate: false,
    value: Credential.Key.make({ type: "key", key: "p0-account-b" }),
  })
  const discovery = yield* ProviderDiscovery.Service
  yield* discovery.start()
  yield* models.reload()
  return {
    discovery,
    credentialA,
    credentialB,
    connectionA: { type: "credential" as const, id: credentialA.id },
    connectionB: { type: "credential" as const, id: credentialB.id },
  }
})

it.live(
  "explicit connection views distinguish overlapping members, exclusive discovery candidates, and per-account metadata",
  () =>
    Effect.gen(function* () {
      const requests: Array<{ url: string; account: "A" | "B" }> = []
      const rejected: Array<{ url: string; account: "unknown" }> = []
      const running = yield* server((request) => {
        const authorization = request.headers.get("authorization")
        const account = accountOf(authorization)
        if (!account) {
          rejected.push({ url: request.url, account: "unknown" })
          return new Response("Unknown fixture credential", { status: 401 })
        }
        requests.push({ url: request.url, account })
        const models =
          account === "A"
            ? [
                {
                  id: "shared",
                  metadata: {
                    limit: { context: 128_000, output: 16_000 },
                    capabilities: { input: ["text"], tools: false },
                  },
                },
                { id: "mini", metadata: { limit: { context: 64_000, output: 8_000 } } },
              ]
            : [
                {
                  id: "shared",
                  metadata: {
                    limit: { context: 1_000_000, output: 128_000 },
                    capabilities: { input: ["text", "image"], tools: true },
                  },
                },
                { id: "b-only", metadata: { limit: { context: 200_000, output: 32_000 } } },
              ]
        return Response.json({ data: models })
      })
      const ctx = yield* setup(
        definition(`${running.url}v1`, {
          models: {
            shared: { modelID: "shared", variants: [{ id: "low", settings: { reasoningEffort: "low" } }] },
            mini: { modelID: "mini" },
          },
        }),
      )
      const catalogA = yield* ctx.discovery.refresh({ providerID, connection: ctx.connectionA })
      const catalogB = yield* ctx.discovery.refresh({ providerID, connection: ctx.connectionB })

      expect(rejected).toEqual([])
      expect(requests.map((request) => request.account).sort()).toEqual(["A", "B"])

      // Discovery candidates are the upstream inventory; managed members are the shared authored models.
      expect(catalogA.candidates.map((model) => model.id)).toEqual([Model.ID.make("shared"), Model.ID.make("mini")])
      expect(catalogB.candidates.map((model) => model.id)).toEqual([Model.ID.make("shared"), Model.ID.make("b-only")])
      expect(catalogA.managed.map((member) => [member.modelID, member.membership])).toEqual([
        [Model.ID.make("shared"), "present"],
        [Model.ID.make("mini"), "present"],
      ])
      expect(catalogB.managed.map((member) => [member.modelID, member.membership])).toEqual([
        [Model.ID.make("shared"), "present"],
        [Model.ID.make("mini"), "absent"],
      ])
      expect(catalogA.candidates.find((model) => model.id === Model.ID.make("shared"))?.managedRefs).toEqual([
        Model.Ref.make({ providerID, id: Model.ID.make("shared") }),
      ])
      expect(catalogB.candidates.find((model) => model.id === Model.ID.make("shared"))?.managedRefs).toEqual([
        Model.Ref.make({ providerID, id: Model.ID.make("shared") }),
      ])
      expect(catalogB.candidates.find((model) => model.id === Model.ID.make("b-only"))?.managedRefs).toEqual([])

      const models = yield* Model.Service
      const viewA = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA)
      const viewB = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionB)
      expect(viewA).toMatchObject({
        capabilities: { input: ["text"], tools: false },
        limit: { context: 128_000, output: 16_000 },
      })
      expect(viewB).toMatchObject({
        capabilities: { input: ["text", "image"], tools: true },
        limit: { context: 1_000_000, output: 128_000 },
      })
      expect(yield* models.get(providerID, Model.ID.make("b-only"), ctx.connectionB)).toBeUndefined()
      // The catalog list still reads the shared definition: B-only discovery is not an added model.
      expect((yield* models.available({ providerID, connection: ctx.connectionB })).map((model) => model.id)).toEqual([
        Model.ID.make("shared"),
        Model.ID.make("mini"),
      ])
      // Both accounts inherit the platform variants until a connection overrides them.
      expect(viewA?.variants.map((variant) => variant.id)).toEqual([Model.VariantID.make("low")])
      expect(viewB?.variants.map((variant) => variant.id)).toEqual([Model.VariantID.make("low")])
    }),
)

it.live("execution source revisions follow the selected credential generation and effective endpoint", () =>
  Effect.gen(function* () {
    const ctx = yield* setup(definition("http://127.0.0.1:9/v1", { models: { shared: {} } }))
    const models = yield* Model.Service
    const credentials = yield* Credential.Service
    const a = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA)
    const b = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionB)
    expect(a?.sourceRevision).toBeString()
    expect(b?.sourceRevision).toBeString()
    expect(a?.sourceRevision).not.toBe(b?.sourceRevision)
    yield* credentials.update(ctx.credentialB.id, { label: "Renamed B" })
    expect((yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionB))?.sourceRevision).toBe(
      b?.sourceRevision,
    )
    yield* credentials.update(ctx.credentialB.id, {
      value: Credential.Key.make({ type: "key", key: "p0-account-b-updated" }),
    })
    expect((yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionB))?.sourceRevision).not.toBe(
      b?.sourceRevision,
    )
    expect((yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision).toBe(
      a?.sourceRevision,
    )
    const providers = yield* Provider.Service
    yield* providers.transform((editor) =>
      editor.update(providerID, (provider) => {
        provider.settings = { ...provider.settings, baseURL: "http://127.0.0.1:9/v2" }
      }),
    )
    const changed = yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA)
    expect(changed?.sourceRevision).not.toBe(a?.sourceRevision)
    expect(changed?.sourceRevision).toMatch(/^[a-f0-9]{64}$/)
    expect(JSON.stringify(changed?.sourceRevision)).not.toContain("p0-account")
  }),
)

it.live("embedded authorization changes use fresh source identities when a previous value returns", () =>
  Effect.gen(function* () {
    const ctx = yield* setup(
      definition("http://127.0.0.1:9/v1", {
        headers: { authorization: "fixture-inline-a" },
        models: { shared: {} },
      }),
    )
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    const a = (yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision
    yield* providers.transform((editor) =>
      editor.update(providerID, (provider) => {
        provider.headers = { authorization: "fixture-inline-b" }
      }),
    )
    const b = (yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision
    yield* providers.transform((editor) =>
      editor.update(providerID, (provider) => {
        provider.headers = { authorization: "fixture-inline-a" }
      }),
    )
    const restored = (yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision
    expect(a).toBeString()
    expect(b).not.toBe(a)
    expect(restored).not.toBe(a)
    expect(restored).not.toBe(b)
    expect((yield* models.get(providerID, Model.ID.make("shared"), ctx.connectionA))?.sourceRevision).toBe(restored)
  }),
)

it.live("publishes a catalog refresh when only an observed inactive connection changes", () =>
  Effect.gen(function* () {
    const ctx = yield* setup(
      definition("http://127.0.0.1:9/v1", { discovery: { enabled: false }, models: { shared: {} } }),
    )
    const models = yield* Model.Service
    const credentials = yield* Credential.Service
    const bus = yield* Bus.Service
    const activeBefore = yield* models.available()
    const inactiveBefore = yield* models.available({ providerID, connection: ctx.connectionB })
    yield* models.reload()
    const changes: string[] = []
    const unsubscribe = yield* bus.listen((event) =>
      Effect.sync(() => {
        if (event.type === Model.Event.Updated.type) changes.push(event.type)
      }),
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    yield* credentials.update(ctx.credentialB.id, {
      value: Credential.Key.make({ type: "key", key: "new-inactive-account" }),
    })
    yield* models.reload()
    const inactiveAfter = yield* models.available({ providerID, connection: ctx.connectionB })
    expect(inactiveAfter[0]?.sourceRevision).not.toBe(inactiveBefore[0]?.sourceRevision)
    expect(yield* models.available()).toEqual(activeBefore)
    expect(changes.length).toBeGreaterThan(0)
  }),
)
