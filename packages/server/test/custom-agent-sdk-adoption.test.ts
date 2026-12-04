import path from "node:path"
import { chmod, mkdir, readdir } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { expect } from "bun:test"
import { Agent } from "@omnixa/core/agent"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import {
  SessionCompositionSnapshotTable,
  SessionInboxTable,
  SessionMessageTable,
  SessionTable,
} from "@omnixa/core/session/sql"
import { Composition } from "@omnixa/schema/composition"
import { CompositionResolveError } from "@omnixa/protocol/errors"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { withEnv } from "../../core/test/fixture/env"
import { it } from "../../core/test/lib/effect"
import { Context, Effect, Schema } from "effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const providerID = Provider.ID.make("test-dynamic")
const modelID = Model.ID.make("dynamic-source")
const model = Model.Ref.make({ providerID, id: modelID })
const agentFile = {
  relativePath: "dynamic-reviewer.md",
  content: [
    "---",
    "kind: agent",
    "name: dynamic-reviewer",
    "description: Dynamic SDK source keeper",
    "---",
    "Review the request and report the SDK response.",
    "",
  ].join("\n"),
}

function providerSource(version: string, loaded: string, executed: string) {
  return [
    "await Bun.write(" + JSON.stringify(loaded) + ", " + JSON.stringify("loaded:" + version) + ")",
    "export function createDynamicFixture() {",
    "  return {",
    "    languageModel(modelId) {",
    "      return {",
    '        specificationVersion: "v3",',
    '        provider: "test-dynamic",',
    "        modelId,",
    "        supportedUrls: {},",
    '        doGenerate: () => Promise.reject(new Error("Unexpected non-streaming request")),',
    "        doStream: async () => ({",
    "          stream: new ReadableStream({",
    "            async start(controller) {",
    "              await Bun.write(" + JSON.stringify(executed) + ", " + JSON.stringify("executed:" + version) + ")",
    '              controller.enqueue({ type: "stream-start", warnings: [] })',
    '              controller.enqueue({ type: "text-start", id: "sdk-source" })',
    "              controller.enqueue({",
    '                type: "text-delta",',
    '                id: "sdk-source",',
    "                delta: " + JSON.stringify("sdk-source:" + version),
    "              })",
    '              controller.enqueue({ type: "text-end", id: "sdk-source" })',
    "              controller.enqueue({",
    '                type: "finish",',
    '                finishReason: { unified: "stop", raw: "stop" },',
    "                usage: {",
    "                  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },",
    "                  outputTokens: { total: 1, text: 1, reasoning: 0 },",
    "                },",
    "              })",
    "              controller.close()",
    "            },",
    "          }),",
    "        }),",
    "      }",
    "    },",
    "  }",
    "}",
    "",
  ].join("\n")
}

const setup = () =>
  Effect.gen(function* () {
    const test = yield* AssetHttpFixture.setup({
      prefix: "omnixa-dynamic-sdk-adoption-",
      assetDirectory: ".omnixa/agents",
      model,
      files: [agentFile],
      runtimeModel: true,
      prepare: async (directory) => {
        await mkdir(path.join(directory, ".sdk-fixture"), { recursive: true })
        const loaded = path.join(directory, ".sdk-fixture/loaded")
        const executed = path.join(directory, ".sdk-fixture/executed")
        await Bun.write(path.join(directory, ".sdk-fixture/entry.mjs"), providerSource("a", loaded, executed))
      },
    })
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        const directory = path.join(test.global.cache, "provider-sdk")
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
        await Promise.all(
          entries.filter((entry) => entry.isDirectory()).map((entry) => chmod(path.join(directory, entry.name), 0o755)),
        )
      }),
    )
    const sdkPath = path.join(test.directory, ".sdk-fixture/entry.mjs")
    const loadedPath = path.join(test.directory, ".sdk-fixture/loaded")
    const executedPath = path.join(test.directory, ".sdk-fixture/executed")
    const packageName = Provider.aisdk(pathToFileURL(sdkPath).href)

    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          ...Provider.Info.empty(providerID),
          activation: "enabled",
          package: packageName,
        }),
        models: [
          Model.Info.make({
            ...Model.Info.default(providerID, modelID),
            package: packageName,
          }),
        ],
      },
    ]).pipe(Effect.provideContext(test.local))
    yield* Context.get(test.local, Model.Service).transform((editor) => editor.default.set(providerID, modelID))

    return { test, sdkPath, loadedPath, executedPath }
  })

const storedState = Effect.fnUntraced(function* (test: Effect.Success<ReturnType<typeof setup>>["test"]) {
  return {
    sessions: yield* test.database.db.select().from(SessionTable).all(),
    snapshots: yield* test.database.db.select().from(SessionCompositionSnapshotTable).all(),
    inbox: yield* test.database.db.select().from(SessionInboxTable).all(),
    messages: yield* test.database.db.select().from(SessionMessageTable).all(),
  }
})

const rootOf = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>["test"],
  relativePath: string,
) {
  const response = yield* test.request("/agent-asset/content?path=" + relativePath)
  if (response.status !== 200) throw new Error(yield* Effect.promise(() => response.clone().text()))
  const readback = yield* Effect.promise(() => response.json())
  return new Composition.AssetRoot({
    source: "asset",
    id: Agent.ID.make(readback.name),
    kind: "agent",
    relativePath: readback.relativePath,
    revision: Composition.Revision.make(readback.revision),
  })
})

const compositionOf = (root: Composition.AssetRoot) =>
  new Composition.TemporaryInput({
    source: "temporary",
    root,
    agents: [],
    bindings: {},
    presentation: "native",
    requestedCapabilities: [],
  })

const planOf = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>["test"],
  input: Composition.CompositionInput,
) {
  const response = yield* test.request("/custom-composition/plan", { body: input })
  if (response.status !== 200) throw new Error(yield* Effect.promise(() => response.clone().text()))
  return Schema.decodeUnknownSync(Composition.Plan)(yield* Effect.promise(() => response.json()))
})

const adopt = (plan: Composition.Plan) => ({
  sessionID: Session.ID.create(),
  composition: plan.input,
  expectedPlanDigest: plan.digest,
  adoption: plan.adoption,
  title: "Dynamic SDK source keeper",
})

it.live(
  "binds managed adoption to the file SDK bytes used by the real Session model resolver",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const { test, sdkPath, loadedPath, executedPath } = yield* setup()
        const composition = compositionOf(yield* rootOf(test, agentFile.relativePath))
        const firstPlan = yield* planOf(test, composition)
        expect(firstPlan.valid).toBe(true)
        expect(firstPlan.input).toEqual(composition)
        expect(firstPlan.executionDigest).toBeTruthy()
        expect(firstPlan.adoption?.token).toBeTruthy()
        expect(yield* Effect.promise(() => Bun.file(loadedPath).exists())).toBe(false)

        // Keep the model ref and package URL fixed. Only the bytes resolved by DynamicProviderPlugin change.
        yield* Effect.promise(() => Bun.write(sdkPath, providerSource("b", loadedPath, executedPath)))
        const before = yield* storedState(test)
        const rejectedResponse = yield* test.request("/custom-composition/adopt", { body: adopt(firstPlan) })
        expect(rejectedResponse.status).toBe(422)
        const rejection = Schema.decodeUnknownSync(CompositionResolveError)(
          yield* Effect.promise(() => rejectedResponse.json()),
        )

        expect(rejection.diagnostics?.map((diagnostic) => diagnostic.code)).toContain("adoption_execution_mismatch")
        expect(yield* storedState(test)).toEqual(before)
        expect(yield* Effect.promise(() => Bun.file(loadedPath).exists())).toBe(false)
        expect(yield* Effect.promise(() => Bun.file(executedPath).exists())).toBe(false)

        // Matching bytes remain adoptable, and the subsequent prompt enters the real provider stream implementation.
        const secondPlan = yield* planOf(test, composition)
        const confirmed = adopt(secondPlan)
        const sessionID = Session.ID.make(confirmed.sessionID)
        const acceptedResponse = yield* test.request("/custom-composition/adopt", {
          body: { ...confirmed, sessionID },
        })
        expect(acceptedResponse.status).toBe(200)
        const accepted = Schema.decodeUnknownSync(Composition.StartResponse)(
          yield* Effect.promise(() => acceptedResponse.json()),
        )
        expect(accepted.snapshot.version).toBe(2)
        if (accepted.snapshot.version === 2) expect(accepted.snapshot.data.sdkSources).toHaveLength(1)

        // The accepted Session must load its confirmed generation even when the live source changes afterward.
        yield* Effect.promise(() => Bun.write(sdkPath, providerSource("c", loadedPath, executedPath)))

        const prompt = yield* test.request("/api/session/" + sessionID + "/prompt", {
          body: { text: "Review the source." },
        })
        expect(prompt.status).toBe(200)
        yield* test.sessions.wait(sessionID)

        expect(yield* Effect.promise(() => Bun.file(loadedPath).text())).toBe("loaded:b")
        expect(yield* Effect.promise(() => Bun.file(executedPath).text())).toBe("executed:b")
        expect(JSON.stringify((yield* storedState(test)).messages)).toContain("sdk-source:b")
      }),
    ),
  { timeout: 90_000 },
)

it.live(
  "refuses a managed plan when a file SDK has an unproven import graph",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const { test, sdkPath, loadedPath, executedPath } = yield* setup()
        yield* Effect.promise(() =>
          Bun.write(
            sdkPath,
            ["import { dependency } from './dependency.mjs'", providerSource("a", loadedPath, executedPath)].join("\n"),
          ),
        )
        const composition = compositionOf(yield* rootOf(test, agentFile.relativePath))
        const response = yield* test.request("/custom-composition/plan", { body: composition })
        expect(response.status).toBe(422)
        const rejection = Schema.decodeUnknownSync(CompositionResolveError)(
          yield* Effect.promise(() => response.json()),
        )
        expect(rejection.diagnostics?.map((diagnostic) => diagnostic.code)).toContain("provider_sdk_source_unproven")
        expect(yield* storedState(test)).toEqual({ sessions: [], snapshots: [], inbox: [], messages: [] })
        expect(yield* Effect.promise(() => Bun.file(loadedPath).exists())).toBe(false)
      }),
    ),
  { timeout: 90_000 },
)

it.live(
  "refuses a managed plan when a dynamic NPM SDK has no frozen generation",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const { test, loadedPath } = yield* setup()
        const models = Context.get(test.local, Model.Service)
        yield* models.transform((editor) =>
          editor.update(providerID, modelID, (candidate) => {
            candidate.package = Provider.aisdk("fixture-provider")
          }),
        )
        const composition = compositionOf(yield* rootOf(test, agentFile.relativePath))
        const response = yield* test.request("/custom-composition/plan", { body: composition })
        expect(response.status).toBe(422)
        const rejection = Schema.decodeUnknownSync(CompositionResolveError)(
          yield* Effect.promise(() => response.json()),
        )
        expect(rejection.diagnostics?.map((diagnostic) => diagnostic.code)).toContain("provider_sdk_source_unproven")
        expect(yield* storedState(test)).toEqual({ sessions: [], snapshots: [], inbox: [], messages: [] })
        expect(yield* Effect.promise(() => Bun.file(loadedPath).exists())).toBe(false)
      }),
    ),
  { timeout: 90_000 },
)
