import { renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { targetKey } from "@omnixa/plugin/package-store"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { Effect } from "effect"
import { HttpServer } from "effect/http"
import { ServerProcess } from "../../src/process"

// Parent owns this fixture by stdin. Env is isolated before import so Global.Path resolves inside the test home.
const home = process.env.OMNIXA_TEST_HOME
if (!home || process.env.HOME !== home) throw new Error("Expected isolated test home")
ensurePluginRuntime()

const [data, channel, version, handoffPath, ...grants] = process.argv.slice(2)
if (!data || !channel || !version || !handoffPath || !grants.length)
  throw new Error("Expected fixture paths and an explicit execution grant")
const root = path.dirname(handoffPath)
const password = crypto.randomUUID()

try {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const database = yield* Effect.acquireRelease(
          Effect.sync(() => PackageDatabase.open({ data, channel, version })),
          (db) => Effect.sync(() => db.close()),
        )
        const host = yield* ServerProcess.start<never, never>(
          {
            hostname: "127.0.0.1",
            port: 0,
            password,
            app: { version, channel },
            database: { path: path.join(root, "omnixa.db") },
            models: { fetch: false },
            config: { directory: path.join(root, "config"), project: false, content: "{}" },
            fs: { filewatcher: false, fff: false },
          },
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          {
            database,
            canExecute: (target, id, digest) =>
              target.directory.startsWith(home + path.sep) &&
              grants.includes(JSON.stringify([targetKey(target), id, digest])),
          },
        )
        const handoff = {
          pid: process.pid,
          url: new URL(HttpServer.formatAddress(host.address)).origin,
          password,
          data,
          channel,
          version,
          database: database.file,
          recovery: host.recovery ?? null,
        }
        const temp = handoffPath + ".tmp"
        writeFileSync(temp, JSON.stringify(handoff), { mode: 0o600 })
        renameSync(temp, handoffPath)
        yield* Effect.promise(() => Bun.stdin.text())
      }),
    ),
  )
} catch (error) {
  writeFileSync(
    handoffPath + ".error",
    JSON.stringify({
      message: error instanceof Error ? error.message : "error",
      code:
        error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
          ? error.code
          : undefined,
    }),
  )
  throw error
}
