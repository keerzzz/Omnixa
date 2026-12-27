import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Location } from "@omnixa/schema/location"
import { Schema } from "effect"
import { readLegacyStorage } from "./legacy-storage"

test("a synthetic legacy copy yields only this project's account metadata, preferences and 50 newest observations", () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "omnixa-legacy-")))
  try {
    verifyLegacyCopy(root)
  } finally {
    // Bun's node:sqlite retains prepared statements after close. Windows needs their file handles released first.
    if (process.platform === "win32") Bun.gc(true)
    rmSync(root, { recursive: true, force: true })
  }
})

function verifyLegacyCopy(root: string) {
  const directory = path.join(root, "a")

  const target = Schema.decodeUnknownSync(Location.PublicInfo)({
    directory,
    project: { id: "one", directory, canonical: directory },
  })

  const marker = { schema: "omnixa.synthetic-backup/1", plugin: "omnixa.model-pool", target }
  const location = JSON.stringify([null, directory])
  const account = { id: "account-7", enabled: true, status: "active", label: "Example", createdAt: 100 }
  const reference = randomUUID()

  const files = () =>
    readdirSync(root)
      .sort()
      .map((name) => [name, readFileSync(path.join(root, name))])

  const write = (name: string, value: Schema.Json) => writeFileSync(path.join(root, name), JSON.stringify(value))

  const db = new DatabaseSync(path.join(root, "kv.sqlite"))
  db.exec("CREATE TABLE kv(key TEXT PRIMARY KEY, value TEXT)")
  const insert = db.prepare("INSERT INTO kv(key, value) VALUES (?, ?)")

  const set = (key: string, value: Schema.Json, plugin = marker.plugin) =>
    insert.run("plugin:" + Buffer.from(plugin, "utf16le").swap16().toString("hex") + ":" + key, JSON.stringify(value))

  set("accounts:" + directory, [{ ...account, connectionID: "old-grant", accessToken: "ignored", refreshable: true }])
  set("accounts:" + directory, [{ ...account, label: "Different package" }], "other.plugin")
  set("accounts:" + path.join(root, "b"), [{ ...account, label: "Different target" }])
  set("account-seq:" + directory, 24)
  set("workbuddy:store:" + location, reference)
  set(
    "recent-requests:" + location,
    Array.from({ length: 52 }, (_, at) => ({
      at,
      model: "example",
      durationMs: 42,
      outcome: "ok",
      reason: "ignored",
      usage: { inputTokens: 2, extra: "ignored" },
    })),
  )

  for (const channel of ["synthetic", "workbuddy"])
    set("hidden-models:" + JSON.stringify([null, directory, channel]), [channel])
  db.close()
  const retained = new DatabaseSync(path.join(root, reference + ".sqlite"))
  retained.exec(
    "CREATE TABLE account(id TEXT PRIMARY KEY,label TEXT,enabled INTEGER,status TEXT,created_at INTEGER); CREATE TABLE credential(account_id TEXT PRIMARY KEY, expires_at INTEGER, access_token TEXT)",
  )
  retained.exec(
    "INSERT INTO account VALUES('local','Offline',0,'expired',90); INSERT INTO credential VALUES('local',95,'ignored')",
  )
  retained.close()
  write("synthetic.json", marker)

  for (const channel of ["synthetic", "workbuddy"]) {
    write("omnixa.json", { plugins: [{ package: "omnixa-model-pool", options: { channel, modelCalls: true } }] })
    const before = files()
    const result = readLegacyStorage(root, target)
    expect(result.key).toBe("model-pool.state.v1")
    expect(result.serverID).toBe("model-pool.server")
    expect(JSON.parse(result.data.toString())).toEqual({
      schema: 1,
      mode: channel === "synthetic" ? "simulated" : "retained",
      sequence: channel === "synthetic" ? 24 : 0,
      accounts:
        channel === "synthetic"
          ? [account]
          : [{ id: "local", label: "Offline", enabled: false, status: "expired", createdAt: 90, expiresAt: 95 }],
      disabledModels: [channel],
      logs: Array.from({ length: 50 }, (_, index) => ({
        at: 51 - index,
        model: "example",
        durationMs: 42,
        outcome: "ok",
        usage: { inputTokens: 2 },
      })),
    })
    expect(files()).toEqual(before)
  }

  for (const invalid of [
    { ...marker, plugin: "different" },
    { ...marker, target: { ...target, directory: root } },
  ]) {
    write("synthetic.json", invalid)
    expect(() => readLegacyStorage(root, target)).toThrow("wrongTarget")
  }

  write("synthetic.json", marker)
  write("kv.sqlite-wal", "incomplete")
  expect(() => readLegacyStorage(root, target)).toThrow("invalidBackup")
}
