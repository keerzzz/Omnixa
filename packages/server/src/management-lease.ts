import { createServer, type Server, type Socket } from "node:net"
import { randomBytes, randomUUID } from "node:crypto"
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  unlinkSync,
} from "node:fs"
import { execFileSync } from "node:child_process"
import { hostname, userInfo } from "node:os"
import path from "node:path"
import { Schema } from "effect"
import {
  MANAGEMENT_LEASE_DEFAULT_TTL_MS,
  MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS,
  MANAGEMENT_LEASE_MAX_FRAME_BYTES,
  MANAGEMENT_LEASE_MAX_SOCKET_PATH_BYTES,
  MANAGEMENT_LEASE_MAX_TTL_MS,
  decodeManagementLeaseFrame,
  deriveManagementLeaseKeys,
  encodeManagementLeaseFrame,
  managementLeaseSocketFD,
  parseUnixSocketRows,
} from "@omnixa/plugin/management-lease"
import type {
  ManagementLeaseDenied,
  ManagementLeaseGrant,
  ManagementLeaseHello,
  ManagementLeaseReason,
} from "@omnixa/plugin/management-lease"
import {
  decodeLifecycleFrame,
  type LifecycleCommand,
  type LifecycleFrame,
  type LifecycleResult,
} from "@omnixa/plugin/package-lifecycle"
import type { PackageDatabase } from "@omnixa/plugin/package-database"

/** One issued lease. Keys are memory-only and revoked when the connection closes, expires, or the scope changes. */
export type IssuedManagementLease = {
  readonly instance: string
  readonly leaseID: string
  readonly readKey: string
  readonly executionKey: string
  readonly lifecycleKey?: string
  readonly directories: readonly string[]
  readonly expiresAt: number
}

export type ManagementLeaseSnapshot = {
  readonly active: boolean
  readonly lease?: IssuedManagementLease
  readonly reason?: string
}

export type ManagementLeaseSource = {
  readonly snapshot: () => ManagementLeaseSnapshot
  readonly socketPath: string
  readonly instance: string
  readonly serverURL: string
  readonly stop: () => void
}

export type ManagementLeaseOptions = {
  readonly registrationFile: string
  readonly password: string
  readonly instance: string
  readonly version: string
  readonly serverURL: string
  readonly database: PackageDatabase
  /** Independent host admission for the kernel-verified peer. Omission keeps management closed. */
  readonly admitDesktop?: (peer: {
    readonly pid: number
    readonly uid: number
    readonly executable: string
    readonly argv: readonly string[]
    readonly startTime: string
    readonly userData: string
  }) => boolean | Promise<boolean>
  readonly control?: (
    input: LifecycleCommand,
    assertCurrent: () => void,
    retire: () => void,
  ) => Promise<LifecycleResult>
  readonly ttlMs?: number
  readonly log?: (message: string, data?: Readonly<Record<string, unknown>>) => void
}

const MAX_TIMER_MS = 2_147_483_647
const DESKTOP_APP_IDS = ["ai.omnixa.desktop", "ai.omnixa.desktop.dev", "ai.omnixa.desktop.beta"] as const

const Registration = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  url: Schema.String,
  pid: Schema.Number,
  password: Schema.String,
})
const decodeRegistration = Schema.decodeUnknownOption(Schema.fromJsonString(Registration))

function readRegistration(file: string) {
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid?.()) return undefined
    const decoded = decodeRegistration(readFileSync(file, "utf8"))
    return decoded._tag === "Some" ? decoded.value : undefined
  } catch {
    return undefined
  }
}

function sameRegistration(
  file: string,
  expected: {
    readonly id: string
    readonly version: string
    readonly url: string
    readonly pid: number
    readonly password: string
  },
) {
  const found = readRegistration(file)
  return (
    found !== undefined &&
    found.id === expected.id &&
    found.version === expected.version &&
    found.url === expected.url &&
    found.pid === expected.pid &&
    found.password === expected.password
  )
}

function safeUnlinkSocket(socketPath: string, expected: { readonly dev: number; readonly ino: number }) {
  try {
    const stat = lstatSync(socketPath)
    if (!stat.isSocket() || stat.dev !== expected.dev || stat.ino !== expected.ino) return
    unlinkSync(socketPath)
  } catch {
    // Already gone or replaced; never unlink an unknown file.
  }
}

function readInode(fd: number): string | undefined {
  try {
    return /^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/self/fd/${fd}`))?.[1]
  } catch {
    return undefined
  }
}

function processInfo(pid: number) {
  const base = `/proc/${pid}`
  return {
    exe: (() => {
      try {
        return readlinkSync(`${base}/exe`)
      } catch {
        return undefined
      }
    })(),
    cmdline: (() => {
      try {
        return readFileSync(`${base}/cmdline`, "utf8").split("\0").filter(Boolean)
      } catch {
        return []
      }
    })(),
    startTime: (() => {
      try {
        const stat = readFileSync(base + "/stat", "utf8")
        const fields = stat
          .slice(stat.lastIndexOf(")") + 2)
          .trim()
          .split(/\s+/)
        const start = fields[19]
        return fields[0] && !["Z", "X", "x"].includes(fields[0]) && start && /^\d+$/.test(start)
          ? "proc:" + start
          : undefined
      } catch {
        return undefined
      }
    })(),
    uid: (() => {
      try {
        return /^Uid:\s+(\d+)/m.exec(readFileSync(`${base}/status`, "utf8"))?.[1]
      } catch {
        return undefined
      }
    })(),
  }
}

function fdsOwnedBy(pid: number, inode: string): readonly number[] {
  const fds: number[] = []
  try {
    for (const name of readdirSync(`/proc/${pid}/fd`)) {
      try {
        if (readlinkSync(`/proc/${pid}/fd/${name}`) === `socket:[${inode}]`) fds.push(Number(name))
      } catch {
        // fd closed while scanning
      }
    }
  } catch {
    // process gone or unreadable
  }
  return fds
}

/** Processes owning the peer socket inode `ss` reports for the client end. */
function peerOwners(peerInode: string): readonly { readonly pid: number; readonly uid: number }[] {
  const owners: { pid: number; uid: number }[] = []
  try {
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue
      const pid = Number(name)
      if (pid === process.pid) continue
      if (fdsOwnedBy(pid, peerInode).length === 0) continue
      const uid = processInfo(pid).uid
      if (uid === undefined) continue
      owners.push({ pid, uid: Number(uid) })
    }
  } catch {
    // /proc unavailable
  }
  return owners
}

/** Expected Chromium profiles constrain the admitted peer's scope; they do not establish trust. */
function expectedDesktopUserData() {
  const config = process.env.XDG_CONFIG_HOME
  const home = process.env.HOME
  const roots = [config, home === undefined || home === "" ? undefined : path.join(home, ".config")].filter(
    (value): value is string => value !== undefined && path.isAbsolute(value),
  )
  return [...new Set(roots.flatMap((root) => DESKTOP_APP_IDS.map((id) => path.join(root, id))))]
}

function connectedPeer(socket: Socket, socketPath: string, desktopPID: number) {
  const fd = managementLeaseSocketFD(socket)
  if (fd === undefined) return { ok: false, reason: "peer_unverified" } as const
  const localInode = readInode(fd)
  if (localInode === undefined) return { ok: false, reason: "peer_unverified" } as const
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
    return { ok: false, reason: "ss_unavailable" } as const
  }
  const row = rows.find((candidate) => candidate.localInode === localInode)
  if (row === undefined || row.serverPID !== process.pid || row.serverFD !== fd)
    return { ok: false, reason: "peer_unverified" } as const
  const owners = peerOwners(row.peerInode)
  // An inherited descriptor does not replace the declared Desktop's own descriptor.
  const owner = owners.find((candidate) => candidate.pid === desktopPID)
  if (owner === undefined || owners.some((candidate) => candidate.uid !== process.getuid?.()))
    return { ok: false, reason: "peer_unverified" } as const
  return { ok: true, peer: owner, localInode, peerInode: row.peerInode, serverFD: fd } as const
}

function desktopPeer(hello: ManagementLeaseHello, peer: { readonly pid: number; readonly uid: number }) {
  if (peer.uid !== process.getuid?.() || hello.desktop.pid !== peer.pid) return "desktop_peer_mismatch"
  const info = processInfo(peer.pid)
  if (info.uid !== String(peer.uid) || !info.exe || !info.startTime || info.cmdline.length === 0)
    return "desktop_proc_unavailable"
  if (hello.desktop.hostname !== hostname()) return "desktop_hostname_mismatch"
  if (hello.desktop.username !== userInfo().username) return "desktop_user_mismatch"
  if (!expectedDesktopUserData().includes(hello.desktop.userData)) return "desktop_directory_mismatch"
  try {
    const lock = path.join(hello.desktop.userData, "SingletonLock")
    if (!lstatSync(lock).isSymbolicLink()) return "desktop_lock_type"
    // Chromium's ProcessSingleton uses <hostname>-<pid>; it does not include the username.
    if (readlinkSync(lock) !== hello.desktop.hostname + "-" + peer.pid) return "desktop_lock_mismatch"
  } catch {
    return "desktop_lock_missing"
  }
  return {
    pid: peer.pid,
    uid: peer.uid,
    executable: info.exe,
    argv: info.cmdline,
    startTime: info.startTime,
    userData: hello.desktop.userData,
  }
}

export function createManagementLease(options: ManagementLeaseOptions): ManagementLeaseSource {
  const ttlMs = Math.min(options.ttlMs ?? MANAGEMENT_LEASE_DEFAULT_TTL_MS, MANAGEMENT_LEASE_MAX_TTL_MS)
  const log = options.log ?? (() => undefined)
  const directory = path.join(path.dirname(options.registrationFile), "management")
  const socketPath = path.join(directory, `${options.instance}.sock`)

  let closed = false
  let failureReason: ManagementLeaseReason | undefined
  let server: Server | undefined
  let serverIdentity: { readonly dev: number; readonly ino: number } | undefined
  let current: (IssuedManagementLease & { readonly connection: Socket }) | undefined
  let handshake: { readonly connection: Socket; readonly timer: NodeJS.Timeout; readonly deadline: number } | undefined
  let poll: NodeJS.Timeout | undefined
  let expiry: NodeJS.Timeout | undefined
  let rootsFingerprint = ""

  const registration = () =>
    sameRegistration(options.registrationFile, {
      id: options.instance,
      version: options.version,
      url: options.serverURL,
      pid: process.pid,
      password: options.password,
    })

  const detach = () => {
    if (expiry !== undefined) {
      clearTimeout(expiry)
      expiry = undefined
    }
    const lease = current
    current = undefined
    return lease
  }

  const revokeCurrent = () => {
    const lease = detach()
    if (lease === undefined) return
    try {
      lease.connection.destroy()
    } catch {
      // connection already closed
    }
  }

  const stopListening = () => {
    if (server !== undefined) {
      const active = server
      server = undefined
      try {
        active.close()
      } catch {
        // already closed
      }
    }
    if (serverIdentity !== undefined) {
      safeUnlinkSocket(socketPath, serverIdentity)
      serverIdentity = undefined
    }
  }

  let failure: ManagementLeaseReason | undefined
  const fail = (reason: ManagementLeaseReason) => {
    if (failureReason !== undefined) return
    failureReason = reason
    failure = reason
    log("management lease unavailable", { reason })
    if (poll !== undefined) {
      clearInterval(poll)
      poll = undefined
    }
    if (handshake !== undefined) {
      clearTimeout(handshake.timer)
      try {
        handshake.connection.destroy()
      } catch {
        // already gone
      }
      handshake = undefined
    }
    revokeCurrent()
    stopListening()
  }

  const deny = (connection: Socket, reason: ManagementLeaseReason) => {
    const denied: ManagementLeaseDenied = { v: 1, type: "denied", reason }
    try {
      connection.end(encodeManagementLeaseFrame(denied))
    } catch {
      connection.destroy()
    }
  }

  const issue = async (hello: ManagementLeaseHello, socket: Socket): Promise<ManagementLeaseReason | undefined> => {
    const connected = connectedPeer(socket, socketPath, hello.desktop.pid)
    if (!connected.ok) return connected.reason
    const desktop = desktopPeer(hello, connected.peer)
    if (typeof desktop === "string") {
      log("management lease unavailable", { reason: desktop })
      return "desktop_identity_unverified"
    }
    let directories: readonly string[]
    try {
      directories = options.database.activeRoots()
    } catch {
      return "database_lost"
    }
    const admitted = await Promise.resolve()
      .then(() => options.admitDesktop?.(desktop))
      .catch(() => {
        log("management lease unavailable", { reason: "desktop_verifier_error" })
        return false
      })
    if (!admitted) return "desktop_identity_unverified"
    // Admission hashes packaged files asynchronously. A result belongs only to this still-live
    // handshake, with the same process, connection, and authoritative scope that it inspected.
    if (
      closed ||
      failureReason !== undefined ||
      current !== undefined ||
      handshake?.connection !== socket ||
      socket.destroyed ||
      socket.readableEnded ||
      socket.writableEnded
    )
      return "connection_closed"
    if (Date.now() >= handshake.deadline) return "handshake_timeout"
    if (!registration()) return "registration_invalid"
    if (!options.database.owns() || !options.database.lockHeld()) return "database_lost"
    try {
      if (options.database.activeRoots().join("\0") !== directories.join("\0")) return "server_rejected"
      const directoryStat = lstatSync(directory)
      const socketStat = lstatSync(socketPath)
      if (
        !directoryStat.isDirectory() ||
        (directoryStat.mode & 0o777) !== 0o700 ||
        directoryStat.uid !== process.getuid?.() ||
        !socketStat.isSocket() ||
        (socketStat.mode & 0o777) !== 0o600 ||
        socketStat.uid !== process.getuid?.() ||
        socketStat.dev !== serverIdentity?.dev ||
        socketStat.ino !== serverIdentity?.ino
      )
        return "socket_unsafe"
    } catch {
      return "database_lost"
    }
    const finalConnection = connectedPeer(socket, socketPath, hello.desktop.pid)
    if (!finalConnection.ok) return finalConnection.reason
    if (
      finalConnection.peer.pid !== connected.peer.pid ||
      finalConnection.peer.uid !== connected.peer.uid ||
      finalConnection.localInode !== connected.localInode ||
      finalConnection.peerInode !== connected.peerInode ||
      finalConnection.serverFD !== connected.serverFD
    )
      return "peer_unverified"
    const finalDesktop = desktopPeer(hello, finalConnection.peer)
    if (
      typeof finalDesktop === "string" ||
      finalDesktop.executable !== desktop.executable ||
      finalDesktop.startTime !== desktop.startTime ||
      finalDesktop.argv.length !== desktop.argv.length ||
      !finalDesktop.argv.every((argument, index) => argument === desktop.argv[index])
    ) {
      log("management lease unavailable", { reason: "desktop_identity_changed" })
      return "desktop_identity_unverified"
    }
    if (Date.now() >= handshake.deadline) return "handshake_timeout"
    const secret = randomBytes(32)
    const { readKey, executionKey } = deriveManagementLeaseKeys(secret)
    const leaseID = randomUUID()
    const expiresAt = Date.now() + ttlMs
    if (hello.v === 2 && !options.control) return "server_rejected"
    const lifecycle = hello.v === 2 ? { lifecycleKey: randomBytes(32).toString("base64url") } : {}
    const grant: ManagementLeaseGrant = {
      v: hello.v,
      ...lifecycle,
      type: "lease",
      instance: options.instance,
      serverPID: process.pid,
      serverVersion: options.version,
      serverURL: options.serverURL,
      leaseID,
      key: readKey,
      executionKey,
      directories,
      expiresAt,
      nonce: hello.nonce,
    }
    const encoded = encodeManagementLeaseFrame(grant)
    if (Buffer.byteLength(encoded) > MANAGEMENT_LEASE_MAX_FRAME_BYTES) return "frame_too_large"
    current = {
      instance: options.instance,
      leaseID,
      readKey,
      executionKey,
      directories,
      expiresAt,
      connection: socket,
      ...lifecycle,
    }
    rootsFingerprint = directories.join("\0")
    try {
      socket.write(encoded)
    } catch {
      revokeCurrent()
      return undefined
    }
    expiry = setTimeout(
      () => {
        if (current?.leaseID === leaseID) revokeCurrent()
      },
      Math.min(Math.max(0, expiresAt - Date.now()), MAX_TIMER_MS),
    )
    log("management lease issued", { leaseID })
    return undefined
  }

  const handleConnection = (socket: Socket) => {
    if (closed || failureReason !== undefined || current !== undefined || handshake !== undefined) {
      deny(socket, "lease_active")
      return
    }
    if (!registration() || !options.database.owns()) {
      deny(socket, !registration() ? "registration_invalid" : "database_lost")
      return
    }
    socket.setEncoding("utf8")
    let buffer = ""
    let settled = false
    let received = false
    const clearHandshake = () => {
      if (handshake?.connection === socket) {
        clearTimeout(handshake.timer)
        handshake = undefined
      }
    }
    const deadline = Date.now() + MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      clearHandshake()
      deny(socket, "handshake_timeout")
    }, MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS)
    handshake = { connection: socket, timer, deadline }
    socket.on("close", () => {
      settled = true
      clearHandshake()
      if (current?.connection === socket) revokeCurrent()
    })
    socket.on("error", () => {
      settled = true
      clearHandshake()
      if (current?.connection === socket) revokeCurrent()
      socket.destroy()
    })
    socket.on("end", () => {
      // A half-closed peer cannot hold a lease; drop it even before the local close completes.
      settled = true
      clearHandshake()
      if (current?.connection === socket) revokeCurrent()
    })
    let working = false
    const handleControl = async (lease: NonNullable<typeof current>, line: string) => {
      const frame = decodeLifecycleFrame(line)
      if (!options.control || frame?.type !== "control" || frame.leaseID !== lease.leaseID) {
        socket.destroy()
        return
      }
      const until = Math.min(lease.expiresAt, Date.now() + MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS)
      const timeout = setTimeout(() => socket.destroy(), Math.max(0, until - Date.now()))
      const assertCurrent = () => {
        check()
        if (current !== lease || socket.destroyed || socket.readableEnded || Date.now() >= until)
          throw new Error("connectionChanged")
      }
      // Target mutations retire credentials synchronously at commit. Preserve only the socket
      // until the matching final acknowledgement has been written, never a usable stale grant.
      let retired = false
      const retire = () => {
        if (current !== lease) throw new Error("connectionChanged")
        detach()
        retired = true
      }
      const reply = { v: 2, id: frame.id, leaseID: lease.leaseID } as const
      const refused: LifecycleFrame = { ...reply, type: "refused" }
      let response: LifecycleFrame = refused
      try {
        assertCurrent()
        const result = await options.control(frame.command, assertCurrent, retire)
        if (!retired) assertCurrent()
        if (retired !== (result.action === "register" || result.action === "withdraw"))
          throw new Error("protocol_error")
        response = { ...reply, type: "result", result }
      } catch {
        // No storage, path, authorization or process details are reflected on a failed control.
      } finally {
        clearTimeout(timeout)
      }
      if (socket.destroyed || Date.now() >= until || (!retired && current !== lease)) {
        socket.destroy()
        return
      }
      const encoded = JSON.stringify(response) + "\n"
      const data =
        Buffer.byteLength(encoded) <= MANAGEMENT_LEASE_MAX_FRAME_BYTES ? encoded : JSON.stringify(refused) + "\n"
      if (retired) socket.end(data)
      else socket.write(data)
    }
    socket.on("data", (chunk: string) => {
      if (settled && current?.connection === socket && current.lifecycleKey) {
        buffer += chunk
        if (working || Buffer.byteLength(buffer) > MANAGEMENT_LEASE_MAX_FRAME_BYTES) {
          socket.destroy()
          return
        }
        const newline = buffer.indexOf("\n")
        if (newline < 0) return
        if (newline !== buffer.length - 1) {
          socket.destroy()
          return
        }
        const line = buffer.slice(0, newline)
        buffer = ""
        working = true
        void handleControl(current, line)
          .catch(() => socket.destroy())
          .finally(() => {
            working = false
          })
        return
      }
      if (settled || received) {
        // Extra bytes also cancel admission while its asynchronous verifier is still running.
        settled = true
        clearHandshake()
        // A v1 lease is handshake-only.
        if (current?.connection === socket) revokeCurrent()
        socket.destroy()
        return
      }
      buffer += chunk
      if (Buffer.byteLength(buffer, "utf8") > MANAGEMENT_LEASE_MAX_FRAME_BYTES) {
        settled = true
        clearHandshake()
        deny(socket, "frame_too_large")
        return
      }
      const newline = buffer.indexOf("\n")
      if (newline === -1) return
      const line = buffer.slice(0, newline)
      const rest = buffer.slice(newline + 1)
      buffer = ""
      received = true
      const frame = decodeManagementLeaseFrame(line)
      if (
        frame === undefined ||
        frame.type !== "hello" ||
        rest.length !== 0 ||
        frame.instance !== options.instance ||
        frame.serverPID !== process.pid ||
        frame.serverURL !== options.serverURL
      ) {
        settled = true
        clearHandshake()
        deny(socket, "protocol_error")
        return
      }
      void issue(frame, socket).then(
        (reason) => {
          if (settled) return
          settled = true
          clearHandshake()
          if (reason !== undefined) deny(socket, reason)
        },
        () => {
          if (settled) return
          settled = true
          clearHandshake()
          deny(socket, "internal")
        },
      )
    })
  }

  const check = () => {
    if (closed || failureReason !== undefined) return
    if (!registration()) {
      fail("registration_invalid")
      return
    }
    if (!options.database.owns()) {
      fail("database_lost")
      return
    }
    let roots: readonly string[]
    try {
      roots = options.database.activeRoots()
    } catch {
      fail("database_lost")
      return
    }
    const fingerprint = roots.join("\0")
    if (fingerprint !== rootsFingerprint) {
      // A changed scope revokes the current lease; the Desktop must handshake again.
      revokeCurrent()
      rootsFingerprint = fingerprint
    }
  }

  const start = () => {
    if (process.platform !== "linux") {
      fail("peer_unverified")
      return
    }
    if (Buffer.byteLength(socketPath, "utf8") > MANAGEMENT_LEASE_MAX_SOCKET_PATH_BYTES) {
      fail("socket_path_too_long")
      return
    }
    if (/\s/.test(socketPath)) {
      // `ss` row parsing requires a whitespace-free socket path.
      fail("socket_unsafe")
      return
    }
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      const dirStat = lstatSync(directory)
      if (!dirStat.isDirectory() || (dirStat.mode & 0o777) !== 0o700 || dirStat.uid !== process.getuid?.()) {
        fail("socket_unsafe")
        return
      }
      if (existsSync(socketPath)) {
        fail("socket_exists")
        return
      }
    } catch {
      fail("socket_unsafe")
      return
    }
    if (!options.database.owns() || !options.database.lockHeld()) {
      fail("database_lost")
      return
    }
    const created = createServer((socket) => handleConnection(socket))
    server = created
    created.on("error", () => fail("socket_unsafe"))
    try {
      created.listen(socketPath, () => {
        try {
          chmodSync(socketPath, 0o600)
          const stat = lstatSync(socketPath)
          if (!stat.isSocket()) {
            fail("socket_unsafe")
            return
          }
          serverIdentity = { dev: stat.dev, ino: stat.ino }
          rootsFingerprint = options.database.activeRoots().join("\0")
        } catch {
          fail("socket_unsafe")
          return
        }
        poll = setInterval(check, 1_000)
      })
    } catch {
      fail("socket_unsafe")
    }
  }

  start()

  return {
    snapshot: () => {
      // Authorization reads must observe revocation before use; the timer only cleans idle leases.
      check()
      if (closed) return { active: false, reason: "registration_invalid" }
      if (failure !== undefined) return { active: false, reason: failure }
      const lease = current
      if (lease === undefined || lease.expiresAt <= Date.now()) return { active: false }
      return {
        active: true,
        lease: {
          instance: lease.instance,
          leaseID: lease.leaseID,
          readKey: lease.readKey,
          executionKey: lease.executionKey,
          ...(lease.lifecycleKey ? { lifecycleKey: lease.lifecycleKey } : {}),
          directories: lease.directories,
          expiresAt: lease.expiresAt,
        },
      }
    },
    socketPath,
    instance: options.instance,
    serverURL: options.serverURL,
    stop: () => {
      if (closed) return
      closed = true
      if (poll !== undefined) {
        clearInterval(poll)
        poll = undefined
      }
      if (handshake !== undefined) {
        clearTimeout(handshake.timer)
        try {
          handshake.connection.destroy()
        } catch {
          // already gone
        }
        handshake = undefined
      }
      revokeCurrent()
      stopListening()
    },
  }
}
