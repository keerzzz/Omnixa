import { createHmac } from "node:crypto"
import { Schema } from "effect"

/**
 * Private handoff between a Desktop main process and an ordinary local service.
 * Frames are single JSON lines over a filesystem Unix socket owned by the service.
 * Only the two process owners ever receive the lease keys; they never reach the renderer,
 * the bridge, logs, or disk.
 */
export const MANAGEMENT_LEASE_VERSION = 1 as const
export const MANAGEMENT_LEASE_MAX_FRAME_BYTES = 8 * 1024
export const MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS = 5_000
export const MANAGEMENT_LEASE_DEFAULT_TTL_MS = 60 * 60 * 1000
export const MANAGEMENT_LEASE_MAX_TTL_MS = 2 * 60 * 60 * 1000
/** Linux `sun_path` holds 108 bytes including the trailing NUL. */
export const MANAGEMENT_LEASE_MAX_SOCKET_PATH_BYTES = 107

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const absolutePath = text(16_384)
const secret = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/))
const identifier = text(256)
const nonce = text(128)

export const ManagementLeaseDesktop = Schema.Struct({
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  userData: absolutePath,
  hostname: identifier,
  username: identifier,
})
export type ManagementLeaseDesktop = typeof ManagementLeaseDesktop.Type

export const ManagementLeaseHello = Schema.Struct({
  v: Schema.Literals([1, 2]),
  type: Schema.Literal("hello"),
  instance: identifier,
  serverPID: Schema.Int.check(Schema.isGreaterThan(0)),
  serverURL: absolutePath,
  nonce,
  desktop: ManagementLeaseDesktop,
})
export type ManagementLeaseHello = typeof ManagementLeaseHello.Type

export const ManagementLeaseGrant = Schema.Struct({
  v: Schema.Literals([1, 2]),
  type: Schema.Literal("lease"),
  instance: identifier,
  serverPID: Schema.Int.check(Schema.isGreaterThan(0)),
  serverVersion: Schema.String,
  serverURL: absolutePath,
  leaseID: identifier,
  key: secret,
  executionKey: secret,
  lifecycleKey: Schema.optionalKey(secret),
  directories: Schema.Array(absolutePath),
  expiresAt: Schema.Int,
  nonce,
})
export type ManagementLeaseGrant = typeof ManagementLeaseGrant.Type

export const ManagementLeaseDenied = Schema.Struct({
  v: Schema.Literal(1),
  type: Schema.Literal("denied"),
  reason: identifier,
})
export type ManagementLeaseDenied = typeof ManagementLeaseDenied.Type

export const ManagementLeaseFrame = Schema.Union([ManagementLeaseHello, ManagementLeaseGrant, ManagementLeaseDenied])
export type ManagementLeaseFrame = typeof ManagementLeaseFrame.Type

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(ManagementLeaseFrame), {
  onExcessProperty: "error",
})

export function decodeManagementLeaseFrame(line: string): ManagementLeaseFrame | undefined {
  const decoded = decodeFrame(line)
  return decoded._tag === "Some" ? decoded.value : undefined
}

export function encodeManagementLeaseFrame(frame: ManagementLeaseFrame): string {
  return JSON.stringify(frame) + "\n"
}

/** Domain-separated read and execution keys from one per-lease secret. Neither key derives the other. */
export function deriveManagementLeaseKeys(secret: Uint8Array) {
  const derive = (purpose: "read" | "execution") =>
    createHmac("sha256", secret).update(`omnixa-management-lease\n${purpose}`).digest("base64url")
  return { readKey: derive("read"), executionKey: derive("execution") }
}

/** One connected row from `ss -xep src <socketPath>`. */
export type UnixSocketRow = {
  readonly localInode: string
  readonly peerInode: string
  readonly serverPID: number
  readonly serverFD: number
}

/**
 * Parse connected Unix-socket rows for the exact socket path. Inodes are read backwards from the
 * `users:` column so the path itself may contain arbitrary characters.
 */
export function parseUnixSocketRows(output: string, socketPath: string): readonly UnixSocketRow[] {
  const rows: UnixSocketRow[] = []
  for (const line of output.split("\n")) {
    if (!line.includes(socketPath)) continue
    const tokens = line.trim().split(/\s+/)
    const users = tokens.findIndex((token) => token.startsWith("users:"))
    if (users < 4) continue
    const localInode = tokens[users - 3]
    const peerInode = tokens[users - 1]
    if (localInode === undefined || peerInode === undefined) continue
    if (!/^\d+$/.test(localInode) || !/^\d+$/.test(peerInode)) continue
    const usersToken = tokens.slice(users).join(" ")
    const pid = /pid=(\d+)/.exec(usersToken)?.[1]
    const fd = /fd=(\d+)/.exec(usersToken)?.[1]
    if (pid === undefined || fd === undefined) continue
    rows.push({ localInode, peerInode, serverPID: Number(pid), serverFD: Number(fd) })
  }
  return rows
}

/**
 * Read the OS descriptor of a connected Node/Bun socket for `/proc` inode verification.
 * `_handle` is not part of the public Node typings, so inspect it without a type assertion.
 */
export function managementLeaseSocketFD(socket: unknown): number | undefined {
  if (typeof socket !== "object" || socket === null || !("_handle" in socket)) return undefined
  const handle = socket._handle
  if (typeof handle !== "object" || handle === null || !("fd" in handle)) return undefined
  const fd = handle.fd
  return typeof fd === "number" && Number.isInteger(fd) && fd >= 0 ? fd : undefined
}

/** Fixed, non-secret reason codes shared by both handshake peers. */
export const ManagementLeaseReason = Schema.Literals([
  "lease_active",
  "desktop_identity_unverified",
  "peer_unverified",
  "registration_invalid",
  "database_lost",
  "protocol_error",
  "frame_too_large",
  "handshake_timeout",
  "socket_path_too_long",
  "socket_unsafe",
  "socket_exists",
  "ss_unavailable",
  "internal",
  "socket_missing",
  "server_identity_unverified",
  "lease_expired",
  "connection_closed",
  "server_rejected",
])
export type ManagementLeaseReason = typeof ManagementLeaseReason.Type
