export * as PackageRecovery from "./package-recovery.js"

import { randomUUID } from "node:crypto"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
import { parseTargetKey, targetKey } from "@omnixa/plugin/package-store"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "../location.js"
import { Context, Effect, LayerMap, Semaphore } from "effect"
import { AbsolutePath } from "../schema.js"
import type { Instance } from "../instance.js"
import { LocationServiceMap } from "../location-service-map.js"

import { Plugin } from "../plugin.js"
import { Rpc } from "../rpc.js"
import { ManagedPackages } from "./managed-packages.js"
import type { IsolatedRuntime } from "./isolated-runtime.js"
import { materializeServerPackage, pruneManagedPackageCache, setActiveMaterializedPackage } from "./local-package.js"

type LocationMap = LayerMap.LayerMap<Location.Ref, Instance.Services, Instance.Error>
type Target = NonNullable<ReturnType<typeof parseTargetKey>>

export interface Input {
  readonly database: PackageDatabase
  readonly isolation?: IsolatedRuntime.Host
  /** A stored approval is necessary but never authorizes this host to execute a package. */
  readonly canExecute?: (target: Target, id: string, digest: string) => boolean
}

export interface TargetReport {
  readonly target: string
  readonly id?: string
  readonly digest?: string
  readonly status: "activated" | "skipped" | "blocked" | "failed"
  readonly reason?: string
  readonly activationGeneration?: string
  readonly registrationID?: string
  readonly methods?: readonly string[]
}

export interface Report {
  readonly targets: readonly TargetReport[]
}

const activationTimeout = 10_000
const activationPoll = 25
/** One recovery per target at a time, even when two initializers race in the same process. */
const locks = new WeakMap<PackageDatabase, Map<string, Semaphore.Semaphore>>()

function lockFor(database: PackageDatabase, key: string) {
  const targets = locks.get(database) ?? new Map<string, Semaphore.Semaphore>()
  const existing = targets.get(key)
  if (existing) return existing
  const created = Semaphore.makeUnsafe(1)
  targets.set(key, created)
  locks.set(database, targets)
  return created
}

/**
 * Cold-start recovery for ordinary-service package state. Only a confirmed selected, enabled, host-compatible,
 * approved and fully re-verified managed server package is activated; installation, enable and pending writes
 * are never replayed. Failures are reported per target and never abort ordinary service startup.
 */
export const recover = Effect.fn("PackageRecovery.recover")(function* (input: Input) {
  const database = input.database
  const locations = yield* LocationServiceMap.Service
  const reports: TargetReport[] = []
  const rawTargets = yield* Effect.try(() => database.rawTargets()).pipe(
    Effect.catch(() => Effect.logWarning("package recovery skipped: targets unreadable").pipe(Effect.as([]))),
  )
  for (const raw of rawTargets) {
    const target = parseTargetKey(raw)
    if (!target) {
      reports.push({ target: raw, status: "blocked", reason: "invalid_target" })
      continue
    }
    const targetReport = yield* lockFor(database, raw)
      .withPermits(1)(recoverTarget(input, locations, target))
      .pipe(
        Effect.catchCause(() =>
          Effect.logWarning("package recovery failed for target").pipe(
            Effect.as([{ target: raw, status: "failed" as const, reason: "unexpected_error" }]),
          ),
        ),
      )
    reports.push(...targetReport)
  }
  return { targets: reports } satisfies Report
})

const recoverTarget = Effect.fnUntraced(function* (input: Input, locations: LocationMap, target: Target) {
  const database = input.database
  const store = database.store
  const key = targetKey(target)
  const report = (entry: Omit<TargetReport, "target">): TargetReport => ({ target: key, ...entry })
  if (!database.owns()) return [report({ status: "blocked", reason: "database_not_owned" })]
  if (!database.policy.valid(target)) return [report({ status: "blocked", reason: "invalid_root_or_target" })]
  const pending = yield* Effect.try(() => store.pending(target)).pipe(Effect.orElseSucceed(() => undefined))
  if (!pending) return [report({ status: "blocked", reason: "pending_unreadable" })]
  const blocked = new Set(pending.map((command) => command.id))
  const selection = yield* Effect.try(() => store.list(target)).pipe(Effect.orElseSucceed(() => undefined))
  if (selection === undefined) return [report({ status: "blocked", reason: "selection_unreadable" })]

  const reports: TargetReport[] = []
  for (const row of selection) {
    const release = row.selected
    if (blocked.has(release.id)) {
      reports.push(report({ id: release.id, digest: release.digest, status: "blocked", reason: "pending_operation" }))
      continue
    }
    if (!row.enabled) {
      reports.push(report({ id: release.id, digest: release.digest, status: "skipped", reason: "not_enabled" }))
      continue
    }
    if (!GuiExtension.isExecutableCapabilities(release.capabilities)) {
      // S4-1a does not auto-activate document packages or replay their enable intent.
      reports.push(report({ id: release.id, digest: release.digest, status: "skipped", reason: "not_server_package" }))
      continue
    }
    const result = yield* recoverPackage(input, locations, target, release.id, release.version, release.digest)
    reports.push(result)
  }
  return reports
})

const recoverPackage = Effect.fnUntraced(function* (
  input: Input,
  locations: LocationMap,
  target: Target,
  id: string,
  version: string,
  digest: string,
) {
  const database = input.database
  const store = database.store
  const report = (entry: Omit<TargetReport, "target" | "id" | "digest">): TargetReport => ({
    target: targetKey(target),
    id,
    digest,
    ...entry,
  })
  if (!database.owns()) return report({ status: "blocked", reason: "database_not_owned" })
  if (!store.enabled(target, id, digest)) return report({ status: "blocked", reason: "not_enabled_or_not_approved" })

  if (!input.isolation && !input.canExecute?.(target, id, digest))
    return report({ status: "blocked", reason: "execution_not_admitted" })
  const generationCurrent = store.capture(target, id, digest)
  const current = () =>
    generationCurrent() && (input.isolation !== undefined || input.canExecute?.(target, id, digest) === true)

  // Full archive and manifest verification before any materialization or activation.
  const pkg = yield* Effect.tryPromise(() => store.serverPackage({ location: target, id, version, digest })).pipe(
    Effect.orElseSucceed(() => undefined),
  )
  if (!pkg?.manifest.server) return report({ status: "failed", reason: "invalid_package" })
  if (Boolean(input.isolation) !== Boolean(pkg.manifest.server.protocol))
    return report({ status: "blocked", reason: "execution_not_admitted" })
  const serverID = pkg.manifest.server.id
  const server = pkg.manifest.server
  if (!current()) return report({ status: "blocked", reason: "selection_changed" })

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* locations
        .contextEffect(Location.Ref.make({ directory: AbsolutePath.make(target.directory) }))
        .pipe(Effect.orElseSucceed(() => undefined))
      if (context === undefined) return report({ status: "failed", reason: "location_unavailable" })
      const location = Context.get(context, Location.Service)
      if (
        location.workspaceID !== undefined ||
        location.directory !== target.directory ||
        location.project.id !== target.project.id ||
        location.project.directory !== target.project.directory ||
        location.project.canonical !== target.project.canonical
      )
        return report({ status: "blocked", reason: "target_mismatch" })
      if (!current()) return report({ status: "blocked", reason: "selection_changed" })
      const entryPath = input.isolation
        ? server.entry
        : yield* Effect.tryPromise(() => materializeServerPackage(id, digest, pkg.manifest, pkg.files)).pipe(
            Effect.orElseSucceed(() => undefined),
          )
      if (entryPath === undefined) return report({ status: "failed", reason: "materialize_failed" })
      if (!current()) return report({ status: "blocked", reason: "selection_changed" })
      const managed = Context.get(context, ManagedPackages.Service)
      const plugins = Context.get(context, Plugin.Service)
      const rpc = Context.get(context, Rpc.Service)
      const existing = managed.list().find((entry) => entry.id === id)
      if (existing && (existing.digest !== digest || existing.version !== version || !existing.current()))
        return report({ status: "blocked", reason: "conflicting_managed_entry" })
      const selectedByUs = existing === undefined
      if (selectedByUs) {
        setActiveMaterializedPackage(target.directory, id, digest)
        yield* managed.select(id, {
          id,
          version,
          digest,
          serverID,
          entryPath,
          ...(input.isolation
            ? {
                isolated: {
                  host: input.isolation,
                  signal: generationCurrent.signal,
                  entry: server.entry,
                  capabilities: pkg.manifest.capabilities,
                  files: pkg.files,
                },
              }
            : {}),
          activationNonce: randomUUID(),
          ...(pkg.manifest.management
            ? {
                managementRpc: pkg.manifest.management.rpc,
                ...(pkg.manifest.management.page === undefined ? {} : { managementPage: pkg.manifest.management.page }),
              }
            : {}),
          current,
        })
      }
      const cleanup = Effect.gen(function* () {
        if (!selectedByUs) return
        yield* managed.select(id, undefined)
        setActiveMaterializedPackage(target.directory, id, undefined)
        yield* Effect.tryPromise({
          try: () => pruneManagedPackageCache(id, store.referencedDigests(id)).then(() => undefined),
          catch: () => undefined,
        }).pipe(Effect.ignore)
      })
      const status = yield* waitForStatus(managed, id, digest, serverID)
      if (status.status !== "active" || !status.activationGeneration) {
        yield* cleanup
        return report({ status: "failed", reason: status.error ? "activation_failed" : status.status })
      }
      const active = yield* plugins.activeManaged(serverID)
      const generation = yield* plugins.activationGeneration(serverID)
      if (
        !active ||
        active.generation !== status.activationGeneration ||
        generation !== status.activationGeneration ||
        active.managedPackage?.id !== id ||
        active.managedPackage?.digest !== digest ||
        !active.managedPackage?.current()
      ) {
        yield* cleanup
        return report({ status: "failed", reason: "activation_identity_mismatch" })
      }
      if (pkg.manifest.management) {
        const guard = {
          packageID: id,
          digest,
          pluginID: serverID,
          activationGeneration: status.activationGeneration,
        }
        const snapshot = yield* rpc.managedRegistration(pkg.manifest.management.rpc, guard)
        if (
          !snapshot ||
          snapshot.registrationID !== status.registrationID ||
          !status.methods ||
          snapshot.methods.length !== status.methods.length ||
          snapshot.methods.some((method, index) => method !== status.methods?.[index])
        ) {
          yield* cleanup
          return report({ status: "failed", reason: "management_registration_mismatch" })
        }
      }
      return report({
        status: "activated",
        activationGeneration: status.activationGeneration,
        ...(status.registrationID ? { registrationID: status.registrationID } : {}),
        ...(status.methods ? { methods: [...status.methods] } : {}),
      })
    }),
  )
})

const waitForStatus = Effect.fnUntraced(function* (
  managed: ManagedPackages.Interface,
  id: string,
  digest: string,
  serverIDValue: string,
) {
  const deadline = Date.now() + activationTimeout
  let last: LocalPackage.ServerPackageState | undefined
  while (Date.now() < deadline) {
    const found = managed.statuses().find((state) => state.id === id && state.digest === digest)
    if (found) {
      last = found
      if (found.status === "active" || found.status === "failed" || found.status === "policy_blocked") return found
    }
    yield* Effect.sleep(`${activationPoll} millis`)
  }
  return (
    last ?? {
      id,
      serverID: serverIDValue,
      digest,
      status: "failed" as const,
      error: "activation_timeout",
    }
  )
})
