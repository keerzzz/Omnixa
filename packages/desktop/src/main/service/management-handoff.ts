import { execFileSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { lstatSync, readFileSync, readlinkSync, statSync } from "node:fs"
import { connect, type Socket } from "node:net"
import path from "node:path"
import { Option, Predicate, Schema } from "effect"
import {
  MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS,
  MANAGEMENT_LEASE_MAX_FRAME_BYTES,
  MANAGEMENT_LEASE_MAX_SOCKET_PATH_BYTES,
  ManagementLeaseReason,
  decodeManagementLeaseFrame,
  encodeManagementLeaseFrame,
  managementLeaseSocketFD,
  parseUnixSocketRows,
} from "@omnixa/plugin/management-lease"
import type { ManagementLeaseGrant, ManagementLeaseHello } from "@omnixa/plugin/management-lease"

import {
  decodeLifecycleFrame,
  type LifecycleCommand,
  type LifecycleFrame,
  type LifecycleResult,
  type LifecycleSession,
} from "@omnixa/plugin/package-lifecycle"
import type { ManagementBuildManifest } from "@omnixa/plugin/management-identity"
import { sameManagementFile, verifyManagementCli } from "@omnixa/plugin/management-artifact"

export type ManagementHandoffLease = {
  readonly instance: string
  readonly leaseID: string
  readonly readKey: string
  readonly executionKey: string
  readonly lifecycle?: LifecycleSession
  readonly directories: readonly string[]
  readonly expiresAt: number
}

export type ManagementHandoffResult =
  | { readonly ok: true; readonly lease: ManagementHandoffLease; readonly close: () => void }
  | { readonly ok: false; readonly reason: ManagementLeaseReason }

export type ManagementHandoffOptions = {
  readonly serviceFile: string
  /** The origin and password the Desktop actually connected with; id, pid, and version come from the registration. */
  readonly expected: {
    readonly url: string
    readonly password: string
    readonly version?: string
    /** Executable independently resolved by the host, never learned from the registration or peer. */
    readonly executable?: string
    readonly signedCli?: ManagementBuildManifest["files"][number]
  }
  /** The Electron main process identity; supplied by the caller so this module stays testable. */
  readonly desktop: {
    readonly pid: number
    readonly userData: string
    readonly hostname: string
    readonly username: string
  }
  readonly timeoutMs?: number
  /** Called once when an established lease connection closes or expires. */
  readonly onLost?: (reason: ManagementLeaseReason) => void
}

function fail(reason: ManagementLeaseReason): ManagementHandoffResult {
  return { ok: false, reason }
}

const Registration = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  version: Schema.String,
  url: Schema.String.check(Schema.isMinLength(1)),
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  password: Schema.String.check(Schema.isMinLength(1)),
})

type Registration = typeof Registration.Type

const decodeRegistration = Schema.decodeUnknownOption(Schema.fromJsonString(Registration))

function readRegistration(file: string): Registration | undefined {
  try {
    const stat = lstatSync(file)

    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) return undefined
    const decoded = decodeRegistration(readFileSync(file, "utf8"))

    if (Option.isNone(decoded) || !URL.canParse(decoded.value.url)) return undefined

    return decoded.value
  } catch {
    return undefined
  }
}

function readInode(fd: number): string | undefined {
  try {
    return /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/self/fd/${fd}`))?.[1]
  } catch {
    return undefined
  }
}

function serviceIdentity(pid: number, signed: boolean) {
  const base = "/proc/" + pid

  try {
    const uid = /^Uid:\s+(\d+)/m.exec(readFileSync(base + "/status", "utf8"))?.[1]

    if (uid !== String(process.getuid?.())) return undefined

    const argv = readFileSync(base + "/cmdline", "utf8")
      .split("\0")
      .filter(Boolean)

    if (!argv.includes("serve") || !argv.includes("--service")) return undefined

    if (signed && (argv[1] !== "serve" || !argv.slice(2).includes("--service"))) return undefined
    const stat = readFileSync(base + "/stat", "utf8")

    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/)

    if (!/^\d+$/.test(fields[19] ?? "") || ["Z", "X", "x"].includes(fields[0])) return undefined

    return { generation: fields[19], exe: statSync(base + "/exe") }
  } catch {
    return undefined
  }
}

/** The health endpoint must answer with the registered process identity and version. */
const decodeInfo = Schema.decodeUnknownOption(
  Schema.Struct({ pid: Registration.fields.pid, version: Registration.fields.version }),
)

async function infoMatches(expected: Registration) {
  const signal = AbortSignal.timeout(2_000)

  const response = await fetch(new URL("/api/info", expected.url), {
    headers: {
      authorization: "Basic " + Buffer.from(`omnixa:${expected.password}`).toString("base64"),
    },
    signal,
    redirect: "error",
  }).catch(() => undefined)

  if (response === undefined || !response.ok) return false
  const info = decodeInfo(await response.json().catch(() => undefined))

  return Option.isSome(info) && info.value.pid === expected.pid && info.value.version === expected.version
}

/**
 * Establish the private management lease with a running ordinary local service.
 * Verifies the registration file, socket ownership and permissions, the server process identity
 * through `ss`/`proc`, and the health endpoint before trusting any key. Never throws.
 */
export async function connectManagementHandoff(options: ManagementHandoffOptions): Promise<ManagementHandoffResult> {
  const desktop = options.desktop

  if (!desktop.userData || !path.isAbsolute(desktop.userData) || desktop.pid <= 0)
    return fail("desktop_identity_unverified")

  if (process.platform !== "linux") return fail("peer_unverified")
  const executable = options.expected.executable

  if (executable === undefined || !path.isAbsolute(executable)) return fail("server_identity_unverified")
  const registration = readRegistration(options.serviceFile)

  if (
    registration === undefined ||
    !URL.canParse(options.expected.url) ||
    new URL(registration.url).origin !== new URL(options.expected.url).origin ||
    registration.password !== options.expected.password ||
    (options.expected.version !== undefined && registration.version !== options.expected.version)
  )
    return fail("registration_invalid")
  const expected = registration
  const signedCli = options.expected.signedCli
  const identity = serviceIdentity(expected.pid, !!signedCli)

  if (!identity) return fail("server_identity_unverified")

  // Validate an adopted CLI by the actual running bytes. The explicit fixture host can only use
  // the very same executable the caller resolved; packaged production always supplies a signed CLI.
  const image = signedCli
    ? await verifyManagementCli({ pid: expected.pid }, signedCli)
    : statSync(executable, { throwIfNoEntry: false })

  if (!image || !sameManagementFile(identity.exe, image)) return fail("server_identity_unverified")

  const stillCurrent = () => {
    const latest = readRegistration(options.serviceFile)
    const now = serviceIdentity(expected.pid, !!signedCli)

    return (
      latest?.id === expected.id &&
      latest.pid === expected.pid &&
      latest.url === expected.url &&
      latest.version === expected.version &&
      latest.password === expected.password &&
      now?.generation === identity.generation &&
      sameManagementFile(identity.exe, now.exe)
    )
  }

  const directory = path.join(path.dirname(options.serviceFile), "management")
  const socketPath = path.join(directory, `${expected.id}.sock`)

  if (Buffer.byteLength(socketPath, "utf8") > MANAGEMENT_LEASE_MAX_SOCKET_PATH_BYTES)
    return fail("socket_path_too_long")

  try {
    const dirStat = lstatSync(directory)

    if (!dirStat.isDirectory() || (dirStat.mode & 0o777) !== 0o700 || dirStat.uid !== process.getuid?.())
      return fail("socket_unsafe")
    const stat = lstatSync(socketPath)

    if (!stat.isSocket() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600)
      return fail("socket_unsafe")
  } catch (error) {
    const code = Predicate.hasProperty(error, "code") ? error.code : undefined

    return fail(code === "ENOENT" ? "socket_missing" : "socket_unsafe")
  }

  const timeoutMs = options.timeoutMs ?? MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS
  const nonce = randomBytes(16).toString("base64url")

  const hello: ManagementLeaseHello = {
    v: signedCli ? 2 : 1,
    type: "hello",
    instance: expected.id,
    serverPID: expected.pid,
    serverURL: expected.url,
    nonce,
    desktop,
  }

  const socket = connect(socketPath)
  let verifying = false
  let settled = false
  let timer: NodeJS.Timeout | undefined

  return await new Promise<ManagementHandoffResult>((resolve) => {
    let buffer = ""

    const finish = (result: ManagementHandoffResult) => {
      if (settled) return
      settled = true

      if (timer !== undefined) clearTimeout(timer)

      if (!result.ok) socket.destroy()
      resolve(result)
    }

    timer = setTimeout(() => finish(fail("handshake_timeout")), timeoutMs)
    socket.setEncoding("utf8")
    socket.on("error", () => finish(fail("connection_closed")))
    socket.on("close", () => finish(fail("connection_closed")))
    socket.on("connect", () => {
      socket.write(encodeManagementLeaseFrame(hello))
    })
    socket.on("data", (chunk: string) => {
      if (settled) return

      if (verifying) return finish(fail("protocol_error"))
      buffer += chunk

      if (Buffer.byteLength(buffer, "utf8") > MANAGEMENT_LEASE_MAX_FRAME_BYTES) {
        finish(fail("protocol_error"))

        return
      }

      const newline = buffer.indexOf("\n")

      if (newline === -1) return
      const line = buffer.slice(0, newline)
      const rest = buffer.slice(newline + 1)

      if (rest.length !== 0) {
        finish(fail("protocol_error"))

        return
      }

      const frame = decodeManagementLeaseFrame(line)

      if (frame === undefined) {
        finish(fail("protocol_error"))

        return
      }

      if (frame.type === "denied") {
        finish(fail(Schema.is(ManagementLeaseReason)(frame.reason) ? frame.reason : "protocol_error"))

        return
      }

      if (frame.type !== "lease" || frame.v !== hello.v || (frame.v === 2) !== !!frame.lifecycleKey) {
        finish(fail("protocol_error"))

        return
      }

      verifying = true
      void verifyGrant(frame, socket, expected, stillCurrent, nonce, socketPath, options.onLost).then(
        (result) => finish(result),
        () => finish(fail("server_identity_unverified")),
      )
    })
  })
}

async function verifyGrant(
  grant: ManagementLeaseGrant,
  socket: Socket,
  expected: Registration,
  stillCurrent: () => boolean,
  nonce: string,
  socketPath: string,
  onLost: ((reason: ManagementLeaseReason) => void) | undefined,
): Promise<ManagementHandoffResult> {
  if (
    grant.instance !== expected.id ||
    grant.serverPID !== expected.pid ||
    grant.serverVersion !== expected.version ||
    grant.serverURL !== expected.url ||
    grant.nonce !== nonce ||
    grant.expiresAt <= Date.now()
  )
    return fail("server_identity_unverified")

  // Read and execution keys must be distinct so a read credential can never authorize execution.
  if (grant.lifecycleKey && (grant.lifecycleKey === grant.key || grant.lifecycleKey === grant.executionKey))
    return fail("server_identity_unverified")

  if (grant.key === grant.executionKey) return fail("server_identity_unverified")
  const fd = managementLeaseSocketFD(socket)

  if (fd === undefined) return fail("server_identity_unverified")
  const clientInode = readInode(fd)

  if (clientInode === undefined) return fail("server_identity_unverified")
  let rows

  try {
    rows = parseUnixSocketRows(
      execFileSync("ss", ["-xep", "src", socketPath], {
        encoding: "utf8",
        maxBuffer: 4 * 1024 * 1024,
        timeout: 3_000,
        stdio: ["ignore", "pipe", "ignore"],
      }),
      socketPath,
    )
  } catch {
    return fail("ss_unavailable")
  }

  const row = rows.find((candidate) => candidate.peerInode === clientInode)

  if (row === undefined || row.serverPID !== expected.pid) return fail("server_identity_unverified")

  if (!stillCurrent()) {
    return fail("server_identity_unverified")
  }

  const serverInode = (() => {
    try {
      return /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${row.serverPID}/fd/${row.serverFD}`))?.[1]
    } catch {
      return undefined
    }
  })()

  if (serverInode !== row.localInode) return fail("server_identity_unverified")

  if (!(await infoMatches(expected))) return fail("server_identity_unverified")

  // The handshake must still be the live connection before keys are trusted.
  if (socket.destroyed || socket.readableEnded || socket.writableEnded || socket.closed)
    return fail("connection_closed")

  if (Date.now() >= grant.expiresAt) return fail("lease_expired")

  if (
    !stillCurrent() ||
    managementLeaseSocketFD(socket) !== fd ||
    readInode(fd) !== clientInode ||
    readlinkSync("/proc/" + row.serverPID + "/fd/" + row.serverFD) !== "socket:[" + serverInode + "]"
  )
    return fail("server_identity_unverified")

  let lost = false
  let cancel: (() => void) | undefined

  const lose = (reason: ManagementLeaseReason) => {
    if (lost) return
    lost = true
    clearTimeout(expiration)
    cancel?.()
    socket.destroy()
    onLost?.(reason)
  }

  const expiration = setTimeout(() => lose("lease_expired"), Math.max(0, grant.expiresAt - Date.now()))
  const close = () => lose("connection_closed")
  socket.on("end", close)
  socket.on("close", close)
  // A single outstanding control bounds the stream. Concurrent UI reads queue behind the
  // current request, but never retry an operation when its result is lost.
  let receive: ((chunk: string) => void) | undefined
  socket.on("data", (chunk: string) => {
    if (receive) receive(chunk)
    else lose("protocol_error")
  })
  let tail = Promise.resolve()

  const control = (command: LifecycleCommand) => {
    const queued = tail.then(
      () =>
        new Promise<LifecycleResult>((resolve, reject) => {
          if (lost || !stillCurrent() || Date.now() >= grant.expiresAt || socket.destroyed) {
            close()

            return reject(new Error("connectionChanged"))
          }

          const id = randomUUID()
          const frame: LifecycleFrame = { v: 2, type: "control", id, leaseID: grant.leaseID, command }
          const line = JSON.stringify(frame) + "\n"

          if (Buffer.byteLength(line) > MANAGEMENT_LEASE_MAX_FRAME_BYTES) return reject(new Error("frameTooLarge"))
          let buffer = ""
          const deadline = Math.min(grant.expiresAt, Date.now() + MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS)
          const timeout = setTimeout(close, Math.max(0, deadline - Date.now()))

          const finish = () => {
            clearTimeout(timeout)
            receive = undefined
            cancel = undefined
          }

          cancel = () => {
            finish()
            reject(new Error("connectionChanged"))
          }

          receive = (chunk) => {
            buffer += chunk

            if (Buffer.byteLength(buffer) > MANAGEMENT_LEASE_MAX_FRAME_BYTES) return lose("protocol_error")
            const end = buffer.indexOf("\n")

            if (end === -1) return
            const reply = decodeLifecycleFrame(buffer.slice(0, end))

            if (
              end !== buffer.length - 1 ||
              !reply ||
              reply.type === "control" ||
              reply.id !== id ||
              reply.leaseID !== grant.leaseID
            )
              return lose("protocol_error")

            if (Date.now() >= deadline || !stillCurrent()) return close()

            if (reply.type === "refused") {
              finish()

              return reject(new Error("serverRefused"))
            }

            if (
              reply.result.action !== command.action ||
              ("operation" in reply.result &&
                (!("operation" in command) || reply.result.operation !== command.operation))
            )
              return lose("protocol_error")
            finish()

            if (command.action === "register" || command.action === "withdraw") close()
            resolve(reply.result)
          }

          socket.write(line)
        }),
    )

    tail = queued.then(
      () => undefined,
      () => undefined,
    )

    return queued
  }

  socket.on("error", close)

  const lease = {
    instance: grant.instance,
    leaseID: grant.leaseID,
    readKey: grant.key,
    executionKey: grant.executionKey,
    directories: grant.directories,
    expiresAt: grant.expiresAt,
  }

  if (!grant.lifecycleKey) return { ok: true, lease, close }

  const lifecycle: LifecycleSession = {
    instance: grant.instance,
    leaseID: grant.leaseID,
    key: grant.lifecycleKey,
    directories: grant.directories,
    expiresAt: grant.expiresAt,
    control,
  }

  return { ok: true, lease: { ...lease, lifecycle }, close }
}
