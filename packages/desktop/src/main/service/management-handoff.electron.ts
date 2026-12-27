import { app } from "electron"
import { readFileSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { hostname, userInfo } from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { Omnixa } from "@omnixa/client/promise"
import {
  managementExecutionToken,
  managementReadProof,
  type ManagementExecutionClaims,
} from "@omnixa/plugin/package-grant"
import { connectManagementHandoff } from "./management-handoff"

// S4-1b real-Electron proof fixture. The parent starts either the real CLI ordinary service or the
// first-party offline host in lease mode; this Electron main process performs the private handshake,
// proves identity-bound read/execution behavior, and reports fixed evidence fields.

process.on("uncaughtException", (error) => {
  console.error("[s4-1b uncaughtException]", error)
  process.exit(1)
})

process.on("unhandledRejection", (error) => {
  console.error("[s4-1b unhandledRejection]", error)
  process.exit(1)
})

const root = process.env.S4_ROOT

const executable = process.env.FIXTURE_BUN

const mode = process.env.S4_MODE

if (!root || !executable || (mode !== "cli" && mode !== "host")) throw new Error("missing fixture environment")

const fixtureMode: "cli" | "host" = mode

app.setPath("userData", path.join(root, "xdg-config", "ai.omnixa.desktop.dev"))

const lock = app.requestSingleInstanceLock()

const MARKER = "ELECTRON_S4_1B_EVIDENCE="

type Evidence = {
  readonly lock: boolean
  readonly userData: string
  readonly pid: number
  readonly mode: string
  readonly handshake: { readonly ok: boolean; readonly reason?: string; readonly leaseID?: string }
  readonly secondHandshake: { readonly ok: boolean; readonly reason?: string }
  readonly forgedIdentity?: { readonly ok: boolean; readonly reason?: string }
  readonly serverIdentity?: { readonly ok: boolean; readonly reason?: string }
  readonly bindingStatus: number
  readonly bindingPackages: number
  readonly bindingActive: readonly string[]
  readonly wrongReadProofStatus: number
  readonly read: unknown
  readonly wResult: unknown
  readonly unclassifiedResult: unknown
  readonly missingToken: unknown
  readonly readKeyAsExecution: unknown
  readonly secondCall: unknown
  readonly revokedBindingStatus: number
  readonly revokedExecution: unknown
  readonly closedAfterClose: boolean
  readonly rehandshakeAfterClose: {
    readonly ok: boolean
    readonly reason?: string
    readonly newLease?: boolean
  }
  readonly cliAdopt?: {
    readonly readStatus: number
    readonly afterRestart: {
      readonly ok: boolean
      readonly reason?: string
      readonly newInstance?: boolean
    }
  }
}

type Desktop = {
  readonly pid: number
  readonly userData: string
  readonly hostname: string
  readonly username: string
}

const RegistrationSchema = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  url: Schema.String,
  pid: Schema.Number,
  password: Schema.String,
})

const RestartSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  password: Schema.String,
  version: Schema.String,
})

const HandoffSchema = Schema.Struct({
  pid: Schema.Number,
  url: Schema.String,
  password: Schema.String,
  instance: Schema.String,
  now: Schema.Number,
  recovery: Schema.NullOr(
    Schema.Struct({
      targets: Schema.Array(Schema.Struct({ activationGeneration: Schema.String, registrationID: Schema.String })),
    }),
  ),
  registrationFile: Schema.String,
  project: Schema.String,
  digest: Schema.String,
})

const ResponseBody = Schema.Record(Schema.String, Schema.Unknown)

const parseRegistration = Schema.decodeUnknownSync(Schema.fromJsonString(RegistrationSchema))

const parseRestart = Schema.decodeUnknownSync(Schema.fromJsonString(RestartSchema))

const parseHandoff = Schema.decodeUnknownSync(Schema.fromJsonString(HandoffSchema))

const parseResponseBody = Schema.decodeUnknownSync(ResponseBody)

async function main() {
  await app.whenReady()
  // Give Chromium a tick to materialize SingletonLock; the server verifies it against this PID.
  await new Promise((resolve) => setTimeout(resolve, 250))

  const desktop: Desktop = {
    pid: process.pid,
    userData: app.getPath("userData"),
    hostname: hostname(),
    username: userInfo().username,
  }

  if (fixtureMode === "cli") return await cliJourney(desktop)

  return await hostJourney(desktop)
}

async function cliJourney(desktop: Desktop): Promise<Evidence> {
  const serviceFile = process.env.S4_SERVICE_FILE
  const restartFile = process.env.S4_RESTART_FILE
  const requestFile = process.env.S4_RESTART_REQUEST

  if (!serviceFile || !restartFile || !requestFile) throw new Error("missing CLI fixture paths")
  const registration = parseRegistration(readFileSync(serviceFile, "utf8"))

  const first = await connectManagementHandoff({
    serviceFile,
    expected: { url: registration.url, password: registration.password, version: registration.version, executable },
    desktop,
  })

  if (first.ok) first.close()
  const directory = process.env.S4_PROJECT_ROOT ?? desktop.userData

  const binding = await fetch(new URL("/api/local-package-binding", registration.url), {
    method: "POST",
    headers: {
      authorization: "Basic " + Buffer.from("omnixa:" + registration.password).toString("base64"),
      "content-type": "application/json",
    },
    body: JSON.stringify({ instance: registration.id, directory }),
  })

  const second = await connectManagementHandoff({
    serviceFile,
    expected: { url: registration.url, password: registration.password, version: registration.version, executable },
    desktop,
  })

  if (second.ok) second.close()

  const rehandshake = await connectManagementHandoff({
    serviceFile,
    expected: { url: registration.url, password: registration.password, version: registration.version, executable },
    desktop,
  })

  if (rehandshake.ok) rehandshake.close()

  const base: Evidence = {
    lock,
    userData: desktop.userData,
    pid: process.pid,
    mode: fixtureMode,
    handshake: first.ok ? { ok: true, leaseID: first.lease.leaseID } : { ok: false, reason: first.reason },
    secondHandshake: second.ok ? { ok: true } : { ok: false, reason: second.reason },
    bindingStatus: binding.status,
    bindingPackages: -1,
    bindingActive: [],
    wrongReadProofStatus: 0,
    read: undefined,
    wResult: undefined,
    unclassifiedResult: undefined,
    missingToken: undefined,
    readKeyAsExecution: undefined,
    secondCall: undefined,
    revokedBindingStatus: 0,
    revokedExecution: undefined,
    closedAfterClose: false,
    rehandshakeAfterClose: rehandshake.ok ? { ok: true } : { ok: false, reason: rehandshake.reason },
  }

  // The generic Electron owns a real SingletonLock but has no independent Desktop admission.
  // Replacing the service at the same URL must not turn process self-identification into authorization.
  writeFileSync(requestFile, "ready\n")
  const deadline = Date.now() + 45_000

  while (Date.now() < deadline) {
    const next = await readFile(restartFile, "utf8")
      .then((text) => parseRestart(text))
      .catch(() => undefined)

    if (next) {
      const adopted = await connectManagementHandoff({
        serviceFile,
        expected: { url: next.url, password: next.password, version: next.version, executable },
        desktop,
      })

      if (adopted.ok) adopted.close()

      return {
        ...base,
        cliAdopt: {
          readStatus: binding.status,
          afterRestart: {
            ...(adopted.ok ? { ok: true } : { ok: false, reason: adopted.reason }),
            newInstance: next.id !== registration.id,
          },
        },
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 100))
  }

  return { ...base, cliAdopt: { readStatus: binding.status, afterRestart: { ok: false, reason: "restart_timeout" } } }
}

async function hostJourney(desktop: Desktop): Promise<Evidence> {
  await new Promise<void>((resolve) => process.stdin.once("data", () => resolve()))
  const handoffFile = process.env.S4_SERVICE_FILE

  if (!handoffFile) throw new Error("missing host handoff file")
  const handoff = parseHandoff(readFileSync(handoffFile, "utf8"))
  const registrationFile = handoff.registrationFile

  // A registered socket is insufficient when its process image differs from the host-resolved service.
  const serverIdentity = await connectManagementHandoff({
    serviceFile: registrationFile,
    expected: { url: handoff.url, password: handoff.password, version: "test", executable: process.execPath },
    desktop,
  })

  if (serverIdentity.ok) serverIdentity.close()

  // A forged Desktop identity (same PID and userData, wrong hostname) must be denied without a key.
  const forgedIdentity = await connectManagementHandoff({
    serviceFile: registrationFile,
    expected: { url: handoff.url, password: handoff.password, version: "test", executable },
    desktop: { ...desktop, hostname: desktop.hostname + "-other" },
  })

  if (forgedIdentity.ok) forgedIdentity.close()
  const lostReasons: string[] = []

  const first = await connectManagementHandoff({
    serviceFile: registrationFile,
    expected: { url: handoff.url, password: handoff.password, version: "test", executable },
    desktop,
    onLost: (reason) => lostReasons.push(reason),
  })

  if (!first.ok) throw new Error("host handoff failed: " + first.reason)
  const lease = first.lease
  const target = handoff.recovery?.targets[0]
  const activationGeneration = target?.activationGeneration
  const registrationID = target?.registrationID

  if (activationGeneration === undefined || registrationID === undefined)
    throw new Error("missingActivation: " + JSON.stringify(handoff.recovery))

  const client = Omnixa.make({
    baseUrl: handoff.url,
    headers: { authorization: "Basic " + Buffer.from(`omnixa:${handoff.password}`).toString("base64") },
  })

  const directory: string = handoff.project

  const binding = await client.server
    .localPackageBinding(
      { instance: lease.instance, directory },
      {
        headers: {
          "x-omnixa-management-proof": managementReadProof(lease.readKey, { instance: lease.instance, directory }),
        },
      },
    )
    .then(
      (value) => ({ status: 200, packages: value.packages.length, active: value.active ?? [] }),
      () => ({ status: 401, packages: -1, active: [] }),
    )

  const wrongRead = await client.server
    .localPackageBinding(
      { instance: lease.instance, directory },
      {
        headers: {
          "x-omnixa-management-proof": managementReadProof(lease.executionKey, {
            instance: lease.instance,
            directory,
          }),
        },
      },
    )
    .then(
      () => 200,
      () => 401,
    )

  const guard = {
    packageID: "acme.pool",
    digest: handoff.digest,
    pluginID: "acme.pool.server",
    activationGeneration,
  }

  const claims = (method: string): ManagementExecutionClaims => ({
    v: 1,
    instance: lease.instance,
    leaseID: lease.leaseID,
    windowID: 1,
    mountID: "mount-1",
    epoch: 1,
    serverAttempt: 1,
    directory,
    packageID: "acme.pool",
    digest: handoff.digest,
    pluginID: "acme.pool.server",
    activationGeneration,
    registrationID,
    rpcID: "acme.pool.rpc",
    method,
    nonce: crypto.randomUUID(),
    expiresAt: Math.min(Date.now() + 30_000, lease.expiresAt),
  })

  const call = async (method: string, token?: string) => {
    const url = new URL(`/api/rpc/acme.pool.rpc/${method}`, handoff.url)
    url.searchParams.set("location[directory]", directory)

    const headers = new Headers({
      authorization: "Basic " + Buffer.from(`omnixa:${handoff.password}`).toString("base64"),
      "content-type": "application/json",
    })

    if (token !== undefined) headers.set("x-omnixa-management-execution", token)

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ input: {}, managed: guard }),
    })

    return { status: response.status, body: parseResponseBody(await response.json()) }
  }

  const readToken = managementExecutionToken(lease.executionKey, claims("read"))
  const read = await call("read", readToken)
  // Replaying the exact same token must be rejected: one execution authorization is one call.
  const secondCall = await call("read", readToken)
  const wResult = await call("increment", managementExecutionToken(lease.executionKey, claims("increment")))
  const unclassifiedResult = await call("other", managementExecutionToken(lease.executionKey, claims("other")))
  const missingToken = await call("read")
  const readKeyAsExecution = await call("read", managementExecutionToken(lease.readKey, claims("read")))

  // A second Desktop handshake while the lease is active must be denied without preempting the first.
  const second = await connectManagementHandoff({
    serviceFile: registrationFile,
    expected: { url: handoff.url, password: handoff.password, version: "test", executable },
    desktop,
  })

  // Close the lease: read and execution both fail before any handler dispatch.
  first.close()
  const closedSynchronously = lostReasons.length === 1 && lostReasons[0] === "connection_closed"
  first.close()
  await new Promise((resolve) => setTimeout(resolve, 200))

  const revokedBindingStatus = await client.server
    .localPackageBinding(
      { instance: lease.instance, directory },
      {
        headers: {
          "x-omnixa-management-proof": managementReadProof(lease.readKey, { instance: lease.instance, directory }),
        },
      },
    )
    .then(
      () => 200,
      () => 401,
    )

  const revokedExecution = await call("read", managementExecutionToken(lease.executionKey, claims("read")))

  const rehandshake = await connectManagementHandoff({
    serviceFile: registrationFile,
    expected: { url: handoff.url, password: handoff.password, version: "test", executable },
    desktop,
  })

  if (rehandshake.ok) rehandshake.close()

  return {
    lock,
    userData: desktop.userData,
    pid: process.pid,
    mode: fixtureMode,
    handshake: { ok: true, leaseID: lease.leaseID },
    secondHandshake: second.ok ? { ok: true } : { ok: false, reason: second.reason },
    forgedIdentity: forgedIdentity.ok ? { ok: true } : { ok: false, reason: forgedIdentity.reason },
    serverIdentity: serverIdentity.ok ? { ok: true } : { ok: false, reason: serverIdentity.reason },
    bindingStatus: binding.status,
    bindingPackages: binding.packages,
    bindingActive: binding.active,
    wrongReadProofStatus: wrongRead,
    read,
    wResult,
    unclassifiedResult,
    missingToken,
    readKeyAsExecution,
    secondCall,
    revokedBindingStatus,
    revokedExecution,
    closedAfterClose: closedSynchronously && lostReasons.length === 1,
    rehandshakeAfterClose: rehandshake.ok
      ? { ok: true, newLease: rehandshake.lease.leaseID !== lease.leaseID }
      : { ok: false, reason: rehandshake.reason },
  }
}

main().then(
  (evidence) => {
    console.log(MARKER + JSON.stringify(evidence))
    app.quit()
  },
  (cause: unknown) => {
    console.error("[s4-1b fixture failure]", cause)
    console.log(
      MARKER +
        JSON.stringify({
          lock,
          userData: app.getPath("userData"),
          pid: process.pid,
          mode: fixtureMode,
          failure: cause instanceof Error ? cause.message : "error",
        }),
    )
    app.exit(1)
  },
)
