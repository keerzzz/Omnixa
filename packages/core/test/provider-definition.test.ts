import { describe, expect } from "bun:test"
import path from "path"
import { parse } from "jsonc-parser"
import { Context, Deferred, Effect, Fiber, Layer, Exit, Cause } from "effect"
import { SqlError, ConnectionError } from "effect/sql/SqlError"
import { Config } from "@omnixa/core/config"
import { ConfigProviderFile } from "@omnixa/core/config/provider-file"
import { ConfigProviderPlugin } from "@omnixa/core/config/plugin/provider"
import { ConfigPolicyPlugin } from "@omnixa/core/config/plugin/policy"
import { ProviderDefinition } from "@omnixa/core/provider/definition"
import { ProviderDiscovery } from "@omnixa/core/provider/discovery"
import { Credential } from "@omnixa/core/credential"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { Integration } from "@omnixa/core/integration"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHost } from "@omnixa/core/plugin/host"
import { Provider } from "@omnixa/core/provider"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { ModelsDev } from "@omnixa/core/models-dev"
import { WellKnown } from "@omnixa/core/wellknown"
import { Location } from "@omnixa/core/location"
import { AbsolutePath } from "@omnixa/schema/schema"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { emptyWellknownNode } from "./fixture/config-nodes"
import { location } from "./fixture/location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { it, awaitWithTimeout } from "./lib/effect"
import { makePluginTestLayerWith } from "./plugin/fixture"

const decode = <T extends { readonly target: { readonly scope: string; readonly path: string } }>(input: T) =>
  ProviderDefinition.decodeSave({ ...input, target: { scope: input.target.scope, path: input.target.path } })
const providerID = Provider.ID.make("manual")
const editable = {
  name: "Manual",
  package: "@omnixa/ai/providers/openai-compatible",
  settings: { baseURL: "http://127.0.0.1:8899/v1" },
  models: { chat: { modelID: Model.ID.make("api-chat"), name: "Chat" } },
}

function configLayer(directory: string, globalDirectory: string, options: Config.Options = {}) {
  return AppNodeBuilder.build(Config.node, [
    Config.node.replace(Config.configured(options)),
    Location.node.replace(Layer.succeed(Location.Service, location({ directory: AbsolutePath.make(directory) }))),
    Global.node.replace(
      Global.layerWith({
        config: globalDirectory,
        home: path.join(globalDirectory, "home"),
        data: path.join(globalDirectory, "data"),
        state: path.join(globalDirectory, "state"),
        cache: path.join(globalDirectory, "cache"),
        tmp: path.join(globalDirectory, "tmp"),
        bin: path.join(globalDirectory, "bin"),
        log: path.join(globalDirectory, "log"),
        repos: path.join(globalDirectory, "repos"),
      }),
    ),
    Database.node.replace(Database.configured({ path: ":memory:" })),
    WellKnown.node.replace(emptyWellknownNode),
    Watcher.node.replace(Watcher.testLayer),
  ])
}

const withConfigured = <A, E, R>(
  directory: string,
  globalDirectory: string,
  body: Effect.Effect<A, E, R>,
  options: Config.Options = {},
  preset?: Parameters<Provider.Editor["add"]>[0],
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(configLayer(directory, globalDirectory, options))
    const config = Context.get(context, Config.Service)
    if (preset) {
      const integrations = yield* Integration.Service
      const providers = yield* Provider.Service
      yield* integrations.transform((editor) =>
        editor.method.update({
          integrationID: preset.info.integrationID ?? Integration.ID.make(preset.info.id),
          method: { type: "key", label: "Preset API Key" },
        }),
      )
      yield* providers.transform((editor) => editor.add(preset))
    }
    const host = yield* PluginHost.make(yield* Plugin.Service)
    yield* ConfigProviderPlugin.Plugin.effect(host).pipe(Effect.provideService(Config.Service, config))
    yield* ConfigPolicyPlugin.Plugin.effect(host).pipe(Effect.provideService(Config.Service, config))
    return yield* body.pipe(Effect.provideService(Config.Service, config))
  }).pipe(Effect.provide(makePluginTestLayerWith(ModelsDev.configured({ fetch: false, snapshot: false }))))

const target = Effect.fnUntraced(function* (scope: "global" | "project") {
  const selected = (yield* ProviderDefinition.get()).targets.find((item) => item.scope === scope && item.preferred)
  if (!selected) return yield* Effect.die(new Error(`Missing ${scope} target`))
  return selected
})

describe("ProviderDefinition", () => {
  it.live("keeps the first complete shared definition under platform adoption with a local connection patch", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const credentials = yield* Credential.Service
          const integrations = yield* Integration.Service
          const providers = yield* Provider.Service
          const config = yield* Config.Service
          const a = yield* credentials.create({
            integrationID: Integration.ID.make(providerID),
            value: Credential.Key.make({ type: "key", key: "shared-first-account-a" }),
          })
          const b = yield* credentials.create({
            integrationID: Integration.ID.make(providerID),
            value: Credential.Key.make({ type: "key", key: "shared-first-account-b" }),
            activate: false,
          })
          const phases: string[] = []
          const saved = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "shared-first-complete",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: editable },
              connection: { type: "credential", id: b.id },
              connectionPatch: { set: { modelsMode: "explicit", models: { chat: {} } } },
              credential: { type: "keep" },
            }),
          ).pipe(
            Effect.provideService(Provider.Service, {
              ...providers,
              reload: () =>
                Effect.gen(function* () {
                  const definition = (yield* config.provider!.list()).definitions.find(
                    (item) => item.providerID === providerID,
                  )!.definition
                  phases.push(definition.adoption!.phase)
                  expect(definition.adoption?.submissionID).toBe("shared-first-complete")
                  expect(definition.connections?.["credential:" + b.id]?.adoption).toBeUndefined()
                  yield* providers.reload()
                  if (definition.adoption?.phase === "ready") return
                  const forA = yield* providers.snapshot({
                    providerID,
                    connection: { type: "credential", id: a.id },
                  })
                  const forB = yield* providers.snapshot({
                    providerID,
                    connection: { type: "credential", id: b.id },
                  })
                  expect(forA.available.some((item) => item.provider.id === providerID)).toBe(false)
                  expect(forB.available.some((item) => item.provider.id === providerID)).toBe(false)
                }),
            }),
          )
          expect(phases[0]).toBe("applying")
          expect(phases.at(-1)).toBe("ready")
          expect(saved.catalog.status).toBe("ready")
          expect(saved.info?.definition.package).toBe(editable.package)
          expect(saved.info?.definition.models?.chat.modelID).toBe(editable.models.chat.modelID)
          expect(yield* integrations.connection.active(Integration.ID.make(providerID))).toMatchObject({ id: a.id })
        }),
        {},
        {
          info: {
            ...Provider.Info.empty(providerID),
            integrationID: Integration.ID.make(providerID),
            package: editable.package,
          },
          models: [Model.Info.default(providerID, Model.ID.make("chat"))],
        },
      )
    }),
  )

  it.live("authors only a connection patch when disabling and restoring a preset without a local definition", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      const presetID = Provider.ID.make("preset")
      const integrationID = Integration.ID.make(presetID)
      const modelID = Model.ID.make("preset-chat")
      const model = {
        ...Model.Info.default(presetID, modelID),
        name: "Preset chat",
        limit: { context: 1_000_000, output: 128_000 },
      }
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const credentials = yield* Credential.Service
          const integrations = yield* Integration.Service
          const models = yield* Model.Service
          expect((yield* ProviderDefinition.get(presetID)).definitions).toEqual([])
          const accountA = yield* credentials.create({
            integrationID,
            value: Credential.Key.make({ type: "key", key: "preset-account-a" }),
          })
          const accountB = yield* credentials.create({
            integrationID,
            value: Credential.Key.make({ type: "key", key: "preset-account-b" }),
            activate: false,
          })
          const a = { type: "credential" as const, id: accountA.id }
          const b = { type: "credential" as const, id: accountB.id }
          const beforeA = yield* models.get(presetID, modelID, a)
          const beforeB = yield* models.get(presetID, modelID, b)
          expect(beforeB).toMatchObject(model)
          const save = Effect.fnUntraced(function* (
            submissionID: string,
            connection: typeof a,
            set: ConfigProvider.Connection,
          ) {
            const current = yield* target("global")
            return yield* ProviderDefinition.save(
              decode({
                providerID: presetID,
                submissionID,
                target: current,
                expectedDigest: current.digest,
                patch: {},
                connection,
                connectionPatch: { set },
                credential: { type: "keep" },
              }),
            )
          })
          const disabled = yield* save("preset-disable-b", b, { disabled: true })
          expect(disabled.definition.status).toBe("saved")
          expect(disabled.catalog.status).toBe("unavailable")
          expect(Object.keys(disabled.info!.definition)).toEqual(["connections"])
          expect(disabled.info!.definition.connections?.["credential:" + accountB.id]?.disabled).toBe(true)
          expect(yield* models.available({ providerID: presetID, connection: b })).toEqual([])
          expect((yield* models.available({ providerID: presetID, connection: a })).map((item) => item.id)).toEqual([
            modelID,
          ])
          expect((yield* models.get(presetID, modelID, a))?.sourceRevision).toBe(beforeA?.sourceRevision)
          const reopened = Context.get(yield* Layer.build(configLayer(tmp.path, globalDirectory)), Config.Service)
          const authored = (yield* reopened.provider!.list()).definitions.find((item) => item.providerID === presetID)
          expect(Object.keys(authored!.definition)).toEqual(["connections"])
          expect(authored?.definition.connections?.["credential:" + accountB.id]?.disabled).toBe(true)
          const restored = yield* save("preset-restore-b", b, { disabled: false })
          expect(restored.catalog.status).toBe("ready")
          expect((yield* models.available({ providerID: presetID, connection: b })).map((item) => item.id)).toEqual([
            modelID,
          ])
          expect(yield* models.get(presetID, modelID, b)).toMatchObject({
            ...model,
            sourceRevision: beforeB?.sourceRevision,
          })
          yield* save("preset-remove-b", b, { disabled: true, modelsMode: "explicit", models: {} })
          yield* save("preset-restore-empty-b", b, { disabled: false })
          expect(yield* models.available({ providerID: presetID, connection: b })).toEqual([])
          expect((yield* models.available({ providerID: presetID, connection: a })).map((item) => item.id)).toEqual([
            modelID,
          ])
          const removedLast = yield* save("preset-remove-a", a, {
            disabled: true,
            modelsMode: "explicit",
            models: {},
          })
          expect(yield* models.available({ providerID: presetID, connection: a })).toEqual([])
          expect((yield* ProviderDefinition.get(presetID)).definitions).toHaveLength(1)
          expect(Object.keys(removedLast.info!.definition)).toEqual(["connections"])
          expect(yield* integrations.connection.active(integrationID)).toMatchObject({ id: accountA.id })
          expect(yield* credentials.list(integrationID)).toHaveLength(2)
        }),
        {},
        {
          info: {
            ...Provider.Info.empty(presetID),
            name: "Preset",
            integrationID,
            package: editable.package,
            settings: { baseURL: "http://127.0.0.1:8899/preset/v1" },
          },
          models: [model],
        },
      )
    }),
  )

  it.live("keeps a removed connection explicitly empty through disable restore and re-adoption", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const selected = yield* target("global")
          const initial = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "empty-initial",
              target: selected,
              expectedDigest: selected.digest,
              patch: {
                set: {
                  ...editable,
                  headers: { "Content-Type": "application/json" },
                  models: {
                    ...editable.models,
                    protected: {
                      settings: { apiKey: "empty-shared-model-secret" },
                      headers: { Authorization: "empty-shared-model-header" },
                    },
                  },
                },
              },
              credential: { type: "keep" },
            }),
          )
          const credentials = yield* Credential.Service
          const integrations = yield* Integration.Service
          const models = yield* Model.Service
          const accountA = yield* credentials.create({
            integrationID: Integration.ID.make(providerID),
            value: Credential.Key.make({ type: "key", key: "empty-account-a" }),
          })
          const securedA = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "empty-protect-a",
              target: selected,
              expectedDigest: initial.info!.target!.digest,
              patch: {},
              connection: { type: "credential", id: accountA.id },
              connectionPatch: {
                set: {
                  modelsMode: "inherit",
                  models: {
                    protected: {
                      settings: { authToken: "empty-a-model-secret" },
                      headers: { "X-Account": "empty-a-model-header" },
                    },
                  },
                },
              },
              credential: { type: "keep" },
            }),
          )
          const added = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "empty-add-b",
              target: selected,
              expectedDigest: securedA.info!.target!.digest,
              patch: {},
              connectionPatch: {
                set: {
                  modelsMode: "explicit",
                  models: {
                    chat: {},
                    protected: {
                      settings: { apiKey: "empty-b-model-secret" },
                      headers: { "X-Account": "empty-b-model-header" },
                    },
                    "b-only": {},
                  },
                },
              },
              credential: { type: "create", key: "empty-account-b", activate: false },
            }),
          )
          const connection = added.connection!
          const key = "credential:" + added.credential.credentialID
          const a = { type: "credential" as const, id: accountA.id }
          const beforeA = yield* models.get(providerID, Model.ID.make("chat"), a)
          const beforeB = yield* models.get(providerID, Model.ID.make("chat"), connection)
          expect(beforeB?.sourceRevision).toBeDefined()
          const intent = {
            model: { providerID, id: Model.ID.make("chat"), connection },
            sourceRevision: beforeB?.sourceRevision,
          }
          const save = Effect.fnUntraced(function* (submissionID: string, set: ConfigProvider.Connection) {
            const current = yield* target("global")
            return yield* ProviderDefinition.save(
              decode({
                providerID,
                submissionID,
                target: current,
                expectedDigest: current.digest,
                patch: {},
                connection,
                connectionPatch: { set },
                credential: { type: "keep" },
              }),
            )
          })
          const disabled = yield* save("empty-disable-b", { disabled: true })
          expect(disabled.catalog.status).toBe("unavailable")
          expect(yield* models.available({ providerID, connection })).toEqual([])
          expect(yield* ModelResolver.validateSource(intent).pipe(Effect.result)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "SessionRunnerModel.ModelConfigurationError" },
          })
          const restored = yield* save("empty-restore-b", { disabled: false })
          expect(restored.catalog.status).toBe("ready")
          expect((yield* models.available({ providerID, connection })).map((model) => model.id).sort()).toEqual([
            Model.ID.make("b-only"),
            Model.ID.make("chat"),
            Model.ID.make("protected"),
          ])
          expect(yield* ModelResolver.validateSource(intent).pipe(Effect.isSuccess)).toBe(true)
          const current = yield* target("global")
          const preserved = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "empty-preserve-redacted-b",
              target: current,
              expectedDigest: current.digest,
              patch: { set: { settings: {}, headers: {}, models: {} } },
              connection,
              connectionPatch: { set: { models: { protected: { settings: {}, headers: {} } } } },
              credential: { type: "keep" },
            }),
          )
          yield* save("empty-preserve-implicit-models-b", { models: {} })
          const fs = yield* FSUtil.Service
          const authoredBefore = yield* ConfigProviderFile.read(fs, current, true)
          expect(authoredBefore.definitions[providerID].models?.protected.settings?.apiKey).toBe(
            "empty-shared-model-secret",
          )
          expect(authoredBefore.definitions[providerID].models?.protected.headers?.Authorization).toBe(
            "empty-shared-model-header",
          )
          expect(
            authoredBefore.definitions[providerID].connections?.["credential:" + accountA.id]?.models?.protected
              .settings?.authToken,
          ).toBe("empty-a-model-secret")
          expect(authoredBefore.definitions[providerID].connections?.[key]?.models?.protected.settings?.apiKey).toBe(
            "empty-b-model-secret",
          )
          expect(
            authoredBefore.definitions[providerID].connections?.[key]?.models?.protected.headers?.["X-Account"],
          ).toBe("empty-b-model-header")
          expect(Object.keys(authoredBefore.definitions[providerID].connections![key].models!).sort()).toEqual([
            "b-only",
            "chat",
            "protected",
          ])
          const removed = yield* save("empty-remove-b", { disabled: true, modelsMode: "explicit", models: {} })
          expect(removed.info?.definition.connections?.[key]).toMatchObject({
            disabled: true,
            modelsMode: "explicit",
            models: {},
          })
          expect(Object.keys(removed.info!.definition.connections![key].models!)).toEqual([])
          const reopened = Context.get(yield* Layer.build(configLayer(tmp.path, globalDirectory)), Config.Service)
          expect(
            (yield* reopened.provider!.list()).definitions.find((item) => item.providerID === providerID)?.definition
              .connections?.[key]?.models,
          ).toEqual({})
          yield* save("empty-restore-empty-b", { disabled: false })
          expect(yield* models.available({ providerID, connection })).toEqual([])
          expect(yield* ModelResolver.validateSource(intent).pipe(Effect.isFailure)).toBe(true)
          const readopted = yield* save("empty-readopt-b", {
            disabled: false,
            modelsMode: "explicit",
            models: { chat: {} },
          })
          expect(readopted.connection).toEqual(connection)
          expect((yield* models.available({ providerID, connection })).map((model) => model.id)).toEqual([
            Model.ID.make("chat"),
          ])
          expect((yield* models.get(providerID, Model.ID.make("chat"), a))?.sourceRevision).toBe(
            beforeA?.sourceRevision,
          )
          expect(yield* integrations.connection.active(Integration.ID.make(providerID))).toMatchObject({
            id: accountA.id,
          })
          expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(2)
          expect(Object.keys(readopted.info!.definition.models!).sort()).toEqual(["chat", "protected"])
          const authoredAfter = yield* ConfigProviderFile.read(fs, current, true)
          expect(authoredAfter.definitions[providerID].models?.protected.settings?.apiKey).toBe(
            "empty-shared-model-secret",
          )
          expect(authoredAfter.definitions[providerID].models?.protected.headers?.Authorization).toBe(
            "empty-shared-model-header",
          )
          expect(
            authoredAfter.definitions[providerID].connections?.["credential:" + accountA.id]?.models?.protected.settings
              ?.authToken,
          ).toBe("empty-a-model-secret")
          expect(
            authoredAfter.definitions[providerID].connections?.["credential:" + accountA.id]?.models?.protected
              .headers?.["X-Account"],
          ).toBe("empty-a-model-header")
          expect(authoredAfter.definitions[providerID].connections?.[key]?.models?.protected).toBeUndefined()
          const publicResults = JSON.stringify([
            initial,
            securedA,
            added,
            disabled,
            restored,
            preserved,
            removed,
            readopted,
          ])
          expect(publicResults).not.toContain("empty-shared-model-secret")
          expect(publicResults).not.toContain("empty-shared-model-header")
          expect(publicResults).not.toContain("empty-a-model-secret")
          expect(publicResults).not.toContain("empty-a-model-header")
          expect(publicResults).not.toContain("empty-b-model-secret")
          expect(publicResults).not.toContain("empty-b-model-header")
        }),
      )
    }),
  )

  it.live("binds preview observations only to their captured key and reserved credential instance", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const requests: string[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch: (request) => {
              requests.push(request.headers.get("authorization") === "Bearer preview-fixture-key" ? "B" : "unknown")
              return Response.json({
                data: [{ id: "api-chat", metadata: { limit: { context: 900_000 }, capabilities: { tools: false } } }],
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const discovery = Context.get(yield* Layer.build(ProviderDiscovery.layer), ProviderDiscovery.Service)
          const value = { ...editable, settings: { baseURL: server.url + "v1" } }
          const preview = yield* discovery.preview({
            providerID,
            definition: { type: "new", definition: value },
            credential: { type: "key", key: "preview-fixture-key" },
          })
          const inventory = preview.inventory!
          expect(inventory.proofID).toBeString()
          const seed = {
            identity: inventory.identity,
            inventoryDigest: inventory.digest,
            observedAt: inventory.observedAt,
            metadata: inventory.models[0].metadata,
            proofID: inventory.proofID,
          }
          const candidate = new ConfigProvider.Info({
            ...value,
            models: { chat: new ConfigProvider.Model({ modelID: Model.ID.make("api-chat"), seed }) },
          })
          const input = {
            providerID,
            target: selected,
            candidate,
            key: "preview-fixture-key",
            credentialID: Credential.ID.create(),
            credentialInstanceID: crypto.randomUUID(),
          }
          const bound = yield* discovery.bindSeeds(input)
          expect(bound.chat?.identity).toMatchObject({
            connection: { type: "credential", id: input.credentialID },
            connectionRevision: JSON.stringify([input.credentialInstanceID, 0]),
          })
          expect(yield* discovery.bindSeeds({ ...input, key: "changed-preview-fixture-key" })).toEqual({})
          expect(
            yield* discovery.bindSeeds({
              ...input,
              candidate: new ConfigProvider.Info({
                ...candidate,
                models: {
                  chat: new ConfigProvider.Model({
                    ...candidate.models!.chat,
                    seed: { ...seed, metadata: { limit: { context: 9_000_000 } } },
                  }),
                },
              }),
            }),
          ).toEqual({})
          const cold = Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
          expect(yield* cold.bindSeeds(input)).toEqual({})
          const first = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "preview-base",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: value },
              credential: { type: "keep" },
            }),
          )
          const saving = decode({
            providerID,
            submissionID: "preview-local-b",
            target: selected,
            expectedDigest: first.info!.target!.digest,
            patch: {},
            connectionPatch: { set: { models: candidate.models } },
            credential: { type: "create", key: "preview-fixture-key", activate: false },
          })
          const saved = yield* ProviderDefinition.save(saving).pipe(
            Effect.provideService(ProviderDiscovery.Service, discovery),
          )
          expect(saved.catalog.status).toBe("ready")
          const local = saved.info!.definition.connections!["credential:" + saved.credential.credentialID]
          expect(local.models!.chat.seed?.identity.connection).toEqual(saved.connection)
          const observation = yield* discovery.get({ providerID, connection: saved.connection })
          expect(observation.managed[0].metadata.limit?.context).toBe(900_000)
          expect(observation.managed[0].origins.limit?.context).toBe("seed")
          const restarted = Context.get(
            yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)),
            ProviderDiscovery.Service,
          )
          const retried = yield* ProviderDefinition.save(saving).pipe(
            Effect.provideService(ProviderDiscovery.Service, restarted),
          )
          expect(retried.definition.status).toBe("unchanged")
          expect(retried.credential).toEqual(saved.credential)
          expect(retried.catalog.status).toBe("ready")
          expect(
            retried.info!.definition.connections!["credential:" + saved.credential.credentialID].models!.chat.seed,
          ).toEqual(local.models!.chat.seed)
          const credentials = yield* Credential.Service
          expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(1)
          expect(requests).toEqual(["B"])
          expect(JSON.stringify(saved)).not.toContain("preview-fixture-key")
        }),
      )
    }),
  )

  it.live(
    "adopts only the requested connection without suspending the active account and retries its exact receipt",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const globalDirectory = path.join(tmp.path, "global")
        yield* withConfigured(
          tmp.path,
          globalDirectory,
          Effect.gen(function* () {
            const selected = yield* target("global")
            const initial = yield* ProviderDefinition.save(
              decode({
                providerID,
                submissionID: "local-initial",
                target: selected,
                expectedDigest: selected.digest,
                patch: { set: editable },
                credential: { type: "keep" },
              }),
            )
            const credentials = yield* Credential.Service
            const integrations = yield* Integration.Service
            const providers = yield* Provider.Service
            const models = yield* Model.Service
            const accountA = yield* credentials.create({
              integrationID: Integration.ID.make(providerID),
              label: "Personal",
              value: Credential.Key.make({ type: "key", key: "fixture-local-account-a" }),
            })
            const input = decode({
              providerID,
              submissionID: "local-add-b",
              target: selected,
              expectedDigest: initial.info!.target!.digest,
              patch: {},
              connectionPatch: {
                set: {
                  models: {
                    chat: { limit: { context: 1_000_000, output: 128_000 } },
                    "b-only": {},
                  },
                },
              },
              credential: { type: "create", key: "fixture-local-account-b", label: "Team", activate: false },
            })
            const started = yield* Deferred.make<void>()
            const release = yield* Deferred.make<void>()
            const config = yield* Config.Service
            const observed: string[] = []
            const saving = yield* ProviderDefinition.save(input).pipe(
              Effect.provideService(Credential.Service, {
                ...credentials,
                create: (value) =>
                  Effect.gen(function* () {
                    observed.push(value.id!)
                    const definition = (yield* config.provider!.list()).definitions.find(
                      (item) => item.providerID === providerID,
                    )!.definition
                    expect(definition.adoption?.phase).toBe("ready")
                    expect(definition.connections?.["credential:" + value.id]?.adoption).toMatchObject({
                      phase: "applying",
                      stage: "credential",
                      credentialID: value.id,
                    })
                    yield* Deferred.succeed(started, undefined)
                    yield* Deferred.await(release)
                    return yield* credentials.create(value)
                  }),
              }),
              Effect.forkScoped,
            )
            yield* awaitWithTimeout(Deferred.await(started), "Local credential creation was not reached")
            expect((yield* providers.available()).some((item) => item.id === providerID)).toBe(true)
            expect(yield* integrations.connection.active(Integration.ID.make(providerID))).toMatchObject({
              id: accountA.id,
            })
            expect(
              (yield* models.available({ providerID, connection: { type: "credential", id: accountA.id } })).map(
                (model) => model.id,
              ),
            ).toEqual([Model.ID.make("chat")])
            yield* Deferred.succeed(release, undefined)
            const saved = yield* Fiber.join(saving)
            expect(saved.definition.status).toBe("saved")
            expect(saved.catalog.status).toBe("ready")
            expect(saved.connection).toEqual({ type: "credential", id: saved.credential.credentialID! })
            const connection = saved.connection!
            expect((yield* models.available({ providerID, connection })).map((model) => model.id).sort()).toEqual([
              Model.ID.make("b-only"),
              Model.ID.make("chat"),
            ])
            expect((yield* models.get(providerID, Model.ID.make("chat"), connection))?.limit).toMatchObject({
              context: 1_000_000,
              output: 128_000,
            })
            expect(
              (yield* models.get(providerID, Model.ID.make("chat"), { type: "credential", id: accountA.id }))?.limit
                .context,
            ).not.toBe(1_000_000)
            expect(Object.keys(saved.info!.definition.models!)).toEqual(["chat"])
            const other = yield* credentials.create({
              integrationID: Integration.ID.make(providerID),
              label: "Another",
              value: Credential.Key.make({ type: "key", key: "fixture-local-account-c" }),
            })
            const retried = yield* ProviderDefinition.save(input)
            expect(retried.definition.status).toBe("unchanged")
            expect(retried.connection).toEqual(connection)
            expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(3)
            expect(yield* integrations.connection.active(Integration.ID.make(providerID))).toMatchObject({
              id: other.id,
            })
            expect(observed).toEqual([saved.credential.credentialID!])
            const reopened = Context.get(yield* Layer.build(configLayer(tmp.path, globalDirectory)), Config.Service)
            expect(
              (yield* reopened.provider!.list()).definitions.find((item) => item.providerID === providerID)?.definition
                .connections?.["credential:" + saved.credential.credentialID]?.models,
            ).toHaveProperty("b-only")
            const clear = yield* ProviderDefinition.save(
              decode({
                providerID,
                submissionID: "local-clear-b",
                target: selected,
                expectedDigest: retried.info!.target!.digest,
                patch: {},
                connection,
                connectionPatch: {
                  unset: [
                    ["models", "chat"],
                    ["models", "b-only"],
                  ],
                },
                credential: { type: "keep" },
              }),
            )
            expect(clear.catalog.status).toBe("ready")
            expect(yield* models.available({ providerID, connection })).toEqual([])
            expect(
              (yield* models.available({ providerID, connection: { type: "credential", id: accountA.id } })).map(
                (model) => model.id,
              ),
            ).toEqual([Model.ID.make("chat")])
            expect(JSON.stringify([saved, retried, clear])).not.toContain("fixture-local-account")
          }),
        )
      }),
  )

  Array.of("same", "changed", "proven").forEach((recovery) => {
    it.live(`qualifies preview capabilities when resuming the credential stage (${recovery} key)`, () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const requests: string[] = []
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: (request) => {
                requests.push(request.headers.get("authorization") === "Bearer preview-fixture-key" ? "B" : "unknown")
                return Response.json({
                  data: [{ id: "api-chat", metadata: { limit: { context: 900_000 }, capabilities: { tools: false } } }],
                })
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        yield* withConfigured(
          tmp.path,
          path.join(tmp.path, "global"),
          Effect.gen(function* () {
            const selected = yield* target("global")
            const discovery = Context.get(yield* Layer.build(ProviderDiscovery.layer), ProviderDiscovery.Service)
            const value = { ...editable, settings: { baseURL: server.url + "v1" } }
            const preview = yield* discovery.preview({
              providerID,
              definition: { type: "new", definition: value },
              credential: { type: "key", key: "preview-fixture-key" },
            })
            const inventory = preview.inventory!
            const input = decode({
              providerID,
              submissionID: "cold-preview-recovery",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: value },
              connectionPatch: {
                set: {
                  models: {
                    chat: {
                      modelID: "api-chat",
                      name: "Keep manual name",
                      limit: { output: 12_000 },
                      seed: {
                        identity: inventory.identity,
                        inventoryDigest: inventory.digest,
                        observedAt: inventory.observedAt,
                        metadata: inventory.models[0].metadata,
                        proofID: inventory.proofID,
                      },
                    },
                  },
                },
              },
              credential: { type: "create", key: "preview-fixture-key", activate: false },
            })
            const credentials = yield* Credential.Service
            const failed = yield* ProviderDefinition.save(input).pipe(
              Effect.provideService(ProviderDiscovery.Service, discovery),
              Effect.provideService(Credential.Service, {
                ...credentials,
                create: () =>
                  Effect.die(
                    new SqlError({
                      reason: new ConnectionError({ cause: new Error("fixture credential write interrupted") }),
                    }),
                  ),
              }),
            )
            expect(failed.definition.status).toBe("saved")
            expect(failed.credential.status).toBe("failed")
            expect(yield* credentials.list(Integration.ID.make(providerID))).toEqual([])
            const resumedDiscovery =
              recovery === "proven"
                ? discovery
                : Context.get(yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)), ProviderDiscovery.Service)
            const resumed = yield* ProviderDefinition.save({
              ...input,
              credential: {
                type: "create",
                key: recovery === "changed" ? "different-fixture-key" : "preview-fixture-key",
                activate: false,
              },
            }).pipe(Effect.provideService(ProviderDiscovery.Service, resumedDiscovery))
            expect(resumed.definition.status).not.toBe("conflict")
            expect(resumed.credential.status).toBe("created")
            expect(resumed.connection).toEqual(failed.connection)
            expect(resumed.catalog.status).toBe("ready")
            const observation = yield* resumedDiscovery.get({ providerID, connection: resumed.connection })
            expect(observation.managed[0].metadata.limit).toMatchObject({ output: 12_000 })
            if (recovery === "proven") {
              expect(observation.managed[0].metadata.limit?.context).toBe(900_000)
              expect(observation.managed[0].origins.limit?.context).toBe("seed")
              expect(observation.managed[0].metadata.capabilities?.tools).toBe(false)
            }
            if (recovery !== "proven") {
              expect(observation.managed[0].metadata.limit?.context).not.toBe(900_000)
              expect(observation.managed[0].origins.limit?.context).not.toBe("seed")
              expect(observation.managed[0].origins.capabilities?.tools).not.toBe("seed")
            }
            expect(observation.managed[0].origins.limit?.output).toBe("user")
            expect(
              resumed.info!.definition.connections!["credential:" + resumed.credential.credentialID].models!.chat.name,
            ).toBe("Keep manual name")
            const restarted = Context.get(
              yield* Layer.build(Layer.fresh(ProviderDiscovery.layer)),
              ProviderDiscovery.Service,
            )
            const afterRestart = yield* restarted.get({ providerID, connection: resumed.connection })
            expect(afterRestart.managed[0].metadata.limit?.context).toBe(observation.managed[0].metadata.limit?.context)
            expect(afterRestart.managed[0].origins.limit?.context).toBe(observation.managed[0].origins.limit?.context)
            expect(afterRestart.managed[0].metadata.limit?.output).toBe(12_000)
            expect(requests).toEqual(["B"])
          }),
        )
      }),
    )
  })

  it.live("places a preview for a missing global layer below project and explicit content without writing it", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const config = yield* Config.Service
          const fs = yield* FSUtil.Service
          const global = yield* target("global")
          const project = yield* target("project")
          yield* fs.writeWithDirs(
            project.path,
            '{"providers":{"manual":{"name":"Project","settings":{"baseURL":"http://127.0.0.1:8899/project/v1"}}}}\n',
          )
          yield* config.provider!.reload(project)
          const before = yield* config.entries()
          const preview = yield* config.provider!.list({
            providerID,
            target: global,
            definition: new ConfigProvider.Info(editable),
          })
          const layers = preview.definitions.filter((item) => item.providerID === providerID)
          expect(layers.map((item) => item.source.scope)).toEqual(["global", "project", "virtual"])
          expect(layers.at(-1)?.definition.name).toBe("Content")
          expect(yield* fs.isFile(global.path)).toBe(false)
          expect(yield* config.entries()).toBe(before)
        }),
        { content: '{"providers":{"manual":{"name":"Content"}}}' },
      )
    }),
  )

  it.live("patches global and project JSONC, reopens, and removes only the selected layer", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const fs = yield* FSUtil.Service
          const global = yield* target("global")
          yield* fs.writeWithDirs(
            global.path,
            '// global comment\n{"shell":"/bin/sh","providers":{"manual":{"name":"Global"}},"custom":{"kept":true}}\n',
          )
          const globalRevision = (yield* target("global")).digest
          const first = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "global-one",
              target: global,
              expectedDigest: globalRevision,
              patch: { set: editable },
              credential: { type: "keep" },
            }),
          )
          expect(first.definition.status).toBe("saved")
          expect(first.catalog.status).toBe("ready")
          expect(yield* fs.readFileString(global.path)).toContain("// global comment")
          expect(parse(yield* fs.readFileString(global.path))).toMatchObject({
            shell: "/bin/sh",
            custom: { kept: true },
          })
          const project = yield* target("project")
          const second = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "project-one",
              target: project,
              expectedDigest: project.digest,
              patch: { set: { name: "Project", settings: { timeout: 1000 } } },
              credential: { type: "keep" },
            }),
          )
          expect(second.definition.status).toBe("saved")
          expect((yield* ProviderDefinition.get(providerID)).definitions.at(-1)).toMatchObject({
            definition: { name: "Project" },
            inherited: [{ scope: "global", path: global.path }],
          })
          const removed = yield* ProviderDefinition.remove({
            providerID,
            target: project,
            expectedDigest: second.definition.target!.digest,
          })
          expect(removed.definition.status).toBe("saved")
          expect(removed.inherited).toContainEqual({ scope: "global", path: global.path })
          expect((yield* (yield* Provider.Service).get(providerID))?.name).toBe("Manual")
          const reopened = Context.get(yield* Layer.build(configLayer(tmp.path, globalDirectory)), Config.Service)
          expect(
            (yield* reopened.provider!.list()).definitions.find((item) => item.providerID === providerID)?.definition
              .name,
          ).toBe("Manual")
          const quoteTarget = yield* target("global")
          const quoted = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "dated-quote",
              target: quoteTarget,
              expectedDigest: quoteTarget.digest,
              patch: {
                set: {
                  models: {
                    chat: {
                      quote: {
                        status: "known",
                        prices: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.2 } }],
                        validFrom: 100,
                        validUntil: 200,
                        source: "authored",
                      },
                    },
                  },
                },
              },
              credential: { type: "keep" },
            }),
          )
          expect(quoted.definition.status).toBe("saved")
          const cleared = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "clear-quote-date",
              target: quoteTarget,
              expectedDigest: quoted.definition.target!.digest,
              patch: { unset: [["models", "chat", "quote", "validUntil"]] },
              credential: { type: "keep" },
            }),
          )
          expect(cleared.definition.status).toBe("saved")
          const quoteReopened = Context.get(yield* Layer.build(configLayer(tmp.path, globalDirectory)), Config.Service)
          const quote = (yield* quoteReopened.provider!.list()).definitions.find(
            (item) => item.providerID === providerID,
          )?.definition.models?.chat.quote
          expect(quote).toMatchObject({
            status: "known",
            validFrom: 100,
            source: "authored",
            prices: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.2 } }],
          })
          expect(quote).not.toHaveProperty("validUntil")
        }),
      )
    }),
  )

  it.live("replaces, merges and clears inherited variants through save patches", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const global = yield* target("global")
          const base = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "variants-base",
              target: global,
              expectedDigest: global.digest,
              patch: {
                set: {
                  package: "@omnixa/ai/providers/openai-compatible",
                  settings: { baseURL: "http://127.0.0.1:8899/v1" },
                  models: {
                    chat: {
                      modelID: Model.ID.make("api-chat"),
                      variants: [
                        { id: Model.VariantID.make("fast"), settings: { reasoningEffort: "low" } },
                        { id: Model.VariantID.make("slow"), settings: { reasoningEffort: "high" } },
                      ],
                    },
                  },
                },
              },
              credential: { type: "keep" },
            }),
          )
          expect(base.definition.status).toBe("saved")
          const replaced = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "variants-replace",
              target: global,
              expectedDigest: base.definition.target!.digest,
              patch: {
                set: {
                  models: {
                    chat: {
                      variants: [{ id: Model.VariantID.make("only"), settings: { reasoningEffort: "medium" } }],
                      variantsMode: "replace",
                    },
                  },
                },
              },
              credential: { type: "keep" },
            }),
          )
          expect(replaced.definition.status).toBe("saved")
          const cleared = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "variants-clear",
              target: global,
              expectedDigest: replaced.definition.target!.digest,
              patch: {
                set: { models: { chat: { variants: [], variantsMode: "replace" } } },
                unset: [["models", "chat", "variantsMode"]],
              },
              credential: { type: "keep" },
            }),
          )
          expect(cleared.definition.status).toBe("saved")
          const saved = parse(yield* (yield* FSUtil.Service).readFileString(global.path)).providers.manual.models.chat
          expect(saved.variants).toEqual([])
          expect(saved).not.toHaveProperty("variantsMode")
        }),
      )
    }),
  )

  it.live("uses a shared file lock for two Location graphs and rejects stale expected absence", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      const projectA = path.join(tmp.path, "project-a")
      const projectB = path.join(tmp.path, "project-b")
      const first = Context.get(
        yield* Layer.build(configLayer(projectA, globalDirectory, { project: false })),
        Config.Service,
      )
      const second = Context.get(
        yield* Layer.build(configLayer(projectB, globalDirectory, { project: false })),
        Config.Service,
      )
      const selected = (yield* first.provider!.list()).targets.find((item) => item.preferred)!
      expect(selected.digest).toBeNull()
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const written = yield* first
        .provider!.transaction(selected, (file, write) =>
          Effect.gen(function* () {
            expect(file.target.digest).toBeNull()
            yield* Deferred.succeed(started, undefined)
            yield* Deferred.await(release)
            return yield* write({ type: "patch", providerID, patch: { set: editable } })
          }),
        )
        .pipe(Effect.forkScoped)
      yield* awaitWithTimeout(Deferred.await(started), "First writer did not enter transaction")
      const stale = yield* second
        .provider!.transaction(selected, (file) =>
          file.target.digest !== selected.digest
            ? Effect.fail(
                new ConfigProviderFile.ConflictError({ target: file.target, message: "stale expected absence" }),
              )
            : Effect.void,
        )
        .pipe(Effect.flip, Effect.forkScoped)
      yield* Deferred.succeed(release, undefined)
      expect((yield* Fiber.join(written)).target.digest).not.toBeNull()
      expect(yield* Fiber.join(stale)).toMatchObject({ _tag: "ConfigProviderFile.Conflict" })
    }),
  )

  it.live("rejects malformed input without normalizing it to a successful empty write", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      yield* withConfigured(
        tmp.path,
        globalDirectory,
        Effect.gen(function* () {
          const fs = yield* FSUtil.Service
          const selected = yield* target("global")
          yield* fs.writeWithDirs(selected.path, '{"providers":')
          const malformed = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "bad-json",
              target: selected,
              expectedDigest: null,
              patch: { set: editable },
              credential: { type: "keep" },
            }),
          )
          expect(malformed.definition.status).toBe("failed")
          expect((yield* ProviderDefinition.get()).delegatedModel).toBeUndefined()
          expect(yield* fs.readFileString(selected.path)).toBe('{"providers":')
          const unrelated = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "bad-path",
              target: { scope: "global", path: path.join(tmp.path, "unrelated.json") },
              expectedDigest: null,
              patch: { set: editable },
              credential: { type: "keep" },
            }),
          ).pipe(Effect.flip)
          expect(unrelated._tag).toBe("ConfigProviderFile.InvalidTarget")
        }),
      )
    }),
  )

  it.live("keeps configuration content above authored files in inherited sources", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const saved = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "lower-authored",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: editable },
              credential: { type: "keep" },
            }),
          )
          expect(saved.definition.status).toBe("saved")
          const readback = yield* ProviderDefinition.get(providerID)
          expect(readback.definitions.map((item) => item.source.scope)).toEqual(["global", "virtual"])
          expect(readback.definitions[0].inherited).toEqual([])
          expect(readback.definitions[1].inherited).toEqual([{ scope: "global", path: selected.path }])
          expect((yield* (yield* Provider.Service).get(providerID))?.name).toBe("Content override")
        }),
        { content: JSON.stringify({ providers: { manual: { name: "Content override" } } }) },
      )
    }),
  )

  it.live("serializes the existing shell update with an authored provider transaction", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const globalDirectory = path.join(tmp.path, "global")
      const first = Context.get(
        yield* Layer.build(configLayer(tmp.path, globalDirectory, { project: false })),
        Config.Service,
      )
      const second = Context.get(
        yield* Layer.build(configLayer(tmp.path, globalDirectory, { project: false })),
        Config.Service,
      )
      const selected = (yield* first.provider!.list()).targets.find((item) => item.preferred)!
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const written = yield* first
        .provider!.transaction(selected, (_file, write) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.andThen(write({ type: "patch", providerID, patch: { set: editable } })),
          ),
        )
        .pipe(Effect.forkScoped)
      yield* Deferred.await(started)
      const shell = yield* second.update!({ shell: "/bin/test-shell" }).pipe(Effect.forkScoped)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(written)
      yield* Fiber.join(shell)
      const writtenFile = yield* Config.Service.pipe(
        Effect.flatMap((config) => config.provider!.list()),
        Effect.provide(configLayer(tmp.path, globalDirectory, { project: false })),
      )
      expect(writtenFile.definitions.find((item) => item.providerID === providerID)?.definition.name).toBe("Manual")
      yield* second.provider!.reload(selected)
      expect(
        (yield* second.entries()).some((item) => item.type === "document" && item.info.shell === "/bin/test-shell"),
      ).toBe(true)
    }),
  )

  it.live("persists pending before credential creation and resumes without storing secrets in the editor", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const input = decode({
            providerID,
            submissionID: "draft-one",
            target: selected,
            expectedDigest: selected.digest,
            patch: { set: editable },
            credential: { type: "create", label: "Work" },
          })
          const draft = yield* ProviderDefinition.save(input)
          expect(draft.credential.status).toBe("pending")
          expect(draft.info?.definition.adoption).toMatchObject({
            phase: "draft",
            stage: "credential",
            credentialAction: "create",
          })
          const credentials = yield* Credential.Service
          expect(yield* credentials.get(draft.info!.definition.adoption!.credentialID!)).toBeUndefined()
          expect(yield* (yield* Provider.Service).available()).not.toContainEqual(
            expect.objectContaining({ id: providerID }),
          )
          const observed: unknown[] = []
          const sourceConfig = yield* Config.Service
          const recording = Credential.Service.of({
            ...credentials,
            create: (createInput) =>
              Effect.gen(function* () {
                const authored = (yield* sourceConfig.provider!.list().pipe(Effect.orDie)).definitions.find(
                  (item) => item.providerID === providerID,
                )!
                observed.push(authored.definition.adoption)
                expect(authored.definition.adoption?.credentialID).toBe(createInput.id)
                expect(authored.definition.settings?.baseURL).toBe(editable.settings.baseURL)
                return yield* credentials.create(createInput)
              }),
          })
          const ready = yield* ProviderDefinition.save({
            ...input,
            credential: { type: "create", key: "stored-secret", label: "Work" },
          }).pipe(Effect.provideService(Credential.Service, recording))
          expect(observed).toHaveLength(1)
          expect(ready.info?.definition.adoption?.phase).toBe("ready")
          expect(ready.credential.status).toBe("created")
          expect(JSON.stringify(ready)).not.toContain("stored-secret")
          expect((yield* ProviderDefinition.get(providerID)).definitions[0]?.connections).toContainEqual(
            expect.objectContaining({ type: "credential", label: "Work" }),
          )
        }),
      )
    }),
  )

  it.live("keeps the ready receipt across lost responses and uses a new submission for a new account", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const input = decode({
            providerID,
            submissionID: "account-one",
            target: selected,
            expectedDigest: selected.digest,
            patch: { set: editable },
            credential: { type: "create", key: "first-secret", label: "One" },
          })
          const first = yield* ProviderDefinition.save(input)
          const credentials = yield* Credential.Service
          const previous = yield* credentials.create({
            integrationID: Integration.ID.make(providerID),
            label: "Alternative",
            value: Credential.Key.make({ type: "key", key: "alternative" }),
          })
          const retry = yield* ProviderDefinition.save(input)
          expect(retry.definition.status).toBe("unchanged")
          expect(retry.info?.definition.adoption?.credentialID).toBe(first.info?.definition.adoption?.credentialID)
          expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(2)
          expect((yield* (yield* Integration.Service).connection.active(Integration.ID.make(providerID)))?.type).toBe(
            "credential",
          )
          expect(yield* (yield* Integration.Service).connection.active(Integration.ID.make(providerID))).toMatchObject({
            id: previous.id,
          })
          const conflict = yield* ProviderDefinition.save({
            ...input,
            credential: { type: "create", key: "different-secret", label: "One" },
          })
          expect(conflict.definition.status).toBe("conflict")
          const second = yield* ProviderDefinition.save({
            ...input,
            submissionID: "account-two",
            expectedDigest: retry.info!.target!.digest,
            credential: { type: "create", key: "second-secret", label: "Two" },
          })
          expect(second.definition.status).toBe("saved")
          expect(second.info?.definition.adoption?.credentialID).not.toBe(first.info?.definition.adoption?.credentialID)
          expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(3)
          const stale = yield* ProviderDefinition.save({
            ...input,
            expectedDigest: second.info!.target!.digest,
          })
          expect(stale.definition.status).toBe("conflict")
          expect(yield* credentials.list(Integration.ID.make(providerID))).toHaveLength(3)
        }),
      )
    }),
  )

  it.live("resumes a failed credential effect and rejects changed secret overlays on the same submission", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const input = decode({
            providerID,
            submissionID: "recoverable",
            target: selected,
            expectedDigest: selected.digest,
            patch: {
              set: {
                ...editable,
                settings: { ...editable.settings, authToken: "literal-auth-token-secret" },
                headers: { Authorization: "Bearer header-secret", "X-Private-Key": "private-header" },
              },
            },
            credential: { type: "create", key: "stored-secret" },
          })
          const credentials = yield* Credential.Service
          const failed = yield* ProviderDefinition.save(input).pipe(
            Effect.provideService(Credential.Service, {
              ...credentials,
              create: () =>
                Effect.die(
                  new SqlError({ reason: new ConnectionError({ cause: new Error("fixture storage failure") }) }),
                ),
            }),
          )
          expect(failed.definition.status).toBe("saved")
          expect(failed.credential.status).toBe("failed")
          expect(failed.info?.definition.adoption?.phase).toBe("applying")
          expect(failed.info?.definition.adoption?.credentialID).toBeDefined()
          const defect = new Error("fixture programmer defect")
          const unexpected = yield* ProviderDefinition.save(input).pipe(
            Effect.provideService(Credential.Service, { ...credentials, create: () => Effect.die(defect) }),
            Effect.exit,
          )
          expect(Exit.isFailure(unexpected) && Cause.squash(unexpected.cause)).toBe(defect)
          const restored = yield* ProviderDefinition.save(input)
          expect(restored.info?.definition.adoption?.phase).toBe("ready")
          expect(restored.info?.definition.adoption?.credentialID).toBe(failed.info?.definition.adoption?.credentialID)
          expect(restored.info?.redactedPaths).toContainEqual(["headers", "Authorization"])
          expect(restored.info?.redactedPaths).toContainEqual(["headers", "X-Private-Key"])
          expect(JSON.stringify(restored)).not.toContain("header-secret")
          const changed = yield* ProviderDefinition.save({
            ...input,
            patch: { set: { headers: { Authorization: "Bearer changed-secret" } } },
          })
          expect(changed.definition.status).toBe("conflict")
          const unchanged = yield* ProviderDefinition.save({
            ...input,
            submissionID: "name-edit",
            expectedDigest: restored.info!.target!.digest,
            patch: { set: { name: "Renamed" } },
            credential: { type: "keep" },
          })
          expect(unchanged.definition.status).toBe("saved")
          expect(
            (yield* (yield* Config.Service).entries()).some(
              (entry) =>
                entry.type === "document" &&
                entry.info.providers?.[providerID]?.settings?.authToken === "literal-auth-token-secret",
            ),
          ).toBe(true)
          const readback = (yield* ProviderDefinition.get(providerID)).definitions[0]
          expect(readback?.redactedPaths).toContainEqual(["settings", "authToken"])
          expect(readback?.definition.settings?.authToken).toBeUndefined()
          const fs = yield* FSUtil.Service
          expect(parse(yield* fs.readFileString(selected.path)).providers.manual.headers.Authorization).toBe(
            "Bearer header-secret",
          )
        }),
      )
    }),
  )

  it.live("suspends a kept credential while shared execution settings change", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const initial = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "keep-initial",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: editable },
              credential: { type: "create", key: "fixture-kept-key" },
            }),
          )
          const config = yield* Config.Service
          const providers = yield* Provider.Service
          const phases: string[] = []
          const saved = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "keep-new-endpoint",
              target: selected,
              expectedDigest: initial.info!.target!.digest,
              patch: { set: { settings: { baseURL: "http://127.0.0.1:9998/v1" } } },
              credential: { type: "keep" },
            }),
          ).pipe(
            Effect.provideService(Provider.Service, {
              ...providers,
              reload: () =>
                Effect.gen(function* () {
                  const authored = (yield* config.provider!.list()).definitions.find(
                    (item) => item.providerID === providerID,
                  )!.definition
                  phases.push(authored.adoption!.phase)
                  yield* providers.reload()
                  if (authored.adoption!.phase !== "ready")
                    expect((yield* providers.available()).some((item) => item.id === providerID)).toBe(false)
                }),
            }),
          )
          expect(phases[0]).toBe("applying")
          expect(phases.at(-1)).toBe("ready")
          expect(saved.catalog.status).toBe("ready")
          expect(saved.credential.status).toBe("kept")
        }),
      )
    }),
  )

  it.live("suspends endpoint and auth edits, and keeps terminal provider policy authoritative", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* withConfigured(
        tmp.path,
        path.join(tmp.path, "global"),
        Effect.gen(function* () {
          const selected = yield* target("global")
          const saved = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "existing",
              target: selected,
              expectedDigest: selected.digest,
              patch: { set: editable },
              credential: { type: "create", key: "old-secret" },
            }),
          )
          const credentials = yield* Credential.Service
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          const changed = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "changed",
              target: selected,
              expectedDigest: saved.info!.target!.digest,
              patch: { set: { settings: { baseURL: "http://127.0.0.1:9999/v1" } } },
              credential: { type: "create", key: "new-secret" },
            }),
          ).pipe(
            Effect.provideService(Credential.Service, {
              ...credentials,
              create: (input) =>
                Deferred.succeed(started, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(credentials.create(input)),
                ),
            }),
            Effect.forkScoped,
          )
          yield* awaitWithTimeout(Deferred.await(started), "Credential create was not reached")
          expect(yield* (yield* Provider.Service).available()).not.toContainEqual(
            expect.objectContaining({ id: providerID }),
          )
          yield* Deferred.succeed(release, undefined)
          const edited = yield* Fiber.join(changed)
          expect(edited.catalog.status).toBe("ready")
          const fs = yield* FSUtil.Service
          const current = yield* fs.readFileString(selected.path)
          const doc = parse(current)
          yield* fs.writeFileString(
            selected.path,
            JSON.stringify({
              ...doc,
              experimental: { policies: [{ action: "provider.use", resource: providerID, effect: "deny" }] },
            }),
          )
          const deniedTarget = yield* target("global")
          const denied = yield* ProviderDefinition.save(
            decode({
              providerID,
              submissionID: "denied",
              target: selected,
              expectedDigest: deniedTarget.digest,
              patch: { set: { name: "Still authored" } },
              credential: { type: "keep" },
            }),
          )
          expect(denied.definition.status).toBe("saved")
          expect(denied.catalog.status).toBe("unavailable")
          expect(yield* (yield* Provider.Service).get(providerID)).toBeUndefined()
        }),
      )
    }),
  )
})
