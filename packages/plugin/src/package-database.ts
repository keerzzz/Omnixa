import { DatabaseSync } from "node:sqlite"
import { createHash, randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs"
import path from "node:path"
import { Location } from "@omnixa/schema/location"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { PackageStore, parseTargetKey, targetKey, type ApprovalSubject, type TargetPolicy } from "./package-store.js"

export type DatabaseErrorCode =
  | "invalidChannel"
  | "invalidData"
  | "invalidRoot"
  | "invalidTarget"
  | "invalidApproval"
  | "operationUsed"
  | "expiredConfirmation"
  | "busy"
  | "corrupt"
  | "unsupportedVersion"
  | "unknownSchema"
  | "backupFailed"
  | "migrationFailed"
  | "initializeFailed"
  | "io"

/** Sanitized package-database failure. The code is safe for local diagnostics and never contains secrets. */
export class PackageDatabaseError extends Error {
  readonly code: DatabaseErrorCode

  constructor(code: DatabaseErrorCode, options?: ErrorOptions) {
    super(code, options)
    this.code = code
  }
}

const V0_DDL = `CREATE TABLE package_blob (digest TEXT PRIMARY KEY, id TEXT NOT NULL, version TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(id,version));
CREATE TABLE package_selection (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
CREATE TABLE package_pending (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id))`
const V1_ADDITIONS_DDL = `CREATE TABLE package_root (root TEXT PRIMARY KEY, project_id TEXT NOT NULL, canonical TEXT NOT NULL, identity TEXT NOT NULL, confirmed_at INTEGER NOT NULL, operation TEXT NOT NULL, revoked_at INTEGER, revocation_operation TEXT, revocation_reason TEXT);
CREATE TABLE package_approval (target TEXT NOT NULL, package_id TEXT NOT NULL, digest TEXT NOT NULL, version TEXT NOT NULL, host_version TEXT NOT NULL, capabilities TEXT NOT NULL, approval_source TEXT NOT NULL, operation TEXT NOT NULL, approved_at INTEGER NOT NULL, revoked_at INTEGER, revocation_operation TEXT, revocation_reason TEXT, root TEXT NOT NULL, PRIMARY KEY(target,package_id,digest));
CREATE TABLE package_audit (audit_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, operation TEXT NOT NULL, instance TEXT NOT NULL, target TEXT NOT NULL, package_id TEXT, version TEXT, digest TEXT, action TEXT NOT NULL, result TEXT NOT NULL, reason TEXT)`
const V2_ADDITIONS_DDL = `CREATE TABLE package_target (target TEXT PRIMARY KEY, directory_identity TEXT NOT NULL, root_identity TEXT NOT NULL, canonical_identity TEXT NOT NULL, confirmed_at INTEGER NOT NULL, operation TEXT NOT NULL, revoked_at INTEGER, revocation_operation TEXT, revocation_reason TEXT)`
const BACKUP_PATTERN = /^packages\.sqlite\.bak-(\d+)-[0-9a-f]+$/
const BACKUP_TEMP_PATTERN = /^packages\.sqlite\.bak-[0-9a-f-]+\.tmp$/
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const SAFE_CHANNEL = /^[a-z0-9._-]+$/
const DIGEST = /^[a-f0-9]{64}$/

/** Stable, collision-free directory name for a build channel; unknown shapes are hex-escaped behind "~". */
export function channelDirectoryName(channel: string): string {
  if (typeof channel !== "string" || channel.length === 0) throw new PackageDatabaseError("invalidChannel")
  if (
    SAFE_CHANNEL.test(channel) &&
    channel !== "." &&
    channel !== ".." &&
    !channel.endsWith(".") &&
    !WINDOWS_RESERVED.test(channel) &&
    channel.length <= 255
  )
    return channel
  const encoded = "~" + Buffer.from(channel, "utf8").toString("hex")
  if (encoded.length > 255) throw new PackageDatabaseError("invalidChannel")
  return encoded
}

/** Ordinary-service package database: `<data>/packages/<channel>/packages.sqlite`. Never derived from OMNIXA_DB. */
export function packageDatabasePath(data: string, channel: string) {
  return path.join(data, "packages", channelDirectoryName(channel), "packages.sqlite")
}

// Electron shares this store with the Bun service but has no Bun runtime.
declare const Bun: { gc(force: boolean): void } | undefined

function gc() {
  if (typeof Bun !== "undefined") {
    Bun.gc(true)
    Bun.gc(true)
  }
}

function usesRoot(target: Location.PublicInfo, root: string) {
  return target.directory === root || target.project.directory === root || target.project.canonical === root
}

function identityOf(stat: { dev: bigint; ino: bigint; birthtimeNs: bigint }) {
  return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`
}

function rootIdentity(root: string) {
  const stat = statSync(root, { bigint: true })
  if (!stat.isDirectory() || stat.birthtimeNs === 0n) throw new PackageDatabaseError("invalidRoot")
  return identityOf(stat)
}

function validDirectory(value: string) {
  try {
    return (
      typeof value === "string" &&
      path.isAbsolute(value) &&
      path.parse(value).root !== value &&
      realpathSync(value) === value &&
      statSync(value).isDirectory()
    )
  } catch {
    return false
  }
}

function normalizedCapabilities(capabilities: readonly string[]) {
  return [...new Set(capabilities)].sort()
}

function parseCapabilities(value: unknown): string[] | undefined {
  if (typeof value !== "string") return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return undefined
    const capabilities: string[] = []
    for (const item of parsed) {
      if (typeof item !== "string") return undefined
      capabilities.push(item)
    }
    return capabilities
  } catch {
    return undefined
  }
}

function errorCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("errcode" in error)) return undefined
  return typeof error.errcode === "number" ? error.errcode : undefined
}

function classify(error: unknown): PackageDatabaseError {
  if (error instanceof PackageDatabaseError) return error
  const code = errorCode(error)
  if (code === 5) return new PackageDatabaseError("busy", { cause: error })
  if (code === 11 || code === 26) return new PackageDatabaseError("corrupt", { cause: error })
  return new PackageDatabaseError("io", { cause: error })
}

function integrity(db: DatabaseSync) {
  let rows: Record<string, unknown>[]
  try {
    rows = db.prepare("PRAGMA integrity_check").all()
  } catch (error) {
    throw classify(error)
  }
  if (rows.length !== 1) throw new PackageDatabaseError("corrupt")
  const values = Object.values(rows[0] ?? {})
  if (values.length !== 1 || values[0] !== "ok") throw new PackageDatabaseError("corrupt")
}

function userVersion(db: DatabaseSync) {
  try {
    const row: { user_version?: unknown } | undefined = db.prepare("PRAGMA user_version").get()
    if (!row || typeof row.user_version !== "number" || !Number.isInteger(row.user_version))
      throw new PackageDatabaseError("unknownSchema")
    return row.user_version
  } catch (error) {
    throw classify(error)
  }
}

// PackageStore uses positional INSERTs. Names alone cannot distinguish reordered columns or
// missing uniqueness constraints. Accept only the definitions emitted by the known versions.
function definitions(sql: string) {
  return sql
    .split(";")
    .map((statement) =>
      statement
        .trim()
        .replace(/\s+/g, " ")
        .replace(/\s*([(),])\s*/g, "$1")
        .toLowerCase(),
    )
    .sort()
}

const legacy = definitions(V0_DDL)
const previous = definitions(V0_DDL + ";" + V1_ADDITIONS_DDL)
const current = definitions(V0_DDL + ";" + V1_ADDITIONS_DDL + ";" + V2_ADDITIONS_DDL)

function schemaState(db: DatabaseSync): "new" | "legacy" | "previous" | "current" {
  const version = userVersion(db)
  if (version > 2) throw new PackageDatabaseError("unsupportedVersion")
  const rows = db.prepare("SELECT type, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all()
  if (version === 0 && rows.length === 0) return "new"
  const expected = version === 0 ? legacy : version === 1 ? previous : current
  if (version < 0 || rows.length !== expected.length) throw new PackageDatabaseError("unknownSchema")
  const actual = definitions(
    rows
      .map((row) => {
        if (row.type !== "table" || typeof row.sql !== "string") throw new PackageDatabaseError("unknownSchema")
        return row.sql
      })
      .join(";"),
  )
  if (actual.length !== expected.length || actual.some((sql, index) => sql !== expected[index]))
    throw new PackageDatabaseError("unknownSchema")
  return version === 0 ? "legacy" : version === 1 ? "previous" : "current"
}

function inspect(db: DatabaseSync) {
  integrity(db)
  return schemaState(db)
}

function rollback(db: DatabaseSync) {
  try {
    if (db.isTransaction) db.exec("ROLLBACK")
  } catch {
    // The original failure is more useful than a rollback failure.
  }
}

function initializeSchema(db: DatabaseSync) {
  db.exec("BEGIN IMMEDIATE")
  try {
    db.exec(V0_DDL)
    db.exec(V1_ADDITIONS_DDL)
    db.exec(V2_ADDITIONS_DDL)
    db.exec("PRAGMA user_version=2")
    if (schemaState(db) !== "current") throw new PackageDatabaseError("initializeFailed")
    db.exec("COMMIT")
  } catch (error) {
    rollback(db)
    throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("initializeFailed", { cause: error })
  }
}

function fsyncFile(file: string) {
  const fd = openSync(file, "r+")
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function fsyncDirectory(directory: string) {
  const fd = openSync(directory, "r")
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

function verifyBackup(file: string, version: number) {
  try {
    const backup = new DatabaseSync(file, { readOnly: true, timeout: 0 })
    try {
      integrity(backup)
      if (userVersion(backup) !== version) throw new PackageDatabaseError("backupFailed")
      if (schemaState(backup) !== (version === 0 ? "legacy" : "previous"))
        throw new PackageDatabaseError("backupFailed")
    } finally {
      try {
        backup.close()
      } catch {
        // Closing a verified backup is best effort; the backup file itself stays intact.
      }
    }
  } catch (error) {
    throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("backupFailed", { cause: error })
  } finally {
    gc()
  }
}

function pruneBackups(directory: string) {
  try {
    const backups = readdirSync(directory)
      .map((name) => ({ name, match: BACKUP_PATTERN.exec(name) }))
      .filter((item): item is { name: string; match: RegExpExecArray } => item.match !== null)
      .map((item) => ({ name: item.name, stamp: Number.parseInt(item.match[1] ?? "0", 10) }))
      .sort((left, right) => right.stamp - left.stamp)
    for (const stale of backups.slice(2)) {
      try {
        unlinkSync(path.join(directory, stale.name))
      } catch {
        // Retention is best effort; extra validated backups never weaken the database.
      }
    }
  } catch {
    // Retention is best effort.
  }
}

function removeStaleBackupTemps(directory: string) {
  try {
    for (const name of readdirSync(directory)) {
      if (!BACKUP_TEMP_PATTERN.test(name)) continue
      try {
        unlinkSync(path.join(directory, name))
      } catch {
        // A stale temp that cannot be removed is ignored; it never becomes a valid backup name.
      }
    }
  } catch {
    // Listing failures surface when the backup itself is created.
  }
}

/**
 * Migrates a known v0/v1 database to v2. Existing roots never synthesize exact target registrations.
 * The caller must already own the exclusive lifecycle lock.
 * A validated backup is fsynced and renamed before the single migration transaction starts; a failed
 * backup stops migration, and a failed transaction leaves the original database unchanged.
 */
function migrateLegacyDatabase(db: DatabaseSync, directory: string) {
  const state = schemaState(db)
  if (state !== "legacy" && state !== "previous") throw new PackageDatabaseError("migrationFailed")
  const version = userVersion(db)
  removeStaleBackupTemps(directory)
  const stamp = `${Date.now()}-${randomUUID().slice(0, 8)}`
  const temp = path.join(directory, `packages.sqlite.bak-${stamp}.tmp`)
  const final = path.join(directory, `packages.sqlite.bak-${stamp}`)
  try {
    db.prepare("VACUUM INTO ?").run(temp)
    chmodSync(temp, 0o600)
    verifyBackup(temp, version)
    fsyncFile(temp)
    renameSync(temp, final)
    fsyncDirectory(directory)
  } catch (error) {
    try {
      if (existsSync(temp)) unlinkSync(temp)
    } catch {
      // The incomplete backup is never promoted to a final backup name.
    }
    throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("backupFailed", { cause: error })
  }
  pruneBackups(directory)
  db.exec("BEGIN IMMEDIATE")
  try {
    if (schemaState(db) !== state) throw new PackageDatabaseError("migrationFailed")
    if (version === 0) db.exec(V1_ADDITIONS_DDL)
    db.exec(V2_ADDITIONS_DDL)
    db.exec("PRAGMA user_version=2")
    if (schemaState(db) !== "current") throw new PackageDatabaseError("migrationFailed")
    db.exec("COMMIT")
  } catch (error) {
    rollback(db)
    throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("migrationFailed", { cause: error })
  }
}

function ensureDirectory(directory: string, createMode: number, recursive = false) {
  const existing = lstatSync(directory, { throwIfNoEntry: false })
  if (existing === undefined) {
    mkdirSync(directory, { mode: createMode, recursive })
  } else if (!existing.isDirectory() || existing.isSymbolicLink()) {
    throw new PackageDatabaseError("invalidData")
  }
  const created = lstatSync(directory, { throwIfNoEntry: false })
  if (!created || !created.isDirectory() || created.isSymbolicLink()) throw new PackageDatabaseError("invalidData")
}

function prepareLocation(data: string, channel: string) {
  if (typeof data !== "string" || !path.isAbsolute(data)) throw new PackageDatabaseError("invalidData")
  const packages = path.join(data, "packages")
  // The shared parent keeps its existing permissions; only the channel directory is private.
  ensureDirectory(packages, 0o755, true)
  const directory = path.join(packages, channelDirectoryName(channel))
  ensureDirectory(directory, 0o700)
  chmodSync(directory, 0o700)
  const directoryStat = statSync(directory)
  if (!directoryStat.isDirectory() || (directoryStat.mode & 0o777) !== 0o700)
    throw new PackageDatabaseError("invalidData")
  const file = path.join(directory, "packages.sqlite")
  const existing = lstatSync(file, { throwIfNoEntry: false })
  if (existing !== undefined && (!existing.isFile() || existing.isSymbolicLink()))
    throw new PackageDatabaseError("invalidData")
  if (existing === undefined) {
    const fd = openSync(file, "a", 0o600)
    closeSync(fd)
  }
  chmodSync(file, 0o600)
  const stat = statSync(file)
  if (!stat.isFile() || (stat.mode & 0o777) !== 0o600) throw new PackageDatabaseError("invalidData")
  return { directory, file }
}

export interface OpenInput {
  readonly data: string
  readonly channel: string
  readonly version: string
}

export interface ConfirmRootInput {
  readonly root: string
  readonly projectID: string
  readonly canonical: string
  readonly operation: string
}

export interface RevokeRootInput {
  readonly instance?: string
  readonly assertCurrent?: () => void
  readonly confirmed?: number
  readonly root: string
  readonly operation: string
  readonly reason?: string
}

export interface ApproveInput {
  readonly target: Location.PublicInfo
  readonly id: string
  readonly version: string
  readonly digest: string
  readonly capabilities: readonly string[]
  readonly source: string
  readonly operation: string
}

export interface RevokeApprovalInput {
  readonly instance?: string
  readonly assertCurrent?: () => void
  readonly confirmed?: number
  readonly target: Location.PublicInfo
  readonly id: string
  readonly digest: string
  readonly operation: string
  readonly reason?: string
}

/** A verified private lifecycle session supplies this callback, never renderer claims. */
export interface LifecycleAuthority {
  readonly instance: string
  readonly assertCurrent: () => void
}

export interface ConfirmTargetInput extends LifecycleAuthority {
  readonly target: Location.PublicInfo
  readonly identities: TargetIdentities
  readonly operation: string
  readonly confirmed: number
  /** A private transport must still be able to represent the committed scope. */
  readonly assertRepresentable?: () => void
}

export interface RevokeTargetInput extends LifecycleAuthority {
  readonly target: Location.PublicInfo
  readonly operation: string
  readonly confirmed: number
  readonly reason?: string
}

export interface PrepareInput extends LifecycleAuthority {
  readonly command: LocalPackage.Command
  readonly approval?: { readonly capabilities: readonly string[]; readonly source: string }
  /** Replaces this exact unresolved local transition without publishing its previous selection. */
  readonly previous?: LocalPackage.Command
}

export interface CancelPendingInput extends LifecycleAuthority {
  readonly command: LocalPackage.Command
  readonly previous: LocalPackage.Command
}

export interface TargetIdentities {
  readonly directory: string
  readonly root: string
  readonly canonical: string
}

export interface TargetRegistration {
  readonly target: Location.PublicInfo
  readonly identities: TargetIdentities
  readonly confirmedAt: number
  readonly operation: string
  readonly revokedAt: number | null
  readonly active: boolean
}

export interface PackageAudit {
  readonly at: number
  readonly operation: string
  readonly instance: string
  readonly target: string
  readonly id: string | null
  readonly version: string | null
  readonly digest: string | null
  readonly action: string
  readonly result: string
  readonly reason: string | null
}

interface StoredTarget {
  readonly target?: unknown
  readonly directory_identity?: unknown
  readonly root_identity?: unknown
  readonly canonical_identity?: unknown
  readonly confirmed_at?: unknown
  readonly operation?: unknown
  readonly revoked_at?: unknown
}

interface StoredAudit {
  readonly at?: unknown
  readonly operation?: unknown
  readonly instance?: unknown
  readonly target?: unknown
  readonly package_id?: unknown
  readonly version?: unknown
  readonly digest?: unknown
  readonly action?: unknown
  readonly result?: unknown
  readonly reason?: unknown
}

function shortText(value: string, limit: number) {
  return typeof value === "string" && value.length > 0 && value.length <= limit
}

function targetIdentities(target: Location.PublicInfo): TargetIdentities {
  if (![target.directory, target.project.directory, target.project.canonical].every(validDirectory))
    throw new PackageDatabaseError("invalidTarget")
  return {
    directory: rootIdentity(target.directory),
    root: rootIdentity(target.project.directory),
    canonical: rootIdentity(target.project.canonical),
  }
}

/**
 * Exclusive owner of one channel's ordinary-service package database. It validates the schema before
 * PackageStore is constructed, keeps the lifecycle lock for its lifetime, and exposes storage primitives
 * for exact registrations, approvals and audited lifecycle commits.
 */
export class PackageDatabase {
  readonly store: PackageStore
  readonly policy: TargetPolicy
  private closed = false
  private lost = false

  private constructor(
    private readonly db: DatabaseSync,
    readonly file: string,
    readonly directory: string,
    readonly channel: string,
    readonly version: string,
    private readonly identity: string,
  ) {
    this.policy = {
      assertOwned: () => this.ensureOpen(),
      valid: (location) => this.valid(location),
      approved: (location, subject) => this.approved(location, subject),
      approvedDigests: (location) => this.approvedDigests(location),
      removed: (location, id, operation) => this.revokePackageApprovals(location, id, operation, "removed"),
    }
    this.store = new PackageStore(db, version, undefined, this.policy)
  }

  static open(input: OpenInput): PackageDatabase {
    const { directory, file } = prepareLocation(input.data, input.channel)
    const db = new DatabaseSync(file, { timeout: 0 })
    let handedOff = false
    try {
      db.exec("PRAGMA busy_timeout=0")
      db.exec("PRAGMA synchronous=FULL")
      if (db.prepare("PRAGMA locking_mode=EXCLUSIVE").get()?.locking_mode !== "exclusive")
        throw new PackageDatabaseError("busy")
      try {
        db.exec("BEGIN EXCLUSIVE")
        db.exec("COMMIT")
      } catch (error) {
        throw classify(error)
      }
      const state = inspect(db)
      if (state === "new") initializeSchema(db)
      if (state === "legacy" || state === "previous") migrateLegacyDatabase(db, directory)
      if (schemaState(db) !== "current") throw new PackageDatabaseError("unknownSchema")
      const opened = new PackageDatabase(
        db,
        file,
        directory,
        input.channel,
        input.version,
        identityOf(statSync(file, { bigint: true })),
      )
      handedOff = true
      return opened
    } catch (error) {
      if (!handedOff) {
        rollback(db)
        try {
          db.close()
        } catch {
          // The open already failed; the original error is reported.
        }
        gc()
      }
      throw error instanceof PackageDatabaseError ? error : classify(error)
    }
  }

  private valid(location: Location.PublicInfo) {
    if (!this.owns()) return false
    try {
      const row = this.targetRow(location)
      if (row && row.revoked_at === null) {
        const identities = targetIdentities(location)
        if (
          row.directory_identity === identities.directory &&
          row.root_identity === identities.root &&
          row.canonical_identity === identities.canonical
        )
          return true
      }
    } catch {
      // A missing directory or unreadable registration also invalidates the captured target.
    }
    // A later rename back to the old path must never revive this generation. Leave durable
    // intent untouched until an authorized lifecycle operation changes it.
    this.store.fence(location, undefined, undefined, "hard")
    return false
  }

  private targetRow(location: Location.PublicInfo): StoredTarget | undefined {
    return this.db.prepare("SELECT * FROM package_target WHERE target=?").get(targetKey(location))
  }

  private approved(location: Location.PublicInfo, subject: ApprovalSubject) {
    if (!this.valid(location)) return false
    try {
      const row:
        | {
            version?: unknown
            host_version?: unknown
            capabilities?: unknown
            revoked_at?: unknown
            root?: unknown
          }
        | undefined = this.db
        .prepare(
          "SELECT version, host_version, capabilities, revoked_at, root FROM package_approval WHERE target=? AND package_id=? AND digest=?",
        )
        .get(targetKey(location), subject.id, subject.digest)
      if (!row || row.revoked_at !== null) return false
      if (row.version !== subject.version || row.host_version !== this.version) return false
      if (row.root !== location.project.directory) return false
      if (subject.capabilities !== undefined) {
        const stored = parseCapabilities(row.capabilities)
        if (!stored) return false
        const wanted = normalizedCapabilities(subject.capabilities)
        if (stored.length !== wanted.length || stored.some((capability, index) => capability !== wanted[index]))
          return false
      }
      return true
    } catch {
      return false
    }
  }

  private approvedDigests(location: Location.PublicInfo) {
    if (!this.valid(location)) return []
    try {
      const rows: { digest?: unknown }[] = this.db
        .prepare(
          "SELECT digest FROM package_approval WHERE target=? AND host_version=? AND revoked_at IS NULL AND root=? ORDER BY digest",
        )
        .all(targetKey(location), this.version, location.project.directory)
      return rows.flatMap((row) => (typeof row.digest === "string" ? [row.digest] : []))
    } catch {
      return []
    }
  }

  /** Whether this process still owns the database file at the opened path (rename/replace detected by identity). */
  owns() {
    if (this.closed || this.lost) return false
    try {
      const stat = lstatSync(this.file, { bigint: true })
      this.lost = !stat.isFile() || identityOf(stat) !== this.identity
    } catch {
      this.lost = true
    }
    if (this.lost) this.store.fence(undefined, undefined, undefined, "hard")
    return !this.lost
  }

  /** Stronger ownership probe: path identity plus the SQLite exclusive lock still being held. */
  lockHeld() {
    if (!this.owns()) return false
    try {
      if (this.db.isTransaction) return false
      this.db.exec("BEGIN EXCLUSIVE")
      this.db.exec("COMMIT")
      return true
    } catch {
      return false
    }
  }

  /** Closes the connection and releases SQLite's OS lock, including Bun's lingering statement references. */
  close() {
    if (this.closed) return
    const ownsPath = this.owns()
    this.closed = true
    this.store.fence(undefined, undefined, undefined, "hard")
    rollback(this.db)
    // SQLite DELETE mode may unlink the journal by its original pathname at close.
    // If that name now belongs to another database, leave its journal alone.
    try {
      if (!ownsPath) this.db.exec("PRAGMA journal_mode=PERSIST")
    } finally {
      this.db.close()
      gc()
    }
  }

  /** Raw target keys recorded by selections or pending operations. Root rows alone are never a default Location. */
  rawTargets(): readonly string[] {
    this.ensureOpen()
    try {
      const rows: { target?: unknown }[] = this.db
        .prepare("SELECT target FROM package_selection UNION SELECT target FROM package_pending ORDER BY target")
        .all()
      return rows.flatMap((row) => (typeof row.target === "string" ? [row.target] : []))
    } catch (error) {
      throw classify(error)
    }
  }

  /** Exact registered directories usable as management scope. Project roots never expand that scope. */
  activeRoots(): readonly string[] {
    return [
      ...new Set(
        this.registeredTargets()
          .filter((row) => row.active)
          .map((row) => row.target.directory),
      ),
    ].sort()
  }

  /** Includes missing directories and optionally revoked entries for trusted withdrawal UI. */
  registeredTargets(input: { readonly includeRevoked?: boolean } = {}): readonly TargetRegistration[] {
    this.ensureOpen()
    const rows: StoredTarget[] = this.db.prepare("SELECT * FROM package_target ORDER BY target").all()
    return rows.flatMap((row) => {
      if (typeof row.target !== "string") return []
      const target = parseTargetKey(row.target)
      if (
        !target ||
        typeof row.directory_identity !== "string" ||
        typeof row.root_identity !== "string" ||
        typeof row.canonical_identity !== "string" ||
        typeof row.confirmed_at !== "number" ||
        typeof row.operation !== "string" ||
        (row.revoked_at !== null && typeof row.revoked_at !== "number") ||
        (!input.includeRevoked && row.revoked_at !== null)
      )
        return []
      return [
        {
          target,
          identities: { directory: row.directory_identity, root: row.root_identity, canonical: row.canonical_identity },
          confirmedAt: row.confirmed_at,
          operation: row.operation,
          revokedAt: row.revoked_at,
          active: this.valid(target),
        },
      ]
    })
  }

  targets(): readonly Location.PublicInfo[] {
    this.ensureOpen()
    const approved: { target?: unknown }[] = this.db.prepare("SELECT DISTINCT target FROM package_approval").all()
    const roots: { root?: unknown; project_id?: unknown; canonical?: unknown }[] = this.db
      .prepare("SELECT root,project_id,canonical FROM package_root")
      .all()
    const registered = this.registeredTargets({ includeRevoked: true })
    return [
      ...new Set([
        ...this.rawTargets(),
        ...registered.map((row) => targetKey(row.target)),
        ...approved.flatMap((row) => (typeof row.target === "string" ? [row.target] : [])),
        ...roots.flatMap((row) =>
          registered.some((item) => item.target.project.directory === row.root)
            ? []
            : [JSON.stringify([row.root, row.project_id, row.root, row.canonical])],
        ),
      ]),
    ].flatMap((value) => {
      const target = parseTargetKey(value)
      return target ? [target] : []
    })
  }

  private ensureOpen() {
    if (!this.owns()) throw new PackageDatabaseError("io")
  }

  /** Durable lookup never replays the operation. */
  operation(operation: string): PackageAudit | undefined {
    this.ensureOpen()
    const row: StoredAudit | undefined = this.db
      .prepare("SELECT * FROM package_audit WHERE operation=? ORDER BY audit_id DESC LIMIT 1")
      .get(operation)
    if (!row) return undefined
    if (
      typeof row.at !== "number" ||
      typeof row.operation !== "string" ||
      typeof row.instance !== "string" ||
      typeof row.target !== "string" ||
      typeof row.action !== "string" ||
      typeof row.result !== "string" ||
      (row.package_id !== null && typeof row.package_id !== "string") ||
      (row.version !== null && typeof row.version !== "string") ||
      (row.digest !== null && typeof row.digest !== "string") ||
      (row.reason !== null && typeof row.reason !== "string")
    )
      throw new PackageDatabaseError("corrupt")
    return {
      at: row.at,
      operation: row.operation,
      instance: row.instance,
      target: row.target,
      id: row.package_id,
      version: row.version,
      digest: row.digest,
      action: row.action,
      result: row.result,
      reason: row.reason,
    }
  }

  private transaction<A>(run: () => A) {
    this.ensureOpen()
    this.db.exec("BEGIN IMMEDIATE")
    try {
      const value = run()
      this.db.exec("COMMIT")
      return value
    } catch (error) {
      rollback(this.db)
      throw error
    }
  }

  private current(input: LifecycleAuthority & { readonly operation: string; readonly confirmed: number }) {
    this.ensureOpen()
    if (!shortText(input.instance, 128) || !shortText(input.operation, 64))
      throw new PackageDatabaseError("invalidTarget")
    const age = Date.now() - input.confirmed
    if (!Number.isSafeInteger(input.confirmed) || age < 0 || age >= 60_000)
      throw new PackageDatabaseError("expiredConfirmation")
    input.assertCurrent()
    if (this.operation(input.operation)) throw new PackageDatabaseError("operationUsed")
  }

  /** Read-only identity snapshot to freeze into the native target confirmation and private-session proof. */
  targetIdentities(target: Location.PublicInfo): TargetIdentities {
    this.ensureOpen()
    return targetIdentities(target)
  }

  private audit(
    input: Omit<PackageAudit, "at" | "result" | "id" | "version" | "digest" | "reason"> &
      Partial<Pick<PackageAudit, "id" | "version" | "digest" | "reason">>,
    result: "committed" | "admitted" | "succeeded" | "failed" | "withdrawn" = "committed",
  ) {
    this.db
      .prepare(
        `INSERT INTO package_audit (at,operation,instance,target,package_id,version,digest,action,result,reason)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        Date.now(),
        input.operation,
        input.instance,
        input.target,
        input.id ?? null,
        input.version ?? null,
        input.digest ?? null,
        input.action,
        result,
        input.reason ?? null,
      )
  }

  /** Revoked approvals identify retained versions after removal. They cannot authorize a destination. */
  storageVersion(target: Location.PublicInfo, id: string, digest: string) {
    this.ensureOpen()
    const row = this.db
      .prepare("SELECT version,capabilities FROM package_approval WHERE target=? AND package_id=? AND digest=?")
      .get(targetKey(target), id, digest)
    if (typeof row?.version !== "string" || !parseCapabilities(row.capabilities)?.includes("server.storage"))
      return undefined
    return row.version
  }

  storageAuthorization(target: Location.PublicInfo, release: LocalPackage.Release) {
    if (!release.capabilities.includes("server.storage") || !this.approved(target, release)) return undefined
    const row = this.db
      .prepare("SELECT operation FROM package_approval WHERE target=? AND package_id=? AND digest=?")
      .get(targetKey(target), release.id, release.digest)
    return typeof row?.operation === "string" ? row.operation : undefined
  }

  /** The package database owns admission. Storage calls commit as its last fallible transaction step. */
  beginStorage(
    input: LifecycleAuthority & {
      readonly operation: string
      readonly confirmed: number
      readonly target: Location.PublicInfo
      readonly id: string
      readonly version: string
      readonly digest: string
      readonly destination?: { readonly digest: string; readonly version: string }
      readonly importing?: true
    },
  ) {
    const record = {
      operation: input.operation,
      instance: input.instance,
      target: targetKey(input.target),
      id: input.id,
      version: input.version,
      digest: input.digest,
      action: input.importing ? "storage_import" : input.destination ? "storage_migrate" : "storage_purge",
    }
    const write = (result: "admitted" | "committed" | "failed", reason?: string) => {
      if (input.destination)
        this.audit(
          { ...record, ...input.destination, action: "storage_destination", ...(reason ? { reason } : {}) },
          result,
        )
      this.audit({ ...record, ...(reason ? { reason } : {}) }, result)
    }
    this.transaction(() => {
      this.current(input)
      if (!this.valid(input.target)) throw new PackageDatabaseError("invalidTarget")
      if (this.storageVersion(input.target, input.id, input.digest) !== input.version)
        throw new PackageDatabaseError("invalidApproval")
      write("admitted")
    })
    return {
      commit: () =>
        this.transaction(() => {
          input.assertCurrent()
          if (this.operation(input.operation)?.result !== "admitted") throw new PackageDatabaseError("operationUsed")
          write("committed")
        }),
      // The separate KV commit can still fail after its last callback. Append the correction for that operation.
      fail: (reason: "content_changed" | "quota_exceeded" | "failed") =>
        this.transaction(() => write("failed", reason)),
    }
  }

  /** Write ahead of dispatch. Only a verified authority may supply the service identity and nonce. */
  beginManagementWrite(input: {
    readonly target: Location.PublicInfo
    readonly instance: string
    readonly nonce: string
    readonly id: string
    readonly digest: string
    readonly rpcID: string
  }) {
    const operation =
      "management:" +
      createHash("sha256")
        .update(JSON.stringify([input.instance, input.nonce]))
        .digest("hex")
    const audit = this.transaction(() => {
      if (this.operation(operation)) throw new PackageDatabaseError("operationUsed")
      if (!this.store.enabled(input.target, input.id, input.digest)) throw new PackageDatabaseError("invalidApproval")
      const selected = this.store.list(input.target).find((row) => row.selected.id === input.id)?.selected
      if (!selected || selected.management?.rpc !== input.rpcID) throw new PackageDatabaseError("invalidApproval")
      const record = {
        operation,
        instance: input.instance,
        target: targetKey(input.target),
        id: selected.id,
        version: selected.version,
        digest: selected.digest,
        action: "management_write",
      }
      this.audit(record, "admitted")
      return record
    })
    return {
      operation,
      // A failed or interrupted call does not imply rollback of side effects in another process.
      finish: (result: "succeeded" | "failed" | "withdrawn") =>
        this.transaction(() => {
          if (this.operation(operation)?.result !== "admitted") throw new PackageDatabaseError("operationUsed")
          const reason = result === "succeeded" ? null : result === "withdrawn" ? "authority_lost" : "execution_failed"
          this.audit({ ...audit, reason }, result)
        }),
    }
  }

  /** New production registration uses authoritative Location facts and a current private-session grant. */
  confirmTarget(input: ConfirmTargetInput) {
    this.current(input)
    const identities = { ...input.identities }
    return this.transaction(() => {
      this.current(input)
      const current = targetIdentities(input.target)
      if (
        current.directory !== identities.directory ||
        current.root !== identities.root ||
        current.canonical !== identities.canonical
      )
        throw new PackageDatabaseError("invalidTarget")
      this.recordTarget(input.target, identities, input.operation)
      input.assertRepresentable?.()
      this.audit({
        operation: input.operation,
        instance: input.instance,
        target: targetKey(input.target),
        action: "confirm_target",
      })
      const registered = this.registeredTargets().find((row) => targetKey(row.target) === targetKey(input.target))
      if (!registered) throw new PackageDatabaseError("invalidTarget")
      return registered
    })
  }

  /** Withdraw an exact stored target, including old project identities and missing directories. */
  revokeTarget(input: RevokeTargetInput) {
    this.current(input)
    this.requireStoredTarget(input.target)
    this.transaction(() => {
      this.current(input)
      this.requireStoredTarget(input.target)
      this.revokeTargetsWithin([input.target], input.operation, input.reason ?? "revoked")
      this.audit({
        operation: input.operation,
        instance: input.instance,
        target: targetKey(input.target),
        action: "revoke_target",
        reason: input.reason,
      })
    })
  }

  private requireStoredTarget(target: Location.PublicInfo) {
    if (this.targetRow(target)) return
    const known = this.db
      .prepare(
        `SELECT 1 FROM package_selection WHERE target=?
      UNION SELECT 1 FROM package_pending WHERE target=? UNION SELECT 1 FROM package_approval WHERE target=?`,
      )
      .get(targetKey(target), targetKey(target), targetKey(target))
    if (known) return
    if (
      target.directory === target.project.directory &&
      this.db
        .prepare("SELECT 1 FROM package_root WHERE root=? AND project_id=? AND canonical=?")
        .get(target.directory, target.project.id, target.project.canonical)
    )
      return
    throw new PackageDatabaseError("invalidTarget")
  }

  /** Prepare an independently authorized operation; only commit persists its approval and audit. */
  async prepare(input: PrepareInput, source?: Uint8Array) {
    const command = structuredClone(input.command)
    const previous = input.previous ? structuredClone(input.previous) : undefined
    if (
      previous &&
      (previous.operation === command.operation ||
        previous.id !== command.id ||
        targetKey(previous.location) !== targetKey(command.location))
    )
      throw new Error("staleSelection")
    const authority = {
      instance: input.instance,
      assertCurrent: input.assertCurrent,
      operation: command.operation,
      confirmed: command.confirmed,
    }
    const approval = input.approval
      ? { capabilities: [...input.approval.capabilities], source: input.approval.source }
      : undefined
    this.current(authority)
    const withdrawing = command.action === "disable" || command.action === "remove"
    if (withdrawing) this.requireStoredTarget(command.location)
    if (!withdrawing && !this.valid(command.location)) throw new PackageDatabaseError("invalidTarget")
    if (approval && command.action !== "install") throw new PackageDatabaseError("invalidApproval")
    const prospective = approval
      ? {
          target: command.location,
          id: command.id,
          version: command.version,
          digest: command.digest,
          capabilities: approval.capabilities,
          source: approval.source,
          operation: command.operation,
        }
      : undefined
    if (prospective) this.validateApproval(prospective)
    const plan = await this.store.prepare(command.location, command, source, prospective, previous)
    this.current(authority)
    return {
      after: structuredClone(plan.after),
      release: structuredClone(plan.release),
      archive: plan.archive,
      commit: (pending = false, replacing?: LocalPackage.Command) => {
        const retire = this.transaction(() => {
          this.current(authority)
          if (withdrawing) this.requireStoredTarget(command.location)
          if (!withdrawing && !this.valid(command.location)) throw new PackageDatabaseError("invalidTarget")
          if (previous && replacing && !isDeepStrictEqual(previous, replacing)) throw new Error("staleSelection")
          const replacement = previous ?? replacing
          const unresolved = this.store.pending(command.location).find((row) => row.id === command.id)
          if (unresolved && (!replacement || !isDeepStrictEqual(unresolved, replacement)))
            throw new Error("pendingOperation")
          const createsApproval = prospective !== undefined && !this.approved(command.location, prospective)
          if (prospective) {
            this.validateApproval(prospective)
            // A repeated install must not relabel an earlier effective approval as this operation's grant.
            if (createsApproval) this.writeApproval(prospective)
          }
          const retire = plan.commit(pending, replacement)
          this.audit({
            operation: command.operation,
            instance: authority.instance,
            target: targetKey(command.location),
            id: command.id,
            version: command.version,
            digest: command.digest,
            action: command.action,
            ...(createsApproval ? { reason: "approval_created" } : {}),
          })
          return retire
        })
        retire?.()
      },
    }
  }

  /** Fresh native withdrawal cancels one exact local half. Earlier enabled intent and approvals never revive. */
  cancelPending(input: CancelPendingInput) {
    const command = structuredClone(input.command)
    const previous = structuredClone(input.previous)
    const authority = {
      instance: input.instance,
      assertCurrent: input.assertCurrent,
      operation: command.operation,
      confirmed: command.confirmed,
    }
    this.current(authority)
    if (
      command.operation === previous.operation ||
      command.id !== previous.id ||
      targetKey(command.location) !== targetKey(previous.location) ||
      !isDeepStrictEqual(command.before, previous.before) ||
      ![previous.action, "disable", "remove", "restore"].includes(command.action)
    )
      throw new Error("staleSelection")
    const releases = [previous.before?.selected, previous.before?.candidate, previous.before?.recovery]
    if (
      (command.version !== previous.version || command.digest !== previous.digest) &&
      !releases.some((release) => release?.version === command.version && release.digest === command.digest)
    )
      throw new Error("staleSelection")
    return this.transaction(() => {
      this.current(authority)
      this.requireStoredTarget(previous.location)
      const before = this.store.pendingBefore(previous.location, previous)
      const target = targetKey(previous.location)
      if (before)
        this.db
          .prepare("INSERT OR REPLACE INTO package_selection VALUES(?,?,?)")
          .run(target, previous.id, JSON.stringify({ ...before, enabled: false }))
      if (!before) this.db.prepare("DELETE FROM package_selection WHERE target=? AND id=?").run(target, previous.id)
      const original = this.operation(previous.operation)
      if (previous.action === "install" && original?.action === "install" && original.reason === "approval_created") {
        this.db
          .prepare(
            "UPDATE package_approval SET revoked_at=?,revocation_operation=?,revocation_reason=? WHERE target=? AND package_id=? AND digest=? AND operation=? AND revoked_at IS NULL",
          )
          .run(
            Date.now(),
            command.operation,
            "pending_canceled",
            target,
            previous.id,
            previous.digest,
            previous.operation,
          )
      }
      this.store.finish(previous.location, previous)
      this.audit({
        operation: command.operation,
        instance: input.instance,
        target,
        id: previous.id,
        version: previous.version,
        digest: previous.digest,
        action: "cancel_pending",
        reason: previous.operation,
      })
      return before ? { ...before, enabled: false } : undefined
    })
  }

  private recordTarget(target: Location.PublicInfo, identities: TargetIdentities, operation: string) {
    const root: { project_id?: unknown; canonical?: unknown; identity?: unknown; revoked_at?: unknown } | undefined =
      this.db
        .prepare("SELECT project_id,canonical,identity,revoked_at FROM package_root WHERE root=?")
        .get(target.project.directory)
    if (
      root &&
      (root.project_id !== target.project.id ||
        root.canonical !== target.project.canonical ||
        root.identity !== identities.root ||
        root.revoked_at !== null)
    ) {
      const affected = this.targets().filter((entry) => usesRoot(entry, target.project.directory))
      this.revokeTargetsWithin(affected, operation, "root_replaced", "hard")
      this.revokeApprovalsInRoot(target.project.directory, operation, "root_replaced")
      this.disableSelectionsInRoot(target.project.directory)
    }
    this.db
      .prepare(
        `INSERT INTO package_root (root,project_id,canonical,identity,confirmed_at,operation,revoked_at,revocation_operation,revocation_reason)
      VALUES(?,?,?,?,?,?,NULL,NULL,NULL) ON CONFLICT(root) DO UPDATE SET project_id=excluded.project_id,canonical=excluded.canonical,
      identity=excluded.identity,confirmed_at=excluded.confirmed_at,operation=excluded.operation,revoked_at=NULL,revocation_operation=NULL,revocation_reason=NULL`,
      )
      .run(
        target.project.directory,
        target.project.id,
        target.project.canonical,
        identities.root,
        Date.now(),
        operation,
      )
    // A changed project tuple at one directory cannot revive the old Location's approval or intent.
    const replaced = this.registeredTargets({ includeRevoked: true })
      .map((row) => row.target)
      .filter((entry) => entry.directory === target.directory && targetKey(entry) !== targetKey(target))
    const existing = this.targetRow(target)
    if (
      !existing ||
      existing.revoked_at !== null ||
      existing.directory_identity !== identities.directory ||
      existing.root_identity !== identities.root ||
      existing.canonical_identity !== identities.canonical
    )
      replaced.push(target)
    this.revokeTargetsWithin(replaced, operation, "target_replaced", "hard")
    this.db
      .prepare(
        `INSERT INTO package_target (target,directory_identity,root_identity,canonical_identity,confirmed_at,operation,revoked_at,revocation_operation,revocation_reason)
      VALUES(?,?,?,?,?,?,NULL,NULL,NULL) ON CONFLICT(target) DO UPDATE SET directory_identity=excluded.directory_identity,
      root_identity=excluded.root_identity,canonical_identity=excluded.canonical_identity,confirmed_at=excluded.confirmed_at,
      operation=excluded.operation,revoked_at=NULL,revocation_operation=NULL,revocation_reason=NULL`,
      )
      .run(targetKey(target), identities.directory, identities.root, identities.canonical, Date.now(), operation)
  }

  private revokeTargetsWithin(
    targets: readonly Location.PublicInfo[],
    operation: string,
    reason: string,
    mode: "revoke" | "hard" = "revoke",
  ) {
    // A failed first write must not leave another generation in this same withdrawal running.
    for (const target of targets) this.store.fence(target, undefined, undefined, mode)
    for (const target of targets) {
      const key = targetKey(target)
      this.db
        .prepare(
          "UPDATE package_target SET revoked_at=?,revocation_operation=?,revocation_reason=? WHERE target=? AND revoked_at IS NULL",
        )
        .run(Date.now(), operation, reason, key)
      this.db
        .prepare(
          "UPDATE package_approval SET revoked_at=?,revocation_operation=?,revocation_reason=? WHERE target=? AND revoked_at IS NULL",
        )
        .run(Date.now(), operation, reason, key)
      this.db
        .prepare(
          `UPDATE package_selection SET value=json_set(value,'$.enabled',json('false'))
          WHERE target=? AND CASE WHEN json_valid(value) THEN json_type(value,'$.enabled')='true' END`,
        )
        .run(key)
    }
  }

  /** Trusted offline compatibility helper: confirms only the exact project-root Location. */
  confirmRoot(input: ConfirmRootInput) {
    this.ensureOpen()
    if (!shortText(input.operation, 64) || !shortText(input.projectID, 128))
      throw new PackageDatabaseError("invalidRoot")
    const target = parseTargetKey(JSON.stringify([input.root, input.projectID, input.root, input.canonical]))
    if (!target) throw new PackageDatabaseError("invalidRoot")
    const identities = targetIdentities(target)
    this.transaction(() => this.recordTarget(target, identities, input.operation))
  }

  /** Revokes a root even when its directory is gone; approvals and enable intent in that root stop with it. */
  revokeRoot(input: RevokeRootInput) {
    this.ensureOpen()
    if (typeof input.operation !== "string" || input.operation.length === 0 || input.operation.length > 64)
      throw new PackageDatabaseError("invalidRoot")
    if (typeof input.root !== "string" || !path.isAbsolute(input.root) || path.parse(input.root).root === input.root)
      throw new PackageDatabaseError("invalidRoot")
    const now = Date.now()
    const reason = input.reason ?? "revoked"
    const authority =
      input.instance === undefined
        ? undefined
        : {
            instance: input.instance,
            assertCurrent:
              input.assertCurrent ??
              (() => {
                throw new PackageDatabaseError("invalidRoot")
              }),
            operation: input.operation,
            confirmed: input.confirmed ?? 0,
          }
    if (authority) this.current(authority)
    this.db.exec("BEGIN IMMEDIATE")
    try {
      if (authority) this.current(authority)
      const affected = this.targets().filter((target) => usesRoot(target, input.root))
      if (!affected.length) throw new PackageDatabaseError("invalidRoot")
      this.revokeTargetsWithin(affected, input.operation, reason)
      this.db
        .prepare(
          "UPDATE package_root SET revoked_at=?, revocation_operation=?, revocation_reason=? WHERE (root=? OR canonical=?) AND revoked_at IS NULL",
        )
        .run(now, input.operation, reason, input.root, input.root)
      this.revokeApprovalsInRoot(input.root, input.operation, reason)
      this.disableSelectionsInRoot(input.root)
      if (authority)
        this.audit({
          operation: input.operation,
          instance: authority.instance,
          target: input.root,
          action: "revoke_root",
          reason: input.reason,
        })
      this.db.exec("COMMIT")
    } catch (error) {
      rollback(this.db)
      throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("io", { cause: error })
    }
  }

  private validateApproval(input: ApproveInput) {
    if (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 128)
      throw new PackageDatabaseError("invalidApproval")
    if (typeof input.version !== "string" || input.version.length === 0 || input.version.length > 128)
      throw new PackageDatabaseError("invalidApproval")
    if (!DIGEST.test(input.digest)) throw new PackageDatabaseError("invalidApproval")
    if (typeof input.source !== "string" || input.source.length === 0 || input.source.length > 128)
      throw new PackageDatabaseError("invalidApproval")
    if (typeof input.operation !== "string" || input.operation.length === 0 || input.operation.length > 64)
      throw new PackageDatabaseError("invalidApproval")
    if (
      !Array.isArray(input.capabilities) ||
      input.capabilities.some(
        (capability) => typeof capability !== "string" || capability.length === 0 || capability.length > 256,
      )
    )
      throw new PackageDatabaseError("invalidApproval")
    if (!this.valid(input.target)) throw new PackageDatabaseError("invalidTarget")
  }

  /** Trusted offline fixture helper. Ordinary installs use prepare for approval/selection/audit atomicity. */
  approve(input: ApproveInput) {
    this.ensureOpen()
    const root: { project_id?: unknown; canonical?: unknown; identity?: unknown; revoked_at?: unknown } | undefined =
      this.db
        .prepare("SELECT project_id,canonical,identity,revoked_at FROM package_root WHERE root=?")
        .get(input.target.project.directory)
    const identities = targetIdentities(input.target)
    if (
      !root ||
      root.revoked_at !== null ||
      root.project_id !== input.target.project.id ||
      root.canonical !== input.target.project.canonical ||
      root.identity !== identities.root
    )
      throw new PackageDatabaseError("invalidTarget")
    this.transaction(() => {
      // The explicit approval identifies one target; it never authorizes an adjacent directory.
      if (!this.valid(input.target)) this.recordTarget(input.target, identities, input.operation)
      this.validateApproval(input)
      this.writeApproval(input)
    })
  }

  private writeApproval(input: ApproveInput) {
    const capabilities = normalizedCapabilities(input.capabilities)
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO package_approval (target, package_id, digest, version, host_version, capabilities, approval_source, operation, approved_at, revoked_at, revocation_operation, revocation_reason, root)
           VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?)
           ON CONFLICT(target,package_id,digest) DO UPDATE SET version=excluded.version, host_version=excluded.host_version,
             capabilities=excluded.capabilities, approval_source=excluded.approval_source, operation=excluded.operation,
             approved_at=excluded.approved_at, revoked_at=NULL, revocation_operation=NULL, revocation_reason=NULL, root=excluded.root`,
      )
      .run(
        targetKey(input.target),
        input.id,
        input.digest,
        input.version,
        this.version,
        JSON.stringify(capabilities),
        input.source,
        input.operation,
        now,
        input.target.project.directory,
      )
  }

  /** Withdrawing a candidate or recovery digest must not disable the selected release. */
  revokeApproval(input: RevokeApprovalInput) {
    this.ensureOpen()
    if (typeof input.operation !== "string" || input.operation.length === 0 || input.operation.length > 64)
      throw new PackageDatabaseError("invalidApproval")
    if (typeof input.id !== "string" || input.id.length === 0 || input.id.length > 128)
      throw new PackageDatabaseError("invalidApproval")
    if (!DIGEST.test(input.digest)) throw new PackageDatabaseError("invalidApproval")
    const target = targetKey(input.target)
    const now = Date.now()
    const reason = input.reason ?? "revoked"
    const authority =
      input.instance === undefined
        ? undefined
        : {
            instance: input.instance,
            assertCurrent:
              input.assertCurrent ??
              (() => {
                throw new PackageDatabaseError("invalidApproval")
              }),
            operation: input.operation,
            confirmed: input.confirmed ?? 0,
          }
    if (authority) this.current(authority)
    this.db.exec("BEGIN IMMEDIATE")
    try {
      if (authority) {
        this.current(authority)
        this.requireStoredTarget(input.target)
      }
      if (
        !this.db
          .prepare("SELECT 1 FROM package_approval WHERE target=? AND package_id=? AND digest=?")
          .get(target, input.id, input.digest) &&
        !this.store
          .list(input.target)
          .some((row) =>
            [row.selected, row.candidate, row.recovery].some(
              (release) => release?.id === input.id && release.digest === input.digest,
            ),
          )
      )
        throw new PackageDatabaseError("invalidApproval")
      this.store.fence(input.target, input.id, input.digest)
      this.db
        .prepare(
          "UPDATE package_approval SET revoked_at=?, revocation_operation=?, revocation_reason=? WHERE target=? AND package_id=? AND digest=? AND revoked_at IS NULL",
        )
        .run(now, input.operation, reason, target, input.id, input.digest)
      this.db
        .prepare(
          `UPDATE package_selection SET value=json_set(value,'$.enabled',json('false'))
         WHERE target=? AND id=? AND CASE WHEN json_valid(value)
           THEN json_extract(value,'$.selected.digest')=? AND json_type(value,'$.enabled')='true' END`,
        )
        .run(target, input.id, input.digest)
      if (authority)
        this.audit({
          operation: input.operation,
          instance: authority.instance,
          target,
          id: input.id,
          digest: input.digest,
          action: "revoke_approval",
          reason: input.reason,
        })
      this.db.exec("COMMIT")
    } catch (error) {
      rollback(this.db)
      throw error instanceof PackageDatabaseError ? error : new PackageDatabaseError("io", { cause: error })
    }
  }

  private revokePackageApprovals(target: Location.PublicInfo, id: string, operation: string, reason: string) {
    this.db
      .prepare(
        "UPDATE package_approval SET revoked_at=?,revocation_operation=?,revocation_reason=? WHERE target=? AND package_id=? AND revoked_at IS NULL",
      )
      .run(Date.now(), operation, reason, targetKey(target), id)
  }

  private revokeApprovalsInRoot(root: string, operation: string, reason: string) {
    this.db
      .prepare(
        "UPDATE package_approval SET revoked_at=?, revocation_operation=?, revocation_reason=? WHERE root=? AND revoked_at IS NULL",
      )
      .run(Date.now(), operation, reason, root)
  }

  private disableSelectionsInRoot(root: string) {
    // A malformed record is already ineligible and must not prevent revoking other targets.
    this.db
      .prepare(
        `UPDATE package_selection SET value=json_set(value,'$.enabled',json('false'))
       WHERE CASE WHEN json_valid(target) AND json_valid(value)
         THEN json_extract(target,'$[2]')=? AND json_type(value,'$.enabled')='true' END`,
      )
      .run(root)
  }
}
