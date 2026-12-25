import path from "node:path"
import { expect } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Omnixa, type ProviderDefinitionSaveInput } from "@omnixa/client/promise"
import { ModelListScope } from "@omnixa/protocol/groups/model"
import { Location } from "@omnixa/schema/location"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { Global } from "@omnixa/util/global"
import { Context, Effect, FileSystem, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { testEffect } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

const it = testEffect(NodeFileSystem.layer)

it.live(
  "explicit model catalog reads retain connection metadata without discovery, writes, or activation",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped("omnixa-scoped-model-catalog-")
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(path.join(tmp.path, "project"), { recursive: true })
      yield* fs.makeDirectory(path.join(tmp.path, "config"), { recursive: true })
      const accounts: string[] = []
      const upstream = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch(request) {
              const account =
                request.headers.get("authorization") === "Bearer fixture-catalog-a"
                  ? "A"
                  : request.headers.get("authorization") === "Bearer fixture-catalog-b"
                    ? "B"
                    : "unknown"
              accounts.push(account)
              if (account === "unknown") return new Response("Unknown fixture account", { status: 401 })
              if (request.method !== "GET" || new URL(request.url).pathname !== "/v1/models")
                return new Response("Unexpected fixture request", { status: 404 })
              return Response.json({
                data: [{ id: "shared", metadata: { limit: { context: account === "A" ? 128_000 : 1_000_000 } } }],
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const context = yield* Layer.build(
        createRoutes(
          {
            password: "secret",
            database: { path: ":memory:" },
            models: { fetch: false },
            fs: { filewatcher: false },
            config: { directory: path.join(tmp.path, "config"), project: false },
          },
          () => [],
          [
            Global.node.replace(
              Global.layerWith({
                home: tmp.path,
                data: path.join(tmp.path, "data"),
                config: path.join(tmp.path, "config"),
                cache: path.join(tmp.path, "cache"),
                state: path.join(tmp.path, "state"),
                tmp: path.join(tmp.path, "tmp"),
                bin: path.join(tmp.path, "bin"),
                log: path.join(tmp.path, "log"),
                repos: path.join(tmp.path, "repos"),
              }),
            ),
          ],
        ).pipe(Layer.provide(HttpServer.layerServices)),
      )
      const handler = Context.get(context, HttpRouter.HttpRouter)
        .asHttpEffect()
        .pipe(HttpEffect.toWebHandlerWith(context))
      const headers = { authorization: `Basic ${btoa("omnixa:secret")}` }
      const api = yield* Effect.acquireRelease(
        Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => handler(request) })),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const client = Omnixa.make({
        baseUrl: api.url.toString(),
        headers,
      })
      const effect = yield* Effect.gen(function* () {
        const { Omnixa } = yield* Effect.promise(() => import("@omnixa/client/effect"))
        const http = yield* HttpClient.HttpClient
        return yield* Omnixa.make({ baseUrl: api.url }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            http.pipe(HttpClient.mapRequest((request) => HttpClientRequest.setHeaders(request, headers))),
          ),
        )
      }).pipe(Effect.provide(FetchHttpClient.layer))
      const location = { directory: path.join(tmp.path, "project") }
      const providerID = Provider.ID.make("scoped-catalog")
      const save = Effect.fnUntraced(function* (
        submissionID: string,
        patch: ProviderDefinitionSaveInput["patch"],
        credential: ProviderDefinitionSaveInput["credential"],
      ) {
        const authored = yield* Effect.promise(() => client.provider.definition.get({ location }))
        const target = authored.data.targets.find(
          (target) => target.scope === "global" && target.preferred && target.writable,
        )
        if (!target) return yield* Effect.die(new Error("Missing writable fixture target"))
        return yield* Effect.promise(() =>
          client.provider.definition.save({
            location,
            providerID,
            submissionID,
            target: { scope: target.scope, path: target.path },
            expectedDigest: target.digest,
            patch,
            credential,
          }),
        )
      })
      const first = yield* save(
        "catalog-a",
        {
          set: {
            package: "@omnixa/ai/providers/openai-compatible",
            settings: { baseURL: new URL("/v1", upstream.url).href },
            models: { shared: { modelID: "shared" } },
          },
        },
        { type: "create", key: "fixture-catalog-a", label: "Account A" },
      )
      const second = yield* save(
        "catalog-b",
        { set: { name: "Scoped catalog" } },
        { type: "create", key: "fixture-catalog-b", label: "Account B", activate: false },
      )
      const credentialA = first.data.credential.credentialID
      const credentialB = second.data.credential.credentialID
      if (!credentialA || !credentialB) return yield* Effect.die(new Error("Missing fixture credentials"))
      const connectionA = { type: "credential" as const, id: credentialA }
      const connectionB = { type: "credential" as const, id: credentialB }
      yield* Effect.promise(() => client.provider.discovery.refresh({ location, providerID, connection: connectionA }))
      yield* Effect.promise(() => client.provider.discovery.refresh({ location, providerID, connection: connectionB }))
      const before = yield* Effect.promise(() => client.provider.definition.get({ location, providerID }))
      const read = Effect.fnUntraced(function* (connection?: typeof connectionA) {
        const url = new URL("http://omnixa.local/api/model")
        url.searchParams.set("location[directory]", location.directory)
        if (connection) {
          url.searchParams.set("scope[providerID]", providerID)
          url.searchParams.set("scope[connection][type]", connection.type)
          url.searchParams.set("scope[connection][id]", connection.id)
        }
        const response = yield* Effect.promise(() => handler(new Request(url, { headers })))
        expect(response.status).toBe(200)
        return Schema.decodeUnknownSync(Location.response(Schema.Array(Model.Info)))(
          yield* Effect.promise(() => response.json()),
        )
      })
      const a = yield* read(connectionA)
      const b = yield* read(connectionB)
      const current = yield* read()
      expect(a.data.map((model) => [model.providerID, model.id, model.limit.context])).toEqual([
        [providerID, Model.ID.make("shared"), 128_000],
      ])
      expect(b.data.map((model) => [model.providerID, model.id, model.limit.context])).toEqual([
        [providerID, Model.ID.make("shared"), 1_000_000],
      ])
      const scope = Schema.decodeUnknownSync(ModelListScope)({ providerID, connection: connectionB })
      expect(
        Schema.decodeUnknownSync(Schema.Array(Model.Info))(
          (yield* Effect.promise(() => client.model.list({ location, scope }))).data,
        ),
      ).toEqual(b.data)
      expect(b.data).toEqual((yield* effect.model.list({ location, scope })).data)
      expect(current.data.find((model) => model.providerID === providerID)?.limit.context).toBe(128_000)
      const missing = yield* read({ type: "credential", id: "cred_missing" })
      expect(missing.data).toEqual([])
      const malformed = new URL("http://omnixa.local/api/model")
      malformed.searchParams.set("location[directory]", location.directory)
      malformed.searchParams.set("scope[providerID]", providerID)
      const invalid = yield* Effect.promise(() => handler(new Request(malformed, { headers })))
      expect(invalid.status).toBe(400)
      const after = yield* Effect.promise(() => client.provider.definition.get({ location, providerID }))
      expect(after.data.definitions).toEqual(before.data.definitions)
      expect(after.data.targets).toEqual(before.data.targets)
      expect(
        after.data.definitions.find((definition) => definition.providerID === providerID)?.activeConnection,
      ).toMatchObject(connectionA)
      expect(accounts).toEqual(["A", "B"])
      return undefined
    }),
  30_000,
)
