import { describe, expect } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import path from "node:path"
import { Omnixa } from "@omnixa/client/promise"
import { ExecutionSourceRegistry } from "@omnixa/core/execution-source/registry"
import { Producer } from "@omnixa/core/plugin/service"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { Session } from "@omnixa/schema/session"
import { SessionInbox } from "@omnixa/schema/session-inbox"
import { Context, Effect, Layer, Schema } from "effect"
import { withEnv } from "../../core/test/fixture/env"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { testEffect } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"
import { startServer } from "./fixture/server"

const it = testEffect(Layer.empty)

const ResponseEnvelope = Schema.Struct({ data: Schema.Unknown })

const jsonData = (res: Response) =>
  Effect.promise(() => res.json()).pipe(Effect.map((raw) => Schema.decodeUnknownSync(ResponseEnvelope)(raw).data))

describe("Server HTTP ExecutionSource catalog, production enable/disable, and Session binding routes", () => {
  const posix = process.platform === "win32" ? it.live.skip : it.live
  posix("persists the project CLI catalog across HTTP server restarts without re-running discovery on GET", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped("omnixa-cli-catalog-")
      const command = path.join(root.path, "opencode")
      const location = { directory: path.join(root.path, "project") }
      const other = { directory: path.join(root.path, "other") }
      const calls = path.join(root.path, "calls")
      yield* Effect.promise(async () => {
        await mkdir(location.directory)
        await mkdir(other.directory)
        await Bun.write(
          command,
          `#!/bin/sh
printf '%s %s\\n' "$PWD" "$*" >> "$(dirname "$0")/calls"
case "$1" in
  --version) echo '2.5.1' ;;
  models) if test -f fail; then echo 'Please sign in: private-fixture-value' >&2; exit 1; fi
          echo "fixture/$(basename "$PWD")" ;;
  *) exit 64 ;;
esac
`,
        )
        await chmod(command, 0o755)
      })
      const boot = startServer(path.join(root.path, "config"), path.join(root.path, "server.db")).pipe(
        Effect.map((host) => Omnixa.make({ baseUrl: host.base, headers: host.headers })["server.executionSource"]),
      )
      const input = { sourceID: "opencode", instanceID: "native-default", location }
      yield* withEnv({ PATH: root.path + path.delimiter + process.env.PATH }, () =>
        Effect.gen(function* () {
          const first = yield* Effect.scoped(
            Effect.gen(function* () {
              const api = yield* boot
              return yield* Effect.promise(async () => {
                const catalog = await api.list({ location })
                expect(catalog.data.find((entry) => entry.id === "opencode")?.snapshots?.[0].status).toBe("not_checked")
                expect(await Bun.file(calls).exists()).toBe(false)
                const result = await api.discover(input)
                expect(result.location).toEqual(location)
                expect(result.data).toMatchObject({ status: "ready", models: [{ id: "fixture/project" }] })
                return result.data
              })
            }),
          )
          const api = yield* boot
          yield* Effect.promise(async () => {
            const list = async (target: typeof location) =>
              (await api.list({ location: target })).data.find((entry) => entry.id === "opencode")
            expect(await list(location)).toMatchObject({ enabled: false, snapshots: [first] })
            expect((await list(other))?.snapshots?.[0]).toMatchObject({ status: "not_checked", models: [] })
            expect(await Bun.file(calls).text()).toBe(
              `${location.directory} --version\n${location.directory} models --standalone\n`,
            )
            const second = await api.discover({ ...input, location: other })
            expect(second.data.models).toMatchObject([{ id: "fixture/other" }])
            await Bun.write(path.join(location.directory, "fail"), "")
            const stale = await api.discover(input)
            expect(stale.data).toMatchObject({
              status: "stale",
              error: "configuration_required",
              models: first.models,
              succeededAt: first.succeededAt,
            })
            expect(JSON.stringify(stale)).not.toContain("private-fixture-value")
            expect((await list(other))?.snapshots).toEqual([second.data])
            expect((await list(location))?.snapshots).toEqual([stale.data])
            expect((await Bun.file(calls).text()).trim().split("\n")).toHaveLength(6)
          })
        }).pipe(Effect.scoped),
      )
    }),
  )

  it.live("discovers only by explicit request in the selected Location and keeps the last successful directory", () =>
    Effect.gen(function* () {
      const fixture = yield* AssetHttpFixture.setup({
        prefix: "omnixa-exec-discover-",
        assetDirectory: ".omnixa",
        files: [],
        model: Model.Ref.make({ id: Model.ID.make("fixture"), providerID: Provider.ID.make("test") }),
      })
      const registry = Context.get(fixture.local, ExecutionSourceRegistry.Service)
      const builtin = yield* registry.get("builtin")
      const calls: string[] = []
      yield* registry.register({
        pluginID: "test",
        producer: new Producer({ id: "test", revision: "1" }),
        contribution: {
          localID: "demo",
          id: "demo",
          name: "Demo",
          description: "Test",
          kind: "external",
          defaultEnabled: false,
          capabilities: { ...builtin!.capabilities, streaming: "unverified" },
          inspect: () =>
            Effect.succeed({ availability: { status: "ready" }, instances: builtin!.instances, models: [] }),
          discover: ({ cwd }) => {
            calls.push(cwd)
            return calls.length === 1
              ? Effect.succeed({ cliVersion: "1", models: [{ id: "model", name: "Model" }] })
              : Effect.fail("read_failed" as const)
          },
        },
      })
      const route = "/api/execution-source/demo/discover"
      const body = { instanceID: "default" }
      const list = () =>
        fixture
          .request("/api/execution-source")
          .pipe(
            Effect.flatMap(jsonData),
            Effect.map(Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))),
          )
      expect((yield* list()).find((entry) => entry.id === "demo")?.snapshots?.[0].status).toBe("not_checked")
      expect((yield* fixture.request("/api/execution-source/demo/enabled", { body: { enabled: true } })).status).toBe(
        400,
      )
      expect((yield* fixture.request(route, { body: { ...body, command: "invalid" } })).status).toBe(400)
      expect((yield* fixture.request(route, { body: { instanceID: "missing" } })).status).toBe(400)
      expect((yield* fixture.request("/api/execution-source/missing/discover", { body })).status).toBe(400)
      expect(
        (yield* fixture.request("/api/execution-source/opencode/discover", {
          body: { instanceID: "native-default" },
          directory: "",
        })).status,
      ).toBe(400)
      expect(calls).toEqual([])
      const first = yield* fixture.request(route, { body })
      expect(first.status).toBe(200)
      const snapshot = Schema.decodeUnknownSync(ExecutionSource.ModelSnapshot)(yield* jsonData(first))
      expect(snapshot.status).toBe("ready")
      expect(calls).toEqual([fixture.directory])
      const second = yield* fixture.request(route, { body })
      expect(second.status).toBe(200)
      expect(yield* jsonData(second)).toMatchObject({ status: "stale", models: snapshot.models, error: "read_failed" })
      expect((yield* list()).find((entry) => entry.id === "demo")).toMatchObject({
        enabled: false,
        snapshots: [{ status: "stale" }],
      })
      expect(calls).toHaveLength(2)
    }),
  )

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
        expect(catalog.find((entry) => entry.id === "agy")).toMatchObject({
          enabled: false,
          capabilities: { streaming: "supported" },
        })
        const enableAgy = yield* fixture.request("/api/execution-source/agy/enabled", { body: { enabled: true } })
        expect(enableAgy.status).toBe(200)
        expect(
          Schema.decodeUnknownSync(Schema.Array(ExecutionSource.CatalogEntry))(yield* jsonData(enableAgy)).find(
            (entry) => entry.id === "agy",
          )?.enabled,
        ).toBe(true)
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
