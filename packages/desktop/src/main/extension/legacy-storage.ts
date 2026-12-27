import { createHash } from "node:crypto"
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { isDeepStrictEqual } from "node:util"
import { Location } from "@omnixa/schema/location"
import { Option, Schema } from "effect"
import { legacyStorage } from "../../shared/legacy-storage"

const plugin = "omnixa.model-pool"

const prefix = "plugin:" + Buffer.from(plugin, "utf16le").swap16().toString("hex") + ":"

const key = "model-pool.state.v1"

const text = (length: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(length))

const id = text(128)

const descriptor = Schema.Struct({
  schema: Schema.Literal("omnixa.synthetic-backup/1"),
  plugin: Schema.Literal(plugin),
  target: Location.PublicInfo,
})

const config = Schema.Struct({
  plugins: Schema.Tuple([
    Schema.Struct({
      package: Schema.Literal("omnixa-model-pool"),
      options: Schema.Struct({ channel: Schema.Literals(["workbuddy", "synthetic"]) }),
    }),
  ]),
})

const account = Schema.Struct({
  id,
  label: text(256),
  enabled: Schema.Boolean,
  status: Schema.Literals(["active", "expired", "exhausted"]),
  createdAt: Schema.Natural,
  expiresAt: Schema.optionalKey(Schema.Natural),
})

const accounts = Schema.Array(account).check(Schema.isMaxLength(128))

const history = Schema.Array(
  Schema.Struct({
    at: Schema.Natural,
    model: id,
    durationMs: Schema.Finite,
    outcome: Schema.Literals(["ok", "error"]),
    channel: Schema.optionalKey(id),
    account: Schema.optionalKey(id),
    source: Schema.optionalKey(Schema.Literals(["native", "account_test", "gateway"])),
    usage: Schema.optionalKey(
      Schema.Struct({
        inputTokens: Schema.optionalKey(Schema.Natural),
        outputTokens: Schema.optionalKey(Schema.Natural),
      }),
    ),
  }),
)

const reference = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i),
)

/** Only main sees the directory selected in the native picker. Never resolve paths from the old configuration. */
export function readLegacyStorage(directory: string, target: Location.PublicInfo) {
  if (!path.isAbsolute(directory) || realpathSync(directory) !== directory) throw new Error("wrongTarget")
  const revisions: string[] = []

  const file = (name: string, limit: number) => {
    const filename = path.join(directory, name)
    const stat = lstatSync(filename, { bigint: true })

    if (!stat.isFile() || stat.nlink !== 1n || stat.size > limit) throw new Error("invalidBackup")
    revisions.push([stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(":"))

    return filename
  }

  const read = (name: string) => readFileSync(file(name, 65536), "utf8")

  const marker = Schema.decodeUnknownOption(Schema.fromJsonString(descriptor), { onExcessProperty: "error" })(
    read("synthetic.json"),
  )

  if (Option.isNone(marker) || !isDeepStrictEqual(marker.value.target, target)) throw new Error("wrongTarget")
  const settings = Schema.decodeUnknownOption(Schema.fromJsonString(config))(read("omnixa.json"))

  if (Option.isNone(settings)) throw new Error("invalidBackup")
  const channel = settings.value.plugins[0].options.channel
  const location = JSON.stringify([null, target.directory])

  const state = readDatabase(file("kv.sqlite", 16 * 1024 * 1024), (db) => {
    const query = db.prepare("SELECT value FROM kv WHERE key = ?")

    const get = <T>(name: string, schema: Schema.Decoder<T>, fallback?: string) => {
      const row = query.get(prefix + name)
      const result = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(row ? row.value : fallback)

      if (Option.isNone(result)) throw new Error("invalidBackup")

      return result.value
    }

    const rows =
      channel === "synthetic"
        ? get("accounts:" + target.directory, accounts)
        : readDatabase(
            file(get("workbuddy:store:" + location, reference) + ".sqlite", 16 * 1024 * 1024),
            retainedAccounts,
          )

    if (new Set(rows.map((entry) => entry.id)).size !== rows.length) throw new Error("invalidBackup")
    const sequence = channel === "synthetic" ? get("account-seq:" + target.directory, Schema.Natural, "0") : 0

    const highest = rows.reduce((previous, entry) => {
      if (channel === "synthetic" && !/^[a-zA-Z0-9_-]+$/.test(entry.id)) throw new Error("invalidBackup")
      const match = /^account-([0-9]+)$/.exec(entry.id)

      return match ? Math.max(previous, Number(match[1])) : previous
    }, sequence)

    if (!Number.isSafeInteger(highest)) throw new Error("invalidBackup")
    const logs = get("recent-requests:" + location, history, "[]")

    return {
      schema: 1,
      mode: channel === "synthetic" ? "simulated" : "retained",
      sequence: highest,
      accounts: rows,
      disabledModels: get(
        "hidden-models:" + JSON.stringify([null, target.directory, channel]),
        Schema.Array(id).check(Schema.isMaxLength(256)),
        "[]",
      ),
      logs: logs.toSorted((a, b) => b.at - a.at).slice(0, 50),
    }
  })

  const data = Buffer.from(JSON.stringify(state))

  if (data.length > 65536) throw new Error("invalidBackup")

  const snapshotDigest = createHash("sha256")
    .update(JSON.stringify([key, state]))
    .update("\n")
    .digest("hex")

  return { key, data, snapshotDigest, revisions, serverID: legacyStorage.serverID }
}

function readDatabase<A>(filename: string, read: (db: DatabaseSync) => A) {
  // A copied WAL database could create a shared memory file even on a read-only connection.
  const header = Buffer.alloc(20)
  const fd = openSync(filename, "r")

  try {
    readSync(fd, header)
  } finally {
    closeSync(fd)
  }

  if (
    header[18] !== 1 ||
    header[19] !== 1 ||
    ["-wal", "-shm", "-journal"].some((suffix) => existsSync(filename + suffix))
  )
    throw new Error("invalidBackup")
  const db = new DatabaseSync(filename, { readOnly: true })

  try {
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON")

    return read(db)
  } finally {
    db.close()
  }
}

function retainedAccounts(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT a.id,a.label,a.enabled,a.status,a.created_at,c.expires_at
     FROM account a JOIN credential c ON c.account_id = a.id ORDER BY a.created_at,a.rowid LIMIT 129`,
    )
    .all()

  const result = Schema.decodeUnknownOption(accounts)(
    rows.map((row) => {
      if (row.enabled !== 0 && row.enabled !== 1) throw new Error("invalidBackup")

      const entry = {
        id: row.id,
        label: row.label,
        enabled: row.enabled === 1,
        status: row.status,
        createdAt: row.created_at,
      }

      return row.expires_at === null ? entry : { ...entry, expiresAt: row.expires_at }
    }),
  )

  if (Option.isNone(result)) throw new Error("invalidBackup")

  return result.value
}
