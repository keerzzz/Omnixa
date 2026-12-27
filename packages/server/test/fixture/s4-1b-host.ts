import { renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { randomBytes, randomUUID } from "node:crypto"
import { deriveManagementLeaseKeys } from "@omnixa/plugin/management-lease"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import { targetKey } from "@omnixa/plugin/package-store"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { Effect, Schema } from "effect"
import { HttpServer } from "effect/http"
import { ServerProcess } from "../../src/process"
import { grantLeaseManagementRead } from "../../src/management-read"
import { grantManagementExecution, type ManagementExecutionPolicyEntry } from "../../src/management-execution"
import { createManagementLease } from "../../src/management-lease"

// Parent owns this fixture by stdin. Env is isolated before import so Global.Path resolves inside the test home.
const home = process.env.OMNIXA_TEST_HOME
if (!home || process.env.HOME !== home) throw new Error("Expected isolated test home")
ensurePluginRuntime()

// Args: serve --service, data, channel, version, handoffPath, mode, registrationFile, grantsJSON, policyJSON, clockMode
// The leading `serve --service` tokens make the fixture argv match a real service process for peer checks.
// `mode` is "memory" (injected lease, HTTP-only tests) or "lease" (real socket handshake for Electron).
const [
  serve,
  service,
  data,
  channel,
  version,
  handoffPath,
  mode,
  registrationFile,
  packageGrantsJson,
  policyJson,
  clockMode,
] = process.argv.slice(2)
if (
  serve !== "serve" ||
  service !== "--service" ||
  !data ||
  !channel ||
  !version ||
  !handoffPath ||
  (mode !== "memory" && mode !== "lease")
)
  throw new Error("Expected fixture paths and a lease mode")
const grants: readonly string[] = packageGrantsJson ? JSON.parse(packageGrantsJson) : []
const policy: ManagementExecutionPolicyEntry[] = policyJson ? JSON.parse(policyJson) : []
const GrantTuple = Schema.Tuple([Schema.String, Schema.String, Schema.String])
const TargetTuple = Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])
const decodeGrant = Schema.decodeUnknownSync(Schema.fromJsonString(GrantTuple))
const decodeTarget = Schema.decodeUnknownSync(Schema.fromJsonString(TargetTuple))
const decodePeer = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      pid: Schema.Int,
      executable: Schema.String,
      startTime: Schema.String,
    }),
  ),
)
const firstGrant = grants[0] === undefined ? undefined : decodeGrant(grants[0])
const firstTarget = firstGrant === undefined ? undefined : decodeTarget(firstGrant[0])
const root = path.dirname(handoffPath)
const password = randomUUID()
const instance = randomUUID()

try {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const database = yield* Effect.acquireRelease(
          Effect.sync(() => PackageDatabase.open({ data, channel, version })),
          (db) => Effect.sync(() => db.close()),
        )
        const fixedNow = Date.now()
        let clockCalls = 0
        const clock =
          clockMode === "jump-after-entry"
            ? () => {
                clockCalls += 1
                return clockCalls > 2 ? fixedNow + 10_000 : fixedNow
              }
            : undefined
        const memoryLease = (() => {
          const secret = randomBytes(32)
          const { readKey, executionKey } = deriveManagementLeaseKeys(secret)
          const leaseID = randomUUID()
          const directories = database.activeRoots()
          const expiresAt = (clock ? fixedNow : Date.now()) + 60_000
          let active = true
          return {
            source: {
              snapshot: () =>
                active
                  ? {
                      active: true,
                      lease: { instance, leaseID, readKey, executionKey, directories, expiresAt },
                    }
                  : { active: false },
              socketPath: "",
              instance,
              serverURL: "",
              stop: () => {
                active = false
              },
            },
            lease: { instance, leaseID, readKey, executionKey, directories, expiresAt },
          }
        })()
        const realLeaseRef: { current?: ReturnType<typeof createManagementLease> } = {}
        const source = () =>
          mode === "lease" ? (realLeaseRef.current?.snapshot() ?? { active: false }) : memoryLease.source.snapshot()
        const read = grantLeaseManagementRead({
          snapshot: source,
          store: database.store,
          databaseOwned: () => database.owns(),
        })
        const execution = grantManagementExecution({ source, policy, database, ...(clock ? { clock } : {}) })

        let leaseSource: ReturnType<typeof createManagementLease> | undefined
        const admittedPeers = new Map<number, { readonly executable: string; readonly startTime: string }>()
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
          mode === "lease"
            ? {
                onListen: (address) =>
                  Effect.sync(() => {
                    const serverURL = HttpServer.formatAddress(address)
                    writeFileSync(
                      registrationFile,
                      JSON.stringify({ id: instance, version, url: serverURL, pid: process.pid, password }),
                      { mode: 0o600 },
                    )
                    leaseSource = createManagementLease({
                      registrationFile,
                      password,
                      instance,
                      version,
                      serverURL,
                      database,
                      admitDesktop: (peer) => {
                        const admitted = admittedPeers.get(peer.pid)
                        return admitted?.executable === peer.executable && admitted.startTime === peer.startTime
                      },
                    })
                    realLeaseRef.current = leaseSource
                    return Effect.sync(() => {
                      leaseSource?.stop()
                      realLeaseRef.current = undefined
                    })
                  }),
              }
            : undefined,
          undefined,
          undefined,
          undefined,
          read,
          {
            database,
            canExecute: (target, id, digest) =>
              target.directory.startsWith(home + path.sep) &&
              grants.includes(JSON.stringify([targetKey(target), id, digest])),
          },
          execution,
        )
        const handoff = {
          pid: process.pid,
          url: new URL(HttpServer.formatAddress(host.address)).origin,
          password,
          instance,
          now: fixedNow,
          data,
          channel,
          version,
          database: database.file,
          recovery: host.recovery ?? null,
          registrationFile,
          project: firstTarget?.[0] ?? root,
          digest: firstGrant?.[2] ?? "",
          grants,
          ...(mode === "memory" ? { lease: memoryLease.lease } : {}),
        }
        const temp = handoffPath + ".tmp"
        writeFileSync(temp, JSON.stringify(handoff), { mode: 0o600 })
        renameSync(temp, handoffPath)
        // Control lines: "revoke" closes the lease; EOF stops the host.
        let buffered = ""
        const stop = () => {
          leaseSource?.stop()
          realLeaseRef.current = undefined
          memoryLease.source.stop()
        }
        const readable = Bun.stdin.stream().getReader()
        while (true) {
          const chunk = yield* Effect.promise(() => readable.read())
          if (chunk.done) break
          buffered += new TextDecoder().decode(chunk.value)
          for (const line of buffered.split("\n").slice(0, -1)) {
            if (line === "revoke") {
              stop()
              writeFileSync(handoffPath + ".revoked", "revoked")
            }
            if (line.startsWith("admit ")) {
              const peer = decodePeer(line.slice(6))
              admittedPeers.set(peer.pid, peer)
              writeFileSync(handoffPath + ".admitted", String(peer.pid))
            }
          }
          buffered = buffered.slice(buffered.lastIndexOf("\n") + 1)
        }
        stop()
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
