export * as AgentAsset from "./agent-asset"

import { Context, Effect, Layer, Option, Schema, Scope, Stream } from "effect"
import path from "path"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { ConfigMarkdown } from "./config/markdown"
import { Bus } from "./bus"
import { FSUtil } from "@omnixa/util/fs-util"
import { Flag } from "./flag/flag"
import { KeyedMutex } from "./effect/keyed-mutex"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Location } from "./location"
import { AssetMigration } from "./asset-migration"
import { AgentAssetPath } from "./agent-asset/path"
import { parseAgentAssetConfig } from "./agent/asset-bridge"
import { Hash } from "@omnixa/util/hash"
import { Watcher } from "./filesystem/watcher"
import { AGENTS_DIR } from "./constants"
import { AssetPlacement } from "./asset-placement"
import type { CustomProfile } from "./custom-profile"
import type { Agent } from "@omnixa/schema/agent"

export { AGENTS_DIR }

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("AgentAsset.NotFound", {
  relativePath: Schema.String,
}) {}

export interface Info {
  readonly kind: "agent"
  readonly name: string
  readonly description: string
  readonly relativePath: string
  readonly config: string
  readonly source: string
  readonly revision: string
  readonly card?: Agent.CardValue
  readonly handoffs: ReadonlyArray<{
    readonly label: string
    readonly agent: string
    readonly prompt: string
    readonly send?: boolean
    readonly model?: string
  }>
}

interface InvalidEntry {
  readonly relativePath: string
  readonly errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type ReadError = AssetPlacement.Error | NotFoundError

/** Installed documents are only visible to the Custom composer, never to the global Agent transform. */
export interface PackageEntry {
  readonly digest: string
  readonly agent: Info
  readonly profile: CustomProfile.Info
  readonly current: () => boolean
}

export interface Interface {
  readonly packages: () => readonly PackageEntry[]
  readonly selectPackage: (id: string, entry: PackageEntry | undefined) => void
  readonly list: () => Effect.Effect<ReadonlyArray<Info>>
  readonly getByPath: (relativePath: string) => Effect.Effect<Info, NotFoundError>
  readonly readSource: (relativePath: string) => Effect.Effect<AssetPlacement.SourceSnapshot, ReadError>
  readonly findByName: (name: string) => Effect.Effect<Info | undefined>
  readonly hasNameConflict: (name: string, excludeRelativePath: string) => Effect.Effect<boolean>
  readonly listInvalid: () => Effect.Effect<ReadonlyArray<InvalidEntry>>
  readonly getInvalid: (relativePath: string) => Effect.Effect<InvalidEntry | undefined>
  readonly reload: () => Effect.Effect<void, FSUtil.Error>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/AgentAsset") {}

export function loadDir<E = never>(
  fs: FSUtil.Interface,
  ownerRoot: string,
  validate?: (relativePath: string, file: string) => Effect.Effect<unknown, E>,
): Effect.Effect<
  { assets: Map<string, Info>; invalid: Map<string, InvalidEntry>; byName: Map<string, string[]> },
  FSUtil.Error | E
> {
  return Effect.gen(function* () {
    const assets = new Map<string, Info>()
    const invalid = new Map<string, InvalidEntry>()
    const byName = new Map<string, string[]>()

    const files = yield* fs.scan("**/*.md", { cwd: ownerRoot, absolute: true, include: "file", dot: true })

    for (const file of files) {
      const relativePath = path.relative(ownerRoot, file).replaceAll("\\", "/")
      if (validate) yield* validate(relativePath, file)
      const raw = yield* fs
        .readFile(file)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
      if (!raw) continue

      const entry = decodeFile(relativePath, raw)
      if ("errorTag" in entry) {
        invalid.set(relativePath, entry)
        yield* Effect.logWarning("Skipping invalid agent asset", { relativePath, errorTag: entry.errorTag })
        continue
      }

      const conflicts = byName.get(entry.name)
      if (conflicts) {
        conflicts.push(relativePath)
        for (const p of conflicts) {
          assets.delete(p)
          invalid.set(p, { relativePath: p, errorTag: "name_conflict" })
        }
        yield* Effect.logWarning("Agent asset name conflict", { name: entry.name, paths: [...conflicts] })
        continue
      }
      byName.set(entry.name, [relativePath])

      assets.set(relativePath, entry)
    }

    return { assets, invalid, byName }
  })
}

export function decodeFile(relativePath: string, raw: Uint8Array): Info | InvalidEntry {
  const parsed = ConfigMarkdown.parseOption(new TextDecoder().decode(raw))
  if (!parsed || Object.keys(parsed.data).length === 0) return { relativePath, errorTag: "parse_error" }
  const frontmatter = Option.getOrUndefined(Schema.decodeUnknownOption(AgentAsset.Frontmatter)(parsed.data))
  if (!frontmatter) return { relativePath, errorTag: "bad_frontmatter" }
  const config = parseAgentAssetConfig(frontmatter.config)
  if (frontmatter.config?.trim() && config === undefined) return { relativePath, errorTag: "bad_frontmatter" }
  return {
    kind: "agent",
    name: frontmatter.name,
    description: frontmatter.description,
    relativePath,
    config: frontmatter.config || "",
    source: parsed.content,
    revision: Hash.sha256(Buffer.from(raw)),
    // D13 (S3): handoffs ride the asset config YAML (ConfigAgent.Info) and/or a
    // top-level frontmatter key; surface them as a typed field so consumers
    // (asset-bridge, the workbench) read them from the asset itself.
    handoffs: frontmatter.handoffs ?? config?.handoffs ?? [],
    ...(config?.card === undefined ? {} : { card: config.card }),
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const location = yield* Location.Service

    const installed = new Map<string, PackageEntry>()
    const ownerRoot = path.resolve(location.directory, AGENTS_DIR)
    let assets = new Map<string, Info>()
    let invalid = new Map<string, InvalidEntry>()
    let byName = new Map<string, string[]>()
    const reloadLock = KeyedMutex.makeUnsafe<string>()

    const reload = Effect.fn("AgentAsset.reload")(function* () {
      yield* reloadLock.withLock("reload")(
        Effect.gen(function* () {
          const result = yield* loadDir(fs, ownerRoot)
          assets = result.assets
          invalid = result.invalid
          byName = result.byName
        }),
      )
    })

    const list = Effect.fn("AgentAsset.list")(function* () {
      return Array.from(assets.values())
    })

    const getByPath = Effect.fn("AgentAsset.getByPath")(function* (relativePath: string) {
      const entry = assets.get(relativePath)
      if (!entry) return yield* new NotFoundError({ relativePath })
      return entry
    })

    const readSource = Effect.fn("AgentAsset.readSource")(function* (relativePath: string) {
      return yield* AssetPlacement.readSource({
        fs,
        baseDirectory: location.directory,
        ownerSubdir: AGENTS_DIR,
        relativePath,
        validatePath: AgentAssetPath.validateRelativePath,
        notFound: (validated) => new NotFoundError({ relativePath: validated }),
        loadCatalog: () => reload().pipe(Effect.map(() => ({ assets, invalid }))),
      })
    })

    const findByName = Effect.fn("AgentAsset.findByName")(function* (name: string) {
      for (const entry of assets.values()) {
        if (entry.name === name) return entry
      }
      return undefined
    })

    const hasNameConflict = Effect.fn("AgentAsset.hasNameConflict")(function* (
      name: string,
      excludeRelativePath: string,
    ) {
      return (byName.get(name) ?? []).some((p) => p !== excludeRelativePath)
    })

    const listInvalid = Effect.fn("AgentAsset.listInvalid")(function* () {
      return Array.from(invalid.values())
    })

    const getInvalid = Effect.fn("AgentAsset.getInvalid")(function* (relativePath: string) {
      return invalid.get(relativePath)
    })

    const scope = yield* Scope.Scope
    const eventsOpt = yield* Effect.serviceOption(Bus.Service)
    if (Option.isSome(eventsOpt)) {
      yield* eventsOpt.value.subscribe(Watcher.Event.Updated).pipe(
        Stream.filter((e) => FSUtil.contains(ownerRoot, e.data.file) && e.data.file.endsWith(".md")),
        Stream.runForEach(() =>
          reload().pipe(
            Effect.catch((error) =>
              Effect.logWarning("Failed to reload agent assets", {
                errorTag: "_tag" in error ? error._tag : "filesystem_error",
              }),
            ),
          ),
        ),
        Effect.forkIn(scope),
      )
    }

    // First-run legacy import must land before the initial reload so migrated
    // files are visible in the first list().
    yield* migrateLegacy(fs, location.directory, ownerRoot)
    yield* reload().pipe(Effect.orDie)

    yield* Effect.addFinalizer(() => Effect.sync(() => installed.clear()))
    return Service.of({
      packages: () => Array.from(installed.values()).filter((item) => item.current()),
      selectPackage: (id, entry) => {
        if (entry) installed.set(id, entry)
        else installed.delete(id)
      },
      list,
      getByPath,
      readSource,
      findByName,
      hasNameConflict,
      listInvalid,
      getInvalid,
      reload,
    })
  }),
)

/** First-run import of project-local legacy agents (`.claude/agents`). Best-effort: never blocks boot. */
const migrateLegacy = Effect.fnUntraced(function* (fs: FSUtil.Interface, directory: string, ownerRoot: string) {
  if (!Flag.OMNIXA_EXPERIMENTAL_CHAT_ASSET) return
  yield* AssetMigration.importOnce(fs, {
    ownerRoot,
    files: yield* AssetMigration.legacyAgentFiles(fs, directory),
    parse: AssetMigration.agentEntry,
    isValidName: AgentAssetPath.isValidSegment,
  }).pipe(Effect.catch((error) => Effect.logWarning("legacy agent migration failed", { error })))
})

export const locationLayer = layer

export const node = makeLocationNode({ service: Service, layer, deps: [FSUtil.node, Location.node] })
