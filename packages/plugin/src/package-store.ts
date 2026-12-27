import type { DatabaseSync } from "node:sqlite"
import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { Schema } from "effect"
import { LocalPackage } from "@omnixa/schema/local-package"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { Location } from "@omnixa/schema/location"
import { inspectArchive } from "./package-archive.js"

const selection = Schema.decodeUnknownSync(Schema.fromJsonString(LocalPackage.Selection))
const operation = Schema.decodeUnknownSync(Schema.fromJsonString(LocalPackage.Command))
const decodeTarget = Schema.decodeUnknownOption(Location.PublicInfo)
const decodeKey = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])),
)
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

/** Stable identity of one selected Location. Never derived from a path alone. */
export function targetKey(location: Location.PublicInfo) {
  const project = location.project
  return JSON.stringify([location.directory, project.id, project.directory, project.canonical])
}

export function parseTargetKey(value: string): Location.PublicInfo | undefined {
  const key = decodeKey(value)
  if (key._tag === "None") return undefined
  const [directory, id, root, canonical] = key.value
  const decoded = decodeTarget({ directory, project: { id, directory: root, canonical } })
  return decoded._tag === "Some" && targetKey(decoded.value) === value ? decoded.value : undefined
}

/**
 * Target-scoped authorization supplied by an owning database. Legacy callers pass approved digests
 * instead; an ordinary service must never turn one Location's approval into a global allowlist.
 */
export interface TargetPolicy {
  readonly assertOwned: () => void
  /** Whether this exact target still has a confirmed, identity-matching registration. */
  readonly valid: (location: Location.PublicInfo) => boolean
  readonly approved: (location: Location.PublicInfo, subject: ApprovalSubject) => boolean
  readonly approvedDigests: (location: Location.PublicInfo) => readonly string[] | undefined
  /** Runs inside the same transaction as removal, including legacy offline callers. */
  readonly removed?: (location: Location.PublicInfo, id: string, operation: string) => void
}

export interface ApprovalSubject {
  readonly id: string
  readonly version: string
  readonly digest: string
  /** When supplied, the stored approval must carry exactly this capability set. */
  readonly capabilities?: readonly string[]
}

/** Prospective approval for one install's static inspection. It never authorizes commit or execution. */
export interface InstallApproval extends ApprovalSubject {
  readonly capabilities: readonly string[]
}

function releases(row?: LocalPackage.Selection) {
  return row ? [row.selected, row.candidate, row.recovery].filter((v) => v !== undefined) : []
}

/** Desktop and Core own separate databases. No legacy preferences, settings or user assets are stored here. */
export class PackageStore {
  private readonly generations = new Map<
    string,
    { target: string; id: string; digest: string; owner: AbortController }
  >()

  constructor(
    private readonly db: DatabaseSync,
    private readonly version: string,
    private readonly approvedDigest?: string | readonly string[],
    private readonly policy?: TargetPolicy,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS package_blob (digest TEXT PRIMARY KEY, id TEXT NOT NULL, version TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(id,version));
      CREATE TABLE IF NOT EXISTS package_selection (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
      CREATE TABLE IF NOT EXISTS package_pending (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id))`)
  }

  private valid(location: Location.PublicInfo) {
    return this.policy === undefined || this.policy.valid(location)
  }

  /** A recovered runtime and an online activation must see the same withdrawal, even across a same-digest re-enable. */
  capture(location: Location.PublicInfo, id: string, digest: string) {
    const target = targetKey(location)
    const key = JSON.stringify([target, id, digest])
    const generation = this.generations.get(key) ?? { target, id, digest, owner: new AbortController() }
    this.generations.set(key, generation)
    return Object.assign(() => !generation.owner.signal.aborted && this.enabled(location, id, digest), {
      signal: generation.owner.signal,
    })
  }

  fence(location?: Location.PublicInfo, id?: string, digest?: string, reason = "revoke") {
    const target = location && targetKey(location)
    for (const [key, generation] of this.generations) {
      if (target !== undefined && generation.target !== target) continue
      if (id !== undefined && generation.id !== id) continue
      if (digest !== undefined && generation.digest !== digest) continue
      this.generations.delete(key)
      generation.owner.abort(reason)
    }
  }

  private approved(location: Location.PublicInfo, subject: ApprovalSubject) {
    if (this.policy) return this.policy.approved(location, subject)
    return GuiExtension.isApprovedDigest(subject.digest, this.approvedDigest)
  }

  private approvedDigests(location: Location.PublicInfo) {
    if (this.policy) return this.policy.approvedDigests(location)
    return this.approvedDigest === undefined
      ? undefined
      : typeof this.approvedDigest === "string"
        ? [this.approvedDigest]
        : this.approvedDigest
  }

  list(location: Location.PublicInfo) {
    return this.db
      .prepare("SELECT id, value FROM package_selection WHERE target=? ORDER BY id")
      .all(targetKey(location))
      .map((row) => {
        const value = selection(row.value)
        if (value.selected.id !== row.id) throw new Error("invalidSelection")
        return value
      })
  }

  enabled(location: Location.PublicInfo, id: string, digest: string) {
    // Discovery must keep working even if the separate management database becomes unreadable.
    try {
      if (!this.valid(location)) return false
      const target = targetKey(location)
      // Ordinary recovery must stay fenced through dispatch, including a pending change after activation.
      if (this.policy && this.db.prepare("SELECT 1 FROM package_pending WHERE target=? AND id=?").get(target, id))
        return false
      const row = this.db.prepare("SELECT value FROM package_selection WHERE target=? AND id=?").get(target, id)
      if (!row) return false
      const item = selection(row.value)
      return (
        item.enabled &&
        item.selected.id === id &&
        item.selected.digest === digest &&
        ((!this.policy && !GuiExtension.isExecutableCapabilities(item.selected.capabilities)) ||
          this.approved(location, item.selected))
      )
    } catch {
      return false
    }
  }

  pending(location: Location.PublicInfo) {
    return this.db
      .prepare("SELECT id, value FROM package_pending WHERE target=? ORDER BY id")
      .all(targetKey(location))
      .map((row) => {
        const value = operation(row.value)
        if (value.id !== row.id || targetKey(value.location) !== targetKey(location)) throw new Error("invalidPending")
        return value
      })
  }

  export(location: Location.PublicInfo, digest: string) {
    const release = this.list(location)
      .flatMap(releases)
      .find((item) => item.digest === digest)
    if (!release) throw new Error("notFound")
    if (
      GuiExtension.isExecutableCapabilities(release.capabilities) &&
      !this.approved(location, {
        id: release.id,
        version: release.version,
        digest,
        capabilities: release.capabilities,
      })
    )
      throw new Error("notAuthorized")
    const bytes = this.db.prepare("SELECT bytes FROM package_blob WHERE digest=?").get(digest)?.bytes
    if (!(bytes instanceof Uint8Array) || hash(bytes) !== digest) throw new Error("contentChanged")
    return Buffer.from(bytes)
  }

  async prepare(
    location: Location.PublicInfo,
    command: LocalPackage.Command,
    source?: Uint8Array,
    approval?: InstallApproval,
    previous?: LocalPackage.Command,
  ) {
    const target = targetKey(location)
    const current = () => this.list(location).find((row) => row.selected.id === command.id)
    const original = current()
    if (
      previous &&
      (previous.id !== command.id ||
        previous.operation === command.operation ||
        targetKey(previous.location) !== target)
    )
      throw new Error("staleSelection")
    if (previous) this.pendingBefore(location, previous)
    const before = previous ? (previous.before ?? undefined) : original
    if (target !== targetKey(command.location) || !isDeepStrictEqual(before ?? null, command.before))
      throw new Error("staleSelection")
    if ((command.action === "install") !== (source !== undefined)) throw new Error("invalidArchive")
    if (source && source.byteLength > GuiExtension.archiveLimit) throw new Error("tooLarge")
    if (approval && (command.action !== "install" || !this.policy || !this.valid(location)))
      throw new Error("notAuthorized")
    // Revocation must work even when the archive is unreadable or the host was upgraded.
    const withdrawing = command.action === "disable" || command.action === "remove"
    const content = withdrawing ? undefined : await this.inspect(location, command, source, approval)
    const release = content?.release ?? before?.selected
    if (!release || release.digest !== command.digest || release.version !== command.version)
      throw new Error("staleSelection")
    const selected = transition(command.action, before, release)
    // Replacing an unresolved transition must not restore enable intent withdrawn since it began.
    const after = previous && selected && original?.enabled !== true ? { ...selected, enabled: false } : selected
    const commit = (pending = false, replacing?: LocalPackage.Command) => {
      this.policy?.assertOwned()
      if (this.policy && content && !this.policy.approved(location, content.release)) throw new Error("notAuthorized")
      const ownTransaction = !this.db.isTransaction
      if (ownTransaction) this.db.exec("BEGIN IMMEDIATE")
      try {
        if (!isDeepStrictEqual(original, current())) throw new Error("staleSelection")
        if (previous && replacing && !isDeepStrictEqual(previous, replacing)) throw new Error("staleSelection")
        const replacement = previous ?? replacing
        if (
          replacement &&
          (replacement.id !== command.id ||
            targetKey(replacement.location) !== target ||
            !this.pending(location).some((row) => isDeepStrictEqual(row, replacement)))
        )
          throw new Error("staleSelection")
        // An accepted withdrawal stops the runtime even if the pending, selection or audit write rolls back.
        if (withdrawing) this.fence(location, command.id, undefined, command.action)
        if (replacement) {
          const change = this.db
            .prepare("DELETE FROM package_pending WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
            .run(target, command.id, replacement.operation)
          if (change.changes !== 1) throw new Error("staleSelection")
        }
        if (pending)
          this.db.prepare("INSERT INTO package_pending VALUES(?,?,?)").run(target, command.id, JSON.stringify(command))
        if (source && content)
          this.db
            .prepare("INSERT INTO package_blob VALUES(?,?,?,?) ON CONFLICT(digest) DO NOTHING")
            .run(command.digest, command.id, command.version, content.bytes)
        if (after)
          this.db
            .prepare("INSERT OR REPLACE INTO package_selection VALUES(?,?,?)")
            .run(target, command.id, JSON.stringify(after))
        else this.db.prepare("DELETE FROM package_selection WHERE target=? AND id=?").run(target, command.id)
        if (command.action === "remove") this.policy?.removed?.(location, command.id, command.operation)
        this.collect(command.id)
        if (ownTransaction) this.db.exec("COMMIT")
      } catch (error) {
        if (ownTransaction) this.db.exec("ROLLBACK")
        throw error
      }
      if (withdrawing || !original?.enabled || (after?.enabled && original.selected.digest === after.selected.digest))
        return undefined
      // A database-owned transaction can still roll back on its audit write. Only its owner can retire A.
      const retire = () => this.fence(location, command.id, original.selected.digest, command.action)
      if (!ownTransaction) return retire
      retire()
      return undefined
    }
    return { after, release, archive: content?.archive, commit }
  }

  /** Reads an exact pending transition without ever publishing its earlier enabled selection. */
  pendingBefore(location: Location.PublicInfo, previous: LocalPackage.Command) {
    this.policy?.assertOwned()
    if (
      targetKey(location) !== targetKey(previous.location) ||
      !this.pending(location).some((row) => isDeepStrictEqual(row, previous))
    )
      throw new Error("staleSelection")
    const current = this.list(location).find((row) => row.selected.id === previous.id)
    const release = [...releases(current), ...releases(previous.before ?? undefined)].find(
      (item) => item.id === previous.id && item.version === previous.version && item.digest === previous.digest,
    )
    if (!release) throw new Error("staleSelection")
    const expected = transition(previous.action, previous.before ?? undefined, release)
    if (
      !isDeepStrictEqual(current, expected) &&
      !isDeepStrictEqual(current, expected ? { ...expected, enabled: false } : undefined)
    )
      throw new Error("staleSelection")
    return previous.before ?? undefined
  }

  async renderer(
    key: Pick<LocalPackage.Command, "location" | "id" | "version" | "digest">,
  ): Promise<{ manifest: GuiExtension.LocalPackage; source: string; style?: string }> {
    if (!this.approved(key.location, { id: key.id, version: key.version, digest: key.digest }))
      throw new Error("notAuthorized")
    const current = () =>
      this.list(key.location).find(
        (row) =>
          row.selected.id === key.id &&
          row.selected.version === key.version &&
          row.selected.digest === key.digest &&
          row.enabled,
      )
    if (!current() || !this.enabled(key.location, key.id, key.digest)) throw new Error("notEnabled")
    const content = await this.inspect(key.location, key)
    if (!current() || !this.enabled(key.location, key.id, key.digest)) throw new Error("staleSelection")
    const renderer = content.archive.files.find((file) => file.path === content.manifest.renderer)
    if (!renderer) throw new Error("missingEntry")
    const styleFile = content.manifest.style
      ? content.archive.files.find((file) => file.path === content.manifest.style)
      : undefined
    return {
      manifest: content.manifest,
      source: renderer.data.toString("utf8"),
      ...(styleFile ? { style: styleFile.data.toString("utf8") } : {}),
    }
  }

  /** A disabled or staged release can receive data, but only for its approved isolated server. */
  async storageServer(location: Location.PublicInfo, release: LocalPackage.Release) {
    if (!this.policy || !release.capabilities.includes("server.storage") || !this.approved(location, release))
      return undefined
    const { manifest } = await this.inspect(location, release)
    if (!manifest.server?.protocol || !manifest.capabilities.includes("server.storage")) return undefined
    return manifest.server.id
  }

  async serverPackage(
    key: Pick<LocalPackage.Command, "location" | "id" | "version" | "digest">,
  ): Promise<{ manifest: GuiExtension.LocalPackage; files: ReadonlyArray<{ path: string; data: Uint8Array }> }> {
    if (!this.approved(key.location, { id: key.id, version: key.version, digest: key.digest }))
      throw new Error("notAuthorized")
    const current = () =>
      this.list(key.location).find(
        (row) =>
          row.selected.id === key.id &&
          row.selected.version === key.version &&
          row.selected.digest === key.digest &&
          row.enabled,
      )
    if (!current() || !this.enabled(key.location, key.id, key.digest)) throw new Error("notEnabled")
    const content = await this.inspect(key.location, key)
    if (!current() || !this.enabled(key.location, key.id, key.digest)) throw new Error("staleSelection")
    if (!content.manifest.server) throw new Error("missingEntry")
    const allowed = new Set([content.manifest.server.entry, ...(content.manifest.server.files ?? [])])
    const files = content.archive.files.filter((file) => allowed.has(file.path))
    if (!files.some((file) => file.path === content.manifest.server?.entry)) throw new Error("missingEntry")
    return { manifest: content.manifest, files }
  }

  private async inspect(
    location: Location.PublicInfo,
    command: Pick<LocalPackage.Command, "id" | "version" | "digest" | "origin">,
    source?: Uint8Array,
    approval?: InstallApproval,
  ) {
    const bytes = source ? Buffer.from(source) : this.export(location, command.digest)
    if (hash(bytes) !== command.digest) throw new Error("contentChanged")
    if (
      approval &&
      (approval.id !== command.id || approval.version !== command.version || approval.digest !== command.digest)
    )
      throw new Error("notAuthorized")
    const approved = approval ? [approval.digest] : this.approvedDigests(location)
    const archive = await inspectArchive(bytes, "documents", undefined, approved)
    const manifest = archive.manifest
    if (
      manifest.schema !== "omnixa.local-package/1" ||
      manifest.id.startsWith("omnixa") ||
      manifest.id !== command.id ||
      manifest.version !== command.version ||
      !GuiExtension.installable(archive, approved) ||
      manifest.hostVersion !== this.version ||
      (approval !== undefined &&
        !isDeepStrictEqual([...new Set(approval.capabilities)].sort(), [...new Set(manifest.capabilities)].sort()))
    )
      throw new Error("invalidManifest")
    const existingOrigin =
      command.origin ??
      this.list(location)
        .flatMap(releases)
        .find((item) => item.digest === command.digest)?.origin
    const release = {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      digest: command.digest,
      capabilities: manifest.capabilities,
      ...(manifest.management ? { management: manifest.management } : {}),
      ...(existingOrigin ? { origin: existingOrigin } : {}),
    }
    if (!approval && this.policy && !this.policy.approved(location, release)) throw new Error("invalidManifest")
    const known = this.db
      .prepare("SELECT digest FROM package_blob WHERE id=? AND version=?")
      .get(command.id, command.version)
    if (known && known.digest !== command.digest) throw new Error("versionConflict")
    return { release, archive, bytes, manifest }
  }

  /** Only a definitive refusal may undo the local half. Unknown outcomes stay pending. */
  rollback(location: Location.PublicInfo, command: LocalPackage.Command) {
    this.policy?.assertOwned()
    const target = targetKey(location)
    this.db.exec("BEGIN IMMEDIATE")
    try {
      if (!this.pending(location).some((row) => row.id === command.id && row.operation === command.operation))
        throw new Error("staleSelection")
      if (command.before)
        this.db
          .prepare("INSERT OR REPLACE INTO package_selection VALUES(?,?,?)")
          .run(target, command.id, JSON.stringify(command.before))
      else this.db.prepare("DELETE FROM package_selection WHERE target=? AND id=?").run(target, command.id)
      this.finish(location, command)
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }

  updatePending(location: Location.PublicInfo, command: LocalPackage.Command) {
    this.policy?.assertOwned()
    const change = this.db
      .prepare("UPDATE package_pending SET value=? WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
      .run(JSON.stringify(command), targetKey(location), command.id, command.operation)
    if (change.changes !== 1) throw new Error("staleSelection")
  }

  finish(location: Location.PublicInfo, command: LocalPackage.Command) {
    this.policy?.assertOwned()
    const pending = this.pending(location).find((row) => row.id === command.id)
    if (pending && !isDeepStrictEqual(pending, command)) throw new Error("staleSelection")
    this.db
      .prepare("DELETE FROM package_pending WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
      .run(targetKey(location), command.id, command.operation)
    this.collect(command.id)
  }

  /** Returns every digest of `id` still referenced by any target selection, recovery, candidate, or pending record. */
  referencedDigests(id: string): ReadonlySet<string> {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT ref.value AS digest FROM package_selection, json_tree(package_selection.value) AS ref
         WHERE package_selection.id=? AND ref.key='digest'
         UNION
         SELECT DISTINCT ref.value AS digest FROM package_pending, json_tree(package_pending.value) AS ref
         WHERE package_pending.id=? AND ref.key='digest'`,
      )
      .all(id, id)
    return new Set(rows.flatMap((row) => (typeof row.digest === "string" ? [row.digest] : [])))
  }

  private collect(id: string) {
    this.db
      .prepare(
        `DELETE FROM package_blob WHERE id=? AND digest NOT IN (
      SELECT ref.value FROM package_selection, json_tree(package_selection.value) AS ref WHERE ref.key='digest'
      UNION SELECT ref.value FROM package_pending, json_tree(package_pending.value) AS ref WHERE ref.key='digest'
    )`,
      )
      .run(id)
  }
}

function transition(
  action: LocalPackage.Verb,
  before: LocalPackage.Selection | undefined,
  release: LocalPackage.Release,
): LocalPackage.Selection | undefined {
  if (action === "install") {
    if (!before) return { selected: release, enabled: false }
    if (releases(before).some((item) => item.digest === release.digest)) return before
    return { ...before, candidate: release }
  }
  if (!before) throw new Error("notFound")
  if (action === "restore" || action === "switch") {
    if (before.selected.digest === release.digest) return before
    const next = action === "restore" ? before.recovery : before.candidate
    if (next?.digest !== release.digest) throw new Error("staleSelection")
    return {
      selected: release,
      enabled: before.enabled,
      recovery: before.selected,
      ...(action === "restore" && before.candidate ? { candidate: before.candidate } : {}),
    }
  }
  if (before.selected.digest !== release.digest) throw new Error("staleSelection")
  if (action === "remove") return undefined
  return { ...before, enabled: action === "enable" }
}
