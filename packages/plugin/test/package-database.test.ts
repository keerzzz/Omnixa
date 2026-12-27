import { afterEach, beforeEach, expect, it } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
import {
  PackageDatabase,
  PackageDatabaseError,
  channelDirectoryName,
  packageDatabasePath,
} from "../src/package-database.js"

const decodeLocation = Schema.decodeUnknownSync(Location.PublicInfo)

let work: string
let data: string
let roots: { root: string; child: string; other: string }

beforeEach(() => {
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "omnixa-package-db-")))
  data = path.join(work, "data")
  mkdirSync(data, { recursive: true })
  roots = {
    root: path.join(work, "projects", "alpha"),
    child: path.join(work, "projects", "alpha", "sub"),
    other: path.join(work, "projects", "beta"),
  }
  mkdirSync(roots.child, { recursive: true })
  mkdirSync(roots.other, { recursive: true })
})

afterEach(() => {
  rmSync(work, { recursive: true, force: true })
})

const target = (directory: string, root: string, projectID = "project-alpha", canonical = root) =>
  decodeLocation({
    directory,
    project: { id: projectID, directory: root, canonical },
  })

const alpha = () => target(roots.root, roots.root)
const alphaChild = () => target(roots.child, roots.root)
const beta = () => target(roots.other, roots.other, "project-beta", roots.other)

const server = {
  schema: "omnixa.local-package/1",
  id: "acme.pool",
  version: "1",
  hostVersion: "test",
  name: "Acme Pool",
  assets: [],
  capabilities: ["server.rpc"],
  server: { id: "acme.pool.server", entry: "server/index.js", imports: ["@omnixa/plugin"] },
} satisfies GuiExtension.LocalPackage

async function pack(
  manifest: GuiExtension.LocalPackage = server,
  files: Record<string, string> = { "server/index.js": "export default {}\n" },
) {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  for (const [file, text] of Object.entries(files)) await writer.add(file, new TextReader(text))
  const bytes = await writer.close()
  return { bytes, digest: createHash("sha256").update(bytes).digest("hex") }
}

function command(
  item: { digest: string; id?: string; version?: string },
  location: Location.PublicInfo,
  action: LocalPackage.Verb,
  before: LocalPackage.Selection | null,
) {
  return {
    id: item.id ?? server.id,
    version: item.version ?? server.version,
    digest: item.digest,
    action,
    operation: randomUUID(),
    window: 1,
    port: 2,
    confirmed: Date.now(),
    location,
    before,
  } satisfies LocalPackage.Command
}

function expectCode(run: () => unknown, code: PackageDatabaseError["code"]) {
  let caught: unknown
  try {
    run()
  } catch (error) {
    caught = error
  }
  if (!(caught instanceof PackageDatabaseError)) throw new Error("expected PackageDatabaseError")
  expect(caught.code).toBe(code)
}

/** Reads the owned connection only while the exclusive lock prevents a second opener; never part of the public API. */
function rawDatabase(opened: PackageDatabase) {
  const fields: unknown = opened
  if (typeof fields !== "object" || fields === null || !("db" in fields)) throw new Error("missingDatabase")
  const db = fields.db
  if (!(db instanceof DatabaseSync)) throw new Error("missingDatabase")
  return db
}

function v0Database(file: string, selection?: { target: string; id: string; value: string }) {
  const db = new DatabaseSync(file, { timeout: 0 })
  db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT")
  db.exec(`CREATE TABLE package_blob (digest TEXT PRIMARY KEY, id TEXT NOT NULL, version TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(id,version));
    CREATE TABLE package_selection (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
    CREATE TABLE package_pending (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id))`)
  if (selection)
    db.prepare("INSERT INTO package_selection VALUES(?,?,?)").run(selection.target, selection.id, selection.value)
  db.close()
  Bun.gc(true)
  Bun.gc(true)
}

it("channel directory names are stable, isolated and collision-free", () => {
  expect(channelDirectoryName("local")).toBe("local")
  expect(channelDirectoryName("dev-1.2")).toBe("dev-1.2")
  expect(channelDirectoryName("DEV")).toBe("~444556")
  expect(channelDirectoryName("~dev")).toBe("~7e646576")
  expect(channelDirectoryName("a/b")).toBe("~612f62")
  expect(channelDirectoryName("a:b")).toBe("~613a62")
  expect(channelDirectoryName("..")).toBe("~2e2e")
  expect(channelDirectoryName("con")).toBe("~636f6e")
  expect(channelDirectoryName("a.")).toBe("~612e")
  const names = ["local", "dev", "DEV", "~dev", "a/b", "a:b", "a\\b", "a b", "中文", "x".repeat(300)].map((channel) =>
    channel.length > 255 ? "~" + Buffer.from(channel, "utf8").toString("hex") : channelDirectoryName(channel),
  )
  expect(new Set(names).size).toBe(names.length)
  expect(() => channelDirectoryName("")).toThrow(PackageDatabaseError)
  expect(() => channelDirectoryName("x".repeat(256))).toThrow(PackageDatabaseError)
  expect(() => channelDirectoryName("é".repeat(130))).toThrow(PackageDatabaseError)
  expect(packageDatabasePath(data, "local")).toBe(path.join(data, "packages", "local", "packages.sqlite"))
})

it.skipIf(process.platform !== "win32")(
  "refuses to create a database when private POSIX modes cannot be verified",
  () => {
    const file = packageDatabasePath(data, "local")
    expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "invalidData")
    expect(statSync(path.dirname(file)).mode & 0o777).not.toBe(0o700)
    expect(existsSync(file)).toBe(false)
  },
)

// Opening a channel database requires verified 0700/0600 permissions.
const test = it.skipIf(process.platform === "win32")

test("open creates a private schema-v2 database with exclusive ownership and ignores OMNIXA_DB", () => {
  const parent = path.join(data, "packages")
  mkdirSync(parent)
  const permissions = statSync(parent).mode & 0o777
  const previous = process.env.OMNIXA_DB
  process.env.OMNIXA_DB = path.join(work, "elsewhere.db")
  try {
    const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
    expect(opened.file).toBe(path.join(data, "packages", "local", "packages.sqlite"))
    expect(existsSync(path.join(work, "elsewhere.db"))).toBe(false)
    expect(statSync(parent).mode & 0o777).toBe(permissions)
    expect(statSync(path.join(data, "packages", "local")).mode & 0o777).toBe(0o700)
    expect(statSync(opened.file).mode & 0o777).toBe(0o600)
    expect(opened.owns()).toBe(true)
    expect(opened.lockHeld()).toBe(true)
    const raw = rawDatabase(opened)
    expect(raw.prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 })
    expect(
      raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(),
    ).toEqual([
      { name: "package_approval" },
      { name: "package_audit" },
      { name: "package_blob" },
      { name: "package_pending" },
      { name: "package_root" },
      { name: "package_selection" },
      { name: "package_target" },
    ])
    expect(raw.prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
    expect(raw.prepare("SELECT count(*) AS count FROM package_approval").get()).toEqual({ count: 0 })
    // A second connection cannot open the database while the exclusive lifecycle lock is held.
    const contender = new DatabaseSync(opened.file, { timeout: 0 })
    try {
      expect(() => contender.prepare("PRAGMA user_version").get()).toThrow()
    } finally {
      contender.close()
    }
    expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "busy")
    opened.close()
    expect(opened.owns()).toBe(false)
    expect(opened.lockHeld()).toBe(false)
    const reopened = PackageDatabase.open({ data, channel: "local", version: "test" })
    expect(reopened.owns()).toBe(true)
    reopened.close()
  } finally {
    if (previous === undefined) delete process.env.OMNIXA_DB
    else process.env.OMNIXA_DB = previous
  }
})

test("different channels own separate databases and locks", () => {
  const dev = PackageDatabase.open({ data, channel: "dev", version: "test" })
  const local = PackageDatabase.open({ data, channel: "local", version: "test" })
  expect(dev.file).not.toBe(local.file)
  expect(dev.file).toBe(packageDatabasePath(data, "dev"))
  expect(local.file).toBe(packageDatabasePath(data, "local"))
  expect(dev.owns()).toBe(true)
  expect(local.owns()).toBe(true)
  dev.close()
  local.close()
})

test("a legacy v0 database migrates once with a validated 0600 backup and keeps selection and pending", async () => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const location = alpha()
  const selection = {
    selected: { id: "example.notes", name: "Notes", version: "1", digest: "a".repeat(64), capabilities: [] },
    enabled: true,
  }
  v0Database(file, {
    target: JSON.stringify([
      location.directory,
      location.project.id,
      location.project.directory,
      location.project.canonical,
    ]),
    id: "example.notes",
    value: JSON.stringify(selection),
  })
  const pending = command(selection.selected, location, "disable", selection)
  const legacy = new DatabaseSync(file)
  legacy
    .prepare("INSERT INTO package_pending VALUES(?,?,?)")
    .run(
      JSON.stringify([location.directory, location.project.id, location.project.directory, location.project.canonical]),
      pending.id,
      JSON.stringify(pending),
    )
  legacy.close()
  chmodSync(file, 0o644)

  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  expect(statSync(opened.file).mode & 0o777).toBe(0o600)
  expect(rawDatabase(opened).prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 })
  expect(rawDatabase(opened).prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 1 })
  expect(rawDatabase(opened).prepare("SELECT count(*) AS count FROM package_approval").get()).toEqual({ count: 0 })
  expect(rawDatabase(opened).prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
  opened.close()
  const backups = readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-"))
  expect(backups.length).toBe(1)
  const backup = path.join(path.dirname(file), backups[0] ?? "")
  expect(statSync(backup).mode & 0o777).toBe(0o600)
  const verified = new DatabaseSync(backup, { readOnly: true })
  try {
    expect(verified.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }])
    expect(verified.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 })
    expect(verified.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 1 })
    expect(verified.prepare("SELECT count(*) AS count FROM package_pending").get()).toEqual({ count: 1 })
  } finally {
    verified.close()
  }
  // The legacy selection is preserved but does not synthesize approval or activation.
  const again = PackageDatabase.open({ data, channel: "local", version: "test" })
  expect(again.store.list(location)).toEqual([selection])
  expect(again.store.pending(location)).toEqual([pending])
  expect(again.policy.valid(location)).toBe(false)
  expect(again.store.enabled(location, "example.notes", "a".repeat(64))).toBe(false)
  again.close()

  const third = PackageDatabase.open({ data, channel: "local", version: "test" })
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-")).length).toBe(1)
  third.close()
})

test("migration retains only the two most recent validated backups", () => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  for (let index = 0; index < 3; index++) {
    if (index > 0) {
      rmSync(file, { force: true })
      for (const name of readdirSync(path.dirname(file)))
        if (name === "packages.sqlite-journal") rmSync(path.join(path.dirname(file), name), { force: true })
    }
    v0Database(file, {
      target: JSON.stringify(["t", "project-alpha", roots.root, roots.root]),
      id: "example.notes",
      value: JSON.stringify({
        selected: { id: "example.notes", name: "Notes", version: "1", digest: "b".repeat(64), capabilities: [] },
        enabled: false,
      }),
    })
    const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
    opened.close()
    Bun.sleepSync(5)
  }
  const backups = readdirSync(path.dirname(file))
    .filter((name) => name.startsWith("packages.sqlite.bak-"))
    .sort()
  expect(backups.length).toBe(2)
})

test("a failed backup stops migration and leaves the legacy database untouched", () => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  v0Database(file, {
    target: JSON.stringify(["t", "project-alpha", roots.root, roots.root]),
    id: "example.notes",
    value: JSON.stringify({
      selected: { id: "example.notes", name: "Notes", version: "1", digest: "c".repeat(64), capabilities: [] },
      enabled: true,
    }),
  })
  const before = readFileSync(file)
  const prototype: { prepare: DatabaseSync["prepare"] } = DatabaseSync.prototype
  const original = prototype.prepare
  prototype.prepare = function (this: DatabaseSync, sql: string, ...rest: never[]) {
    if (sql.includes("VACUUM INTO")) throw new Error("injected backup failure")
    return original.call(this, sql, ...rest)
  }
  try {
    expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "backupFailed")
  } finally {
    prototype.prepare = original
  }
  expect(readFileSync(file)).toEqual(before)
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-"))).toEqual([])
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    expect(raw.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 })
    expect(raw.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 1 })
  } finally {
    raw.close()
  }
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  opened.close()
})

test("a failed migration transaction rolls back to v0 and keeps the validated backup", () => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  v0Database(file, {
    target: JSON.stringify(["t", "project-alpha", roots.root, roots.root]),
    id: "example.notes",
    value: JSON.stringify({
      selected: { id: "example.notes", name: "Notes", version: "1", digest: "d".repeat(64), capabilities: [] },
      enabled: true,
    }),
  })
  const prototype: { exec: DatabaseSync["exec"] } = DatabaseSync.prototype
  const original = prototype.exec
  prototype.exec = function (this: DatabaseSync, sql: string) {
    if (sql.includes("CREATE TABLE package_root")) throw new Error("injected migration failure")
    return original.call(this, sql)
  }
  try {
    expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "migrationFailed")
  } finally {
    prototype.exec = original
  }
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    expect(raw.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }])
    expect(raw.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 })
    expect(
      raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(),
    ).toEqual([{ name: "package_blob" }, { name: "package_pending" }, { name: "package_selection" }])
    expect(raw.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 1 })
  } finally {
    raw.close()
  }
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-")).length).toBe(1)
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  opened.close()
})

test("garbage, unknown schemas, missing tables and forward versions are refused without modification", () => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, "this is not a sqlite database".repeat(100), { mode: 0o600 })
  const garbage = readFileSync(file)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "corrupt")
  expect(readFileSync(file)).toEqual(garbage)

  rmSync(file, { force: true })
  const unknown = new DatabaseSync(file, { timeout: 0 })
  unknown.exec("CREATE TABLE package_extra (x TEXT)")
  unknown.close()
  Bun.gc(true)
  const unknownBefore = readFileSync(file)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unknownSchema")
  expect(readFileSync(file)).toEqual(unknownBefore)

  rmSync(file, { force: true })
  const forward = new DatabaseSync(file, { timeout: 0 })
  forward.exec("PRAGMA user_version=3")
  forward.close()
  Bun.gc(true)
  const forwardBefore = readFileSync(file)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unsupportedVersion")
  expect(readFileSync(file)).toEqual(forwardBefore)

  rmSync(file, { force: true })
  const wrongColumns = new DatabaseSync(file, { timeout: 0 })
  wrongColumns.exec(`CREATE TABLE package_blob (digest TEXT PRIMARY KEY, id TEXT NOT NULL, version TEXT NOT NULL, bytes BLOB NOT NULL, UNIQUE(id,version));
    CREATE TABLE package_selection (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
    CREATE TABLE package_pending (target TEXT, id TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id));
    CREATE TABLE package_root (root TEXT PRIMARY KEY)`)
  wrongColumns.close()
  Bun.gc(true)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unknownSchema")
})

test("approval is scoped to the exact target, package, digest, host and capability set", async () => {
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    opened.confirmRoot({ root: roots.root, projectID: "project-alpha", canonical: roots.root, operation: "op-root" })
    expect(opened.policy.valid(alpha())).toBe(true)
    expect(opened.policy.valid(alphaChild())).toBe(false)
    expect(opened.policy.valid(beta())).toBe(false)
    const item = await pack()
    const a = alpha()
    // No approval yet: installation and enable are refused.
    await expect(opened.store.prepare(a, command(item, a, "install", null), item.bytes)).rejects.toThrow(
      "invalidManifest",
    )
    opened.approve({
      target: a,
      id: server.id,
      version: server.version,
      digest: item.digest,
      capabilities: server.capabilities,
      source: "test",
      operation: "op-approve-a",
    })
    expect(
      opened.policy.approved(a, {
        id: server.id,
        version: server.version,
        digest: item.digest,
        capabilities: server.capabilities,
      }),
    ).toBe(true)
    expect(
      opened.policy.approved(a, {
        id: server.id,
        version: server.version,
        digest: item.digest,
        capabilities: ["server.rpc", "server.storage"],
      }),
    ).toBe(false)
    expect(
      opened.policy.approved(a, {
        id: server.id,
        version: "2",
        digest: item.digest,
        capabilities: server.capabilities,
      }),
    ).toBe(false)
    expect(
      opened.policy.approved(alphaChild(), {
        id: server.id,
        version: server.version,
        digest: item.digest,
        capabilities: server.capabilities,
      }),
    ).toBe(false)

    const install = await opened.store.prepare(a, command(item, a, "install", null), item.bytes)
    install.commit()
    const enable = await opened.store.prepare(a, command(item, a, "enable", opened.store.list(a)[0]), undefined)
    enable.commit()
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(true)
    expect(opened.store.enabled(alphaChild(), server.id, item.digest)).toBe(false)
    const pkg = await opened.store.serverPackage({
      location: a,
      id: server.id,
      version: server.version,
      digest: item.digest,
    })
    expect(pkg.files.map((file) => file.path)).toEqual(["server/index.js"])

    // A second target in the same root needs its own approval even for the same digest.
    opened.approve({
      target: alphaChild(),
      id: server.id,
      version: server.version,
      digest: item.digest,
      capabilities: server.capabilities,
      source: "test",
      operation: "op-approve-child",
    })
    const childInstall = await opened.store.prepare(
      alphaChild(),
      command(item, alphaChild(), "install", null),
      item.bytes,
    )
    childInstall.commit()
    const childEnable = await opened.store.prepare(
      alphaChild(),
      command(item, alphaChild(), "enable", opened.store.list(alphaChild())[0]),
      undefined,
    )
    childEnable.commit()
    expect(opened.store.enabled(alphaChild(), server.id, item.digest)).toBe(true)

    // Revoking alpha clears its enable intent and blocks export while the child stays approved and enabled.
    opened.revokeApproval({ target: a, id: server.id, digest: item.digest, operation: "op-revoke-a" })
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(false)
    expect(opened.store.list(a)[0]?.enabled).toBe(false)
    expect(() => opened.store.export(a, item.digest)).toThrow("notAuthorized")
    expect(opened.store.enabled(alphaChild(), server.id, item.digest)).toBe(true)
    expect(opened.policy.approvedDigests(a)).toEqual([])
    expect(opened.policy.approvedDigests(alphaChild())).toEqual([item.digest])
  } finally {
    opened.close()
  }
})

test("withdrawing a candidate leaves the active digest enabled and blocks an earlier prepared switch", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alpha()
    db.confirmRoot({ root: roots.root, projectID: a.project.id, canonical: roots.root, operation: "root" })
    const active = { ...(await pack()), version: server.version }
    const next = { ...(await pack({ ...server, version: "2" })), version: "2" }
    for (const item of [active, next]) {
      db.approve({
        target: a,
        id: server.id,
        version: item.version,
        digest: item.digest,
        capabilities: server.capabilities,
        source: "test",
        operation: "approve",
      })
      const install = await db.store.prepare(a, command(item, a, "install", db.store.list(a)[0] ?? null), item.bytes)
      install.commit()
      if (item === active) {
        const enable = await db.store.prepare(a, command(active, a, "enable", db.store.list(a)[0]))
        enable.commit()
      }
    }
    const change = await db.store.prepare(a, command(next, a, "switch", db.store.list(a)[0]))
    db.revokeApproval({ target: a, id: server.id, digest: next.digest, operation: "withdraw" })
    expect(db.store.enabled(a, server.id, active.digest)).toBe(true)
    expect(() => change.commit()).toThrow("notAuthorized")
    expect(db.store.list(a)[0]).toMatchObject({ enabled: true, selected: { digest: active.digest } })
  } finally {
    db.close()
  }
})

test("revoking a root stops approvals and enable intent in the whole root even after the directory is gone", async () => {
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    opened.confirmRoot({ root: roots.root, projectID: "project-alpha", canonical: roots.root, operation: "op-root" })
    const a = alpha()
    const item = await pack()
    opened.approve({
      target: a,
      id: server.id,
      version: server.version,
      digest: item.digest,
      capabilities: server.capabilities,
      source: "test",
      operation: "op-approve",
    })
    const install = await opened.store.prepare(a, command(item, a, "install", null), item.bytes)
    install.commit()
    const enable = await opened.store.prepare(a, command(item, a, "enable", opened.store.list(a)[0]), undefined)
    enable.commit()
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(true)
    rawDatabase(opened).exec("INSERT INTO package_selection VALUES('unrelated-bad-key','other','{}')")
    rmSync(roots.root, { recursive: true, force: true })
    opened.revokeRoot({ root: roots.root, operation: "op-revoke-root" })
    expect(opened.policy.valid(a)).toBe(false)
    expect(opened.policy.approvedDigests(a)).toEqual([])
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(false)
    expect(opened.store.list(a)[0]?.enabled).toBe(false)
  } finally {
    opened.close()
  }
})

test("replacing a root directory invalidates its identity and requires reconfirmation", async () => {
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    opened.confirmRoot({ root: roots.root, projectID: "project-alpha", canonical: roots.root, operation: "op-root" })
    const a = alpha()
    const item = await pack()
    opened.approve({
      target: a,
      id: server.id,
      version: server.version,
      digest: item.digest,
      capabilities: server.capabilities,
      source: "test",
      operation: "op-approve",
    })
    const install = await opened.store.prepare(a, command(item, a, "install", null), item.bytes)
    install.commit()
    const enable = await opened.store.prepare(a, command(item, a, "enable", opened.store.list(a)[0]), undefined)
    enable.commit()
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(true)

    renameSync(roots.root, path.join(work, "projects", "alpha-old"))
    mkdirSync(roots.root, { recursive: true })
    expect(opened.policy.valid(a)).toBe(false)
    expect(opened.policy.approvedDigests(a)).toEqual([])
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(false)

    opened.confirmRoot({
      root: roots.root,
      projectID: "project-alpha",
      canonical: roots.root,
      operation: "op-reconfirm",
    })
    expect(opened.policy.valid(a)).toBe(true)
    // Replacing the root revokes prior approvals and enable intent; they must be granted again.
    expect(opened.store.enabled(a, server.id, item.digest)).toBe(false)
    expect(opened.store.list(a)[0]?.enabled).toBe(false)
    expect(opened.policy.approvedDigests(a)).toEqual([])
  } finally {
    opened.close()
  }
})

test.each([
  "id TEXT, target TEXT, value TEXT NOT NULL, PRIMARY KEY(target,id)",
  "target TEXT, id TEXT, value TEXT NOT NULL",
])("refuses a look-alike package_pending schema: %s", (definition) => {
  const file = packageDatabasePath(data, "local")
  mkdirSync(path.dirname(file), { recursive: true })
  v0Database(file)
  const legacy = new DatabaseSync(file)
  legacy.exec(`DROP TABLE package_pending; CREATE TABLE package_pending(${definition})`)
  legacy.close()
  const before = readFileSync(file)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unknownSchema")
  expect(readFileSync(file)).toEqual(before)
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-"))).toEqual([])
})

test("closing an old owner cannot remove a replacement database's rollback journal", () => {
  const owner = PackageDatabase.open({ data, channel: "local", version: "test" })
  const directory = owner.directory
  renameSync(directory, directory + ".old")
  const replacement = PackageDatabase.open({ data, channel: "local", version: "test" })
  const db = rawDatabase(replacement)
  try {
    db.exec("BEGIN IMMEDIATE; INSERT INTO package_pending VALUES('t','pkg','{}')")
    const journal = replacement.file + "-journal"
    expect(existsSync(journal)).toBe(true)
    expect(owner.owns()).toBe(false)
    owner.close()
    expect(existsSync(journal)).toBe(true)
    db.exec("ROLLBACK")
    expect(replacement.rawTargets()).toEqual([])
  } finally {
    owner.close()
    replacement.close()
  }
})

test("loss of database ownership invalidates an already prepared commit and root updates", async () => {
  const owner = PackageDatabase.open({ data, channel: "local", version: "test" })
  const a = alpha()
  try {
    const root = { root: roots.root, projectID: a.project.id, canonical: roots.root, operation: "op-root" }
    owner.confirmRoot(root)
    const item = await pack()
    owner.approve({
      target: a,
      id: server.id,
      version: server.version,
      digest: item.digest,
      capabilities: server.capabilities,
      source: "test",
      operation: "approve",
    })
    const install = await owner.store.prepare(a, command(item, a, "install", null), item.bytes)
    const captured = owner.store.capture(a, server.id, item.digest)
    renameSync(owner.directory, owner.directory + ".old")
    expect(owner.owns()).toBe(false)
    expect(captured.signal.reason).toBe("hard")
    expect(() => install.commit()).toThrow()
    expect(() => owner.confirmRoot(root)).toThrow()
    expect(owner.policy.valid(a)).toBe(false)
  } finally {
    owner.close()
  }
})

test("owns detects a renamed or replaced database path", () => {
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  expect(opened.owns()).toBe(true)
  renameSync(opened.file, opened.file + ".moved")
  expect(opened.owns()).toBe(false)
  expect(opened.lockHeld()).toBe(false)
  writeFileSync(opened.file, "", { mode: 0o600 })
  expect(opened.owns()).toBe(false)
  opened.close()
})

test("a killed writer's uncommitted pages are rolled back and the recovered database can be reopened", () => {
  const input = { data, channel: "local", version: "test" }
  const first = PackageDatabase.open(input)
  const file = first.file
  rawDatabase(first).exec("INSERT INTO package_pending VALUES('committed','pkg','{}')")
  first.close()
  const childFile = path.join(work, "crash-writer.ts")
  writeFileSync(
    childFile,
    `import { DatabaseSync } from "node:sqlite"
const db = new DatabaseSync(${JSON.stringify(file)}, { timeout: 0 })
db.exec("PRAGMA locking_mode=EXCLUSIVE; PRAGMA cache_size=2; BEGIN IMMEDIATE; DELETE FROM package_pending")
const insert = db.prepare("INSERT INTO package_pending VALUES('uncommitted',?,zeroblob(8192))")
for (let n=0; n<32; n++) insert.run(n)
process.kill(process.pid, "SIGKILL")
`,
  )
  const child = Bun.spawnSync([process.execPath, childFile], { cwd: work })
  expect(child.signalCode).toBe("SIGKILL")
  expect(statSync(file + "-journal").size).toBeGreaterThan(512)
  for (let i = 0; i < 2; i++) {
    const opened = PackageDatabase.open(input)
    try {
      expect(opened.rawTargets()).toEqual(["committed"])
      expect(opened.lockHeld()).toBe(true)
    } finally {
      opened.close()
    }
  }
})

test("recovery lists stored targets but refuses malformed pending operations", () => {
  const opened = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    opened.confirmRoot({ root: roots.root, projectID: "project-alpha", canonical: roots.root, operation: "op-root" })
    const a = alpha()
    // The owner holds the exclusive lock, so seed through its own connection instead of a second one.
    rawDatabase(opened)
      .prepare("INSERT INTO package_pending VALUES(?,?,?)")
      .run(JSON.stringify([a.directory, a.project.id, a.project.directory, a.project.canonical]), "pkg", "not-json")
    rawDatabase(opened).prepare("INSERT INTO package_pending VALUES(?,?,?)").run("not-a-target", "other", "{}")
    expect(opened.rawTargets()).toEqual([
      JSON.stringify([a.directory, a.project.id, a.project.directory, a.project.canonical]),
      "not-a-target",
    ])
    expect(opened.targets()).toEqual([a])
    expect(() => opened.store.pending(a)).toThrow()
  } finally {
    opened.close()
  }
})

function registration(target: Location.PublicInfo) {
  return { target, operation: randomUUID(), confirmed: Date.now(), instance: "ordinary-a", assertCurrent: () => {} }
}

function confirmation(db: PackageDatabase, target: Location.PublicInfo) {
  return { ...registration(target), identities: db.targetIdentities(target) }
}

function lifecycle(
  db: PackageDatabase,
  item: { digest: string; version?: string },
  location: Location.PublicInfo,
  action: LocalPackage.Verb,
) {
  return {
    command: { ...command(item, location, "install", db.store.list(location)[0] ?? null), action },
    instance: "ordinary-a",
    assertCurrent: () => {},
  }
}

test("registration grants exactly one directory and tracks independent directory, root and canonical identities", () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = target(roots.child, roots.root, "project-alpha", roots.other)
    const neighbour = path.join(roots.root, "neighbour")
    mkdirSync(neighbour)
    const confirmed = confirmation(db, a)
    const row = db.confirmTarget(confirmed)
    expect(row.target).toEqual(a)
    expect(row.active).toBe(true)
    expect(row.identities.directory).not.toBe(row.identities.root)
    expect(row.identities.canonical).not.toBe(row.identities.root)
    expect(db.registeredTargets()).toEqual([row])
    expect(db.targets()).toEqual([a])
    expect(db.rawTargets()).toEqual([])
    expect(db.activeRoots()).toEqual([roots.child])
    expect(db.policy.valid(a)).toBe(true)
    expect(db.policy.valid(target(neighbour, roots.root, "project-alpha", roots.other))).toBe(false)
    expect(db.policy.valid(target(roots.root, roots.root, "project-alpha", roots.other))).toBe(false)
    expect(db.operation(confirmed.operation)).toMatchObject({
      instance: "ordinary-a",
      action: "confirm_target",
      result: "committed",
    })
    expectCode(() => db.confirmTarget(confirmed), "operationUsed")
  } finally {
    db.close()
  }
})

test.each(["directory", "root", "canonical"] as const)(
  "replacing %s fails closed and reconfirming clears approval and enabled intent",
  async (part) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      // Keep the directory independent so replacing the root changes only one identity.
      const directory = path.join(work, "location")
      mkdirSync(directory)
      const a = target(directory, roots.root, "project-alpha", roots.other)
      db.confirmTarget(confirmation(db, a))
      const item = await pack()
      const install = await db.prepare(
        { ...lifecycle(db, item, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
        item.bytes,
      )
      install.commit()
      const enable = await db.prepare(lifecycle(db, item, a, "enable"))
      enable.commit()
      const captured = db.store.capture(a, server.id, item.digest)
      expect(captured()).toBe(true)
      const changed = { directory, root: roots.root, canonical: roots.other }[part]
      renameSync(changed, changed + ".old")
      expect(db.activeRoots()).toEqual([])
      expect(captured.signal.reason).toBe("hard")
      expect(db.store.list(a)[0]?.enabled).toBe(true)
      renameSync(changed + ".old", changed)
      expect(db.policy.valid(a)).toBe(true)
      expect(captured()).toBe(false)
      const replacement = db.store.capture(a, server.id, item.digest)
      expect(replacement()).toBe(true)
      renameSync(changed, changed + ".old")
      mkdirSync(changed)
      expect(db.policy.valid(a)).toBe(false)
      expect(replacement.signal.reason).toBe("hard")
      expect(db.activeRoots()).toEqual([])
      expect(db.store.enabled(a, server.id, item.digest)).toBe(false)
      expect(db.registeredTargets()[0]?.active).toBe(false)
      db.confirmTarget(confirmation(db, a))
      expect(db.policy.valid(a)).toBe(true)
      expect(db.policy.approvedDigests(a)).toEqual([])
      expect(db.store.list(a)[0]?.enabled).toBe(false)
    } finally {
      db.close()
    }
  },
)

test("a changed project tuple revokes the old exact target while preserving its withdrawal identity", () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const old = alphaChild()
    db.confirmTarget(confirmation(db, old))
    const captured = db.store.capture(old, server.id, "a".repeat(64))
    const moved = target(roots.child, roots.root, "replacement-project", roots.root)
    db.confirmTarget(confirmation(db, moved))
    expect(captured.signal.reason).toBe("hard")
    expect(db.policy.valid(old)).toBe(false)
    expect(db.policy.valid(moved)).toBe(true)
    expect(
      db.registeredTargets({ includeRevoked: true }).find((row) => row.target.project.id === old.project.id)?.revokedAt,
    ).toBeNumber()
    db.revokeTarget(registration(old))
    expect(db.policy.valid(moved)).toBe(true)
    rmSync(roots.root, { recursive: true, force: true })
    db.revokeTarget(registration(moved))
    expect(db.registeredTargets()).toEqual([])
  } finally {
    db.close()
  }
})

test("expired, future and rejected registration has no durable target or audit", () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    expectCode(
      () => db.confirmTarget({ ...confirmation(db, alpha()), confirmed: Date.now() - 60_000 }),
      "expiredConfirmation",
    )
    expectCode(
      () => db.confirmTarget({ ...confirmation(db, alpha()), confirmed: Date.now() + 60_000 }),
      "expiredConfirmation",
    )
    expect(() =>
      db.confirmTarget({
        ...confirmation(db, alpha()),
        assertCurrent: () => {
          throw new Error("leaseLost")
        },
      }),
    ).toThrow("leaseLost")
    expect(db.registeredTargets({ includeRevoked: true })).toEqual([])
    expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_audit").get()).toEqual({ count: 0 })
    expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
  } finally {
    db.close()
  }
})

test("a prospective install approves, stores disabled and audits atomically without evaluating server code", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  const a = alphaChild()
  try {
    db.confirmTarget(confirmation(db, a))
    const item = await pack(server, {
      "server/index.js": 'throw new Error("INSTALL MUST NOT EVALUATE"); export default {}',
    })
    const input = {
      ...lifecycle(db, item, a, "install"),
      approval: { capabilities: server.capabilities, source: "file" },
    }
    const plan = await db.prepare(input, item.bytes)
    expect(db.policy.approvedDigests(a)).toEqual([])
    expect(db.store.list(a)).toEqual([])
    expect(db.operation(input.command.operation)).toBeUndefined()
    expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_blob").get()).toEqual({ count: 0 })
    plan.commit()
    expect(db.store.list(a)).toEqual([{ selected: plan.release, enabled: false }])
    expect(db.policy.approvedDigests(a)).toEqual([item.digest])
    expect(db.operation(input.command.operation)).toMatchObject({
      action: "install",
      id: server.id,
      digest: item.digest,
      result: "committed",
    })
    expectCode(() => plan.commit(), "operationUsed")
    const operation = input.command.operation
    db.close()
    const reopened = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      expect(reopened.operation(operation)).toMatchObject({ action: "install", result: "committed" })
      expect(reopened.store.list(a)[0]?.enabled).toBe(false)
    } finally {
      reopened.close()
    }
  } finally {
    db.close()
  }
})

test.each(["package_blob", "package_selection", "package_audit"])(
  "failure writing %s rolls approval, archive, selection and audit back together",
  async (table) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      const a = alphaChild()
      db.confirmTarget(confirmation(db, a))
      const item = await pack()
      const input = {
        ...lifecycle(db, item, a, "install"),
        approval: { capabilities: server.capabilities, source: "file" },
      }
      const plan = await db.prepare(input, item.bytes)
      rawDatabase(db).exec(
        "CREATE TEMP TRIGGER reject_write BEFORE INSERT ON " + table + " BEGIN SELECT RAISE(ABORT,'injected'); END",
      )
      expect(() => plan.commit()).toThrow("injected")
      expect(db.policy.approvedDigests(a)).toEqual([])
      expect(db.store.list(a)).toEqual([])
      expect(db.operation(input.command.operation)).toBeUndefined()
      expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_approval").get()).toEqual({ count: 0 })
      expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_blob").get()).toEqual({ count: 0 })
      rawDatabase(db).exec("DROP TRIGGER reject_write")
      const retry = await db.prepare(
        { ...lifecycle(db, item, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
        item.bytes,
      )
      retry.commit()
      expect(db.store.list(a)[0]?.enabled).toBe(false)
    } finally {
      db.close()
    }
  },
)

test("prospective approval cannot commit directly through Store or approve mismatched capabilities", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const item = await pack()
    const cmd = command(item, a, "install", null)
    const subject = { id: server.id, version: server.version, digest: item.digest, capabilities: server.capabilities }
    const plan = await db.store.prepare(a, cmd, item.bytes, subject)
    expect(() => plan.commit()).toThrow("notAuthorized")
    await expect(
      db.prepare(
        { ...lifecycle(db, item, a, "install"), approval: { capabilities: ["server.storage"], source: "file" } },
        item.bytes,
      ),
    ).rejects.toThrow("invalidManifest")
    expect(db.policy.approvedDigests(a)).toEqual([])
    expect(db.store.list(a)).toEqual([])
  } finally {
    db.close()
  }
})

test("a lease loss, target replacement or concurrent selection invalidates prepared writes without residual approval", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const first = await pack()
    const second = { ...(await pack({ ...server, version: "2" })), version: "2" }
    let live = true
    const lost = await db.prepare(
      {
        ...lifecycle(db, first, a, "install"),
        assertCurrent: () => {
          if (!live) throw new Error("leaseLost")
        },
        approval: { capabilities: server.capabilities, source: "file" },
      },
      first.bytes,
    )
    live = false
    expect(() => lost.commit()).toThrow("leaseLost")
    expect(db.policy.approvedDigests(a)).toEqual([])
    const one = await db.prepare(
      { ...lifecycle(db, first, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
      first.bytes,
    )
    const two = await db.prepare(
      { ...lifecycle(db, second, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
      second.bytes,
    )
    one.commit()
    expect(() => two.commit()).toThrow("staleSelection")
    expect(db.policy.approvedDigests(a)).toEqual([first.digest])
    const stale = await db.prepare(
      { ...lifecycle(db, second, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
      second.bytes,
    )
    renameSync(roots.child, roots.child + ".old")
    mkdirSync(roots.child)
    expectCode(() => stale.commit(), "invalidTarget")
    expect(
      rawDatabase(db).prepare("SELECT count(*) AS count FROM package_approval WHERE digest=?").get(second.digest),
    ).toEqual({ count: 0 })
  } finally {
    db.close()
  }
})

test("withdrawal and removal use the stored target after directory loss, revoke approval and keep other targets independent", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    const b = beta()
    db.confirmTarget(confirmation(db, a))
    db.confirmTarget(confirmation(db, b))
    const item = await pack()
    for (const location of [a, b]) {
      const install = await db.prepare(
        {
          ...lifecycle(db, item, location, "install"),
          approval: { capabilities: server.capabilities, source: "file" },
        },
        item.bytes,
      )
      install.commit()
      const enable = await db.prepare(lifecycle(db, item, location, "enable"))
      enable.commit()
    }
    const removed = db.store.capture(a, server.id, item.digest)
    const retained = db.store.capture(b, server.id, item.digest)
    rmSync(roots.child, { recursive: true })
    expect(db.activeRoots()).toEqual([b.directory])
    expect(removed.signal.reason).toBe("hard")
    expect(retained()).toBe(true)
    rawDatabase(db)
      .prepare("UPDATE package_blob SET bytes=? WHERE digest=?")
      .run(Buffer.from("broken archive"), item.digest)
    const disable = await db.prepare(lifecycle(db, item, a, "disable"))
    disable.commit()
    expect(db.store.list(a)[0]?.enabled).toBe(false)
    const remove = await db.prepare(lifecycle(db, item, a, "remove"))
    remove.commit()
    expect(db.store.list(a)).toEqual([])
    expect(db.store.list(b)[0]?.enabled).toBe(true)
    expect(db.policy.approvedDigests(b)).toEqual([item.digest])
    expect(
      rawDatabase(db)
        .prepare("SELECT revoked_at FROM package_approval WHERE target=?")
        .get(JSON.stringify([a.directory, a.project.id, a.project.directory, a.project.canonical]))?.revoked_at,
    ).toBeNumber()
    // Re-confirmation and restoring archive bytes cannot revive the removed approval.
    mkdirSync(roots.child)
    db.confirmTarget(confirmation(db, a))
    await expect(db.prepare(lifecycle(db, item, a, "install"), item.bytes)).rejects.toThrow("invalidManifest")
    expect(db.store.list(a)).toEqual([])
    expect(retained.signal.aborted).toBe(false)
    db.close()
    expect(retained.signal.reason).toBe("hard")
  } finally {
    db.close()
  }
})

test("root withdrawal fences every affected target before the first write, even on rollback", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const locations = [alpha(), alphaChild(), beta()]
    const item = await pack()
    for (const location of locations) {
      db.confirmTarget(confirmation(db, location))
      const install = await db.prepare(
        {
          ...lifecycle(db, item, location, "install"),
          approval: { capabilities: server.capabilities, source: "file" },
        },
        item.bytes,
      )
      install.commit()
      const enable = await db.prepare(lifecycle(db, item, location, "enable"))
      enable.commit()
    }
    const captures = locations.map((location) => db.store.capture(location, server.id, item.digest))
    expect(captures.every((current) => current())).toBe(true)
    rawDatabase(db).exec(
      "CREATE TEMP TRIGGER reject_target BEFORE UPDATE ON package_target BEGIN SELECT RAISE(ABORT,'injected'); END",
    )
    const withdrawal = { root: roots.root, ...registration(alpha()) }
    expectCode(() => db.revokeRoot(withdrawal), "io")
    expect(captures.map((current) => current.signal.reason)).toEqual(["revoke", "revoke", undefined])
    expect(captures.map((current) => current())).toEqual([false, false, true])
    expect(locations.every((location) => db.store.enabled(location, server.id, item.digest))).toBe(true)
    expect(db.operation(withdrawal.operation)).toBeUndefined()
  } finally {
    db.close()
  }
})

test("audit failure rolls target and approval withdrawal back to their previous durable state", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const item = await pack()
    const install = await db.prepare(
      { ...lifecycle(db, item, a, "install"), approval: { capabilities: server.capabilities, source: "file" } },
      item.bytes,
    )
    install.commit()
    const enable = await db.prepare(lifecycle(db, item, a, "enable"))
    enable.commit()
    const captured = db.store.capture(a, server.id, item.digest)
    expect(captured()).toBe(true)
    rawDatabase(db).exec(
      "CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON package_audit BEGIN SELECT RAISE(ABORT,'auditFailed'); END",
    )
    expect(() => db.revokeTarget(registration(a))).toThrow("auditFailed")
    expect(captured.signal.reason).toBe("revoke")
    expect(captured()).toBe(false)
    const revoke = { ...registration(a), id: server.id, digest: item.digest }
    expectCode(() => db.revokeApproval(revoke), "io")
    expect(db.policy.valid(a)).toBe(true)
    expect(db.policy.approvedDigests(a)).toEqual([item.digest])
    expect(db.store.list(a)[0]?.enabled).toBe(true)
    expect(db.operation(revoke.operation)).toBeUndefined()
  } finally {
    db.close()
  }
})

test("strict v1 migration preserves old records but requires new exact target confirmation and fresh approval", async () => {
  const a = alphaChild()
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  const item = await pack()
  db.confirmRoot({ root: roots.root, canonical: roots.root, projectID: a.project.id, operation: "old-root" })
  db.approve({
    target: a,
    id: server.id,
    version: server.version,
    digest: item.digest,
    capabilities: server.capabilities,
    source: "test",
    operation: "old-approval",
  })
  const install = await db.store.prepare(a, command(item, a, "install", null), item.bytes)
  install.commit()
  const enable = await db.store.prepare(a, command(item, a, "enable", db.store.list(a)[0]))
  enable.commit()
  const file = db.file
  db.close()
  const old = new DatabaseSync(file)
  old.exec("DROP TABLE package_target; PRAGMA user_version=1")
  old.close()
  Bun.gc(true)
  const migrated = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    expect(rawDatabase(migrated).prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 })
    expect(migrated.store.list(a)[0]?.enabled).toBe(true)
    expect(migrated.policy.valid(a)).toBe(false)
    expect(migrated.activeRoots()).toEqual([])
    expect(migrated.registeredTargets()).toEqual([])
    expect(migrated.store.enabled(a, server.id, item.digest)).toBe(false)
    expect(
      rawDatabase(migrated).prepare("SELECT count(*) AS count FROM package_approval WHERE revoked_at IS NULL").get(),
    ).toEqual({ count: 1 })
    const backup = readdirSync(path.dirname(file)).find((name) => name.startsWith("packages.sqlite.bak-"))
    expect(backup).toBeDefined()
    const saved = new DatabaseSync(path.join(path.dirname(file), backup ?? ""), { readOnly: true })
    try {
      expect(saved.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 })
      expect(saved.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 1 })
    } finally {
      saved.close()
    }
    migrated.confirmTarget(confirmation(migrated, a))
    expect(migrated.policy.valid(a)).toBe(true)
    expect(migrated.policy.approvedDigests(a)).toEqual([])
    expect(migrated.store.list(a)[0]?.enabled).toBe(false)
  } finally {
    migrated.close()
  }
})

function legacyV1File() {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  db.confirmRoot({ root: roots.root, canonical: roots.root, projectID: alpha().project.id, operation: "legacy-root" })
  const file = db.file
  db.close()
  const raw = new DatabaseSync(file)
  raw.exec("DROP TABLE package_target; PRAGMA user_version=1")
  raw.close()
  Bun.gc(true)
  return file
}

test.each(["backup", "migration"])("a failed v1 %s preserves the original known schema", (stage) => {
  const file = legacyV1File()
  const prototype: { exec: DatabaseSync["exec"]; prepare: DatabaseSync["prepare"] } = DatabaseSync.prototype
  const exec = prototype.exec
  const prepare = prototype.prepare
  prototype.prepare = function (this: DatabaseSync, sql: string, ...rest: never[]) {
    if (stage === "backup" && sql.includes("VACUUM INTO")) throw new Error("injected backup failure")
    return prepare.call(this, sql, ...rest)
  }
  prototype.exec = function (this: DatabaseSync, sql: string) {
    if (stage === "migration" && sql.includes("CREATE TABLE package_target"))
      throw new Error("injected migration failure")
    return exec.call(this, sql)
  }
  try {
    expectCode(
      () => PackageDatabase.open({ data, channel: "local", version: "test" }),
      stage === "backup" ? "backupFailed" : "migrationFailed",
    )
  } finally {
    prototype.prepare = prepare
    prototype.exec = exec
  }
  const raw = new DatabaseSync(file, { readOnly: true })
  try {
    expect(raw.prepare("PRAGMA user_version").get()).toEqual({ user_version: 1 })
    expect(raw.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }])
    expect(raw.prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 1 })
    expect(raw.prepare("SELECT 1 FROM sqlite_schema WHERE name='package_target'").get()).toBeUndefined()
  } finally {
    raw.close()
  }
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-")).length).toBe(
    stage === "backup" ? 0 : 1,
  )
})

test("look-alike v1 and v2 schemas are rejected before any backup or migration", () => {
  const file = legacyV1File()
  const raw = new DatabaseSync(file)
  raw.exec("CREATE INDEX unexpected_index ON package_root(project_id)")
  raw.close()
  Bun.gc(true)
  const before = readFileSync(file)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unknownSchema")
  expect(readFileSync(file)).toEqual(before)
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith("packages.sqlite.bak-"))).toEqual([])
  const malformed = new DatabaseSync(file)
  malformed.exec("DROP INDEX unexpected_index; PRAGMA user_version=2")
  malformed.close()
  Bun.gc(true)
  expectCode(() => PackageDatabase.open({ data, channel: "local", version: "test" }), "unknownSchema")
})

test("migrated old selections and roots can be withdrawn without reconfirming a missing directory", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  const a = alphaChild()
  const item = await pack()
  db.confirmRoot({ root: roots.root, canonical: roots.root, projectID: a.project.id, operation: "legacy-root" })
  db.approve({
    target: a,
    id: server.id,
    version: server.version,
    digest: item.digest,
    capabilities: server.capabilities,
    source: "test",
    operation: "legacy-approval",
  })
  const install = await db.store.prepare(a, command(item, a, "install", null), item.bytes)
  install.commit()
  const file = db.file
  db.close()
  const old = new DatabaseSync(file)
  old.exec("DROP TABLE package_target; PRAGMA user_version=1")
  old.close()
  Bun.gc(true)
  rmSync(roots.root, { recursive: true })
  const migrated = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    expect(migrated.policy.valid(a)).toBe(false)
    expect(migrated.registeredTargets()).toEqual([])
    expect(migrated.targets()).toContainEqual(a)
    const remove = await migrated.prepare(lifecycle(migrated, item, a, "remove"))
    remove.commit()
    expect(migrated.store.list(a)).toEqual([])
    expect(
      rawDatabase(migrated).prepare("SELECT count(*) AS count FROM package_approval WHERE revoked_at IS NULL").get(),
    ).toEqual({ count: 0 })
    migrated.revokeRoot({
      root: roots.root,
      operation: randomUUID(),
      confirmed: Date.now(),
      instance: "ordinary-a",
      assertCurrent: () => {},
    })
    expect(rawDatabase(migrated).prepare("SELECT revoked_at FROM package_root").get()?.revoked_at).toBeNumber()
  } finally {
    migrated.close()
  }
})

test("target directory and canonical need not be nested under the independently confirmed project root", () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const physical = path.join(work, "physical-target")
    mkdirSync(physical)
    const a = target(physical, roots.root, "project-alpha", roots.other)
    db.confirmTarget(confirmation(db, a))
    expect(db.policy.valid(a)).toBe(true)
    expect(db.activeRoots()).toEqual([physical])
    expect(db.policy.valid(target(roots.child, roots.root, "project-alpha", roots.other))).toBe(false)
    db.revokeRoot({ root: roots.other, ...registration(a) })
    expect(db.policy.valid(a)).toBe(false)
    expect(db.registeredTargets()).toEqual([])
  } finally {
    db.close()
  }
})

test("physical replacement while native target confirmation is open cannot register the replacement", () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    const frozen = confirmation(db, a)
    renameSync(roots.child, roots.child + ".old")
    mkdirSync(roots.child)
    expectCode(() => db.confirmTarget(frozen), "invalidTarget")
    expect(db.registeredTargets({ includeRevoked: true })).toEqual([])
    expect(db.operation(frozen.operation)).toBeUndefined()
    db.confirmTarget(confirmation(db, a))
    expect(db.policy.valid(a)).toBe(true)
  } finally {
    db.close()
  }
})

async function installAuthorized(
  db: PackageDatabase,
  item: { bytes: Uint8Array; digest: string; version?: string },
  location: Location.PublicInfo,
  pending = false,
) {
  const input = {
    ...lifecycle(db, item, location, "install"),
    approval: { capabilities: server.capabilities, source: "file" },
  }
  const plan = await db.prepare(input, item.bytes)
  plan.commit(pending)
  return input.command
}

test.each(["disable", "remove"] as const)(
  "Desktop %s stays pending until its exact acknowledgement; Server commit has no pending",
  async (action) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      const a = alphaChild()
      const b = beta()
      const item = await pack()
      for (const location of [a, b]) {
        db.confirmTarget(confirmation(db, location))
        await installAuthorized(db, item, location)
        const enable = await db.prepare(lifecycle(db, item, location, "enable"))
        enable.commit()
      }
      const local = lifecycle(db, item, a, action)
      const localPlan = await db.prepare(local)
      const first = db.store.capture(a, server.id, item.digest)
      const second = db.store.capture(b, server.id, item.digest)
      localPlan.commit(true)
      expect(first.signal.reason).toBe(action)
      expect(second()).toBe(true)
      expect(db.store.pending(a)).toEqual([local.command])
      expect(db.store.enabled(a, server.id, item.digest)).toBe(false)
      expect(db.operation(local.command.operation)).toMatchObject({ action, result: "committed" })
      const remote = await db.prepare(lifecycle(db, item, b, action))
      remote.commit(false)
      expect(second.signal.reason).toBe(action)
      expect(db.store.pending(b)).toEqual([])
      expect(() => db.store.finish(a, { ...local.command, error: "different_ack" })).toThrow("staleSelection")
      expect(db.store.pending(a)).toEqual([local.command])
      db.store.finish(a, local.command)
      db.store.finish(a, local.command)
      expect(db.store.pending(a)).toEqual([])
      if (action === "remove")
        expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_blob").get()).toEqual({ count: 0 })
    } finally {
      db.close()
    }
  },
)

test("canceling a first install is atomic with approval withdrawal even after directory and archive loss", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const item = await pack()
    const previous = await installAuthorized(db, item, a, true)
    const input = {
      instance: "ordinary-a",
      assertCurrent: () => {},
      previous,
      command: command(item, a, "remove", null),
    }
    rawDatabase(db)
      .prepare("UPDATE package_blob SET bytes=? WHERE digest=?")
      .run(Buffer.from("broken archive"), item.digest)
    rmSync(roots.root, { recursive: true })
    rawDatabase(db).exec(
      "CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON package_audit BEGIN SELECT RAISE(ABORT,'auditFailed'); END",
    )
    expect(() => db.cancelPending(input)).toThrow("auditFailed")
    expect(db.store.pending(a)).toEqual([previous])
    expect(db.store.list(a)[0]?.selected.digest).toBe(item.digest)
    expect(rawDatabase(db).prepare("SELECT revoked_at FROM package_approval").get()).toEqual({ revoked_at: null })
    expect(db.operation(input.command.operation)).toBeUndefined()
    expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_blob").get()).toEqual({ count: 1 })
    rawDatabase(db).exec("DROP TRIGGER reject_audit")
    expect(db.cancelPending(input)).toBeUndefined()
    expect(db.store.list(a)).toEqual([])
    expect(db.store.pending(a)).toEqual([])
    expect(rawDatabase(db).prepare("SELECT count(*) AS count FROM package_blob").get()).toEqual({ count: 0 })
    expect(rawDatabase(db).prepare("SELECT revoked_at,revocation_operation FROM package_approval").get()).toMatchObject(
      { revoked_at: expect.any(Number), revocation_operation: input.command.operation },
    )
    expect(db.operation(input.command.operation)).toMatchObject({
      action: "cancel_pending",
      reason: previous.operation,
      result: "committed",
    })
    expectCode(() => db.cancelPending(input), "operationUsed")
  } finally {
    db.close()
  }
})

test("canceling a repeated install preserves its earlier approval and never revives enabled intent", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const item = await pack()
    const original = await installAuthorized(db, item, a)
    const enable = await db.prepare(lifecycle(db, item, a, "enable"))
    enable.commit()
    const previous = await installAuthorized(db, item, a, true)
    expect(rawDatabase(db).prepare("SELECT operation FROM package_approval").get()).toEqual({
      operation: original.operation,
    })
    expect(db.operation(previous.operation)?.reason).toBeNull()
    db.cancelPending({
      instance: "ordinary-a",
      assertCurrent: () => {},
      previous,
      command: command(item, a, "remove", previous.before),
    })
    expect(db.store.list(a)[0]?.enabled).toBe(false)
    expect(db.policy.approvedDigests(a)).toEqual([item.digest])
    expect(rawDatabase(db).prepare("SELECT operation,revoked_at FROM package_approval").get()).toEqual({
      operation: original.operation,
      revoked_at: null,
    })
  } finally {
    db.close()
  }
})

test.each(["approval", "target"] as const)(
  "canceling an enable never reverses a later %s withdrawal",
  async (withdrawal) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      const a = alphaChild()
      db.confirmTarget(confirmation(db, a))
      const item = await pack()
      await installAuthorized(db, item, a)
      const input = lifecycle(db, item, a, "enable")
      const plan = await db.prepare(input)
      plan.commit(true)
      if (withdrawal === "approval") db.revokeApproval({ ...registration(a), id: server.id, digest: item.digest })
      if (withdrawal === "target") db.revokeTarget(registration(a))
      db.cancelPending({
        instance: "ordinary-a",
        assertCurrent: () => {},
        previous: input.command,
        command: command(item, a, "disable", input.command.before),
      })
      expect(db.store.pending(a)).toEqual([])
      expect(db.store.list(a)[0]?.enabled).toBe(false)
      expect(db.policy.approvedDigests(a)).toEqual([])
      expect(rawDatabase(db).prepare("SELECT revoked_at FROM package_approval").get()?.revoked_at).toBeNumber()
      if (withdrawal === "target") expect(db.policy.valid(a)).toBe(false)
    } finally {
      db.close()
    }
  },
)

test("cancelPending rejects changed pending identities, stale confirmation and cross-target subjects without writes", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    const b = beta()
    db.confirmTarget(confirmation(db, a))
    db.confirmTarget(confirmation(db, b))
    const item = await pack()
    const previous = await installAuthorized(db, item, a, true)
    const fresh = command(item, a, "remove", null)
    const input = { instance: "ordinary-a", assertCurrent: () => {}, command: fresh, previous }
    for (const change of [
      { operation: randomUUID() },
      { location: b },
      { id: "other.package" },
      { phase: "backend" as const },
      { error: "server_refused" },
      { before: db.store.list(a)[0] },
    ])
      expect(() => db.cancelPending({ ...input, previous: { ...previous, ...change } })).toThrow("staleSelection")
    expect(() => db.cancelPending({ ...input, command: { ...fresh, operation: previous.operation } })).toThrow()
    expect(() => db.cancelPending({ ...input, command: { ...fresh, location: b } })).toThrow("staleSelection")
    expectCode(
      () => db.cancelPending({ ...input, command: { ...fresh, confirmed: Date.now() - 60_000 } }),
      "expiredConfirmation",
    )
    expectCode(
      () => db.cancelPending({ ...input, command: { ...fresh, confirmed: Date.now() + 60_000 } }),
      "expiredConfirmation",
    )
    expect(() =>
      db.cancelPending({
        ...input,
        assertCurrent: () => {
          throw new Error("leaseLost")
        },
      }),
    ).toThrow("leaseLost")
    expect(db.store.pending(a)).toEqual([previous])
    expect(db.store.list(b)).toEqual([])
    expect(db.operation(fresh.operation)).toBeUndefined()
    expect(db.policy.approvedDigests(a)).toEqual([item.digest])
  } finally {
    db.close()
  }
})

test.each(["switch", "restore"] as const)(
  "replacing a pending %s with disable is atomic, exact and works after directory loss",
  async (action) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      const a = alphaChild()
      db.confirmTarget(confirmation(db, a))
      const first = await pack()
      const second = { ...(await pack({ ...server, version: "2" })), version: "2" }
      await installAuthorized(db, first, a)
      const enable = await db.prepare(lifecycle(db, first, a, "enable"))
      enable.commit()
      await installAuthorized(db, second, a)
      if (action === "restore") {
        const change = await db.prepare(lifecycle(db, second, a, "switch"))
        change.commit()
      }
      const input = lifecycle(db, action === "switch" ? second : first, a, action)
      const pendingPlan = await db.prepare(input)
      pendingPlan.commit(true)
      const previous: LocalPackage.Command = { ...input.command, phase: "backend", error: "server_refused" }
      db.store.updatePending(a, previous)
      const original = db.store.list(a)
      const prior = previous.before
      if (!prior) throw new Error("missingBefore")
      rmSync(roots.root, { recursive: true })
      rawDatabase(db).prepare("UPDATE package_blob SET bytes=?").run(Buffer.from("broken archive"))
      const replacement = command(prior.selected, a, "disable", prior)
      const plan = await db.prepare({ instance: "ordinary-a", assertCurrent: () => {}, command: replacement, previous })
      expect(db.store.list(a)).toEqual(original)
      expect(db.store.pending(a)).toEqual([previous])
      expect(plan.after).toEqual({ ...prior, enabled: false })
      const selected = db.store.capture(a, server.id, previous.digest)
      expect(() => plan.commit(true, { ...previous, error: "changed" })).toThrow("staleSelection")
      expect(selected.signal.aborted).toBe(false)
      rawDatabase(db).exec(
        "CREATE TEMP TRIGGER reject_pending BEFORE DELETE ON package_pending BEGIN SELECT RAISE(ABORT,'pendingFailed'); END",
      )
      expect(() => plan.commit(true, previous)).toThrow("pendingFailed")
      expect(selected.signal.reason).toBe("disable")
      expect(db.store.pending(a)).toEqual([previous])
      rawDatabase(db).exec("DROP TRIGGER reject_pending")
      rawDatabase(db).exec(
        "CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON package_audit BEGIN SELECT RAISE(ABORT,'auditFailed'); END",
      )
      expect(() => plan.commit(true, previous)).toThrow("auditFailed")
      expect(db.store.list(a)).toEqual(original)
      expect(db.store.pending(a)).toEqual([previous])
      expect(db.operation(replacement.operation)).toBeUndefined()
      rawDatabase(db).exec("DROP TRIGGER reject_audit")
      plan.commit(true, previous)
      expect(db.store.list(a)).toEqual([{ ...prior, enabled: false }])
      expect(db.store.pending(a)).toEqual([replacement])
      expect(db.operation(replacement.operation)).toMatchObject({ action: "disable", result: "committed" })
    } finally {
      db.close()
    }
  },
)

test.each([false, true])(
  "restoring the prior pending switch selection preserves current enable withdrawal=%s",
  async (withdrawn) => {
    const db = PackageDatabase.open({ data, channel: "local", version: "test" })
    try {
      const a = alphaChild()
      db.confirmTarget(confirmation(db, a))
      const first = await pack()
      const second = { ...(await pack({ ...server, version: "2" })), version: "2" }
      await installAuthorized(db, first, a)
      const enable = await db.prepare(lifecycle(db, first, a, "enable"))
      enable.commit()
      await installAuthorized(db, second, a)
      const input = lifecycle(db, second, a, "switch")
      const change = await db.prepare(input)
      change.commit(true)
      if (withdrawn) db.revokeApproval({ ...registration(a), id: server.id, digest: second.digest })
      const prior = input.command.before
      if (!prior) throw new Error("missingBefore")
      const restore = command(first, a, "restore", prior)
      const original = db.store.list(a)
      const plan = await db.prepare({
        instance: "ordinary-a",
        assertCurrent: () => {},
        command: restore,
        previous: input.command,
      })
      expect(db.store.list(a)).toEqual(original)
      expect(plan.after).toEqual({ ...prior, enabled: !withdrawn })
      plan.commit(true, input.command)
      expect(db.store.list(a)).toEqual([{ ...prior, enabled: !withdrawn }])
      expect(db.store.pending(a)).toEqual([restore])
      if (withdrawn) {
        expect(db.policy.approvedDigests(a)).toEqual([first.digest])
        expect(db.store.list(a)[0]?.enabled).toBe(false)
      }
    } finally {
      db.close()
    }
  },
)

test("a withdrawal after preparing a pending replacement cannot be overwritten by its stale commit", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    db.confirmTarget(confirmation(db, a))
    const first = await pack()
    const second = { ...(await pack({ ...server, version: "2" })), version: "2" }
    await installAuthorized(db, first, a)
    const enable = await db.prepare(lifecycle(db, first, a, "enable"))
    enable.commit()
    await installAuthorized(db, second, a)
    const input = lifecycle(db, second, a, "switch")
    const change = await db.prepare(input)
    change.commit(true)
    const prior = input.command.before
    if (!prior) throw new Error("missingBefore")
    const restore = command(first, a, "restore", prior)
    const plan = await db.prepare({
      instance: "ordinary-a",
      assertCurrent: () => {},
      command: restore,
      previous: input.command,
    })
    db.revokeApproval({ ...registration(a), id: server.id, digest: second.digest })
    expect(() => plan.commit(true, input.command)).toThrow("staleSelection")
    expect(db.store.pending(a)).toEqual([input.command])
    expect(db.store.list(a)[0]?.enabled).toBe(false)
    expect(db.operation(restore.operation)).toBeUndefined()
    expect(db.policy.approvedDigests(a)).toEqual([first.digest])
  } finally {
    db.close()
  }
})

test("approval withdrawal cannot borrow another exact target subject and is audited after directory loss", async () => {
  const db = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const a = alphaChild()
    const b = beta()
    db.confirmTarget(confirmation(db, a))
    db.confirmTarget(confirmation(db, b))
    const item = await pack()
    await installAuthorized(db, item, a)
    const wrong = { ...registration(b), id: server.id, digest: item.digest }
    expectCode(() => db.revokeApproval(wrong), "invalidApproval")
    expect(db.operation(wrong.operation)).toBeUndefined()
    expect(db.policy.approvedDigests(a)).toEqual([item.digest])
    const enable = await db.prepare(lifecycle(db, item, a, "enable"))
    enable.commit()
    rmSync(roots.root, { recursive: true })
    const revoke = { ...registration(a), id: server.id, digest: item.digest }
    db.revokeApproval(revoke)
    expect(db.store.list(a)[0]?.enabled).toBe(false)
    expect(rawDatabase(db).prepare("SELECT revoked_at FROM package_approval").get()?.revoked_at).toBeNumber()
    expect(db.operation(revoke.operation)).toMatchObject({
      action: "revoke_approval",
      id: server.id,
      digest: item.digest,
      result: "committed",
    })
  } finally {
    db.close()
  }
})

test("retained package data keeps its exact origin after uninstall without granting access to that version", async () => {
  const options = { data, channel: "local", version: "test" }
  const db = PackageDatabase.open(options)
  const a = alphaChild()
  const b = alpha()
  const manifest = {
    ...server,
    capabilities: ["server.storage"],
    server: { ...server.server, protocol: "omnixa.plugin-host/1", imports: [] },
  } satisfies GuiExtension.LocalPackage
  const item = await pack(manifest)
  const release = { id: manifest.id, digest: item.digest, version: manifest.version }
  const purge = { ...registration(a), ...release }
  try {
    db.confirmTarget(confirmation(db, a))
    db.confirmTarget(confirmation(db, b))
    const approval = lifecycle(db, item, a, "install")
    const install = await db.prepare(
      { ...approval, approval: { capabilities: manifest.capabilities, source: "file" } },
      item.bytes,
    )
    install.commit()
    expect(await db.store.storageServer(a, install.release)).toBe(manifest.server.id)
    expect(db.storageAuthorization(a, install.release)).toBe(approval.command.operation)
    expect(db.storageVersion(b, release.id, release.digest)).toBeUndefined()
    expectCode(() => db.beginStorage({ ...purge, target: b }), "invalidApproval")
    const remove = await db.prepare(lifecycle(db, item, a, "remove"))
    remove.commit()
    expect(db.storageAuthorization(a, install.release)).toBeUndefined()
    expect(await db.store.storageServer(a, install.release)).toBeUndefined()
    expect(() => db.store.export(a, item.digest)).toThrow("notFound")
  } finally {
    db.close()
  }
  const reopened = PackageDatabase.open(options)
  try {
    expect(reopened.storageVersion(a, release.id, release.digest)).toBe(release.version)
    const audit = reopened.beginStorage(purge)
    audit.commit()
    expect(reopened.operation(purge.operation)).toMatchObject({
      ...release,
      action: "storage_purge",
      result: "committed",
    })
    expectCode(() => reopened.beginStorage(purge), "operationUsed")
    expectCode(audit.commit, "operationUsed")
  } finally {
    reopened.close()
  }
})

test("management write admission is durable, scoped to the approved backend and never stores the proof", async () => {
  const options = { data, channel: "local", version: "test" }
  const db = PackageDatabase.open(options)
  const target = alphaChild()
  const rpcID = "acme.pool.rpc"
  const item = await pack({ ...server, management: { rpc: rpcID } })
  const write = { target, instance: "ordinary-a", rpcID, nonce: randomUUID(), id: server.id, digest: item.digest }
  try {
    db.confirmTarget(confirmation(db, target))
    const install = await db.prepare(
      { ...lifecycle(db, item, target, "install"), approval: { capabilities: server.capabilities, source: "file" } },
      item.bytes,
    )
    install.commit()
    expectCode(() => db.beginManagementWrite(write), "invalidApproval")
    const enable = await db.prepare(lifecycle(db, item, target, "enable"))
    enable.commit()
    expectCode(() => db.beginManagementWrite({ ...write, target: alpha() }), "invalidApproval")
    expectCode(() => db.beginManagementWrite({ ...write, rpcID: "different" }), "invalidApproval")
    const first = db.beginManagementWrite(write)
    expect(db.operation(first.operation)).toMatchObject({
      action: "management_write",
      instance: write.instance,
      result: "admitted",
      id: write.id,
      digest: item.digest,
      version: server.version,
    })
    expectCode(() => db.beginManagementWrite(write), "operationUsed")
    first.finish("succeeded")
    expectCode(() => first.finish("failed"), "operationUsed")
    const failed = db.beginManagementWrite({ ...write, nonce: randomUUID() })
    failed.finish("failed")
    expect(db.operation(failed.operation)).toMatchObject({ result: "failed", reason: "execution_failed" })
    const delayed = db.beginManagementWrite({ ...write, nonce: randomUUID() })
    db.revokeTarget(registration(target))
    delayed.finish("withdrawn")
    expect(db.operation(delayed.operation)).toMatchObject({ result: "withdrawn", reason: "authority_lost" })
    expectCode(() => db.beginManagementWrite({ ...write, nonce: randomUUID() }), "invalidApproval")
  } finally {
    db.close()
  }
  const reopened = PackageDatabase.open(options)
  try {
    const rows = rawDatabase(reopened)
      .prepare("SELECT * FROM package_audit WHERE action='management_write' ORDER BY audit_id")
      .all()
    expect(rows.map((row) => row.result)).toEqual([
      "admitted",
      "succeeded",
      "admitted",
      "failed",
      "admitted",
      "withdrawn",
    ])
    expect(JSON.stringify(rows)).not.toContain(write.nonce)
    expectCode(() => reopened.beginManagementWrite(write), "operationUsed")
  } finally {
    reopened.close()
  }
})
