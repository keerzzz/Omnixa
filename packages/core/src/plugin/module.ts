export * as PluginModule from "./module.js"

import type { Plugin } from "@omnixa/plugin/effect/plugin"
import { Host } from "@omnixa/plugin/host"
import { createPluginSources } from "@omnixa/plugin/source"
import { Npm } from "@omnixa/util/npm"
import { Deferred, Effect, FiberSet, PubSub, Schema, Stream } from "effect"
import path from "path"
import { stat } from "node:fs/promises"
import { fileURLToPath, pathToFileURL } from "url"
import type { ConfigPluginSource } from "../config/plugin/source.js"
import type { Generation } from "../plugin.js"
import { PluginPromise } from "./promise.js"
import { Producer } from "./service.js"
import { CompositionDigest } from "../composition/digest.js"
import { Config } from "../config.js"
import { ManagedPolicy } from "../managed-policy.js"
import { Watcher } from "../filesystem/watcher.js"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat, readdir, realpath, readlink } from "node:fs/promises"

// Native imports outlive Location/PluginModule scopes. Keep their byte identity for the same lifetime so a changed
// generation cannot relabel cached code; Npm updates publish a new generation path instead of editing one in place.
const installedModules = new Map<string, { sourceDigest: string; module: Promise<unknown> }>()

export const make = Effect.fn("PluginModule.make")(function* () {
  const config = yield* Config.Service
  const managed = yield* ManagedPolicy.Service
  const watcher = yield* Watcher.Service
  const scope = yield* Effect.scope
  const runPromise = yield* FiberSet.makeRuntimePromise()
  const changes = yield* PubSub.unbounded<void>()
  const watched = new Set<string>()
  const watch = Effect.fn("PluginModule.watch")(function* (file: string) {
    if (watched.has(file)) return
    watched.add(file)
    const ready = yield* Deferred.make<void>()
    const target = yield* Effect.promise(() => watchTarget(file))
    const updates = yield* watcher.subscribe(target, Deferred.succeed(ready, undefined))
    yield* updates.pipe(
      Stream.runForEach(() => PubSub.publish(changes, undefined)),
      Effect.ensuring(Deferred.succeed(ready, undefined)),
      Effect.forkIn(scope, { startImmediately: true }),
    )
    yield* Deferred.await(ready)
  })
  const sources = yield* Effect.acquireRelease(
    Effect.sync(() => createPluginSources((file) => runPromise(watch(file)))),
    (sources) => Effect.sync(() => sources.dispose()),
  )
  return {
    load: (
      operation: Extract<ConfigPluginSource.Operation, { type: "add" }>,
      options?: { readonly install?: boolean },
    ) =>
      Effect.gen(function* () {
        const version = operation.target.lastIndexOf("@")
        const target =
          path.isAbsolute(operation.target) || version <= 0 ? operation.target : operation.target.slice(0, version)
        if (
          ManagedPolicy.decision(
            ManagedPolicy.statements(yield* config.entries(), managed.current()),
            "integration.use",
            `plugin:${target}`,
          ) === "deny"
        )
          return { blocked: true as const }
        return yield* load(operation, sources, options)
      }),
    changes: () => Stream.fromPubSub(changes),
  }
})

// A missing dependency may have missing parents too. Watch the nearest existing
// ancestor recursively so creating the rest of the path can trigger recovery.
function watchTarget(file: string): Promise<Watcher.WatchInput> {
  return stat(file).then(
    (info) => ({ path: file, type: info.isDirectory() ? "directory" : "file" }),
    (cause) => {
      if (path.dirname(file) === file) throw cause
      return watchTarget(path.dirname(file))
    },
  )
}

const Module = Schema.Struct({
  default: Schema.Union([
    Schema.Struct({
      id: Schema.String,
      effect: Schema.declare<Plugin["effect"]>((input): input is Plugin["effect"] => typeof input === "function"),
    }),
    Schema.Struct({
      id: Schema.String,
      setup: Schema.declare<Parameters<typeof PluginPromise.fromPromise>[0]["setup"]>(
        (input): input is Parameters<typeof PluginPromise.fromPromise>[0]["setup"] => typeof input === "function",
      ),
    }),
  ]),
})

export class LoadError extends Schema.TaggedError<LoadError>()("PluginModule.LoadError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const load = Effect.fn("PluginModule.load")(function* (
  operation: Extract<ConfigPluginSource.Operation, { type: "add" }>,
  sources: ReturnType<typeof createPluginSources>,
  options?: { readonly install?: boolean },
) {
  const local = path.isAbsolute(operation.target)
  const npm = yield* Npm.Service
  const installed = local
    ? undefined
    : options?.install === false
      ? yield* npm.resolve(operation.target)
      : yield* npm.add(operation.target)
  // Legacy auto-discovery still admits standalone server sources. Configured
  // local plugins always arrive here as directories.
  const entrypoints: Host.Entrypoints =
    local && (yield* Effect.promise(() => stat(operation.target))).isFile()
      ? { server: pathToFileURL(operation.target).href }
      : yield* Effect.sync(() => Host.resolve(installed ?? { directory: operation.target }))
  const entrypoint = entrypoints.server
  if (!local && options?.install === false && !entrypoint) return { pending: true as const }
  if (!entrypoint) return yield* new LoadError({ message: `Plugin entrypoint not found: ${operation.target}` })
  yield* Effect.log({ msg: "loading plugin", id: operation.target, entrypoint })
  const loaded = yield* Effect.promise(async () => {
    if (local) return await sources.read(entrypoint)
    if (!installed) throw new Error(`Installed plugin source is unavailable: ${operation.target}`)
    // Include the installed dependency tree because plugin tools can close over transitive package code.
    const sourceRoot = installedSourceRoot(installed.directory)
    const sourceDigest = await digestInstalledSources(sourceRoot)
    const previous = installedModules.get(entrypoint)
    if (previous && previous.sourceDigest !== sourceDigest)
      throw new Error(`Installed plugin generation changed after import: ${operation.target}`)
    const module =
      previous?.module ??
      (async () => {
        const loaded = await Host.load(entrypoint)
        if (sourceDigest !== (await digestInstalledSources(sourceRoot)))
          throw new Error(`Installed plugin source changed while loading: ${operation.target}`)
        return loaded
      })()
    if (!previous) installedModules.set(entrypoint, { sourceDigest, module })
    return { module: await module, version: installed.revision, sourceDigest }
  })
  const value = (yield* Schema.decodeUnknownEffect(Module)(loaded.module).pipe(
    Effect.mapError(
      (cause) =>
        new LoadError({
          message: "Plugin must export a default definition with an id and an effect or setup function.",
          cause,
        }),
    ),
  )).default
  const plugin = "effect" in value ? value : PluginPromise.fromPromise(value)
  return {
    id: plugin.id,
    features: {
      ...(entrypoints.tui ? { tui: true as const } : {}),
      ...(entrypoints.rpc ? { rpc: true as const } : {}),
    },
    revision: JSON.stringify([operation, loaded.version, loaded.sourceDigest]),
    ...(loaded.sourceDigest === undefined
      ? {}
      : {
          producer: new Producer({
            id: plugin.id,
            revision: CompositionDigest.computeDigest({ source: loaded.sourceDigest, options: operation.options }),
          }),
        }),
    source: path.isAbsolute(operation.target)
      ? { type: "local" as const, path: fileURLToPath(entrypoint) }
      : {
          type: "package" as const,
          target: operation.target,
          ...(installed?.version ? { version: installed.version } : {}),
        },
    effect: (host) => plugin.effect({ ...host, options: operation.options }),
  } satisfies Generation
})

async function digestInstalledSources(root: string) {
  const sourceRoot = await realpath(root)
  const entries: Array<readonly [string, string, number, number, string?]> = []
  const rootInfo = await lstat(sourceRoot)
  entries.push([".", "directory", rootInfo.mode & 0o7777, 0])
  const visit = async (directory: string): Promise<void> => {
    for (const entry of (await readdir(directory, { withFileTypes: true })).toSorted((left, right) =>
      left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
    )) {
      const file = path.join(directory, entry.name)
      const relative = path.relative(sourceRoot, file).replaceAll("\\", "/")
      const info = await lstat(file)
      const mode = info.mode & 0o7777
      if (info.isSymbolicLink()) {
        const target = await realpath(file)
        const targetRelative = path.relative(sourceRoot, target)
        // A link outside this installation tree can execute bytes that the producer digest cannot bind.
        if (
          !targetRelative ||
          targetRelative === ".." ||
          targetRelative.startsWith(`..${path.sep}`) ||
          path.isAbsolute(targetRelative)
        )
          throw new Error(`Installed plugin source links outside its package tree: ${relative}`)
        entries.push([relative, "link", mode, 0, await readlink(file)])
        continue
      }
      if (info.isDirectory()) {
        entries.push([relative, "directory", mode, 0])
        await visit(file)
        continue
      }
      if (!info.isFile()) {
        entries.push([relative, "other", mode, 0])
        continue
      }
      const content = createHash("sha256")
      for await (const chunk of createReadStream(file)) content.update(chunk)
      const after = await lstat(file)
      if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.mode !== info.mode)
        throw new Error(`Installed plugin source changed while reading: ${relative}`)
      entries.push([relative, "file", mode, info.size, content.digest("hex")])
    }
  }
  await visit(sourceRoot)
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex")
}

function installedSourceRoot(directory: string) {
  let current = path.resolve(directory)
  while (path.basename(current) !== "node_modules") {
    const parent = path.dirname(current)
    if (parent === current) throw new Error(`Installed plugin is not under node_modules: ${directory}`)
    current = parent
  }
  return current
}
