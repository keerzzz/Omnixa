export * as ExecutionSourceRegistry from "./registry.js"

import { createHash } from "node:crypto"
import { Context, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope, Semaphore } from "effect"
import { ExecutionSource, ExecutionSourceEvent } from "@omnixa/schema/execution-source"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Bus } from "../bus.js"
import { KV } from "../kv.js"
import { Location } from "../location.js"
import type { Producer } from "../plugin/service.js"
import type {
  ExecutionRunInput,
  ExecutionRunResult,
  ExecutionSourceContribution,
  ExecutionSourceInspection,
} from "./types.js"

export class ConflictError extends Schema.TaggedError<ConflictError>()("ExecutionSource.ConflictError", {
  contributionID: Schema.String,
  sourceID: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Execution source conflict (${this.contributionID} / ${this.sourceID}): ${this.reason}`
  }
}

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("ExecutionSource.UnavailableError", {
  sourceID: Schema.String,
  code: Schema.Literals([
    "not_found",
    "disabled",
    "revoked",
    "missing_dependency",
    "protocol_incompatible",
    "unverified_producer",
    "unavailable",
  ]),
  reason: Schema.String,
}) {
  override get message() {
    return `Execution source "${this.sourceID}" unavailable (${this.code}): ${this.reason}`
  }
}

export interface RegisteredContribution {
  readonly contributionID: string
  readonly pluginID: string
  readonly localID: string
  readonly activationRevision: string
  readonly contribution: ExecutionSourceContribution
  readonly producer?: ExecutionSource.Producer
  readonly verifiedProducer: boolean
  revoked: boolean
  readonly activeRuns: Set<string>
  readonly drained: Deferred.Deferred<void>
  disposeCount: number
}

export interface AcquiredExecutionRun {
  readonly runID: string
  readonly contributionID: string
  readonly sourceID: ExecutionSource.ID
  readonly producer?: ExecutionSource.Producer
  readonly verifiedProducer: boolean
  readonly activationRevision: string
  readonly capabilities: ExecutionSource.Capabilities
  readonly readCliVersion?: () => Effect.Effect<string, Error>
  readonly runScope: Scope.Closeable
  readonly execute: (input: ExecutionRunInput) => Effect.Effect<ExecutionRunResult, Error>
  readonly release: () => Effect.Effect<void>
}

interface StoredSourceSettings {
  readonly disabled: Record<string, boolean>
  readonly instances: Record<string, ExecutionSource.InstanceDescriptor[]>
}

const SETTINGS_KV_KEY = "execution_source:settings:v1"

const StoredSettingsSchema = Schema.Struct({
  disabled: Schema.Record(Schema.String, Schema.Boolean),
  instances: Schema.Record(Schema.String, Schema.Array(ExecutionSource.InstanceDescriptor)),
})

export interface Interface {
  /** Registers a contribution inside the caller's activation Scope; revokes automatically on Scope close. */
  readonly register: (input: {
    readonly pluginID: string
    readonly contribution: ExecutionSourceContribution
    readonly producer?: Producer
    readonly activationRevision?: string
  }) => Effect.Effect<string, ConflictError, Scope.Scope>
  /** Lists the safe metadata catalog for this Location without starting native processes. */
  readonly list: () => Effect.Effect<readonly ExecutionSource.CatalogEntry[]>
  readonly discover: (
    sourceID: string,
    instanceID: string,
  ) => Effect.Effect<ExecutionSource.ModelSnapshot, UnavailableError>
  /** Reads one catalog entry by logical ID or contributionID. */
  readonly get: (idOrContributionID: string) => Effect.Effect<ExecutionSource.CatalogEntry | undefined>
  /** Resolves a registered entry for read-only inspection or reconciliation. */
  readonly resolveRegistered: (idOrContributionID: string) => Effect.Effect<RegisteredContribution | undefined>
  /** Acquires an isolated Session-owned run scope with atomic revocation check. */
  readonly acquireRun: (input: {
    readonly sourceID: ExecutionSource.ID
    readonly contributionID?: string
    readonly requireVerifiedProducer?: boolean
  }) => Effect.Effect<AcquiredExecutionRun, UnavailableError>
  /** Production enable/disable persisted in the shared KV/config owner. */
  readonly setEnabled: (sourceID: string, enabled: boolean) => Effect.Effect<void>
  /** Adds or updates an external connection instance (credential references only). */
  readonly upsertInstance: (sourceID: string, instance: ExecutionSource.InstanceDescriptor) => Effect.Effect<void>
  /** Removes a configured external connection instance. */
  readonly removeInstance: (sourceID: string, instanceID: string) => Effect.Effect<void>
  /** Returns active run count for a contribution (used by lifecycle verification). */
  readonly activeRunCount: (contributionID: string) => Effect.Effect<number>
  /** Returns exact disposal count for a contribution after revocation/settlement. */
  readonly disposalCount: (contributionID: string) => Effect.Effect<number>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/ExecutionSourceRegistry") {}

const defaultSettings = (): StoredSourceSettings => ({ disabled: {}, instances: {} })

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const kv = yield* KV.Service
    const location = yield* Location.Service

    const byContributionID = new Map<string, RegisteredContribution>()
    const byLogicalID = new Map<string, RegisteredContribution>()
    const retiredDisposals = new Map<string, number>()
    let catalogRevision = 0
    const registryLock = Semaphore.makeUnsafe(1)
    let runSeq = 0

    const locationRef = Location.Ref.make({
      directory: location.directory,
      workspaceID: location.workspaceID,
    })

    const emitCatalogChanged = () => {
      catalogRevision += 1
      return bus
        .publish(ExecutionSourceEvent.CatalogChanged, {
          location: locationRef,
          revision: String(catalogRevision),
        })
        .pipe(Effect.ignore)
    }

    const readSettings = (): Effect.Effect<StoredSourceSettings> =>
      kv.get(SETTINGS_KV_KEY).pipe(
        Effect.map((raw) => {
          if (raw === undefined) return defaultSettings()
          const decoded = Schema.decodeUnknownOption(StoredSettingsSchema)(raw)
          if (decoded._tag === "None") return defaultSettings()
          return {
            disabled: { ...decoded.value.disabled },
            instances: Object.fromEntries(Object.entries(decoded.value.instances).map(([k, v]) => [k, [...v]])),
          }
        }),
        Effect.orElseSucceed(() => defaultSettings()),
      )

    const emitGlobalCatalogChanged = () =>
      bus.publish(ExecutionSourceEvent.SettingsChanged, { scope: "catalog" }, { global: true }).pipe(Effect.ignore)

    const writeSettings = (settings: StoredSourceSettings) =>
      kv
        .set(SETTINGS_KV_KEY, Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(settings)))
        .pipe(Effect.andThen(emitCatalogChanged()), Effect.andThen(emitGlobalCatalogChanged()))

    const findActiveEntry = (sourceID: string, contributionID?: string): RegisteredContribution | undefined => {
      if (contributionID) return byContributionID.get(contributionID)
      return byLogicalID.get(sourceID) ?? byContributionID.get(sourceID)
    }

    const disposeIfDrained = (entry: RegisteredContribution) => {
      if (!entry.revoked || entry.activeRuns.size || entry.disposeCount) return
      entry.disposeCount += 1
      retiredDisposals.set(entry.contributionID, entry.disposeCount)
      Deferred.doneUnsafe(entry.drained, Exit.void)
    }

    const revoke = (entry: RegisteredContribution) => {
      entry.revoked = true
      byContributionID.delete(entry.contributionID)
      byLogicalID.delete(entry.contribution.id)
      disposeIfDrained(entry)
    }

    const register: Interface["register"] = ({ pluginID, contribution, producer, activationRevision }) =>
      Effect.gen(function* () {
        const entry = yield* registryLock.withPermit(
          Effect.gen(function* () {
            const contributionID = `${pluginID}:${contribution.localID}`
            const existingExact = byContributionID.get(contributionID)
            if (existingExact && !existingExact.revoked && contribution.replaces !== contributionID) {
              return yield* new ConflictError({
                contributionID,
                sourceID: contribution.id,
                reason: `Contribution "${contributionID}" is already registered`,
              })
            }
            const existingLogical = byLogicalID.get(contribution.id)
            if (
              existingLogical &&
              !existingLogical.revoked &&
              existingLogical.contributionID !== contributionID &&
              contribution.replaces !== existingLogical.contributionID &&
              contribution.replaces !== contribution.id
            ) {
              return yield* new ConflictError({
                contributionID,
                sourceID: contribution.id,
                reason: `Logical source "${contribution.id}" is already owned by "${existingLogical.contributionID}"; specify replaces explicitly`,
              })
            }

            // Only host-verified producers (from builtin or PluginModule digest) grant verifiedProducer status.
            const verifiedProducer =
              producer !== undefined && producer.id.trim().length > 0 && producer.revision.trim().length > 0
            const normalizedProducer: ExecutionSource.Producer | undefined = verifiedProducer
              ? { id: producer.id, revision: producer.revision }
              : undefined

            const entry: RegisteredContribution = {
              contributionID,
              pluginID,
              localID: contribution.localID,
              activationRevision: activationRevision ?? `rev-${Date.now()}-${catalogRevision + 1}`,
              contribution,
              producer: normalizedProducer,
              verifiedProducer,
              revoked: false,
              activeRuns: new Set(),
              drained: yield* Deferred.make<void>(),
              disposeCount: 0,
            }

            const replaced = existingExact ?? existingLogical
            if (replaced) revoke(replaced)

            byContributionID.set(contributionID, entry)
            byLogicalID.set(contribution.id, entry)
            return entry
          }),
        )

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const changed = yield* registryLock.withPermit(
              Effect.sync(() => {
                // A replaced activation can close after its successor has reused both IDs.
                if (entry.revoked) return false
                revoke(entry)
                return true
              }),
            )
            if (changed) yield* emitCatalogChanged()
          }),
        )
        yield* emitCatalogChanged()
        return entry.contributionID
      })

    const enabledFor = (entry: RegisteredContribution, settings: StoredSourceSettings) => {
      if (entry.contribution.capabilities.streaming === "unverified") return false
      const disabled = settings.disabled[entry.contribution.id] ?? entry.contribution.defaultEnabled === false
      return !settings.disabled[entry.contributionID] && !disabled
    }

    // Identity excludes presentation labels, transient activation IDs and credentials themselves.
    const snapshotKey = (entry: RegisteredContribution, instance: ExecutionSource.InstanceDescriptor) => {
      const identity = JSON.stringify([
        entry.contributionID,
        entry.contribution.id,
        entry.producer,
        locationRef.directory,
        locationRef.workspaceID,
        instance.id,
        instance.connection,
      ])
      return `execution_source:models:v1:${createHash("sha256").update(identity).digest("hex")}`
    }
    const readSnapshot = (entry: RegisteredContribution, instance: ExecutionSource.InstanceDescriptor) =>
      kv.get(snapshotKey(entry, instance)).pipe(
        Effect.map((value): ExecutionSource.ModelSnapshot => {
          const saved = Schema.decodeUnknownOption(ExecutionSource.ModelSnapshot)(value)
          return saved._tag === "Some" ? saved.value : { instanceID: instance.id, status: "not_checked", models: [] }
        }),
      )

    const toCatalogEntry = (
      entry: RegisteredContribution,
      settings: StoredSourceSettings,
    ): Effect.Effect<ExecutionSource.CatalogEntry> =>
      Effect.gen(function* () {
        const enabled = enabledFor(entry, settings)
        const inspected: ExecutionSourceInspection = yield* entry.contribution.inspect().pipe(
          Effect.catch(() =>
            Effect.succeed<ExecutionSourceInspection>({
              availability: { status: "unavailable", reason: "Execution source inspection failed" },
              instances: [],
              models: [],
            }),
          ),
        )
        const availability: ExecutionSource.Availability = !enabled
          ? { status: "disabled", reason: `Execution source "${entry.contribution.id}" is disabled` }
          : !entry.verifiedProducer && entry.contribution.kind === "external"
            ? {
                status: "unverified_producer",
                reason: "Programmatic contribution lacks a host-verified producer identity",
              }
            : inspected.availability
        const customInstances = settings.instances[entry.contribution.id] ?? []
        const mergedInstances = [
          ...inspected.instances,
          ...customInstances.filter((item) => !inspected.instances.some((base) => base.id === item.id)),
        ]
        return {
          id: entry.contribution.id,
          contributionID: entry.contributionID,
          pluginID: entry.pluginID,
          localID: entry.localID,
          name: entry.contribution.name,
          description: entry.contribution.description,
          kind: entry.contribution.kind,
          enabled,
          producer: entry.producer,
          verifiedProducer: entry.verifiedProducer,
          activationRevision: entry.activationRevision,
          availability,
          capabilities: entry.contribution.capabilities,
          instances: mergedInstances,
          ...(entry.contribution.discover && entry.verifiedProducer
            ? {
                snapshots: yield* Effect.forEach(mergedInstances, (instance) => readSnapshot(entry, instance)),
              }
            : {}),
          models: entry.contribution.discover ? [] : [...inspected.models],
          sdkVersion: entry.contribution.sdkVersion,
          cliVersion: inspected.cliVersion,
          protocolVersion: inspected.protocolVersion ?? entry.contribution.protocolVersion,
        }
      })

    const list: Interface["list"] = () =>
      Effect.gen(function* () {
        const settings = yield* readSettings()
        const entries = Array.from(byContributionID.values()).filter((e) => !e.revoked)
        const catalog = yield* Effect.forEach(entries, (entry) => toCatalogEntry(entry, settings), {
          concurrency: "unbounded",
        })
        return catalog.toSorted((a, b) => {
          if (a.kind !== b.kind) return a.kind === "builtin" ? -1 : 1
          return a.id.localeCompare(b.id)
        })
      })

    const get: Interface["get"] = (idOrContributionID) =>
      Effect.gen(function* () {
        const entry = findActiveEntry(idOrContributionID)
        if (!entry || entry.revoked) return undefined
        const settings = yield* readSettings()
        return yield* toCatalogEntry(entry, settings)
      })

    const discover: Interface["discover"] = (sourceID, instanceID) =>
      Effect.gen(function* () {
        const entry = findActiveEntry(sourceID)
        const discoverModels = entry?.contribution.discover
        if (!entry?.verifiedProducer || entry.revoked || !discoverModels)
          return yield* new UnavailableError({
            sourceID,
            code: "not_found",
            reason: "Source does not support discovery",
          })
        const catalog = yield* toCatalogEntry(entry, yield* readSettings())
        const discovery = yield* registryLock.withPermit(
          Effect.gen(function* () {
            if (entry.revoked)
              return yield* new UnavailableError({ sourceID, code: "revoked", reason: "Source was unloaded" })
            const instance = catalog.instances.find((item) => item.id === instanceID)
            if (!instance)
              return yield* new UnavailableError({ sourceID, code: "not_found", reason: "Unknown connection instance" })
            const fiber = yield* discoverModels({ cwd: location.directory, instance }).pipe(
              Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.fail("timeout" as const) }),
              Effect.result,
              Effect.forkChild({ startImmediately: true }),
            )
            return { fiber, instance }
          }),
        )
        const result = yield* Fiber.join(discovery.fiber)
        const instance = discovery.instance
        const snapshot = yield* registryLock.withPermit(
          Effect.gen(function* () {
            if (entry.revoked)
              return yield* new UnavailableError({ sourceID, code: "revoked", reason: "Source was unloaded" })
            const previous = yield* readSnapshot(entry, instance)
            const checkedAt = Date.now()
            const snapshot: ExecutionSource.ModelSnapshot =
              result._tag === "Success"
                ? { instanceID, checkedAt, succeededAt: checkedAt, status: "ready", ...result.success }
                : {
                    ...previous,
                    checkedAt,
                    status: previous.succeededAt === undefined ? "failed" : "stale",
                    error: result.failure,
                  }
            yield* kv.set(
              snapshotKey(entry, instance),
              Schema.encodeSync(Schema.toCodecJson(ExecutionSource.ModelSnapshot))(snapshot),
            )
            return snapshot
          }),
        )
        yield* emitCatalogChanged()
        return snapshot
      })

    const resolveRegistered: Interface["resolveRegistered"] = (idOrContributionID) =>
      Effect.sync(() => {
        const entry = findActiveEntry(idOrContributionID)
        return entry && !entry.revoked ? entry : undefined
      })

    const acquireRun: Interface["acquireRun"] = ({ sourceID, contributionID, requireVerifiedProducer }) =>
      Effect.gen(function* () {
        const entry = findActiveEntry(sourceID, contributionID)
        if (!entry) {
          return yield* new UnavailableError({
            sourceID,
            code: "not_found",
            reason: `Execution source "${contributionID ?? sourceID}" is not registered`,
          })
        }
        if (entry.revoked) {
          return yield* new UnavailableError({
            sourceID,
            code: "revoked",
            reason: `Execution source "${entry.contributionID}" has been unloaded or revoked`,
          })
        }
        const settings = yield* readSettings()
        if (!enabledFor(entry, settings)) {
          return yield* new UnavailableError({
            sourceID,
            code: "disabled",
            reason: `Execution source "${entry.contribution.id}" is disabled`,
          })
        }
        if (requireVerifiedProducer && !entry.verifiedProducer) {
          return yield* new UnavailableError({
            sourceID,
            code: "unverified_producer",
            reason: `Execution source "${entry.contributionID}" does not carry a verified producer`,
          })
        }
        const inspected = yield* entry.contribution.inspect()
        if (inspected.availability.status !== "ready") {
          return yield* new UnavailableError({
            sourceID,
            code: inspected.availability.status,
            reason: inspected.availability.reason,
          })
        }
        // Re-check revocation after async inspect() to guarantee linearizable acquire vs revoke boundary.
        if (entry.revoked) {
          return yield* new UnavailableError({
            sourceID,
            code: "revoked",
            reason: `Execution source "${entry.contributionID}" was revoked during acquisition`,
          })
        }
        if (!entry.contribution.startRun) {
          return yield* new UnavailableError({
            sourceID,
            code: "unavailable",
            reason: `Execution source "${entry.contributionID}" does not expose an external runner`,
          })
        }

        const runID = `run_${++runSeq}_${Date.now()}`
        const runScope = yield* Scope.make()
        entry.activeRuns.add(runID)
        let released = false
        const startRun = entry.contribution.startRun

        const release = () =>
          Effect.gen(function* () {
            if (released) return
            released = true
            yield* Scope.close(runScope, Exit.void)
            entry.activeRuns.delete(runID)
            disposeIfDrained(entry)
          })

        return {
          runID,
          contributionID: entry.contributionID,
          sourceID: entry.contribution.id,
          producer: entry.producer,
          verifiedProducer: entry.verifiedProducer,
          activationRevision: entry.activationRevision,
          capabilities: entry.contribution.capabilities,
          ...(entry.contribution.readCliVersion ? { readCliVersion: entry.contribution.readCliVersion } : {}),
          runScope,
          execute: (runInput) => startRun(runInput).pipe(Effect.provideService(Scope.Scope, runScope)),
          release,
        } satisfies AcquiredExecutionRun
      })

    const setEnabled: Interface["setEnabled"] = (sourceID, enabled) =>
      Effect.gen(function* () {
        const settings = yield* readSettings()
        settings.disabled[sourceID] = !enabled
        yield* writeSettings(settings)
      })

    const upsertInstance: Interface["upsertInstance"] = (sourceID, instance) =>
      Effect.gen(function* () {
        const settings = yield* readSettings()
        const existing = settings.instances[sourceID] ?? []
        const next = existing.filter((item) => item.id !== instance.id)
        next.push(instance)
        settings.instances[sourceID] = next
        yield* writeSettings(settings)
      })

    const removeInstance: Interface["removeInstance"] = (sourceID, instanceID) =>
      Effect.gen(function* () {
        const settings = yield* readSettings()
        const existing = settings.instances[sourceID] ?? []
        settings.instances[sourceID] = existing.filter((item) => item.id !== instanceID)
        yield* writeSettings(settings)
      })

    const activeRunCount: Interface["activeRunCount"] = (contributionID) =>
      Effect.sync(() => byContributionID.get(contributionID)?.activeRuns.size ?? 0)

    const disposalCount: Interface["disposalCount"] = (contributionID) =>
      Effect.sync(() => byContributionID.get(contributionID)?.disposeCount ?? retiredDisposals.get(contributionID) ?? 0)

    return Service.of({
      register,
      discover,
      list,
      get,
      resolveRegistered,
      acquireRun,
      setEnabled,
      upsertInstance,
      removeInstance,
      activeRunCount,
      disposalCount,
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Bus.node, KV.node, Location.node],
})
