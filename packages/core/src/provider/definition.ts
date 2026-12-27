export * as ProviderDefinition from "./definition.js"

import { Cause, Context, Effect, Option, RcMap, Schema, type LayerMap } from "effect"
import { isDeepStrictEqual } from "node:util"
import { SqlError } from "effect/sql/SqlError"
import { ConfigProvider } from "@omnixa/schema/config/provider"
import { ProviderDefinition } from "@omnixa/schema/provider-definition"
import { Config } from "../config.js"
import { ConfigProviderFile } from "../config/provider-file.js"
import { ConfigProviderView } from "../config/provider-view.js"
import { Credential } from "../credential.js"
import { Integration } from "../integration.js"
import { Provider } from "../provider.js"
import { Model } from "../model.js"
import { KV } from "../kv.js"
import { IntegrationConnection } from "../integration/connection.js"
import { LocationServiceMap } from "../location-service-map.js"
import { ProviderDiscovery } from "./discovery.js"
import type { ModelSource } from "@omnixa/schema/model-source"
import type { Location } from "../location.js"
import type { Instance } from "../instance.js"

export {
  Info,
  List,
  SaveInput,
  SaveResult,
  RemoveInput,
  RemoveResult,
  decodeSave,
  decodeRemove,
} from "@omnixa/schema/provider-definition"

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("ProviderDefinition.Unavailable", {
  message: Schema.String,
}) {}

export class AdoptionError extends Schema.TaggedError<AdoptionError>()("ProviderDefinition.Adoption", {
  stage: Schema.Literals(["credential", "connection", "catalog"]),
  message: Schema.String,
}) {}

export const get = Effect.fn("ProviderDefinition.get")(function* (providerID?: Provider.ID) {
  const config = yield* Config.Service
  if (!config.provider) return yield* new UnavailableError({ message: "Authored provider definitions are unavailable" })
  const authored = yield* config.provider.list()
  const integrations = yield* Integration.Service
  const credentials = yield* Credential.Service
  const providers = yield* Provider.Service
  const connections = new Map(
    (yield* integrations.list()).map((integration) => [integration.id, integration.connections]),
  )
  // An unreadable routing preference must not hide provider diagnostics or advertise CLI defaults.
  const global = config.globalDocuments
    ? yield* config.globalDocuments().pipe(Effect.catch(() => Effect.undefined))
    : undefined
  const definitions = yield* Effect.forEach(
    authored.definitions.filter((item) => providerID === undefined || item.providerID === providerID),
    (item) =>
      Effect.gen(function* () {
        const provider = yield* providers.get(item.providerID)
        const integrationID = provider?.integrationID ?? Integration.ID.make(item.providerID)
        const known = connections.get(integrationID) ?? []
        const available = known.length ? known : IntegrationConnection.stored(yield* credentials.list(integrationID))
        const safe = ConfigProviderFile.redact(item.definition)
        return {
          ...item,
          ...safe,
          inherited: authored.definitions
            .slice(0, authored.definitions.indexOf(item))
            .filter((prior) => prior.providerID === item.providerID)
            .map((prior) => prior.source),
          connections: available,
          activeConnection: IntegrationConnection.active(available),
          ...(item.source.scope === "global" &&
          global?.findLast((doc) => doc.info.providers?.[item.providerID])?.path === item.source.path &&
          provider &&
          integrationID === String(item.providerID)
            ? {
                delegatedModelIDs: Object.keys(item.definition.models ?? {})
                  .filter((id) => ConfigProvider.delegatedMessagesEndpoint(item.definition, id))
                  .map((id) => Model.ID.make(id)),
              }
            : {}),
        } satisfies ProviderDefinition.Info
      }),
  )
  return {
    targets: authored.targets,
    definitions,
    ...(global && config.update ? { delegatedModel: Config.latest(global, "delegated_cli_model") ?? null } : {}),
  } satisfies ProviderDefinition.List
})

export const save = Effect.fn("ProviderDefinition.save")(function* (input: ProviderDefinition.SaveInput) {
  const config = yield* Config.Service
  if (!config.provider) return yield* new UnavailableError({ message: "Authored provider definitions are unavailable" })
  if (!input.providerID.trim() || !input.submissionID.trim())
    return yield* new ConfigProviderFile.InvalidTargetError({ message: "Provider and submission IDs must be nonempty" })
  const credentials = yield* Credential.Service
  const integrations = yield* Integration.Service
  const providers = yield* Provider.Service
  const models = yield* Model.Service
  const kv = yield* KV.Service
  const discovery = Option.getOrUndefined(yield* Effect.serviceOption(ProviderDiscovery.Service))
  const locations = Option.getOrUndefined(yield* Effect.serviceOption(LocationServiceMap.Service))
  let definition: ProviderDefinition.DefinitionResult = { status: "unchanged" }
  let credential: ProviderDefinition.CredentialResult = { status: "skipped" }
  let catalog: ProviderDefinition.CatalogResult = { status: "pending" }
  let addedModelIDs: readonly Model.ID[] = []
  let connectionRef: ModelSource.ConnectionRef | undefined

  yield* config.provider
    .transaction(input.target, (file, write, reload) =>
      Effect.gen(function* () {
        definition = { status: "unchanged", target: file.target }
        const original = file.definitions[input.providerID]
        const local = input.connection !== undefined || input.connectionPatch !== undefined
        const previous = local
          ? (Object.values(original?.connections ?? {}).find(
              (item) => item.adoption?.submissionID === input.submissionID,
            )?.adoption ?? (original?.adoption?.submissionID === input.submissionID ? original.adoption : undefined))
          : original?.adoption
        const retry = previous?.submissionID === input.submissionID
        const receiptKey = (submissionID: string) =>
          `provider-definition-submission:${JSON.stringify([input.target.scope, input.target.path, input.providerID, submissionID])}`
        if (!retry && (yield* kv.get(receiptKey(input.submissionID))) !== undefined)
          return yield* new ConfigProviderFile.ConflictError({
            target: file.target,
            message: "This submission was superseded by a later save",
          })
        const action =
          input.credential.type === "create" &&
          input.credential.key !== undefined &&
          !input.credential.key.trim() &&
          !retry
            ? { type: "keep" as const }
            : input.credential
        const integrationID =
          (yield* providers.get(input.providerID))?.integrationID ?? Integration.ID.make(input.providerID)
        const active = yield* integrations.connection.active(integrationID)
        const credentialID = retry
          ? previous.credentialID
          : action.type === "create"
            ? Credential.ID.create()
            : action.type === "use"
              ? action.credentialID
              : input.connection
                ? input.connection.type === "credential"
                  ? input.connection.id
                  : undefined
                : active?.type === "credential"
                  ? active.id
                  : undefined
        const credentialInstanceID =
          action.type === "create" ? (retry ? previous.credentialInstanceID : crypto.randomUUID()) : undefined
        connectionRef = input.connection ?? (credentialID ? { type: "credential", id: credentialID } : active)
        if (local && !connectionRef)
          return yield* new ConfigProviderFile.InvalidTargetError({ message: "Choose the connection to edit" })
        if (
          input.connection &&
          action.type !== "keep" &&
          (input.connection.type !== "credential" || input.connection.id !== credentialID)
        )
          return yield* new ConfigProviderFile.InvalidTargetError({
            message: "A new account requires its own connection",
          })
        const connectionKey = local ? IntegrationConnection.key(connectionRef) : undefined
        const localOriginal = connectionKey === undefined ? undefined : original?.connections?.[connectionKey]
        const authoredPatch: ConfigProviderFile.Patch =
          local && connectionRef
            ? ConfigProviderFile.connectionPatch(input.patch, connectionRef, input.connectionPatch)
            : input.patch
        const draft = yield* ConfigProviderFile.preview(file, input.providerID, authoredPatch)
        const savedCredential =
          retry && action.type === "create" && credentialID ? yield* credentials.get(credentialID) : undefined
        const key =
          action.type === "create"
            ? action.key?.trim()
              ? action.key
              : savedCredential?.value.type === "key"
                ? savedCredential.value.key
                : undefined
            : undefined
        const authoredModels =
          connectionKey !== undefined ? (draft.connections?.[connectionKey]?.models ?? {}) : (draft.models ?? {})
        const seeds =
          discovery &&
          action.type === "create" &&
          key &&
          credentialID &&
          credentialInstanceID &&
          Object.values(authoredModels).some(
            (model) => model.seed && (model.seed.identity.connection === undefined || (retry && !savedCredential)),
          )
            ? yield* discovery.bindSeeds({
                providerID: input.providerID,
                target: input.target,
                candidate: draft,
                key,
                credentialID,
                credentialInstanceID,
                connection: local ? connectionRef : undefined,
              })
            : {}
        const patch = Object.keys(seeds).length ? withSeeds(authoredPatch, connectionKey, seeds) : authoredPatch
        const candidate =
          patch === authoredPatch ? draft : yield* ConfigProviderFile.preview(file, input.providerID, patch)
        const targetDigest = ConfigProviderFile.digest(candidate)
        if (
          retry &&
          (previous?.targetDefinitionDigest !== targetDigest ||
            !original ||
            !isDeepStrictEqual(ConfigProviderFile.authored(original), ConfigProviderFile.authored(candidate)) ||
            previous.credentialAction !== action.type ||
            (action.type === "use" && action.credentialID !== previous.credentialID) ||
            (action.type === "create" && action.label !== undefined && action.label !== previous.credentialLabel) ||
            (action.type === "create" && action.activate !== undefined && action.activate !== previous.activate))
        )
          return yield* new ConfigProviderFile.ConflictError({
            target: file.target,
            message: "This submission ID already belongs to a different save",
          })
        if (!retry && input.expectedDigest !== file.target.digest)
          return yield* new ConfigProviderFile.ConflictError({
            target: file.target,
            message: "The configuration changed since it was read",
          })

        const beforeMembers = local ? (localOriginal?.models ?? original?.models) : original?.models
        const afterMembers =
          connectionKey !== undefined
            ? (candidate.connections?.[connectionKey]?.models ?? candidate.models)
            : candidate.models
        addedModelIDs = retry
          ? previous.addedModelIDs
          : Object.keys(afterMembers ?? {})
              .filter((id) => !beforeMembers?.[id])
              .map((id) => Model.ID.make(id))
        const sharedChanged = !isDeepStrictEqual(executionDefinition(original), executionDefinition(candidate))
        const executionChanged = !isDeepStrictEqual(
          executionDefinition(original && ConfigProviderView.connection(original, local ? connectionRef : undefined)),
          executionDefinition(ConfigProviderView.connection(candidate, local ? connectionRef : undefined)),
        )
        const adoptionConnection = retry
          ? original?.adoption?.submissionID === input.submissionID
            ? undefined
            : connectionRef
          : local && !sharedChanged
            ? connectionRef
            : undefined
        const currentAdoption = local ? localOriginal?.adoption : original?.adoption
        const simple =
          action.type === "keep" && !executionChanged && (!currentAdoption || currentAdoption.phase === "ready")
        // A reserved identity without its credential cannot prove a re-entered key.
        // Keep the reserved ID while separating unproven previews from the new instance.
        const unconfirmed =
          retry &&
          key &&
          !savedCredential &&
          action.type === "create" &&
          Object.entries(authoredModels).some(
            ([id, model]) =>
              model.seed?.identity.connection?.type === "credential" &&
              model.seed.identity.connection.id === credentialID &&
              model.seed.identity.connectionRevision === JSON.stringify([credentialInstanceID, 0]) &&
              seeds[id] === undefined,
          )
        let adoption: ConfigProvider.Adoption = retry
          ? unconfirmed
            ? { ...previous, credentialInstanceID: crypto.randomUUID() }
            : previous
          : {
              phase: simple ? "ready" : action.type === "create" && !action.key?.trim() ? "draft" : "applying",
              submissionID: input.submissionID,
              targetDefinitionDigest: targetDigest,
              stage: simple ? "complete" : "credential",
              credentialAction: action.type,
              credentialID,
              credentialInstanceID,
              credentialLabel: action.type === "create" ? (action.label ?? "default") : undefined,
              activate: action.type === "create" ? (action.activate ?? !active) : action.type === "use" && !local,
              addedModelIDs,
            }

        const qualifyCredential = Effect.fnUntraced(function* () {
          if (!adoption.credentialID) return undefined
          const stored = yield* credentials.get(adoption.credentialID)
          if (stored && stored.integrationID !== integrationID)
            return yield* new ConfigProviderFile.ConflictError({
              target: file.target,
              message: "The credential belongs to a different integration",
            })
          if (stored && adoption.credentialInstanceID && stored.instanceID !== adoption.credentialInstanceID)
            return yield* new ConfigProviderFile.ConflictError({
              target: file.target,
              message: "The saved credential was replaced after this submission",
            })
          if (
            stored &&
            action.type === "create" &&
            action.key?.trim() &&
            (stored.value.type !== "key" || stored.value.key !== action.key)
          )
            return yield* new ConfigProviderFile.ConflictError({
              target: file.target,
              message: "This submission ID already saved a different credential",
            })
          return stored
        })
        const completedCredential = retry ? yield* qualifyCredential() : undefined
        const available = () => isAvailable(providers, input.providerID, local ? connectionRef : undefined)
        if (retry && adoption.phase === "ready") {
          credential =
            adoption.credentialAction !== "keep" && !completedCredential
              ? {
                  status: "failed",
                  credentialID: adoption.credentialID,
                  message: "The completed save's credential was removed",
                }
              : {
                  status:
                    adoption.credentialAction === "create"
                      ? "created"
                      : adoption.credentialAction === "use"
                        ? "used"
                        : "kept",
                  credentialID: adoption.credentialID,
                }
          catalog = (yield* available())
            ? { status: "ready" }
            : { status: "unavailable", message: "The definition is saved; this provider is currently unavailable" }
          return undefined
        }

        const adoptCatalog = Effect.gen(function* () {
          yield* integrations.reload()
          if (discovery) yield* discovery.sync()
          yield* providers.reload()
          yield* models.reload()
          if (!locations) return
          yield* reloadLocations(
            locations,
            config,
            input.target,
            adoption.phase !== "ready" ? input.providerID : undefined,
            adoptionConnection,
          )
        })
        const advance = Effect.fnUntraced(function* (next: ConfigProvider.Adoption, initial = false) {
          const written = yield* write(
            initial
              ? { type: "patch", providerID: input.providerID, patch, adoption: next, connection: adoptionConnection }
              : { type: "adoption", providerID: input.providerID, adoption: next, connection: adoptionConnection },
          )
          adoption = next
          definition = { status: "saved", target: written.target }
          yield* reload
          yield* adoptCatalog
        })
        if (!retry) {
          const displaced =
            adoptionConnection && connectionKey !== undefined
              ? original?.connections?.[connectionKey]?.adoption
              : original?.adoption
          if (displaced) yield* kv.set(receiptKey(displaced.submissionID), { superseded: true })
          yield* advance(adoption, true)
        }
        if (retry) yield* unconfirmed ? advance(adoption) : reload.pipe(Effect.andThen(adoptCatalog))

        if (adoption.phase !== "ready") {
          // Synchronously rebuild the original transforms from Config.current before
          // changing a globally active credential. The terminal policy still runs last.
          if (yield* available())
            return yield* new AdoptionError({
              stage: "catalog",
              message: "The saved adoption has not suspended its affected source",
            })
          if (adoption.credentialAction !== "keep") {
            const stored = yield* qualifyCredential()
            if (adoption.credentialAction === "create" && !stored) {
              const key = action.type === "create" ? action.key : undefined
              if (!key?.trim()) {
                credential = {
                  status: "pending",
                  credentialID: adoption.credentialID,
                  message: "Enter the API key to finish this saved definition",
                }
                return undefined
              }
              yield* credentialBoundary(
                credentials.create({
                  id: adoption.credentialID,
                  instanceID: adoption.credentialInstanceID,
                  integrationID,
                  value: Credential.Key.make({ type: "key", key }),
                  label: adoption.credentialLabel,
                  activate: adoption.activate,
                }),
              )
            }
            if (adoption.credentialAction === "use" && !stored)
              return yield* new AdoptionError({
                stage: "credential",
                message: "The selected credential no longer exists",
              })
            if (adoption.activate && adoption.credentialID && adoption.stage === "credential") {
              const selected = yield* integrations.connection.active(integrationID)
              if (selected?.type !== "credential" || selected.id !== adoption.credentialID)
                yield* credentialBoundary(credentials.activate(adoption.credentialID))
            }
            credential = {
              status: adoption.credentialAction === "create" ? "created" : "used",
              credentialID: adoption.credentialID,
            }
          }
          if (adoption.credentialAction === "keep") credential = { status: "kept", credentialID: adoption.credentialID }
          if (adoption.stage === "credential") yield* advance({ ...adoption, phase: "applying", stage: "connection" })
          const connection =
            local && connectionRef
              ? yield* integrations.connection.get(integrationID, connectionRef)
              : yield* integrations.connection.active(integrationID)
          if (adoption.activate && (connection?.type !== "credential" || connection.id !== adoption.credentialID))
            return yield* new AdoptionError({
              stage: "connection",
              message: "The selected connection changed while adopting this definition",
            })
          if (connection) {
            const resolved = yield* integrations.connection
              .resolve(connection)
              .pipe(
                Effect.mapError(
                  () =>
                    new AdoptionError({ stage: "connection", message: "The saved connection could not be resolved" }),
                ),
              )
            if (!resolved)
              return yield* new AdoptionError({
                stage: "connection",
                message: "The saved connection has no usable credential",
              })
          }
          if (!connection && adoption.credentialAction !== "keep")
            return yield* new AdoptionError({
              stage: "connection",
              message: "The saved credential has no matching connection",
            })
          if (adoption.stage !== "catalog") yield* advance({ ...adoption, phase: "applying", stage: "catalog" })
          yield* advance({ ...adoption, phase: "ready", stage: "complete" })
        }
        if (simple) credential = { status: "kept", credentialID: adoption.credentialID }
        catalog = (yield* available())
          ? { status: "ready" }
          : {
              status: "unavailable",
              message: "The definition is saved; execution is disabled or denied by provider policy",
            }
        return undefined
      }),
    )
    .pipe(
      Effect.catchTags(
        fileErrors((result) => {
          definition = result
        }),
      ),
      Effect.catchTag("ProviderDefinition.Adoption", (error) =>
        Effect.sync(() => {
          if (error.stage === "credential") credential = { ...credential, status: "failed", message: error.message }
          if (error.stage !== "credential")
            catalog = { status: error.stage === "catalog" ? "pending" : "failed", message: error.message }
        }),
      ),
    )
  const readback = yield* get(input.providerID)
  const info = readback.definitions.find(
    (item) => item.target?.scope === input.target.scope && item.target.path === input.target.path,
  )
  return {
    providerID: input.providerID,
    submissionID: input.submissionID,
    definition,
    credential,
    catalog,
    connection: connectionRef,
    info,
    addedModelIDs,
  } satisfies ProviderDefinition.SaveResult
})

export const remove = Effect.fn("ProviderDefinition.remove")(function* (input: ProviderDefinition.RemoveInput) {
  const config = yield* Config.Service
  if (!config.provider) return yield* new UnavailableError({ message: "Authored provider definitions are unavailable" })
  const integrations = yield* Integration.Service
  const providers = yield* Provider.Service
  const models = yield* Model.Service
  const discovery = Option.getOrUndefined(yield* Effect.serviceOption(ProviderDiscovery.Service))
  const locations = Option.getOrUndefined(yield* Effect.serviceOption(LocationServiceMap.Service))
  let definition: ProviderDefinition.DefinitionResult = { status: "unchanged" }
  yield* config.provider
    .transaction(input.target, (file, write, reload) =>
      Effect.gen(function* () {
        if (file.target.digest !== input.expectedDigest)
          return yield* new ConfigProviderFile.ConflictError({
            target: file.target,
            message: "The configuration changed since it was read",
          })
        if (!file.definitions[input.providerID]) {
          definition = { status: "unchanged", target: file.target }
          return undefined
        }
        const written = yield* write({ type: "remove", providerID: input.providerID })
        definition = { status: "saved", target: written.target }
        yield* reload
        yield* integrations.reload()
        if (discovery) yield* discovery.sync()
        yield* providers.reload()
        yield* models.reload()
        if (locations) yield* reloadLocations(locations, config, input.target)
        return undefined
      }),
    )
    .pipe(
      Effect.catchTags(
        fileErrors((result) => {
          definition = result
        }),
      ),
    )
  return {
    providerID: input.providerID,
    definition,
    inherited: (yield* get(input.providerID)).definitions.map((item) => item.source),
  } satisfies ProviderDefinition.RemoveResult
})

function fileErrors(record: (result: ProviderDefinition.DefinitionResult) => void) {
  const failed = (error: ConfigProviderFile.InvalidDocumentError | ConfigProviderFile.WriteError) =>
    Effect.sync(() => record({ status: "failed", target: error.target, message: error.message }))
  return {
    "ConfigProviderFile.Conflict": (error: ConfigProviderFile.ConflictError) =>
      Effect.sync(() => record({ status: "conflict", target: error.target, message: error.message })),
    "ConfigProviderFile.InvalidDocument": failed,
    "ConfigProviderFile.Write": failed,
    "ConfigProviderFile.Read": (error: ConfigProviderFile.ReadError) =>
      Effect.sync(() => record({ status: "failed", message: error.message })),
  }
}

function withSeeds(
  patch: ConfigProviderFile.Patch,
  connectionKey: string | undefined,
  seeds: Readonly<Record<string, ModelSource.Seed>>,
): ConfigProviderFile.Patch {
  const local = connectionKey === undefined ? undefined : patch.set?.connections?.[connectionKey]
  const authored = connectionKey === undefined ? patch.set?.models : local?.models
  const models = {
    ...authored,
    ...Object.fromEntries(
      Object.entries(seeds).map(([id, seed]) => [id, new ConfigProvider.Model({ ...authored?.[id], seed })]),
    ),
  }
  const changes =
    connectionKey === undefined
      ? { models }
      : { connections: { ...patch.set?.connections, [connectionKey]: { ...local, models } } }
  return { ...patch, set: new ConfigProvider.Info({ ...patch.set, ...changes }) }
}

function isAvailable(providers: Provider.Interface, providerID: Provider.ID, connection?: ModelSource.ConnectionRef) {
  return providers
    .snapshot(connection && { providerID, connection })
    .pipe(Effect.map((view) => view.available.some((item) => item.provider.id === providerID)))
}

function executionDefinition(definition: ConfigProvider.Info | undefined) {
  const value = { ...definition }
  delete value.name
  delete value.adoption
  delete value.connections
  if (value.discovery) value.discovery = { enabled: value.discovery.enabled, list: value.discovery.list }
  if (value.models)
    value.models = Object.fromEntries(
      Object.entries(value.models).map(([id, model]) => {
        const result = { ...model }
        delete result.name
        delete result.quote
        delete result.cost
        return [id, result]
      }),
    )
  return value
}

function credentialBoundary<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return effect.pipe(
    Effect.catchCauseIf(
      (cause) =>
        !Cause.hasInterrupts(cause) &&
        cause.reasons.length > 0 &&
        cause.reasons.every((reason) => Cause.isDieReason(reason) && reason.defect instanceof SqlError),
      () =>
        Effect.fail(
          new AdoptionError({
            stage: "credential",
            message: "The credential could not be saved; reopen the definition to resume",
          }),
        ),
    ),
  )
}

function reloadLocations(
  locations: LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>,
  current: Config.Interface,
  target: ProviderDefinition.Target,
  pendingProviderID?: Provider.ID,
  pendingConnection?: ModelSource.ConnectionRef,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      for (const ref of yield* RcMap.keys(locations.rcMap)) {
        const cached = yield* locations.contextEffectOption(ref).pipe(
          Effect.mapError(
            () =>
              new AdoptionError({
                stage: "catalog",
                message: "A loaded Location could not refresh its provider definitions",
              }),
          ),
        )
        if (Option.isNone(cached)) continue
        const config = Context.get(cached.value, Config.Service)
        if (config === current || !config.provider) continue
        if (!(yield* config.provider.reload(target))) continue
        const integrations = Context.get(cached.value, Integration.Service)
        const providers = Context.get(cached.value, Provider.Service)
        const models = Context.get(cached.value, Model.Service)
        const discovery = Context.get(cached.value, ProviderDiscovery.Service)
        yield* integrations.reload()
        yield* discovery.sync()
        yield* providers.reload()
        yield* models.reload()
        if (pendingProviderID && (yield* isAvailable(providers, pendingProviderID, pendingConnection)))
          return yield* new AdoptionError({
            stage: "catalog",
            message: "A loaded Location has not suspended the pending provider",
          })
      }
      return undefined
    }),
  )
}
