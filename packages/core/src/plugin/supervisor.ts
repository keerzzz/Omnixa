export * as PluginSupervisor from "./supervisor.js"

import { Event } from "@omnixa/schema/config"
import { Cause, Effect, Layer, Queue, Stream, Struct } from "effect"
import path from "path"
import { Config } from "../config.js"
import { ConfigPluginSource } from "../config/plugin/source.js"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { ManagedPolicy } from "../managed-policy.js"
import { Bus } from "../bus.js"
import { Npm } from "@omnixa/util/npm"
import { Plugin } from "../plugin.js"
import { Rpc } from "../rpc.js"
import { InstancePlugins } from "./instance.js"
import { PluginInternal } from "./internal.js"
import { ManagedPackages } from "./managed-packages.js"
import { PluginModule } from "./module.js"
import { SdkPlugins } from "./sdk.js"
import { PluginUpdate } from "./update.js"
import { Watcher } from "../filesystem/watcher.js"
import type { LocalPackage } from "@omnixa/schema/local-package"

const resolve = Effect.fn("PluginSupervisor.resolve")(function* (
  modules: Effect.Success<ReturnType<typeof PluginModule.make>>,
  pre: readonly Plugin.Generation[],
  post: readonly Plugin.Generation[],
  operations: readonly ConfigPluginSource.Operation[],
  install: boolean,
  running: ReadonlyMap<string, Plugin.Generation>,
) {
  const matches = (selector: string, target: string) =>
    selector === "*" || (selector.endsWith(".*") ? target.startsWith(selector.slice(0, -1)) : selector === target)
  const definitions = [...pre, ...post]
  const enabled = new Set(definitions.map((plugin) => plugin.id))
  const packages = new Map<string, Plugin.Generation>()
  const pending = new Set<string>()
  const failures = new Map<
    string,
    Plugin.Info & { readonly state: Extract<Plugin.State, { readonly status: "failed" }> }
  >()
  const plugins = () => [...definitions, ...packages.values()]

  for (const operation of operations) {
    if (operation.type === "remove") {
      if (operation.target === "*") failures.clear()
      plugins()
        .filter((plugin) => matches(operation.target, plugin.id) && !PluginInternal.guarded.has(plugin.id))
        .forEach((plugin) => enabled.delete(plugin.id))
      continue
    }

    const matched = plugins().filter((plugin) => matches(operation.target, plugin.id))
    const selectsPlugins =
      matched.length > 0 ||
      operation.target === "*" ||
      operation.target.endsWith(".*") ||
      operation.target.startsWith("omnixa.")
    if (selectsPlugins) {
      matched.forEach((plugin) => enabled.add(plugin.id))
      continue
    }

    const plugin = yield* modules.load(operation, { install }).pipe(
      Effect.catchCause((cause) => {
        const ref = `err_${crypto.randomUUID().slice(0, 8)}`
        const error = Cause.squash(cause)
        return Effect.logWarning("failed to load plugin", { target: operation.target, ref, cause }).pipe(
          Effect.as({ error: error instanceof PluginModule.LoadError ? error.message : "Plugin failed to load", ref }),
        )
      }),
    )
    if ("blocked" in plugin) {
      const previous = packages.get(operation.target)
      if (previous) enabled.delete(previous.id)
      packages.delete(operation.target)
      failures.delete(operation.target)
      continue
    }
    if ("pending" in plugin) {
      pending.add(operation.target)
      continue
    }
    if ("error" in plugin) {
      failures.set(operation.target, {
        source: pluginSource(operation.target),
        state: { status: "failed", error: plugin.error, ref: plugin.ref },
        features: { server: true },
      })
      // The new revision never became a generation, so the one already running keeps its place.
      const retained = packages.get(operation.target) ?? running.get(operation.target)
      if (!retained) continue
      packages.set(operation.target, retained)
      enabled.add(retained.id)
      continue
    }
    failures.delete(operation.target)
    const previous = packages.get(operation.target)
    if (previous) enabled.delete(previous.id)
    packages.set(operation.target, plugin)
    enabled.add(plugin.id)
  }

  const ordered = [
    ...pre.filter((plugin) => enabled.has(plugin.id)),
    ...[...packages.values()].filter((plugin) => enabled.has(plugin.id)),
    ...post.filter((plugin) => enabled.has(plugin.id)),
  ]
  // Registry activation dies on a duplicate ID, which would drop the whole generation including builtins.
  // Keep the first occurrence in boot order and report later ones like any other plugin setup failure.
  const duplicate = (plugin: Plugin.Generation, index: number) =>
    ordered.findIndex((other) => other.id === plugin.id) !== index
  return {
    plugins: ordered.filter((plugin, index) => !duplicate(plugin, index)),
    packages: new Map([...packages].filter(([, plugin]) => enabled.has(plugin.id))),
    failures: [
      ...failures.values(),
      ...ordered.filter(duplicate).map((plugin) => ({
        id: Plugin.ID.make(plugin.id),
        source: plugin.source ?? { type: "builtin" as const },
        state: { status: "failed" as const, error: `Duplicate plugin ID: ${plugin.id}` },
        features: { server: true as const, ...plugin.features },
      })),
    ],
    pending: [...pending],
  }
})

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* Config.Service
    const managed = yield* ManagedPolicy.Service
    const managedPackages = yield* ManagedPackages.Service
    const registry = yield* Plugin.Service
    const rpc = yield* Rpc.Service
    const sdk = yield* SdkPlugins.Service
    const instance = yield* InstancePlugins.Service
    const sources = yield* ConfigPluginSource.Service
    const modules = yield* PluginModule.make()
    const bus = yield* Bus.Service
    const updates = yield* PluginUpdate.Service
    const internal = yield* PluginInternal.list()
    let release: Effect.Effect<void> | undefined = yield* registry.hold()
    yield* Effect.addFinalizer(() => release ?? Effect.void)
    // Built-ins capture services from this layer; unload them before those services close.
    yield* Effect.addFinalizer(registry.close)
    let packages = new Set<string>()
    // Last generation handed to the registry per target; a failed reload keeps it in place.
    let running = new Map<string, Plugin.Generation>()
    let outdated = new Set<string>()
    const updating = new Set<string>()
    let generation = 0
    let observed = 0

    const activate = Effect.fn("PluginSupervisor.activate")(function* () {
      const current = ++generation
      // Combine internal plugins with host-contributed plugins in boot order.
      // Instance-bound plugins come last: later activation can override earlier
      // container writes, so the instance's explicit choices win over globals.
      const pre = [
        ...internal.pre.map((plugin) => ({ ...plugin, revision: "internal", source: { type: "builtin" as const } })),
        ...sdk.all(),
        ...instance.all(),
      ]
      const post = internal.post.map((plugin) => ({
        ...plugin,
        revision: "internal",
        source: { type: "builtin" as const },
      }))
      const operations = yield* sources.operations()
      const policyStatements = ManagedPolicy.statements(yield* config.entries(), managed.current())
      const managedEntries = managedPackages.list()
      const managedGenerations: Plugin.Generation[] = []
      const managedPendingStates = new Map<string, LocalPackage.ServerPackageState>()
      for (const entry of managedEntries) {
        if (!entry.current()) continue
        const blockedByServerID =
          ManagedPolicy.decision(policyStatements, "integration.use", `plugin:${entry.serverID}`) === "deny"
        const blockedByPackageID =
          ManagedPolicy.decision(policyStatements, "integration.use", `plugin:${entry.id}`) === "deny"
        if (blockedByServerID || blockedByPackageID) {
          managedPendingStates.set(entry.id, {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            status: "policy_blocked",
            error: `Blocked by managed policy: plugin:${blockedByServerID ? entry.serverID : entry.id}`,
          })
          continue
        }
        // Resolve the host adapter before the module loader. An isolated entry must never be imported by Core.
        const loaded = entry.isolated
          ? { id: entry.serverID, isolated: entry.isolated, source: pluginSource(entry.entryPath) }
          : yield* modules.load({ type: "add", target: entry.entryPath, options: {} }, { install: false }).pipe(
              Effect.catchCause((cause) => {
                const error = Cause.squash(cause)
                return Effect.logWarning("failed to load managed server package", {
                  package: entry.id,
                  serverID: entry.serverID,
                  cause,
                }).pipe(
                  Effect.as({
                    error:
                      error instanceof PluginModule.LoadError ? error.message : "Managed server package failed to load",
                  }),
                )
              }),
            )
        if ("blocked" in loaded) {
          managedPendingStates.set(entry.id, {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            status: "policy_blocked",
            error: `Blocked by managed policy: plugin:${entry.serverID}`,
          })
          continue
        }
        if ("pending" in loaded || "error" in loaded) {
          managedPendingStates.set(entry.id, {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            status: "failed",
            error: "error" in loaded ? loaded.error : "Managed server package unavailable",
          })
          continue
        }
        if (loaded.id !== entry.serverID) {
          managedPendingStates.set(entry.id, {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            status: "failed",
            error: `Server plugin ID mismatch: expected ${entry.serverID}, got ${loaded.id}`,
          })
          continue
        }
        managedGenerations.push({
          ...loaded,
          revision: JSON.stringify(["managed-package", entry.id, entry.digest, entry.activationNonce]),
          managedPackage: {
            id: entry.id,
            version: entry.version,
            digest: entry.digest,
            ...(entry.managementRpc ? { managementRpc: entry.managementRpc } : {}),
            current: entry.current,
          },
        })
      }
      // Activate everything available locally before waiting on missing package installs.
      const immediate = yield* resolve(modules, pre, [...managedGenerations, ...post], operations, false, running)
      const source = (source: Plugin.Source) =>
        source.type === "package"
          ? {
              ...source,
              ...(outdated.has(source.target) ? { outdated: true as const } : {}),
              ...(updating.has(source.target) ? { updating: true as const } : {}),
            }
          : source
      const apply = (resolved: typeof immediate) =>
        registry.activate(
          resolved.plugins.map((plugin) => (plugin.source ? { ...plugin, source: source(plugin.source) } : plugin)),
          resolved.failures.map((failure) => Struct.assign(failure, { source: source(failure.source) })),
        )
      yield* apply(immediate)
      const resolved = immediate.pending.length
        ? yield* resolve(modules, pre, [...managedGenerations, ...post], operations, true, running)
        : immediate
      if (resolved !== immediate) yield* apply(resolved)
      const activeList = yield* registry.list()
      const nextManagedStates: ManagedPackages.Status[] = []
      for (const entry of managedEntries) {
        const predetermined = managedPendingStates.get(entry.id)
        if (predetermined) {
          nextManagedStates.push(predetermined)
          continue
        }
        const info = activeList.find((item) => item.id === entry.serverID)
        const activeInfo = yield* registry.activeManaged(entry.serverID)
        const origin = activeInfo?.managedPackage
        const matchesOrigin =
          activeInfo !== undefined &&
          origin !== undefined &&
          origin.id === entry.id &&
          origin.digest === entry.digest &&
          origin.current === entry.current
        if (matchesOrigin) {
          const state = {
            id: entry.id,
            serverID: entry.serverID,
            digest: entry.digest,
            activationGeneration: activeInfo.generation,
            unavailable: activeInfo.unavailable,
          }
          if (!entry.managementRpc) {
            nextManagedStates.push({ ...state, status: "active" })
            continue
          }
          const snapshot = yield* rpc.recordManagedRegistration(entry.managementRpc, {
            packageID: entry.id,
            digest: entry.digest,
            pluginID: entry.serverID,
            activationGeneration: activeInfo.generation,
          })
          if (snapshot === "changed" || snapshot === "missing") {
            nextManagedStates.push({
              ...state,
              status: "failed",
              error:
                snapshot === "changed"
                  ? "management_registration_changed: " + entry.managementRpc
                  : "Declared management RPC is not registered by active managed plugin: " + entry.managementRpc,
            })
            continue
          }
          nextManagedStates.push({
            ...state,
            status: "active",
            managementRpc: snapshot.rpcID,
            registrationID: snapshot.registrationID,
            methods: snapshot.methods,
          })
          continue
        }
        const conflictReason =
          activeInfo && (!origin || origin.id !== entry.id)
            ? `Duplicate plugin ID conflict: ${entry.serverID} is owned by another plugin`
            : activeInfo && origin?.digest !== entry.digest
              ? `Active server plugin digest mismatch: expected ${entry.digest}, active ${origin?.digest ?? "unknown"}`
              : info?.state.status === "failed"
                ? info.state.error
                : "Managed server plugin is not active"
        nextManagedStates.push({
          id: entry.id,
          serverID: entry.serverID,
          digest: entry.digest,
          status: "failed",
          error: conflictReason,
        })
      }
      managedPackages.setStatuses(nextManagedStates, managedEntries)
      running = resolved.packages
      const targets = new Set(
        [...resolved.plugins, ...resolved.failures].flatMap((plugin) =>
          plugin.source?.type === "package" ? [plugin.source.target] : [],
        ),
      )
      packages = targets
      yield* Effect.forEach(
        targets,
        (target) => updates.check(target).pipe(Effect.map((available) => [target, available] as const)),
        { concurrency: "unbounded" },
      ).pipe(
        Effect.flatMap((checked) => {
          if (current !== generation) return Effect.void
          const next = new Set(checked.flatMap(([target, available]) => (available ? [target] : [])))
          if (next.size === outdated.size && [...next].every((target) => outdated.has(target))) return Effect.void
          outdated = next
          return apply(resolved)
        }),
        Effect.forkScoped({ startImmediately: true }),
      )
    })
    // Start source consumers before activation, without an extra merge/debounce boundary delaying them.
    // Each source owns its upstream subscriptions; the queue retains the latest observed request.
    const triggers = yield* Queue.sliding<number>(1)
    // Make accepted work visible to awaitActivation before coalescing the burst.
    const notify = Effect.gen(function* () {
      observed++
      if (!release) release = yield* registry.hold()
      yield* Queue.offer(triggers, observed)
    })
    const watch = <A>(stream: Stream.Stream<A>) =>
      stream.pipe(
        Stream.runForEach(() => notify),
        Effect.forkScoped({ startImmediately: true }),
      )
    yield* watch(sources.changes())
    yield* watch(managedPackages.changes())
    yield* watch(modules.changes())
    yield* watch(managed.changes())
    // A managed package's declared management RPC registration changing in place must be re-evaluated.
    yield* watch(
      rpc.changes.pipe(
        Stream.filter((change) => managedPackages.list().some((entry) => entry.managementRpc === change.rpcID)),
      ),
    )
    yield* watch(Stream.fromEffectRepeat(Effect.sleep("24 hours")))
    yield* watch(bus.subscribe([Event.Updated, SdkPlugins.Updated]))
    yield* watch(
      updates.changes().pipe(
        Stream.filter((update) => packages.has(update.target)),
        Stream.tap((update) =>
          Effect.sync(() => {
            update.outdated ? outdated.add(update.target) : outdated.delete(update.target)
            update.updating ? updating.add(update.target) : updating.delete(update.target)
          }),
        ),
      ),
    )
    // Run initial activation immediately; debounce only later requests. One consumer serializes both.
    yield* Stream.concat(Stream.succeed(0), Stream.fromQueue(triggers).pipe(Stream.debounce("100 millis"))).pipe(
      Stream.runForEach((target) =>
        Effect.gen(function* () {
          yield* activate().pipe(Effect.catchCause((cause) => Effect.logError("failed to reload plugins", { cause })))
          if (observed !== target) return
          const settled = release
          release = undefined
          if (settled) yield* settled
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
)

const nodeDeps = [
  Config.node,
  Plugin.node,
  Rpc.node,
  ManagedPackages.node,
  SdkPlugins.node,
  InstancePlugins.node,
  ConfigPluginSource.node,
  PluginUpdate.node,
  Bus.node,
  Npm.node,
  Watcher.node,
  PluginInternal.requirements,
] as const

function pluginSource(target: string): Plugin.Source {
  if (path.isAbsolute(target)) return { type: "local", path: target }
  return { type: "package", target }
}

export const node = makeLocationNode({ name: "plugin-supervisor", layer, deps: nodeDeps })
