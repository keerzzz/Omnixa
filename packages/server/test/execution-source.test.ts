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
        const listBody = (yield* Effect.promise(() => listRes.json())) as { data: unknown }
        const catalog = Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))(listBody.data)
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
          ((yield* Effect.promise(() => disableCodex.json())) as { data: unknown }).data,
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
          ((yield* Effect.promise(() => upsertRes.json())) as { data: unknown }).data,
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
        const created = Schema.decodeUnknownSync(Session.Info)(
          ((yield* Effect.promise(() => createRes.json())) as { data: unknown }).data,
        )

        const previewRes = yield* fixture.request(`/api/session/${created.id}/execution-source/preview`, {
          body: { executionSource: { source: "codex", model: "gpt-5.3-codex" } },
        })
        expect(previewRes.status).toBe(200)
        const preview = Schema.decodeUnknownSync(ExecutionSource.SourceAdoptionPreview)(
          ((yield* Effect.promise(() => previewRes.json())) as { data: unknown }).data,
        )
        expect(preview.sourceID).toBe("codex")
        expect(preview.requiresConfirmation).toBe(false)

        const switchRes = yield* fixture.request(`/api/session/${created.id}/execution-source`, {
          body: { executionSource: { source: "codex", model: "gpt-5.3-codex" } },
        })
        expect(switchRes.status).toBe(200)
        const switched = Schema.decodeUnknownSync(Session.Info)(
          ((yield* Effect.promise(() => switchRes.json())) as { data: unknown }).data,
        )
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
        const admitted = Schema.decodeUnknownSync(SessionInbox.User)(
          ((yield* Effect.promise(() => promptRes.json())) as { data: unknown }).data,
        )
        expect(admitted.payload.executionSource?.source).toBe("claude-code")
        expect(admitted.payload.executionSource?.model).toBe("claude-sonnet-4-6")

        // Read bindings snapshot
        const bindingsRes = yield* fixture.request(`/api/session/${created.id}/bindings`)
        expect(bindingsRes.status).toBe(200)
        const snapshot = Schema.decodeUnknownSync(ExecutionSource.SessionBindingsSnapshot)(
          ((yield* Effect.promise(() => bindingsRes.json())) as { data: unknown }).data,
        )
        expect(snapshot.sessionID).toBe(created.id)
        expect(snapshot.defaultSelection?.source).toBe("codex")
      }),
  )
})
