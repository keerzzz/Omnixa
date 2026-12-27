export * as ProviderDiscovery from "./discovery.js"

import {
  Cause,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Struct,
} from "effect"
import { SqlError } from "effect/sql/SqlError"
import { HttpClient } from "effect/http"
import { createHmac } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { ProviderDiscovery } from "@omnixa/schema/provider-discovery"
import { ModelSource } from "@omnixa/schema/model-source"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { ProviderDefinition } from "@omnixa/schema/provider-definition"
import { Document, Info, type Entry } from "@omnixa/schema/config"
import { Hash } from "@omnixa/util/hash"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { httpClient } from "@omnixa/util/effect/app-node-platform"
import { Bus } from "../bus.js"
import { Config } from "../config.js"
import { ConfigProviderFile } from "../config/provider-file.js"
import { ConfigProviderView } from "../config/provider-view.js"
import { Credential } from "../credential.js"
import { Integration } from "../integration.js"
import { IntegrationConnection } from "../integration/connection.js"
import { KV } from "../kv.js"
import { Location } from "../location.js"
import { Model } from "../model.js"
import { ModelsDev } from "../models-dev.js"
import { Provider } from "../provider.js"
import { AISDKNative } from "../aisdk-native.js"
import { ProviderDiscoveryHTTP } from "./discovery-http.js"
import { Money } from "@omnixa/schema/money"

export { GetInput, PreviewInput, RefreshInput, Read, Inventory, Status, Event } from "@omnixa/schema/provider-discovery"

export class InvalidError extends Schema.TaggedError<InvalidError>()("ProviderDiscovery.Invalid", {
  message: Schema.String,
}) {}
export class UnavailableError extends Schema.TaggedError<UnavailableError>()("ProviderDiscovery.Unavailable", {
  message: Schema.String,
}) {}
export type Error = InvalidError | UnavailableError | ConfigProviderFile.Error

export interface Interface {
  readonly prepare: (input: ProviderDiscovery.GetInput) => Effect.Effect<void>
  readonly get: (input: ProviderDiscovery.GetInput) => Effect.Effect<ProviderDiscovery.Read, Error>
  readonly preview: (input: ProviderDiscovery.PreviewInput) => Effect.Effect<ProviderDiscovery.Read, Error>
  readonly refresh: (input: ProviderDiscovery.RefreshInput) => Effect.Effect<ProviderDiscovery.Read, Error>
  readonly sync: () => Effect.Effect<void>
  readonly start: () => Effect.Effect<void, never, Scope.Scope>
  /** Config's final transform uses captured snapshots only. */
  readonly apply: (
    providerID: Provider.ID,
    id: Model.ID,
    model: Model.MutableInfo,
    connection?: ModelSource.ConnectionRef,
  ) => void
  readonly setDefaults: (providers: readonly Provider.Info[], input?: Provider.ConnectionInput) => void
  readonly bindSeeds: (input: {
    readonly providerID: Provider.ID
    readonly target: ProviderDefinition.Target
    readonly candidate: ConfigProvider.Info
    readonly key: string
    readonly credentialID: Credential.ID
    readonly credentialInstanceID: string
    readonly connection?: ModelSource.ConnectionRef
  }) => Effect.Effect<Readonly<Record<string, ModelSource.Seed>>, Error>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/ProviderDiscovery") {}

type Capture = {
  readonly identity: ModelSource.Identity
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly definition: ConfigProvider.Info
  readonly cacheEligible: boolean
}
type Source = {
  readonly input: ProviderDiscovery.GetInput
  readonly scope: Scope.Closeable
  readonly identity: string
  period?: Scope.Closeable
  interval?: number
}
type Stored = {
  request: Capture
  status: ProviderDiscovery.Status
  inventory?: ProviderDiscovery.Inventory
  active: number
}
type Flight = {
  readonly headers: Readonly<Record<string, string>>
  readonly url: string
  readonly scope: Scope.Closeable
  readonly result: Deferred.Deferred<
    ProviderDiscoveryHTTP.Listing & { readonly observedAt: number },
    ProviderDiscoveryHTTP.FetchError
  >
  active: number
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const integration = yield* Integration.Service
    const credentials = yield* Credential.Service
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    const kv = yield* KV.Service
    const bus = yield* Bus.Service
    const location = yield* Location.Service
    const http = yield* HttpClient.HttpClient
    const scope = yield* Effect.scope
    const modelsDev = yield* ModelsDev.Service
    let publicModels = yield* modelsDev.get()
    let loaded = yield* config.entries()
    let running = false
    const sources = new Map<string, Source>()
    const stored = new Map<string, Stored>()
    const current = new Map<Provider.ID, Map<string, Capture>>()
    const defaults = new Map<string, Map<Provider.ID, Provider.Info>>()
    let prepared = false
    const flights = new Map<string, Flight[]>()
    // Only public inventory and a process-local comparison tag survive a Key preview.
    // An evicted observation follows the same unverified path as a cold restart.
    const proofKey = crypto.randomUUID()
    const requestTag = (request: Capture) =>
      createHmac("sha256", proofKey)
        .update(
          JSON.stringify([
            request.url,
            Object.keys(request.headers)
              .sort()
              .map((key) => [key, request.headers[key]]),
          ]),
        )
        .digest("hex")
    const proofs = new Map<string, { tag: string; inventory: ProviderDiscovery.Inventory }>()
    const lock = Semaphore.makeUnsafe(1)
    const definitions = () => configured(config.current?.() ?? loaded)
    // Match ConfigProviderPlugin's admission gate across every authored layer.
    const suspended = (providerID: Provider.ID, connection?: ModelSource.ConnectionRef) =>
      (config.current?.() ?? loaded).some((entry) => {
        if (entry.type !== "document") return false
        const definition = entry.info.providers?.[providerID]
        if (definition?.adoption && definition.adoption.phase !== "ready") return true
        const key = IntegrationConnection.key(connection)
        const adoption = key === undefined ? undefined : definition?.connections?.[key]?.adoption
        return adoption !== undefined && adoption.phase !== "ready"
      })
    const sourceKey = (identity: Pick<ModelSource.Identity, "providerID" | "connection">) =>
      JSON.stringify([identity.providerID, IntegrationConnection.key(identity.connection)])
    const notify = (providerID: Provider.ID, connection?: ModelSource.ConnectionRef) =>
      bus.publish(
        ProviderDiscovery.Event.Updated,
        { providerID, connection },
        {
          location: { directory: location.directory, workspaceID: location.workspaceID },
        },
      )

    const capture = Effect.fnUntraced(function* (
      input: ProviderDiscovery.GetInput,
      options?: {
        readonly definition?: ConfigProvider.Info
        readonly credential?: ProviderDiscovery.PreviewCredential
        readonly list?: ModelSource.Discovery["list"]
        readonly renew?: boolean
      },
    ) {
      const authored = options?.definition ?? definitions().get(input.providerID)
      const provider = yield* providers.get(input.providerID, input.connection)
      const base = prepared
        ? defaults
            .get(
              Provider.connectionKey(
                input.connection && { providerID: input.providerID, connection: input.connection },
              ),
            )
            ?.get(input.providerID)
        : provider
      const integrationID = base?.integrationID ?? provider?.integrationID ?? Integration.ID.make(input.providerID)
      const available = (yield* integration.get(integrationID))?.connections ?? []
      const previewCredential = options?.credential
      const requested = previewCredential?.type === "connection" ? previewCredential.connection : input.connection
      if (
        requested &&
        !available.some((item) => IntegrationConnection.key(item) === IntegrationConnection.key(requested))
      )
        return yield* new InvalidError({ message: "The selected connection does not belong to this provider" })
      const selected =
        previewCredential?.type === "none" || previewCredential?.type === "key"
          ? undefined
          : requested
            ? available.find((item) => IntegrationConnection.key(item) === IntegrationConnection.key(requested))
            : IntegrationConnection.active(available)
      const connection: ModelSource.ConnectionRef | undefined =
        selected?.type === "credential"
          ? { type: "credential", id: selected.id }
          : selected?.type === "env"
            ? { type: "env", name: selected.name }
            : undefined
      const definition = authored && ConfigProviderView.connection(authored, connection)
      if (!definition && !provider)
        return yield* new InvalidError({ message: "The provider definition does not exist" })
      const source = definition?.canonical && publicModels.find((item) => item.info.id === definition.canonical)
      const specifier = Provider.packageName(
        definition?.package ?? base?.package ?? (source ? source.info.package : undefined),
      )
      const packageName =
        specifier &&
        (AISDKNative.native(specifier, {
          providerID: input.providerID,
          canonical: definition?.canonical ?? base?.canonical,
          settings: definition?.settings,
        }) ??
          specifier)
      const nativeOpenAI = packageName !== undefined && NativeOpenAI.has(packageName)
      const protocol = options?.list?.protocol ?? definition?.discovery?.list?.protocol ?? listingProtocol(packageName)
      if (!protocol)
        return yield* new InvalidError({
          message: "Select an OpenAI, Anthropic, or Google listing protocol for this provider",
        })
      const credential =
        previewCredential?.type === "key"
          ? Credential.Key.make({ type: "key", key: previewCredential.key })
          : selected &&
            (options?.renew
              ? yield* integration.connection
                  .resolve(selected)
                  .pipe(
                    Effect.mapError(
                      () => new UnavailableError({ message: "The selected connection could not be resolved" }),
                    ),
                  )
              : selected.type === "credential"
                ? (yield* credentials.get(selected.id))?.value
                : process.env[selected.name]
                  ? Credential.Key.make({ type: "key", key: process.env[selected.name]! })
                  : undefined)
      if (selected && !credential)
        return yield* new UnavailableError({ message: "The selected connection no longer has a credential" })
      if (credential?.type === "external")
        return yield* new InvalidError({
          message: "This external connection has no listing credential",
        })
      const settings = {
        ...(source ? source.info.settings : undefined),
        ...base?.settings,
        ...definition?.settings,
        ...credential?.metadata,
        ...(credential?.type === "key" ? credential.configuration : undefined),
      }
      const baseURL =
        typeof settings.baseURL === "string"
          ? settings.baseURL.replace(/\$\{([^}]+)\}/g, (placeholder, name: string) => process.env[name] ?? placeholder)
          : protocol === "google"
            ? "https://generativelanguage.googleapis.com/v1beta"
            : protocol === "anthropic" && packageName === "@omnixa/ai/providers/anthropic"
              ? "https://api.anthropic.com/v1"
              : nativeOpenAI
                ? "https://api.openai.com/v1"
                : undefined
      const rawURL =
        options?.list?.url ?? definition?.discovery?.list?.url ?? (baseURL && `${baseURL.replace(/\/+$/, "")}/models`)
      if (!rawURL || rawURL.includes("${"))
        return yield* new InvalidError({ message: "The model directory requires a resolved URL" })
      const url = yield* Effect.try({
        try: () => new URL(rawURL),
        catch: () => new InvalidError({ message: "The model directory URL is invalid" }),
      })
      if (nativeOpenAI && settings.queryParams !== undefined) {
        const query = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.String))(settings.queryParams)
        if (Option.isNone(query))
          return yield* new InvalidError({ message: "OpenAI queryParams must be a record of strings" })
        for (const [key, value] of Object.entries(query.value)) url.searchParams.set(key, value)
      }
      if (url.protocol !== "http:" && url.protocol !== "https:")
        return yield* new InvalidError({ message: "The model directory URL must use HTTP or HTTPS" })
      const headers: Record<string, string> = Object.fromEntries(
        Object.entries(Provider.mergeHeaders(base?.headers, definition?.headers) ?? {}).map(([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      )
      // OpenAI.config emits these defaults before given headers. Preserve the
      // same override relation after normalizing header names.
      if (nativeOpenAI && typeof settings.organization === "string" && headers["openai-organization"] === undefined)
        headers["openai-organization"] = settings.organization
      if (nativeOpenAI && typeof settings.project === "string" && headers["openai-project"] === undefined)
        headers["openai-project"] = settings.project
      const token =
        credential?.type === "key"
          ? credential.key
          : credential?.type === "oauth"
            ? credential.access
            : previewCredential?.type === "none"
              ? undefined
              : typeof settings.apiKey === "string"
                ? settings.apiKey
                : typeof settings.authToken === "string"
                  ? settings.authToken
                  : undefined
      if (credential || token || previewCredential?.type === "none") {
        delete headers.authorization
        delete headers["x-api-key"]
        delete headers["x-goog-api-key"]
      }
      if (token) {
        if (protocol === "google") {
          headers["x-goog-api-key"] = token
        } else {
          const bearer =
            protocol !== "anthropic" ||
            credential?.type === "oauth" ||
            (!credential && typeof settings.authToken === "string" && typeof settings.apiKey !== "string")
          headers[bearer ? "authorization" : "x-api-key"] = bearer ? `Bearer ${token}` : token
        }
      }
      if (protocol === "anthropic" && !headers["anthropic-version"]) headers["anthropic-version"] = "2023-06-01"
      const auth = headers.authorization
        ? "bearer"
        : headers["x-api-key"] || headers["x-goog-api-key"]
          ? "api-key"
          : "none"
      const safeURL = new URL(url)
      let embeddedSecret = Boolean(safeURL.username || safeURL.password)
      safeURL.username = ""
      safeURL.password = ""
      for (const key of safeURL.searchParams.keys()) {
        if (!/(?:key|token|secret|password|authorization)/i.test(key)) continue
        embeddedSecret = true
        safeURL.searchParams.set(key, "redacted")
      }
      const safeHeaders = Object.fromEntries(
        Object.keys(headers)
          .sort()
          .map((key) => [
            key,
            /(?:authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|secret|password|cookie)/i.test(key)
              ? "redacted"
              : headers[key],
          ]),
      )
      const identity: ModelSource.Identity = {
        providerID: input.providerID,
        ...(connection ? { connection } : {}),
        ...(selected?.type === "credential"
          ? { connectionRevision: JSON.stringify([selected.instanceID ?? "legacy", selected.generation ?? 0]) }
          : selected?.identityRevision
            ? { connectionRevision: selected.identityRevision }
            : {}),
        listURL: safeURL.href,
        protocol,
        auth,
        configurationDigest: Hash.sha256(JSON.stringify({ url: safeURL.href, headers: safeHeaders })),
      }
      return {
        identity,
        url: url.href,
        headers,
        definition: definition ?? new ConfigProvider.Info({}),
        cacheEligible: !embeddedSecret && (connection !== undefined || auth === "none"),
      } satisfies Capture
    })

    const entry = Effect.fnUntraced(function* (request: Capture) {
      const captures = current.get(request.identity.providerID) ?? new Map<string, Capture>()
      captures.set(IntegrationConnection.key(request.identity.connection) ?? "", request)
      current.set(request.identity.providerID, captures)
      const key = identityKey(request.identity)
      const existing = stored.get(key)
      if (existing) {
        if (!isDeepStrictEqual(existing.request.headers, request.headers) || existing.request.url !== request.url) {
          existing.status = {
            ...existing.status,
            phase: "idle",
            latencyMs: undefined,
            generation: existing.status.generation + 1,
            error: undefined,
          }
          yield* notify(request.identity.providerID, request.identity.connection)
        }
        existing.request = request
        return existing
      }
      const cached = request.cacheEligible
        ? Schema.decodeUnknownOption(ProviderDiscovery.Inventory)(yield* kv.get(`provider-discovery:${key}`))
        : Option.none()
      const inventory =
        Option.isSome(cached) && cached.value.complete && identityKey(cached.value.identity) === key
          ? cached.value
          : undefined
      const result: Stored = {
        request,
        inventory,
        active: 0,
        status: {
          providerID: request.identity.providerID,
          identity: request.identity,
          phase: inventory ? "ready" : "idle",
          lastSuccessAt: inventory?.observedAt,
          cachePersisted: Boolean(inventory),
          generation: 0,
        },
      }
      stored.set(key, result)
      return result
    })

    const fetch = Effect.fnUntraced(function* (request: Capture) {
      // Provider inference shape does not identify a listing request. Connection,
      // URL, list protocol and exact captured headers do identify one.
      const key = Hash.sha256(JSON.stringify({ ...request.identity, providerID: undefined }))
      const choices = flights.get(key) ?? []
      const joined = choices.find(
        (flight) => flight.url === request.url && isDeepStrictEqual(flight.headers, request.headers),
      )
      const flight = joined ?? {
        headers: request.headers,
        url: request.url,
        scope: yield* Scope.fork(scope),
        result: yield* Deferred.make<
          ProviderDiscoveryHTTP.Listing & { readonly observedAt: number },
          ProviderDiscoveryHTTP.FetchError
        >(),
        active: 0,
      }
      if (!joined) {
        flights.set(key, [...choices, flight])
        yield* (
          request.identity.protocol === "anthropic"
            ? ProviderDiscoveryHTTP.anthropic(request)
            : request.identity.protocol === "google"
              ? ProviderDiscoveryHTTP.google(request)
              : ProviderDiscoveryHTTP.openai(request)
        ).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.flatMap((listing) =>
            DateTime.nowAsDate.pipe(Effect.map((date) => ({ ...listing, observedAt: date.getTime() }))),
          ),
          Effect.exit,
          Effect.flatMap((exit) => Deferred.done(flight.result, exit)),
          Effect.forkIn(flight.scope, { startImmediately: true }),
        )
      }
      flight.active++
      return yield* Deferred.await(flight.result).pipe(
        Effect.ensuring(
          Effect.gen(function* () {
            flight.active--
            if (flight.active) return
            const remaining = (flights.get(key) ?? []).filter((item) => item !== flight)
            if (remaining.length) flights.set(key, remaining)
            if (!remaining.length) flights.delete(key)
            yield* Scope.close(flight.scope, Exit.void)
          }),
        ),
      )
    })

    const publicMetadata = (providerID: Provider.ID, definition: ConfigProvider.Info, modelID: Model.ID) => {
      const canonical =
        definition.canonical ?? (publicModels.some((item) => item.info.id === providerID) ? providerID : undefined)
      return (
        canonical &&
        publicModels.find((item) => item.info.id === canonical)?.models.find((item) => item.modelID === modelID)
          ?.metadata
      )
    }
    const resolve = (
      request: Capture,
      id: Model.ID,
      runtime: Model.Info | undefined,
      inventory: ProviderDiscovery.Inventory | undefined,
    ) => {
      const configuredModel = request.definition.models?.[id]
      const modelID = configuredModel?.modelID ?? id
      const live =
        request.definition.discovery?.enabled !== false &&
        !suspended(request.identity.providerID, request.identity.connection)
          ? inventory?.models.find((item) => item.id === modelID)?.metadata
          : undefined
      const seed =
        request.cacheEligible &&
        configuredModel?.seed &&
        identityKey(configuredModel.seed.identity) === identityKey(request.identity)
          ? configuredModel.seed.metadata
          : undefined
      return resolveMetadata({
        user: configuredModel,
        live,
        public: publicMetadata(request.identity.providerID, request.definition, modelID),
        seed,
        runtime: runtime ?? Model.Info.default(request.identity.providerID, id),
      })
    }
    const read = Effect.fnUntraced(function* (
      request: Capture,
      item: Stored,
      inventory: ProviderDiscovery.Inventory | undefined = item.inventory,
    ) {
      const available = yield* models.all(
        request.identity.connection && {
          providerID: request.identity.providerID,
          connection: request.identity.connection,
        },
      )
      const members = Object.entries(request.definition.models ?? {}).map(([id, model]) => {
        const ref = { providerID: request.identity.providerID, id: Model.ID.make(id) }
        const modelID = model.modelID ?? ref.id
        return {
          ref,
          modelID,
          ...resolve(
            request,
            ref.id,
            available.find((candidate) => candidate.providerID === ref.providerID && candidate.id === ref.id),
            inventory,
          ),
          seed: model.seed,
          membership: inventory?.models.some((candidate) => candidate.id === modelID)
            ? ("present" as const)
            : inventory?.complete
              ? ("absent" as const)
              : ("unknown" as const),
        }
      })
      return {
        status: {
          ...item.status,
          ...(request.definition.discovery?.enabled === false ||
          suspended(request.identity.providerID, request.identity.connection)
            ? { phase: "disabled" as const, latencyMs: undefined, error: undefined }
            : {}),
        },
        inventory,
        candidates: (inventory?.models ?? []).map((model) => ({
          ...model,
          managedRefs: members.filter((member) => member.modelID === model.id).map((member) => member.ref),
          membership: "present" as const,
        })),
        managed: members,
      } satisfies ProviderDiscovery.Read
    })

    const refresh = Effect.fn("ProviderDiscovery.refresh")(function* (
      input: ProviderDiscovery.RefreshInput,
      periodic = false,
    ) {
      const admitted = yield* capture(input)
      if (
        admitted.definition.discovery?.enabled === false ||
        definitions().get(input.providerID)?.discovery?.enabled === false ||
        suspended(input.providerID, admitted.identity.connection)
      )
        return yield* read(admitted, yield* entry(admitted))
      const key = sourceKey(admitted.identity)
      const owner: Source = sources.get(key) ?? {
        input: { providerID: input.providerID, connection: admitted.identity.connection },
        scope: yield* Scope.fork(scope),
        identity: identityKey(admitted.identity),
      }
      sources.set(key, owner)
      const executionScope = periodic ? owner.period : owner.scope
      if (!executionScope) return yield* read(admitted, yield* entry(admitted))
      const supervised = Effect.gen(function* () {
        const request = yield* capture(input, { renew: true })
        const item = yield* entry(request)
        if (
          definitions().get(input.providerID)?.discovery?.enabled === false ||
          suspended(input.providerID, request.identity.connection) ||
          sources.get(key) !== owner
        ) {
          const current = yield* capture(input)
          return yield* read(current, yield* entry(current))
        }
        const generation = item.status.phase === "fetching" ? item.status.generation : item.status.generation + 1
        item.active++
        item.status = {
          ...item.status,
          identity: request.identity,
          phase: "fetching",
          lastAttemptAt: (yield* DateTime.nowAsDate).getTime(),
          latencyMs: undefined,
          error: undefined,
          generation,
        }
        yield* notify(input.providerID, request.identity.connection)
        const operation = Effect.gen(function* () {
          const result = yield* fetch(request).pipe(Effect.result)
          const latest = yield* capture({ providerID: input.providerID, connection: input.connection })
          if (
            identityKey(latest.identity) !== identityKey(request.identity) ||
            latest.url !== request.url ||
            !isDeepStrictEqual(latest.headers, request.headers) ||
            latest.definition.discovery?.enabled === false ||
            suspended(input.providerID, latest.identity.connection) ||
            sources.get(key) !== owner
          )
            return yield* read(latest, yield* entry(latest))
          if (item.status.generation !== generation || !isDeepStrictEqual(item.request.headers, request.headers))
            return yield* read(item.request, item)
          if (result._tag === "Failure") {
            item.status = {
              ...item.status,
              phase: result.failure.kind === "incomplete" ? "partial" : "failed",
              latencyMs: result.failure.latencyMs,
              error: {
                kind: result.failure.kind,
                message: result.failure.message,
                ...(result.failure.httpStatus === undefined ? {} : { httpStatus: result.failure.httpStatus }),
              },
            }
            yield* notify(input.providerID, request.identity.connection)
            return yield* read(request, item)
          }
          const listing = result.success
          if (!listing.complete) {
            item.status = {
              ...item.status,
              phase: "partial",
              latencyMs: listing.latencyMs,
              error: listing.error,
            }
            yield* notify(input.providerID, request.identity.connection)
            return yield* read(request, item)
          }
          const inventory: ProviderDiscovery.Inventory = {
            identity: request.identity,
            complete: true,
            models: listing.models,
            observedAt: listing.observedAt,
            digest: Hash.sha256(JSON.stringify(listing.models)),
          }
          const changed = item.inventory?.digest !== inventory.digest
          item.inventory = inventory
          const persisted = request.cacheEligible
            ? yield* kv
                .set(
                  `provider-discovery:${identityKey(request.identity)}`,
                  Schema.encodeSync(ProviderDiscovery.Inventory)(inventory),
                )
                .pipe(
                  Effect.as(true),
                  Effect.catchCauseIf(
                    (cause) =>
                      !Cause.hasInterrupts(cause) &&
                      cause.reasons.length > 0 &&
                      cause.reasons.every((reason) => Cause.isDieReason(reason) && reason.defect instanceof SqlError),
                    () => Effect.succeed(false),
                  ),
                )
            : false
          if (item.status.generation !== generation) return yield* read(item.request, item)
          item.status = {
            ...item.status,
            phase: "ready",
            lastSuccessAt: inventory.observedAt,
            latencyMs: listing.latencyMs,
            cachePersisted: persisted,
            error:
              persisted || !request.cacheEligible
                ? undefined
                : { kind: "cache", message: "The inventory is available in memory; its cache could not be saved" },
          }
          if (changed) yield* models.reload()
          yield* notify(input.providerID, request.identity.connection)
          return yield* read(request, item)
        }).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              item.active--
              if (item.active || item.status.generation !== generation || item.status.phase !== "fetching") return
              item.status = { ...item.status, phase: item.inventory ? "ready" : "idle" }
              yield* notify(input.providerID, request.identity.connection)
            }),
          ),
        )
        return yield* operation
      })
      return yield* supervised.pipe(
        Effect.forkIn(executionScope, { startImmediately: true }),
        Effect.flatMap(Fiber.join),
      )
    })

    const sync = () =>
      lock.withPermit(
        Effect.gen(function* () {
          loaded = yield* config.entries()
          publicModels = yield* modelsDev.get()
          const configuredProviders = definitions()
          const desired = new Map<string, Capture>()
          for (const providerID of current.keys()) if (!configuredProviders.has(providerID)) current.delete(providerID)
          for (const providerID of configuredProviders.keys()) {
            const captured = yield* capture({ providerID }).pipe(Effect.result)
            if (captured._tag === "Failure") {
              current.delete(providerID)
              continue
            }
            const request = captured.success
            const captures = current.get(providerID) ?? new Map<string, Capture>()
            const previous = captures.get("")
            captures.set("", request)
            current.set(providerID, captures)
            desired.set(sourceKey(request.identity), request)
            if (previous && identityKey(previous.identity) !== identityKey(request.identity))
              yield* notify(providerID, request.identity.connection)
            const provider = yield* providers.get(providerID)
            const available =
              (yield* integration.get(provider?.integrationID ?? Integration.ID.make(providerID)))?.connections ?? []
            const keys = new Set(available.map((connection) => IntegrationConnection.key(connection)))
            for (const key of captures.keys()) if (key !== "" && !keys.has(key)) captures.delete(key)
            for (const connection of available) {
              if (IntegrationConnection.key(connection) === IntegrationConnection.key(request.identity.connection))
                continue
              const value = yield* capture({ providerID, connection }).pipe(Effect.result)
              if (value._tag === "Success") desired.set(sourceKey(value.success.identity), value.success)
            }
          }
          for (const [key, owner] of sources) {
            if (desired.has(key)) continue
            sources.delete(key)
            yield* Scope.close(owner.scope, Exit.void)
          }
          for (const [sourceID, request] of desired) {
            const providerID = request.identity.providerID
            const connection = request.identity.connection
            const definition = request.definition
            const item = yield* entry(request)
            const key = identityKey(request.identity)
            const existing = sources.get(sourceID)
            const pending = suspended(providerID, connection)
            if (definition.discovery?.enabled === false || pending || (existing && existing.identity !== key)) {
              sources.delete(sourceID)
              if (existing) yield* Scope.close(existing.scope, Exit.void)
            }
            if (definition.discovery?.enabled === false || pending) {
              if (item.status.phase !== "disabled") {
                item.status = {
                  ...item.status,
                  phase: "disabled",
                  latencyMs: undefined,
                  error: undefined,
                  generation: item.status.generation + 1,
                }
                yield* notify(providerID, connection)
              }
              continue
            }
            if (item.status.phase === "disabled") {
              item.status = {
                ...item.status,
                phase: item.inventory ? "ready" : "idle",
                generation: item.status.generation + 1,
              }
              yield* notify(providerID, connection)
            }
            if (!running) continue
            const owner: Source = sources.get(sourceID) ?? {
              input: { providerID, connection },
              scope: yield* Scope.fork(scope),
              identity: key,
            }
            sources.set(sourceID, owner)
            const interval = definition.discovery?.intervalMs ?? 300_000
            if (owner.period && (definition.discovery?.autoSync !== true || owner.interval !== interval)) {
              const period = owner.period
              owner.period = undefined
              yield* Scope.close(period, Exit.void)
            }
            if (definition.discovery?.autoSync === true && !owner.period) {
              owner.period = yield* Scope.fork(owner.scope)
              owner.interval = interval
              yield* refresh(owner.input, true).pipe(
                Effect.ignore,
                Effect.repeat(Schedule.spaced(interval)),
                Effect.forkIn(owner.period, { startImmediately: true }),
              )
            }
          }
        }).pipe(Effect.orDie),
      )

    return Service.of({
      prepare: Effect.fn("ProviderDiscovery.prepare")(function* (input) {
        const previous = current.get(input.providerID)?.get(IntegrationConnection.key(input.connection) ?? "")
        const inventory = previous && stored.get(identityKey(previous.identity))?.inventory
        const request = yield* capture(input).pipe(
          Effect.catchTag("ProviderDiscovery.Invalid", () => Effect.undefined),
          Effect.catchTag("ProviderDiscovery.Unavailable", () => Effect.undefined),
        )
        if (!request) return
        const captured = yield* entry(request)
        if (
          !previous ||
          identityKey(previous.identity) !== identityKey(request.identity) ||
          inventory !== captured.inventory
        )
          yield* models.reload()
      }),
      sync,
      bindSeeds: Effect.fn("ProviderDiscovery.bindSeeds")(function* (input) {
        const effective = yield* effectiveDefinition(config, input.providerID, input.target, input.candidate)
        const definition = new ConfigProvider.Info({
          ...ConfigProviderView.connection(effective, input.connection),
          connections: undefined,
        })
        const request = yield* capture(
          { providerID: input.providerID },
          { definition, credential: { type: "key", key: input.key } },
        ).pipe(
          Effect.catchTag("ProviderDiscovery.Invalid", () => Effect.undefined),
          Effect.catchTag("ProviderDiscovery.Unavailable", () => Effect.undefined),
        )
        if (!request) return {}
        const tag = requestTag(request)
        return Object.fromEntries(
          Object.entries(
            input.connection
              ? (input.candidate.connections?.[IntegrationConnection.key(input.connection)!]?.models ?? {})
              : (input.candidate.models ?? {}),
          ).flatMap(([id, model]) => {
            const seed = model.seed
            const proof = seed?.proofID && proofs.get(seed.proofID)
            const metadata = proof && proof.inventory.models.find((item) => item.id === (model.modelID ?? id))?.metadata
            const identity =
              seed &&
              (seed.identity.connection?.type === "credential" &&
              seed.identity.connection.id === input.credentialID &&
              seed.identity.connectionRevision === JSON.stringify([input.credentialInstanceID, 0])
                ? { ...seed.identity, connection: undefined, connectionRevision: undefined }
                : seed.identity)
            if (
              !seed ||
              !identity ||
              !proof ||
              !metadata ||
              identity.connection !== undefined ||
              identityKey(identity) !== identityKey(request.identity) ||
              proof.inventory.digest !== seed.inventoryDigest ||
              proof.inventory.observedAt !== seed.observedAt ||
              identityKey(proof.inventory.identity) !== identityKey(identity) ||
              tag !== proof.tag ||
              !isDeepStrictEqual(
                Schema.encodeSync(ModelSource.Metadata)(metadata),
                Schema.encodeSync(ModelSource.Metadata)(seed.metadata),
              )
            )
              return []
            return [
              [
                id,
                {
                  ...seed,
                  identity: {
                    ...request.identity,
                    connection: { type: "credential" as const, id: input.credentialID },
                    connectionRevision: JSON.stringify([input.credentialInstanceID, 0]),
                  },
                },
              ],
            ]
          }),
        )
      }),
      setDefaults: (providers, input) => {
        prepared = true
        if (!input) defaults.clear()
        defaults.set(
          Provider.connectionKey(input),
          new Map(
            providers.map((provider) => [
              provider.id,
              {
                ...provider,
                settings: provider.settings && { ...provider.settings },
                headers: provider.headers && { ...provider.headers },
              },
            ]),
          ),
        )
      },
      start: () =>
        Effect.gen(function* () {
          running = true
          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              running = false
              current.clear()
              for (const owner of sources.values()) yield* Scope.close(owner.scope, Exit.void)
              sources.clear()
            }),
          )
          yield* sync()
        }),
      apply: (providerID, id, model, connection) => {
        const request = current.get(providerID)?.get(IntegrationConnection.key(connection) ?? "")
        const authored = definitions().get(providerID)
        const definition = authored && ConfigProviderView.connection(authored, connection)
        if (!definition?.models?.[id]) return
        const value = request
          ? resolve({ ...request, definition }, id, model, stored.get(identityKey(request.identity))?.inventory)
          : resolveMetadata({
              user: definition.models[id],
              public: publicMetadata(providerID, definition, definition.models[id].modelID ?? id),
              runtime: model,
            })
        model.metadata = {
          ...value.metadata,
          capabilities: value.metadata.capabilities && {
            ...value.metadata.capabilities,
            input: value.metadata.capabilities.input?.slice(),
            output: value.metadata.capabilities.output?.slice(),
          },
          quote:
            value.metadata.quote?.status === "unknown"
              ? value.metadata.quote
              : value.metadata.quote && {
                  ...value.metadata.quote,
                  prices: value.metadata.quote.prices.map((cost) => ({ ...cost, cache: { ...cost.cache } })),
                },
          quota: value.metadata.quota && {
            ...value.metadata.quota,
            windows: value.metadata.quota.windows.map((window) => ({
              ...window,
              modelIDs: window.modelIDs && [...window.modelIDs],
            })),
          },
        }
        model.origins = structuredClone(value.origins)
        if (value.metadata.name !== undefined) model.name = value.metadata.name
        if (value.metadata.family !== undefined) model.family = value.metadata.family
        if (value.metadata.compatibility !== undefined)
          model.compatibility = structuredClone(value.metadata.compatibility)
        if (value.metadata.capabilities !== undefined)
          model.capabilities = Model.mergeCapabilities(value.metadata.capabilities, model.capabilities)
        if (value.metadata.limit.context !== undefined) model.limit.context = value.metadata.limit.context
        if (value.metadata.limit.input !== undefined) model.limit.input = value.metadata.limit.input
        if (value.metadata.limit.output !== undefined) model.limit.output = value.metadata.limit.output
        if (value.metadata.quote.status !== "unknown")
          model.cost = value.metadata.quote.prices.map((cost) => ({ ...cost, cache: { ...cost.cache } }))
      },
      get: Effect.fn("ProviderDiscovery.get")(function* (input) {
        const request = yield* capture(input)
        return yield* read(request, yield* entry(request))
      }),
      refresh,
      preview: Effect.fn("ProviderDiscovery.preview")(function* (input) {
        const definition = yield* previewDefinition(
          config,
          input.providerID,
          input.definition,
          input.credential.type === "connection" ? input.credential.connection : undefined,
        )
        const request = yield* capture(
          { providerID: input.providerID },
          { definition, credential: input.credential, list: input.list },
        )
        const listing = yield* (
          request.identity.protocol === "anthropic"
            ? ProviderDiscoveryHTTP.anthropic(request)
            : request.identity.protocol === "google"
              ? ProviderDiscoveryHTTP.google(request)
              : ProviderDiscoveryHTTP.openai(request)
        ).pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.result)
        const observedAt = (yield* DateTime.nowAsDate).getTime()
        const inventory: ProviderDiscovery.Inventory | undefined =
          listing._tag === "Success"
            ? {
                identity: request.identity,
                complete: listing.success.complete,
                digest: Hash.sha256(JSON.stringify(listing.success.models)),
                models: listing.success.models,
                observedAt,
                ...(listing.success.complete && input.credential.type === "key"
                  ? { proofID: crypto.randomUUID() }
                  : {}),
              }
            : undefined
        if (inventory?.proofID) {
          if (proofs.size >= 32) proofs.delete(proofs.keys().next().value!)
          proofs.set(inventory.proofID, { tag: requestTag(request), inventory })
        }
        const item: Stored = {
          request,
          inventory,
          active: 0,
          status: {
            providerID: input.providerID,
            identity: request.identity,
            phase:
              listing._tag === "Failure"
                ? listing.failure.kind === "incomplete"
                  ? "partial"
                  : "failed"
                : listing.success.complete
                  ? "ready"
                  : "partial",
            lastAttemptAt: observedAt,
            lastSuccessAt: listing._tag === "Success" && listing.success.complete ? observedAt : undefined,
            latencyMs: listing._tag === "Failure" ? listing.failure.latencyMs : listing.success.latencyMs,
            cachePersisted: false,
            generation: 0,
            error:
              listing._tag === "Failure"
                ? {
                    kind: listing.failure.kind,
                    message: listing.failure.message,
                    ...(listing.failure.httpStatus === undefined ? {} : { httpStatus: listing.failure.httpStatus }),
                  }
                : listing.success.error,
          },
        }
        return yield* read(request, item, inventory)
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Config.node,
    Credential.node,
    Integration.node,
    Provider.node,
    Model.node,
    ModelsDev.node,
    KV.node,
    Bus.node,
    Location.node,
    httpClient,
  ],
})

function identityKey(identity: ModelSource.Identity) {
  return Hash.sha256(
    JSON.stringify([
      identity.providerID,
      IntegrationConnection.key(identity.connection),
      identity.connectionRevision,
      identity.listURL,
      identity.protocol,
      identity.auth,
      identity.configurationDigest,
    ]),
  )
}

function effectiveDefinition(
  config: Config.Interface,
  providerID: Provider.ID,
  target: ProviderDefinition.Target,
  candidate: ConfigProvider.Info,
) {
  return Effect.gen(function* () {
    if (!config.provider)
      return yield* new UnavailableError({ message: "Authored provider definitions are unavailable" })
    const authored = yield* config.provider.list({ providerID, target, definition: candidate })
    const layers = authored.definitions
      .filter((item) => item.providerID === providerID)
      .map(
        (item) =>
          new Document({
            type: "document",
            path: item.source.path,
            info: new Info({
              providers: { [providerID]: item.target?.path === target.path ? candidate : item.definition },
            }),
          }),
      )
    return configured(layers).get(providerID) ?? candidate
  })
}

export function previewDefinition(
  config: Config.Interface,
  providerID: Provider.ID,
  draft: ProviderDiscovery.PreviewDefinition,
  selected?: ModelSource.ConnectionRef,
) {
  if (draft.type === "new") return Effect.succeed(new ConfigProvider.Info(draft.definition))
  if (!config.provider)
    return Effect.fail(new UnavailableError({ message: "Authored provider definitions are unavailable" }))
  return config.provider.transaction(draft.target, (file) =>
    Effect.gen(function* () {
      if (file.target.digest !== draft.expectedDigest)
        return yield* new ConfigProviderFile.ConflictError({
          target: file.target,
          message: "The configuration changed since it was read",
        })
      const connection = draft.connection ?? selected
      if (draft.connectionPatch && !connection)
        return yield* new ConfigProviderFile.InvalidTargetError({ message: "Choose the connection to edit" })
      const patch =
        draft.connectionPatch && connection
          ? ConfigProviderFile.connectionPatch(draft.patch, connection, draft.connectionPatch)
          : draft.patch
      const candidate = yield* ConfigProviderFile.preview(file, providerID, patch)
      const effective = yield* effectiveDefinition(config, providerID, draft.target, candidate)
      return new ConfigProvider.Info({
        ...ConfigProviderView.connection(effective, connection),
        connections: undefined,
      })
    }),
  )
}

const NativeOpenAI = new Set([
  "@omnixa/ai/providers/openai",
  "@omnixa/ai/providers/openai/chat",
  "@omnixa/ai/providers/openai/responses",
])

function listingProtocol(packageName: string | undefined): ModelSource.Protocol | undefined {
  if (packageName === "@omnixa/ai/providers/google") return "google"
  if (packageName === "@omnixa/ai/providers/anthropic" || packageName === "@omnixa/ai/providers/anthropic-compatible")
    return "anthropic"
  if (
    (packageName !== undefined && NativeOpenAI.has(packageName)) ||
    packageName === "@omnixa/ai/providers/openai-compatible" ||
    packageName === "@omnixa/ai/providers/openai-compatible/responses" ||
    packageName === "@omnixa/ai/providers/openai-compatible-responses"
  )
    return "openai"
}

function configured(entries: readonly Entry[]) {
  const result = new Map<Provider.ID, ConfigProvider.Info>()
  for (const entry of entries) {
    if (entry.type !== "document") continue
    for (const [id, definition] of Object.entries(entry.info.providers ?? {})) {
      const providerID = Provider.ID.make(id)
      result.set(providerID, ConfigProviderView.merge(result.get(providerID), definition))
    }
  }
  return result
}

export function resolveMetadata(input: {
  readonly user?: ConfigProvider.Model
  readonly live?: ModelSource.Metadata
  readonly public?: ModelSource.Metadata
  readonly seed?: ModelSource.Metadata
  readonly runtime: Model.Info
}) {
  const costs =
    input.user?.cost &&
    (Array.isArray(input.user.cost) ? input.user.cost : [input.user.cost]).map((cost) => ({
      ...cost,
      cache: {
        read: cost.cache?.read ?? Money.USDPerMillionTokens.zero,
        write: cost.cache?.write ?? Money.USDPerMillionTokens.zero,
      },
    }))
  const authoredQuote: ModelSource.Quote | undefined =
    input.user?.quote ??
    (costs === undefined
      ? undefined
      : costs.length === 0
        ? { status: "unknown" }
        : {
            status: costs.every(
              (cost) => cost.input === 0 && cost.output === 0 && cost.cache.read === 0 && cost.cache.write === 0,
            )
              ? "free"
              : "known",
            prices: costs,
          })
  const candidates: readonly { readonly metadata: ModelSource.Metadata; readonly origin: ModelSource.Origin }[] = [
    { metadata: { ...input.user, quote: authoredQuote }, origin: "user" },
    { metadata: input.live ?? {}, origin: "live" },
    { metadata: input.public ?? {}, origin: "public" },
    { metadata: input.seed ?? {}, origin: "seed" },
    {
      metadata: {
        name: input.runtime.name,
        family: input.runtime.family,
        compatibility: input.runtime.compatibility,
        capabilities: input.runtime.capabilities,
        limit: input.runtime.limit,
      },
      origin: "runtime-default",
    },
  ]
  const pick = <A>(field: (metadata: ModelSource.Metadata) => A | undefined) => {
    const candidate = candidates.find((candidate) => field(candidate.metadata) !== undefined)
    return candidate ? { value: field(candidate.metadata)!, origin: candidate.origin } : undefined
  }
  const name = pick((metadata) => metadata.name)
  const family = pick((metadata) => metadata.family)
  const compatibility = Object.fromEntries(
    [
      ...new Set(
        candidates.flatMap((candidate) => Struct.keys<Model.Compatibility>(candidate.metadata.compatibility ?? {})),
      ),
    ].map((key) => [key, pick((metadata) => metadata.compatibility?.[key])!]),
  )
  const tools = pick((metadata) => metadata.capabilities?.tools)
  const modalityInput = pick((metadata) => metadata.capabilities?.input)
  const output = pick((metadata) => metadata.capabilities?.output)
  const context = pick((metadata) => metadata.limit?.context)
  const tokenInput = pick((metadata) => metadata.limit?.input)
  const tokenOutput = pick((metadata) => metadata.limit?.output)
  const quote =
    authoredQuote === undefined
      ? pick((metadata) => (metadata.quote?.status === "unknown" ? undefined : metadata.quote))
      : { value: authoredQuote, origin: "user" as const }
  return {
    metadata: {
      name: name?.value,
      family: family?.value,
      compatibility: Object.fromEntries(Object.entries(compatibility).map(([key, picked]) => [key, picked.value])),
      capabilities: { tools: tools?.value, input: modalityInput?.value, output: output?.value },
      limit: { context: context?.value, input: tokenInput?.value, output: tokenOutput?.value },
      quote: quote?.value ?? { status: "unknown" as const },
      quota: input.live?.quota ?? input.runtime.metadata?.quota,
    },
    origins: {
      name: name?.origin,
      family: family?.origin,
      compatibility: Object.fromEntries(Object.entries(compatibility).map(([key, picked]) => [key, picked.origin])),
      capabilities: { tools: tools?.origin, input: modalityInput?.origin, output: output?.origin },
      limit: { context: context?.origin, input: tokenInput?.origin, output: tokenOutput?.origin },
      quote: quote?.origin ?? ("unknown" as const),
    },
  } satisfies { readonly metadata: ModelSource.Metadata; readonly origins: ModelSource.Origins }
}
