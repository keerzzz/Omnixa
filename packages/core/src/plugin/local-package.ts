export * as LocalPackageRuntime from "./local-package.js"

import { Effect, Struct } from "effect"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { PackageStore } from "@omnixa/plugin/package-store"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { Composition } from "@omnixa/schema/composition"
import { Profile, Revision } from "@omnixa/schema/custom-profile"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { AgentAsset } from "../agent-asset.js"
import { AgentAssetPath } from "../agent-asset/path.js"
import { AgentAssetBridge } from "../agent/asset-bridge.js"
import { CustomProfile } from "../custom-profile.js"
import { CustomProfilePath } from "../custom-profile/path.js"
import { SkillFile } from "../config/plugin/skill-file.js"
import type { Skill } from "../skill.js"
import type { ManagedPackages } from "./managed-packages.js"
import type { IsolatedRuntime } from "./isolated-runtime.js"

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

/** Tracks active materialized `(packageID, digest)` references by Location directory in this process. */
const activeMaterializedByPackage = new Map<string, Map<string, string>>()

export function setActiveMaterializedPackage(locationDirectory: string, id: string, digest?: string) {
  const map = activeMaterializedByPackage.get(id) ?? new Map<string, string>()
  if (digest) {
    map.set(locationDirectory, digest)
    activeMaterializedByPackage.set(id, map)
    return
  }
  map.delete(locationDirectory)
  if (map.size === 0) activeMaterializedByPackage.delete(id)
}

export function activeMaterializedDigests(id: string): ReadonlySet<string> {
  const map = activeMaterializedByPackage.get(id)
  return map ? new Set(map.values()) : new Set()
}

export function managedPackageCacheRoot(id: string) {
  return path.join(Global.Path.cache, "managed-packages", id)
}

/** Reclaims unpacked managed package cache directories once no stored selection/recovery/pending or live runtime references them. */
export async function pruneManagedPackageCache(id: string, referencedDigests: ReadonlySet<string>) {
  const root = managedPackageCacheRoot(id)
  const entries = await readdir(root, { withFileTypes: true }).catch(() => undefined)
  if (!entries) return []
  const live = activeMaterializedDigests(id)
  const removed: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (referencedDigests.has(entry.name) || live.has(entry.name)) continue
    await rm(path.join(root, entry.name), { recursive: true, force: true }).catch(() => undefined)
    removed.push(entry.name)
  }
  const remaining = await readdir(root).catch(() => [])
  if (remaining.length === 0) {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
  return removed
}

/** Materializes verified managed server package files into an immutable digest-addressed cache directory. */
export async function materializeServerPackage(
  id: string,
  digest: string,
  manifest: GuiExtension.LocalPackage,
  files: ReadonlyArray<{ path: string; data: Uint8Array }>,
): Promise<string> {
  if (!manifest.server) throw new Error("missingServerEntry")
  const allowed = new Set([manifest.server.entry, ...(manifest.server.files ?? [])])
  const selected = files.filter((file) => allowed.has(file.path))
  if (!selected.some((file) => file.path === manifest.server?.entry)) throw new Error("missingServerEntry")
  const root = path.join(managedPackageCacheRoot(id), digest)
  await mkdir(root, { recursive: true })
  for (const file of selected) {
    const target = path.resolve(root, file.path)
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error("invalidPath")
    await mkdir(path.dirname(target), { recursive: true })
    const expectedDigest = sha256(file.data)
    const existing = await readFile(target).catch(() => undefined)
    if (existing && sha256(existing) === expectedDigest) continue
    const temp = `${target}.${randomUUID()}.tmp`
    await writeFile(temp, file.data)
    await rename(temp, target)
  }
  return path.resolve(root, manifest.server.entry)
}

/** A persisted selection alone never grants access on a new Location instance. */
export const apply = Effect.fnUntraced(function* (
  skills: Skill.Interface,
  agents: AgentAsset.Interface,
  command: LocalPackage.Command,
  plan: Pick<Awaited<ReturnType<PackageStore["prepare"]>>, "archive" | "after">,
  commit: () => void,
  current: (() => boolean) & { readonly signal?: AbortSignal },
  managedPackages?: ManagedPackages.Interface,
  beforeUse?: () => void,
  isolation?: IsolatedRuntime.Host,
) {
  if (beforeUse && command.action !== "install") yield* Effect.try({ try: beforeUse, catch: () => "commit" as const })
  const archive = plan.archive
  const manifest = archive?.manifest
  const localManifest = manifest?.schema === "omnixa.local-package/1" ? manifest : undefined
  const custom =
    archive &&
    localManifest &&
    (GuiExtension.documentKind(localManifest) === "custom" || GuiExtension.composerKind(localManifest))
      ? yield* Effect.try({ try: () => readCustom(command, archive.files, current), catch: () => "asset" as const })
      : undefined
  if (command.action === "install") return yield* Effect.try({ try: commit, catch: () => "commit" as const })
  const digest = plan.after?.enabled ? plan.after.selected.digest : undefined
  const documents: Skill.Info[] = []
  if (digest && !custom && localManifest?.assets.some((asset) => asset.kind === "skill")) {
    if (!archive) return yield* Effect.fail("asset" as const)
    for (const asset of localManifest.assets) {
      if (asset.kind !== "skill") continue
      const file = archive.files.find((item) => item.path === asset.path)
      if (!file) return yield* Effect.fail("asset" as const)
      // Managed documents have no adjacent directory or executable resources to enumerate.
      const root = path.resolve(path.parse(command.location.directory).root, ".omnixa-package", digest)
      const result = SkillFile.parse(root, path.join(root, file.path), file.data.toString("utf8"))
      if (result._tag !== "Parsed") return yield* Effect.fail("asset" as const)
      documents.push(Struct.assign(result.skill, { package: { id: command.id, digest, path: file.path } }))
    }
  }
  // The two loaders have disjoint contracts. An isolated declaration is never an in-process module.
  const isolated = localManifest?.server?.protocol
  if (digest && localManifest?.server && (Boolean(isolated) !== Boolean(isolation) || (isolated && !current.signal)))
    return yield* Effect.fail("asset" as const)
  const serverEntryPath = isolated
    ? localManifest.server?.entry
    : digest && localManifest?.server && archive
      ? yield* Effect.tryPromise({
          try: () => {
            beforeUse?.()
            return materializeServerPackage(command.id, digest, localManifest, archive.files)
          },
          catch: () => "asset" as const,
        })
      : undefined
  const publish = () => {
    commit()
    agents.selectPackage(command.id, digest ? custom : undefined)
  }
  const updateServer = Effect.gen(function* () {
    if (!managedPackages) return
    if (digest && localManifest?.server && serverEntryPath) {
      setActiveMaterializedPackage(command.location.directory, command.id, digest)
      yield* managedPackages.select(command.id, {
        id: command.id,
        version: command.version,
        digest,
        serverID: localManifest.server.id,
        entryPath: serverEntryPath,
        ...(isolated && isolation && current.signal && archive
          ? {
              isolated: {
                host: isolation,
                signal: current.signal,
                entry: serverEntryPath,
                capabilities: localManifest.capabilities,
                files: archive.files.filter(
                  (file) => file.path === serverEntryPath || localManifest.server?.files?.includes(file.path),
                ),
              },
            }
          : {}),
        activationNonce: randomUUID(),
        ...(localManifest.management
          ? {
              managementRpc: localManifest.management.rpc,
              ...(localManifest.management.page === undefined ? {} : { managementPage: localManifest.management.page }),
            }
          : {}),
        current,
      })
      return
    }
    yield* managedPackages.select(command.id, undefined)
  })
  if (!documents.length && !skills.hasPackage(command.id)) {
    yield* Effect.try({ try: publish, catch: () => "commit" as const })
    return yield* updateServer
  }
  yield* skills.selectPackage(command.id, documents.length ? digest : undefined, documents, publish, current)
  return yield* updateServer
})

function readCustom(
  command: LocalPackage.Command,
  files: readonly { path: string; data: Uint8Array }[],
  current: () => boolean,
): AgentAsset.PackageEntry {
  const md = files.find((file) => file.path.startsWith("agents/"))
  const yaml = files.find((file) => file.path.startsWith("custom-profiles/"))
  if (!md || !yaml) throw new Error("missingAsset")
  const original = AgentAsset.decodeFile(AgentAssetPath.validateRelativePath(md.path.slice("agents/".length)), md.data)
  const saved = CustomProfile.decodeFile(
    CustomProfilePath.validateRelativePath(yaml.path.slice("custom-profiles/".length)),
    yaml.data,
  )
  if ("errorTag" in original || "errorTag" in saved || original.source.length > 100000) throw new Error("invalidAsset")
  const actual = AgentAssetBridge.agentAssetToAgentInfo(original)
  const config = AgentAssetBridge.parseAgentAssetConfig(original.config)
  if (
    !actual ||
    !config ||
    Object.keys(config).some((key) => key !== "permissions") ||
    original.handoffs.length ||
    !isDeepStrictEqual(actual.permissions, [
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "notes/*", effect: "allow" },
    ])
  )
    throw new Error("unsupportedPermissions")
  const profile = saved.profile
  const root = profile.root
  if (
    root?.source !== "asset" ||
    root.id !== original.name ||
    root.relativePath !== original.relativePath ||
    root.revision !== original.revision ||
    profile.agents.length ||
    profile.workflow ||
    profile.mcpBindings.length ||
    Object.keys(profile.bindings).length ||
    profile.requestedCapabilities.length
  )
    throw new Error("invalidReference")
  // Bind the raw revision to the real installation. A saved reference cannot fall back to a same-name user file.
  const target = command.location
  const identity = [
    target.directory,
    target.project.id,
    target.project.directory,
    target.project.canonical,
    command.id,
    command.version,
    command.digest,
  ]
  const revision = (file: string, raw: string) => Hash.sha256(JSON.stringify([...identity, file, raw]))
  const prefix = `.omnixa-package/${command.id}/${command.digest}/`
  const agent = {
    ...original,
    relativePath: AgentAssetPath.validateRelativePath(prefix + md.path),
    revision: revision(md.path, original.revision),
  }
  const linked = new Composition.AssetRoot(
    Struct.assign(root, {
      relativePath: agent.relativePath,
      revision: Composition.Revision.make(agent.revision),
    }),
  )
  return {
    agent,
    current,
    digest: command.digest,
    profile: {
      kind: saved.kind,
      name: saved.name,
      description: saved.description,
      relativePath: CustomProfilePath.validateRelativePath(prefix + yaml.path),
      revision: Revision.make(revision(yaml.path, saved.revision)),
      profile: new Profile(Struct.assign(profile, { root: linked })),
    },
  }
}
