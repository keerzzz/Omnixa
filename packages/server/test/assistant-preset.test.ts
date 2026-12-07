import path from "path"
import { expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Agent } from "@omnixa/core/agent"
import { Config } from "@omnixa/core/config"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { Session } from "@omnixa/schema/session"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)
const model = Model.Ref.make({ id: Model.ID.make("assistant-preset-fixture"), providerID: Provider.ID.make("test") })

const setup = () =>
  AssetHttpFixture.setup({
    prefix: "omnixa-assistant-preset-http-",
    assetDirectory: ".omnixa",
    files: [],
    model,
  })

const registerCatalog = (fixture: Effect.Success<ReturnType<typeof setup>>) =>
  useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(model.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
    },
  ]).pipe(Effect.provideContext(fixture.local))

it.live(
  "serves /assistant-preset 3-scope CRUD with auth guard, baseRevision 409 CAS, narrowed linkedAssets, and Session adoption agent precedence",
  () =>
    Effect.gen(function* () {
      const fixture = yield* setup()
      yield* registerCatalog(fixture)
      const q = `?directory=${encodeURIComponent(fixture.directory)}`

      // 1. Unauthenticated requests return 401
      expect((yield* fixture.request(`/assistant-preset${q}`, { authenticated: false })).status).toBe(401)

      // 2. Lists built-in presets
      const initialRes = yield* fixture.request(`/assistant-preset${q}`)
      expect(initialRes.status).toBe(200)
      const initialList = Schema.decodeUnknownSync(AssistantPreset.ListResult)(
        yield* Effect.promise(() => initialRes.json()),
      )
      expect(initialList.presets.some((p) => p.id === "general-assistant" && p.origin === "builtin")).toBe(true)

      // 3. Rejects disallowed linkedAssets kinds (e.g. "agent" or "workflow") at schema boundary with 400
      const badAssetRes = yield* fixture.request(`/assistant-preset/apply${q}`, {
        body: {
          scope: "location",
          overwrite: true,
          candidate: {
            id: "bad-linked-asset",
            title: "Bad Asset",
            description: "Should reject workflow ref",
            guidance: "Do not allow workflow ref.",
            linkedAssets: [
              {
                kind: "workflow",
                relativePath: "flow.yaml",
                revision: "a".repeat(64),
              },
            ],
          },
        },
      })
      expect(badAssetRes.status).toBe(400)

      // 4. Global < Location scope override + baseRevision 409 CAS + overwrite guard
      const globalSavedRes = yield* fixture.request(`/assistant-preset/apply${q}`, {
        body: {
          scope: "global",
          overwrite: false,
          candidate: {
            id: "custom-secretary",
            title: "Global Secretary",
            description: "Global scope preset",
            guidance: "Global guidance v1.",
            recommendedAgent: "plan",
            capabilities: {
              kb: true,
              memory: true,
              reminders: true,
              websearch: false,
              workspaceWrite: "deny",
            },
          },
        },
      })
      expect(globalSavedRes.status).toBe(200)
      const globalSaved = Schema.decodeUnknownSync(AssistantPreset.Preset)(
        yield* Effect.promise(() => globalSavedRes.json()),
      )
      expect(globalSaved.origin).toBe("global")

      // Duplicate create without overwrite or baseRevision -> 409 Conflict
      const noOverwriteRes = yield* fixture.request(`/assistant-preset/apply${q}`, {
        body: {
          scope: "global",
          overwrite: false,
          candidate: {
            id: "custom-secretary",
            title: "Overwrite Attempt",
            description: "Should conflict",
            guidance: "Conflict.",
          },
        },
      })
      expect(noOverwriteRes.status).toBe(409)

      // Location scope overrides global scope for the same preset ID
      const locationSavedRes = yield* fixture.request(`/assistant-preset/apply${q}`, {
        body: {
          scope: "location",
          overwrite: false,
          candidate: {
            id: "custom-secretary",
            title: "Location Secretary",
            description: "Location override",
            guidance: "Location guidance v1.",
            recommendedAgent: "plan",
            capabilities: {
              kb: false,
              memory: true,
              reminders: true,
              websearch: false,
              workspaceWrite: "deny",
            },
          },
        },
      })
      expect(locationSavedRes.status).toBe(200)
      const locationSaved = Schema.decodeUnknownSync(AssistantPreset.Preset)(
        yield* Effect.promise(() => locationSavedRes.json()),
      )
      expect(locationSaved.origin).toBe("location")
      expect(locationSaved.title).toBe("Location Secretary")

      // Stale baseRevision update -> 409 Conflict
      const staleUpdateRes = yield* fixture.request(`/assistant-preset/apply${q}`, {
        body: {
          scope: "location",
          relativePath: locationSaved.relativePath,
          baseRevision: "b".repeat(64),
          overwrite: false,
          candidate: {
            id: "custom-secretary",
            title: "Stale Edit",
            description: "Should 409",
            guidance: "Stale.",
          },
        },
      })
      expect(staleUpdateRes.status).toBe(409)

      // Content endpoint returns raw guidance body
      const contentRes = yield* fixture.request(
        `/assistant-preset/content${q}&id=${encodeURIComponent("custom-secretary")}`,
      )
      expect(contentRes.status).toBe(200)
      const fullPreset = Schema.decodeUnknownSync(AssistantPreset.Preset)(
        yield* Effect.promise(() => contentRes.json()),
      )
      expect(fullPreset.content).toContain("Location guidance v1.")

      // Preferences endpoint pins preset
      const prefRes = yield* fixture.request(`/assistant-preset/preferences${q}`, {
        body: { id: "custom-secretary", pinned: true },
      })
      expect(prefRes.status).toBe(200)
      expect(Schema.decodeUnknownSync(AssistantPreset.Preset)(yield* Effect.promise(() => prefRes.json())).pinned).toBe(
        true,
      )

      // 5. Session creation precedence:
      // (a) Default assistant session without default_agent -> "meta"
      const defaultSesRes = yield* fixture.request("/api/session", {
        body: { location: { directory: fixture.directory }, mode: "assistant" },
      })
      expect(defaultSesRes.status).toBe(200)
      const defaultSes = Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
        yield* Effect.promise(() => defaultSesRes.json()),
      ).data
      expect(defaultSes.agent).toBe(Agent.ID.make("meta"))
      expect(defaultSes.assistantContract?.source).toBe("default")

      // (b) Configure default_agent = "build" -> un-adopted assistant session uses "build",
      //     adopted preset with recommendedAgent = "plan" overrides default_agent -> "plan",
      //     and explicit input.agent = "meta" overrides preset.recommendedAgent -> "meta"!
      yield* Effect.gen(function* () {
        const agents = yield* Agent.Service
        yield* agents.transform((editor) => editor.default(Agent.ID.make("build")))
      }).pipe(Effect.provideContext(fixture.local))

      const configDefaultRes = yield* fixture.request("/api/session", {
        body: { location: { directory: fixture.directory }, mode: "assistant" },
      })
      expect(configDefaultRes.status).toBe(200)
      expect(
        Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
          yield* Effect.promise(() => configDefaultRes.json()),
        ).data.agent,
      ).toBe(Agent.ID.make("build"))

      const presetSesRes = yield* fixture.request("/api/session", {
        body: {
          location: { directory: fixture.directory },
          mode: "assistant",
          assistantAdoption: {
            source: "preset",
            presetID: "custom-secretary",
            presetRevision: locationSaved.revision,
          },
        },
      })
      expect(presetSesRes.status).toBe(200)
      const presetSes = Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
        yield* Effect.promise(() => presetSesRes.json()),
      ).data
      expect(presetSes.agent).toBe(Agent.ID.make("plan"))
      expect(presetSes.assistantContract).toMatchObject({
        source: "preset",
        presetID: "custom-secretary",
        presetRevision: locationSaved.revision,
        recommendedAgent: "plan",
      })

      const explicitSesRes = yield* fixture.request("/api/session", {
        body: {
          location: { directory: fixture.directory },
          mode: "assistant",
          agent: "meta",
          assistantAdoption: {
            source: "preset",
            presetID: "custom-secretary",
            presetRevision: locationSaved.revision,
          },
        },
      })
      expect(explicitSesRes.status).toBe(200)
      expect(
        Schema.decodeUnknownSync(Schema.Struct({ data: Session.Info }))(
          yield* Effect.promise(() => explicitSesRes.json()),
        ).data.agent,
      ).toBe(Agent.ID.make("meta"))

      // Stale presetRevision on Session.create -> 409 Conflict
      const staleAdoptRes = yield* fixture.request("/api/session", {
        body: {
          location: { directory: fixture.directory },
          mode: "assistant",
          assistantAdoption: {
            source: "preset",
            presetID: "custom-secretary",
            presetRevision: "c".repeat(64),
          },
        },
      })
      expect(staleAdoptRes.status).toBe(409)

      // Non-assistant mode passing assistantAdoption -> 400 InvalidRequest
      const wrongModeRes = yield* fixture.request("/api/session", {
        body: {
          location: { directory: fixture.directory },
          mode: "chat",
          assistantAdoption: {
            source: "preset",
            presetID: "custom-secretary",
          },
        },
      })
      expect(wrongModeRes.status).toBe(400)

      // Stale delete -> 409, valid delete -> 200 and falls back to global preset!
      expect(
        (yield* fixture.request(`/assistant-preset/delete${q}`, {
          body: {
            scope: "location",
            relativePath: locationSaved.relativePath,
            baseRevision: "d".repeat(64),
          },
        })).status,
      ).toBe(409)

      expect(
        (yield* fixture.request(`/assistant-preset/delete${q}`, {
          body: {
            scope: "location",
            relativePath: locationSaved.relativePath,
            baseRevision: locationSaved.revision,
          },
        })).status,
      ).toBe(200)

      const fallbackRes = yield* fixture.request(
        `/assistant-preset/content${q}&id=${encodeURIComponent("custom-secretary")}`,
      )
      expect(fallbackRes.status).toBe(200)
      expect(
        Schema.decodeUnknownSync(AssistantPreset.Preset)(yield* Effect.promise(() => fallbackRes.json())).origin,
      ).toBe("global")
      expect(path.isAbsolute(fixture.directory)).toBe(true)
      expect(Config).toBeDefined()
    }),
)
