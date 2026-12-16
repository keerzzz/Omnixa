import type { DatabaseSync } from "node:sqlite"
import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { Schema } from "effect"
import { LocalPackage } from "@omnixa/schema/local-package"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { Location } from "@omnixa/schema/location"
import { inspectArchive } from "./package-archive.js"

const selection = Schema.decodeUnknownSync(Schema.fromJsonString(LocalPackage.Selection))
const operation = Schema.decodeUnknownSync(Schema.fromJsonString(LocalPackage.Command))
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

function key(location: Location.PublicInfo) {
  const project = location.project
  return JSON.stringify([location.directory, project.id, project.directory, project.canonical])
}

function releases(row?: LocalPackage.Selection) {
  return row ? [row.selected, row.candidate, row.recovery].filter((v) => v !== undefined) : []
}

/** Desktop and Core own separate databases. No legacy preferences, settings or user assets are stored here. */
export class PackageStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly version: string,
    private readonly approvedDigest?: string | readonly string[],
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS package_blob (digest TEXT PRIMARY KEY, id TEXT NOT NULL, version TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(id,version));
      CREATE TABLE IF NOT EXISTS package_selection (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
      CREATE TABLE IF NOT EXISTS package_pending (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id))`)
  }

  private approved(digest: string) {
    return GuiExtension.isApprovedDigest(digest, this.approvedDigest)
  }

  list(location: Location.PublicInfo) {
    return this.db
      .prepare("SELECT value FROM package_selection WHERE target=? ORDER BY id")
      .all(key(location))
      .map((row) => selection(row.value))
  }

  enabled(location: Location.PublicInfo, id: string, digest: string) {
    // Discovery must keep working even if the separate management database becomes unreadable.
    try {
      const row = this.db.prepare("SELECT value FROM package_selection WHERE target=? AND id=?").get(key(location), id)
      if (!row) return false
      const item = selection(row.value)
      return (
        item.enabled &&
        item.selected.id === id &&
        item.selected.digest === digest &&
        (!GuiExtension.isExecutableCapabilities(item.selected.capabilities) || this.approved(digest))
      )
    } catch {
      return false
    }
  }

  pending(location: Location.PublicInfo) {
    return this.db
      .prepare("SELECT value FROM package_pending WHERE target=? ORDER BY id")
      .all(key(location))
      .map((row) => operation(row.value))
  }

  export(location: Location.PublicInfo, digest: string) {
    const release = this.list(location)
      .flatMap(releases)
      .find((item) => item.digest === digest)
    if (!release) throw new Error("notFound")
    if (GuiExtension.isExecutableCapabilities(release.capabilities) && !this.approved(digest))
      throw new Error("notAuthorized")
    const bytes = this.db.prepare("SELECT bytes FROM package_blob WHERE digest=?").get(digest)?.bytes
    if (!(bytes instanceof Uint8Array) || hash(bytes) !== digest) throw new Error("contentChanged")
    return Buffer.from(bytes)
  }

  async prepare(location: Location.PublicInfo, command: LocalPackage.Command, source?: Uint8Array) {
    const target = key(location)
    const current = () => this.list(location).find((row) => row.selected.id === command.id)
    const before = current()
    if (target !== key(command.location) || !isDeepStrictEqual(before ?? null, command.before))
      throw new Error("staleSelection")
    if ((command.action === "install") !== (source !== undefined)) throw new Error("invalidArchive")
    if (source && source.byteLength > GuiExtension.archiveLimit) throw new Error("tooLarge")
    // Revocation must work even when the archive is unreadable or the host was upgraded.
    const withdrawing = command.action === "disable" || command.action === "remove"
    const content = withdrawing ? undefined : await this.inspect(location, command, source)
    const release = content?.release ?? before?.selected
    if (!release || release.digest !== command.digest || release.version !== command.version)
      throw new Error("staleSelection")
    const after = transition(command.action, before, release)
    const commit = (pending = false, replacing?: LocalPackage.Command) => {
      this.db.exec("BEGIN IMMEDIATE")
      try {
        if (!isDeepStrictEqual(before, current())) throw new Error("staleSelection")
        if (replacing) {
          const change = this.db
            .prepare("DELETE FROM package_pending WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
            .run(target, command.id, replacing.operation)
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
        this.collect(command.id)
        this.db.exec("COMMIT")
      } catch (error) {
        this.db.exec("ROLLBACK")
        throw error
      }
    }
    return { after, release, archive: content?.archive, commit }
  }

  async renderer(
    key: Pick<LocalPackage.Command, "location" | "id" | "version" | "digest">,
  ): Promise<{ manifest: GuiExtension.LocalPackage; source: string; style?: string }> {
    if (!this.approved(key.digest)) throw new Error("notAuthorized")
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

  async serverPackage(
    key: Pick<LocalPackage.Command, "location" | "id" | "version" | "digest">,
  ): Promise<{ manifest: GuiExtension.LocalPackage; files: ReadonlyArray<{ path: string; data: Uint8Array }> }> {
    if (!this.approved(key.digest)) throw new Error("notAuthorized")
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
  ) {
    const bytes = source ? Buffer.from(source) : this.export(location, command.digest)
    if (hash(bytes) !== command.digest) throw new Error("contentChanged")
    const archive = await inspectArchive(bytes, "documents", undefined, this.approvedDigest)
    const manifest = archive.manifest
    if (
      manifest.schema !== "omnixa.local-package/1" ||
      manifest.id.startsWith("omnixa") ||
      manifest.id !== command.id ||
      manifest.version !== command.version ||
      !GuiExtension.installable(archive, this.approvedDigest) ||
      manifest.hostVersion !== this.version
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
    const known = this.db
      .prepare("SELECT digest FROM package_blob WHERE id=? AND version=?")
      .get(command.id, command.version)
    if (known && known.digest !== command.digest) throw new Error("versionConflict")
    return { release, archive, bytes, manifest }
  }

  /** Only a definitive refusal may undo the local half. Unknown outcomes stay pending. */
  rollback(location: Location.PublicInfo, command: LocalPackage.Command) {
    const target = key(location)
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
    const change = this.db
      .prepare("UPDATE package_pending SET value=? WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
      .run(JSON.stringify(command), key(location), command.id, command.operation)
    if (change.changes !== 1) throw new Error("staleSelection")
  }

  finish(location: Location.PublicInfo, command: LocalPackage.Command) {
    this.db
      .prepare("DELETE FROM package_pending WHERE target=? AND id=? AND json_extract(value,'$.operation')=?")
      .run(key(location), command.id, command.operation)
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
