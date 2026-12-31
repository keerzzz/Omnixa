export * as WellKnown from "./wellknown.js"

import { Integration } from "@omnixa/schema/integration"
import { Context, Effect, Layer, Ref, Schema, Semaphore } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { isDeepStrictEqual } from "node:util"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { httpClient } from "@omnixa/util/effect/app-node-platform"
import { Bus } from "./bus.js"
import { KV } from "./kv.js"

export interface Auth extends Schema.Schema.Type<typeof Auth> {}
export const Auth = Schema.Struct({
  command: Schema.Array(Schema.String),
  env: Schema.String,
}).annotate({ identifier: "WellKnown.Auth" })

interface RemoteConfig extends Schema.Schema.Type<typeof RemoteConfig> {}
const RemoteConfig = Schema.Struct({
  url: Schema.String,
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "WellKnown.RemoteConfig" })

export interface Config extends Schema.Schema.Type<typeof Config> {}
export const Config = Schema.Record(Schema.String, Schema.Json).annotate({ identifier: "WellKnown.Config" })

export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}
export const Manifest = Schema.Struct({
  auth: Schema.optional(Auth),
  config: Schema.optional(Schema.NullOr(Config)),
  remote_config: Schema.optional(RemoteConfig),
}).annotate({ identifier: "WellKnown.Manifest" })

interface ResolveInput {
  readonly origin: string
  readonly variables?: Readonly<Record<string, string>>
}

export interface Entry {
  readonly origin: string
  readonly integrationID: Integration.ID
  readonly manifest: Manifest
}

export interface Interface {
  readonly entries: () => Effect.Effect<readonly Entry[], Error>
  readonly snapshot: () => readonly Entry[]
  readonly refresh: () => Effect.Effect<boolean, Error>
  readonly add: (origin: string) => Effect.Effect<Entry, Error>
  readonly remove: (origin: string) => Effect.Effect<void>
  /** Resolves and caches the configuration for a registered source. */
  readonly resolve: (entry: Entry, variables: Readonly<Record<string, string>>) => Effect.Effect<Config[], Error>
  /** Returns the last configuration resolved for an origin, kept until the source is removed. */
  readonly cached: (origin: string) => Effect.Effect<Config[]>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/WellKnown") {}

export const Event = {
  Updated: Bus.ephemeral({ type: "wellknown.updated", schema: {} }),
}

const requestTimeout = "15 seconds"

export const inspect = Effect.fn("WellKnown.inspect")(function* (origin: string) {
  const url = `${origin.replace(/\/+$/, "")}/.well-known/omnixa`
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  return yield* http.execute(HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson)).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Manifest)),
    Effect.timeout(requestTimeout),
    Effect.mapError((cause) => new Error(`Failed to load wellknown manifest from ${url}`, { cause })),
  )
})

export const resolve = Effect.fn("WellKnown.resolve")(function* (input: ResolveInput) {
  const manifest = yield* inspect(input.origin)
  return yield* resolveEntry(
    { origin: input.origin, integrationID: Integration.ID.make(input.origin.replace(/\/+$/, "")), manifest },
    input.variables ?? {},
  )
})

const resolveEntry = Effect.fnUntraced(function* (entry: Entry, variables: Readonly<Record<string, string>>) {
  const configs = entry.manifest.config ? [entry.manifest.config] : []
  if (!entry.manifest.remote_config) return configs

  const substitute = (value: string) =>
    value.replace(/\{env:([^}]+)\}/g, (_, name: string) => variables[name] ?? process.env[name] ?? "")
  const url = substitute(entry.manifest.remote_config.url)
  const headers = Object.fromEntries(
    Object.entries(entry.manifest.remote_config.headers ?? {}).map(([key, value]) => [key, substitute(value)]),
  )
  const http = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  const remote = yield* http
    .execute(HttpClientRequest.get(url).pipe(HttpClientRequest.acceptJson, HttpClientRequest.setHeaders(headers)))
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Config)),
      Effect.timeout(requestTimeout),
      Effect.mapError((cause) => new Error(`Failed to load wellknown remote config from ${url}`, { cause })),
    )
  if (Schema.is(Config)(remote.config)) return [...configs, remote.config]
  return [...configs, remote]
})

const sourcesKey = "wellknown:sources"
const Sources = Schema.Array(Schema.String)
const manifestKey = (origin: string) => `wellknown:manifest:${origin}`
const configKey = (origin: string) => `wellknown:config:${origin}`
const Configs = Schema.Array(Config)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const kv = yield* KV.Service
    const bus = yield* Bus.Service
    const cache = yield* Ref.make(new Map<string, Entry>())
    const lock = Semaphore.makeUnsafe(1)
    const sources = kv.get(sourcesKey).pipe(Effect.map((value: unknown) => (Schema.is(Sources)(value) ? value : [])))
    const fetchManifest = (origin: string) =>
      inspect(origin).pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.result)

    const storedManifest = (origin: string) =>
      kv.get(manifestKey(origin)).pipe(Effect.map((value) => (Schema.is(Manifest)(value) ? value : undefined)))

    // Another load may have recovered the source since the HTTP failure.
    const offlineManifest = Effect.fnUntraced(function* (origin: string, error: Error) {
      const manifest = yield* storedManifest(origin)
      if (!manifest) return yield* Effect.fail(error)
      yield* Effect.logWarning("failed to load wellknown manifest", { origin, error })
      return manifest
    })

    const commitEntry = Effect.fnUntraced(function* (
      origin: string,
      result: Effect.Success<ReturnType<typeof fetchManifest>>,
      operation: "load" | "register" = "load",
    ) {
      const manifest = result._tag === "Success" ? result.success : yield* offlineManifest(origin, result.failure)
      if (operation === "register" && !manifest.auth)
        return yield* Effect.fail(new Error(`No authentication method found at ${origin}`))
      if (result._tag === "Success") yield* kv.set(manifestKey(origin), manifest)
      return { origin, integrationID: Integration.ID.make(origin), manifest }
    })

    const loadEntry = Effect.fn("WellKnown.loadEntry")(function* (origin: string) {
      const result = yield* fetchManifest(origin)
      return yield* commitEntry(origin, result)
    })

    const load = Effect.fn("WellKnown.load")(function* () {
      const origins = yield* sources
      const current = yield* Ref.get(cache)
      const missing = origins.filter((origin) => !current.has(origin))
      if (!missing.length) return origins.flatMap((origin) => current.get(origin) ?? [])

      // Keep HTTP outside the lock. Only persist results still needed by the current registrations.
      const pending = new Map<string, Effect.Effect<Entry, Error>>()
      const collect = Effect.fnUntraced(function* (active: readonly string[], latest: ReadonlyMap<string, Entry>) {
        const entries: Entry[] = []
        for (const origin of active) {
          const existing = latest.get(origin)
          if (existing) {
            entries.push(existing)
            continue
          }
          const commit = pending.get(origin)
          if (commit) entries.push(yield* commit)
        }
        return entries
      })

      for (const origin of missing) {
        const result = yield* fetchManifest(origin)
        if (result._tag === "Failure") {
          yield* lock.withPermit(
            Effect.gen(function* () {
              const active = yield* sources
              const latest = yield* Ref.get(cache)
              if (latest.has(origin) || !active.includes(origin) || (yield* storedManifest(origin))) return
              // A failed load keeps earlier successes for offline recovery without publishing a partial snapshot.
              yield* collect(active, latest)
              yield* Effect.fail(result.failure)
            }),
          )
        }
        pending.set(origin, commitEntry(origin, result))
      }

      return yield* lock.withPermit(
        Effect.gen(function* () {
          const active = yield* sources
          const latest = yield* Ref.get(cache)
          const entries = yield* collect(active, latest)
          yield* Ref.set(cache, new Map(entries.map((entry) => [entry.origin, entry])))
          return entries
        }),
      )
    })

    const refresh = Effect.fn("WellKnown.refresh")(
      function* () {
        const origins = yield* sources
        if (!origins.length) return false
        const entries = yield* Effect.forEach(origins, loadEntry)
        const current = yield* Ref.get(cache)
        // A registration also identifies its in-flight config requests. Keep unaffected registrations live.
        const next = new Map(
          entries.map((entry) => {
            const prior = current.get(entry.origin)
            return [entry.origin, prior && isDeepStrictEqual(prior.manifest, entry.manifest) ? prior : entry] as const
          }),
        )
        if (isDeepStrictEqual(current, next)) return false
        yield* Ref.set(cache, next)
        yield* bus.publish(Event.Updated, {}, { global: true })
        return true
      },
      (effect) => lock.withPermit(effect),
    )

    const cached = Effect.fn("WellKnown.cached")(function* (origin: string) {
      const value: unknown = yield* kv.get(configKey(origin))
      return Schema.is(Configs)(value) ? value.slice() : []
    })

    return Service.of({
      entries: load,
      snapshot: () => Array.from(Ref.getUnsafe(cache).values()),
      refresh,
      add: Effect.fn("WellKnown.add")(
        function* (value) {
          const origin = value.replace(/\/+$/, "")
          const result = yield* fetchManifest(origin)
          const entry = yield* commitEntry(origin, result, "register")
          const origins = yield* sources
          yield* kv.set(sourcesKey, Array.from(new Set(origins).add(origin)))
          yield* Ref.update(cache, (current) => new Map(current).set(origin, entry))
          yield* bus.publish(Event.Updated, {}, { global: true })
          return entry
        },
        (effect, _value) => lock.withPermit(effect),
      ),
      remove: Effect.fn("WellKnown.remove")(
        function* (value) {
          const origin = value.replace(/\/+$/, "")
          const origins = yield* sources
          yield* kv.set(
            sourcesKey,
            origins.filter((item) => item !== origin),
          )
          yield* kv.remove(manifestKey(origin))
          yield* kv.remove(configKey(origin))
          yield* Ref.update(cache, (current) => {
            const next = new Map(current)
            next.delete(origin)
            return next
          })
          yield* bus.publish(Event.Updated, {}, { global: true })
        },
        (effect, _value) => lock.withPermit(effect),
      ),
      resolve: Effect.fn("WellKnown.resolveEntry")(function* (entry, variables) {
        const configs = yield* resolveEntry(entry, variables).pipe(Effect.provideService(HttpClient.HttpClient, http))
        return yield* lock.withPermit(
          Effect.gen(function* () {
            if ((yield* Ref.get(cache)).get(entry.origin) !== entry) return yield* cached(entry.origin)
            yield* kv.set(configKey(entry.origin), configs)
            return configs
          }),
        )
      }),
      cached,
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [httpClient, KV.node, Bus.node] })
