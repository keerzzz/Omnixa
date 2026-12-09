import { describe, expect } from "bun:test"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { Session } from "@omnixa/schema/session"
import { SessionInbox } from "@omnixa/schema/session-inbox"
import { Effect, Layer, Schema } from "effect"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const it = testEffect(Layer.empty)

const ResponseEnvelope = Schema.Struct({ data: Schema.Unknown })

const jsonData = (res: Response) =>
  Effect.promise(() => res.json()).pipe(Effect.map((raw) => Schema.decodeUnknownSync(ResponseEnvelope)(raw).data))

describe("Server HTTP ExecutionSource catalog, production enable/disable, and Session binding routes", () => {
  it.live(
    "lists catalog, toggles production enable/disable, manages instances, previews/switches Session source, and freezes prompt executionSource",
    () =>
      Effect.gen(function* () {
        const fixture = yield* AssetHttpFixture.setup({
          prefix: "omnixa-exec-src-",
          assetDirectory: ".omnixa",
          files: [],
          model: Model.Ref.make({ id: Model.ID.make("fixture"), providerID: Provider.ID.make("test") }),
        })

        const locQuery = `location[directory]=${encodeURIComponent(fixture.directory)}`

        // 1) GET /api/execution-source returns builtin + claude-code + codex with verified producers
        const listRes = yield* fixture.request(`/api/execution-source?${locQuery}`)
        expect(listRes.status).toBe(200)
        const catalog = Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))(yield* jsonData(listRes))
        expect(catalog.map((c) => c.id)).toContain("builtin")
        expect(catalog.map((c) => c.id)).toContain("claude-code")
        expect(catalog.map((c) => c.id)).toContain("codex")
        expect(catalog.every((c) => c.verifiedProducer)).toBe(true)

        // 2) Production disable/enable on codex works via shared API; disabling builtin is rejected
        const disableBuiltin = yield* fixture.request(`/api/execution-source/builtin/enabled?${locQuery}`, {
          body: { enabled: false },
        })
        expect(disableBuiltin.status).toBe(400)

        const disableCodex = yield* fixture.request(`/api/execution-source/codex/enabled?${locQuery}`, {
          body: { enabled: false },
        })
        expect(disableCodex.status).toBe(200)
        const afterDisable = Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))(
          yield* jsonData(disableCodex),
        )
        expect(afterDisable.find((c) => c.id === "codex")?.enabled).toBe(false)
        expect(afterDisable.find((c) => c.id === "codex")?.availability.status).toBe("disabled")

        const enableCodex = yield* fixture.request(`/api/execution-source/codex/enabled?${locQuery}`, {
          body: { enabled: true },
        })
        expect(enableCodex.status).toBe(200)

        // 3) Upsert & remove connection instance (stores non-secret metadata only)
        const upsertRes = yield* fixture.request(`/api/execution-source/claude-code/instance?${locQuery}`, {
          body: {
            id: "work-profile",
            label: "Claude Work",
            connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
            available: true,
          },
        })
        expect(upsertRes.status).toBe(200)
        const withInstance = Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))(
          yield* jsonData(upsertRes),
        )
        expect(withInstance.find((c) => c.id === "claude-code")?.instances.some((i) => i.id === "work-profile")).toBe(
          true,
        )

        const delInstance = yield* fixture.request(
          `/api/execution-source/claude-code/instance/work-profile?${locQuery}`,
          { method: "DELETE" },
        )
        expect(delInstance.status).toBe(204)

        // 4) Create Session -> preview & switch execution source -> admit prompt with frozen executionSource -> read bindings
        const createRes = yield* fixture.request("/api/session", {
          body: { location: { directory: fixture.directory }, title: "Multi-agent HTTP test" },
        })
        expect(createRes.status).toBe(200)
        const created = Schema.decodeUnknownSync(Session.Info)(yield* jsonData(createRes))
        expect(created.requiresAdoptionConfirmation).toBe(false)

        const previewRes = yield* fixture.request(`/api/session/${created.id}/execution-source/preview`, {
          body: { executionSource: { source: "codex", model: "gpt-5.3-codex" } },
        })
        expect(previewRes.status).toBe(200)
        const preview = Schema.decodeUnknownSync(ExecutionSource.SourceAdoptionPreview)(yield* jsonData(previewRes))
        expect(preview.sourceID).toBe("codex")
        expect(preview.requiresConfirmation).toBe(false)

        const switchRes = yield* fixture.request(`/api/session/${created.id}/execution-source`, {
          body: { executionSource: { source: "codex", model: "gpt-5.3-codex" } },
        })
        expect(switchRes.status).toBe(200)
        const switched = Schema.decodeUnknownSync(Session.Info)(yield* jsonData(switchRes))
        expect(switched.executionSource?.source).toBe("codex")

        // Admit prompt with explicit executionSource (resume: false so no real external CLI runs)
        const promptRes = yield* fixture.request(`/api/session/${created.id}/prompt`, {
          body: {
            text: "Frozen external prompt",
            executionSource: { source: "claude-code", model: "claude-sonnet-4-6" },
            resume: false,
          },
        })
        expect(promptRes.status).toBe(200)
        const admitted = Schema.decodeUnknownSync(SessionInbox.User)(yield* jsonData(promptRes))
        expect(admitted.payload.executionSource?.source).toBe("claude-code")
        expect(admitted.payload.executionSource?.model).toBe("claude-sonnet-4-6")

        // Read bindings snapshot
        const bindingsRes = yield* fixture.request(`/api/session/${created.id}/bindings`)
        expect(bindingsRes.status).toBe(200)
        const snapshot = Schema.decodeUnknownSync(ExecutionSource.SessionBindingsSnapshot)(yield* jsonData(bindingsRes))
        expect(snapshot.sessionID).toBe(created.id)
        expect(snapshot.defaultSelection?.source).toBe("codex")
      }),
  )

  it.live(
    "serves global execution-source preferences without Location query, persists updates, and isolates independent servers",
    () =>
      Effect.gen(function* () {
        const fixtureA = yield* AssetHttpFixture.setup({
          prefix: "omnixa-exec-pref-a-",
          assetDirectory: ".omnixa",
          files: [],
          model: Model.Ref.make({ id: Model.ID.make("fixture"), providerID: Provider.ID.make("test") }),
        })
        const fixtureB = yield* AssetHttpFixture.setup({
          prefix: "omnixa-exec-pref-b-",
          assetDirectory: ".omnixa",
          files: [],
          model: Model.Ref.make({ id: Model.ID.make("fixture"), providerID: Provider.ID.make("test") }),
        })

        // 1) Global GET without any Location query defaults to { showInComposer: true }
        const defaultRes = yield* fixtureA.request("/api/execution-source/preferences")
        expect(defaultRes.status).toBe(200)
        const defaultPrefs = Schema.decodeUnknownSync(ExecutionSource.Preferences)(yield* jsonData(defaultRes))
        expect(defaultPrefs).toEqual({ showInComposer: true })

        // 2) Global POST persists across subsequent reads without altering execution_source:settings:v1 catalog state
        const setFalseRes = yield* fixtureA.request("/api/execution-source/preferences", {
          body: { showInComposer: false },
        })
        expect(setFalseRes.status).toBe(200)
        expect(Schema.decodeUnknownSync(ExecutionSource.Preferences)(yield* jsonData(setFalseRes))).toEqual({
          showInComposer: false,
        })

        const readBackRes = yield* fixtureA.request("/api/execution-source/preferences")
        expect(readBackRes.status).toBe(200)
        expect(Schema.decodeUnknownSync(ExecutionSource.Preferences)(yield* jsonData(readBackRes))).toEqual({
          showInComposer: false,
        })

        // 3) Independent server remains isolated with its own default preference
        const otherServerRes = yield* fixtureB.request("/api/execution-source/preferences")
        expect(otherServerRes.status).toBe(200)
        expect(Schema.decodeUnknownSync(ExecutionSource.Preferences)(yield* jsonData(otherServerRes))).toEqual({
          showInComposer: true,
        })

        // 4) Existing Location-scoped catalog routes remain intact and still return Location.response(CatalogEntry[])
        const locQuery = `location[directory]=${encodeURIComponent(fixtureA.directory)}`
        const listRes = yield* fixtureA.request(`/api/execution-source?${locQuery}`)
        expect(listRes.status).toBe(200)
        const envelope = Schema.decodeUnknownSync(
          Schema.Struct({
            location: Schema.Struct({ directory: Schema.String }),
            data: Schema.Array(ExecutionSource.CatalogEntry),
          }),
        )(yield* Effect.promise(() => listRes.json()))
        expect(envelope.location.directory).toBe(fixtureA.directory)
        expect(envelope.data.some((entry) => entry.id === "builtin")).toBe(true)
      }),
  )
})
