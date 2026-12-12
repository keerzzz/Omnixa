// Candidate 1 external Chrome/Edge bridge: stateless 127.0.0.1 HTTP /ping + single-use pairing code /pair +
// authenticated RFC 6455 WebSocket /ws with pinned Origin, SHA-256 Bearer token verification, and revocation.
// Zero Electron imports so it runs identically in Electron Main and under Bun unit tests.

import crypto from "node:crypto"
import http from "node:http"
import type { Duplex } from "node:stream"

const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
const MAX_FRAME_BYTES = 16 * 1024 * 1024
const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1_000
const DEFAULT_RPC_TIMEOUT_MS = 30_000

export interface PairedCredential {
  readonly extensionInstanceID: string
  readonly tokenHash: string
  readonly origin: string
  readonly createdAt: number
}

export interface CredentialStore {
  list(): readonly PairedCredential[]
  save(credential: PairedCredential): void
  remove(extensionInstanceID: string): boolean
  clear(): void
}

export function createMemoryCredentialStore(): CredentialStore {
  const rows = new Map<string, PairedCredential>()
  return {
    list: () => [...rows.values()],
    save: (credential) => {
      rows.set(credential.extensionInstanceID, credential)
    },
    remove: (extensionInstanceID) => rows.delete(extensionInstanceID),
    clear: () => rows.clear(),
  }
}

export interface BridgeChromeTab {
  readonly chromeTabId: number
  readonly windowId: number
  readonly url: string
  readonly title: string
  readonly active: boolean
  readonly loading?: boolean
  readonly canGoBack?: boolean
  readonly canGoForward?: boolean
  readonly omnixaOwned?: boolean
}

export type BridgeEvent =
  | { readonly type: "tabs.sync"; readonly tabs: readonly BridgeChromeTab[] }
  | {
      readonly type: "debugger.event"
      readonly chromeTabId: number
      readonly method: string
      readonly params: unknown
    }
  | {
      readonly type: "debugger.detached"
      readonly chromeTabId: number
      readonly reason: string
    }
  | { readonly type: "tab.closed"; readonly chromeTabId: number }

export type BridgeClientMessage =
  | { readonly type: "response"; readonly id: string; readonly ok: true; readonly result: unknown }
  | { readonly type: "response"; readonly id: string; readonly ok: false; readonly error: string }
  | ({ readonly type: "event" } & BridgeEvent)

export interface ExtensionBridgeOptions {
  /** Pinned extension origins allowed to ping, pair, and open WebSockets (e.g. chrome-extension://<id>). */
  readonly allowedOrigins: readonly string[]
  readonly port?: number
  readonly store?: CredentialStore
  readonly pairingTtlMs?: number
  readonly rpcTimeoutMs?: number
  readonly onEvent?: (event: BridgeEvent, extensionInstanceID: string) => void
  readonly onConnected?: (extensionInstanceID: string) => void
  readonly onDisconnected?: (extensionInstanceID: string, reason: string) => void
}

export interface ExtensionBridge {
  readonly port: number
  readonly instanceID: string
  readonly createPairingCode: () => { readonly code: string; readonly expiresAt: number }
  readonly listPaired: () => readonly PairedCredential[]
  readonly revoke: (extensionInstanceID: string) => boolean
  readonly revokeAll: () => void
  readonly connectedInstanceID: () => string | undefined
  readonly call: (method: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  readonly close: () => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseChromeTab(value: unknown): BridgeChromeTab | undefined {
  if (!isRecord(value)) return undefined
  if (
    typeof value.chromeTabId !== "number" ||
    typeof value.windowId !== "number" ||
    typeof value.url !== "string" ||
    typeof value.title !== "string" ||
    typeof value.active !== "boolean"
  ) {
    return undefined
  }
  return {
    chromeTabId: value.chromeTabId,
    windowId: value.windowId,
    url: value.url,
    title: value.title,
    active: value.active,
    ...(typeof value.loading === "boolean" ? { loading: value.loading } : {}),
    ...(typeof value.canGoBack === "boolean" ? { canGoBack: value.canGoBack } : {}),
    ...(typeof value.canGoForward === "boolean" ? { canGoForward: value.canGoForward } : {}),
    ...(typeof value.omnixaOwned === "boolean" ? { omnixaOwned: value.omnixaOwned } : {}),
  }
}

function parseBridgeEvent(value: Record<string, unknown>): BridgeEvent | undefined {
  if (value.type === "tabs.sync" && Array.isArray(value.tabs)) {
    const tabs = value.tabs.map(parseChromeTab).filter((item): item is BridgeChromeTab => item !== undefined)
    return { type: "tabs.sync", tabs }
  }
  if (value.type === "debugger.event" && typeof value.chromeTabId === "number" && typeof value.method === "string") {
    return {
      type: "debugger.event",
      chromeTabId: value.chromeTabId,
      method: value.method,
      params: value.params,
    }
  }
  if (value.type === "debugger.detached" && typeof value.chromeTabId === "number" && typeof value.reason === "string") {
    return {
      type: "debugger.detached",
      chromeTabId: value.chromeTabId,
      reason: value.reason,
    }
  }
  if (value.type === "tab.closed" && typeof value.chromeTabId === "number") {
    return { type: "tab.closed", chromeTabId: value.chromeTabId }
  }
  return undefined
}

interface PendingRpc {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly cleanup?: () => void
}

interface ActiveSocket {
  readonly extensionInstanceID: string
  readonly socket: Duplex
  readonly sendText: (payload: string) => void
  readonly close: (code?: number, reason?: string) => void
}

export class BridgeTransportLostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BridgeTransportLostError"
  }
}

function sha256Hex(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex")
}

function safeEqualHex(left: string, right: string) {
  const a = Buffer.from(left, "utf8")
  const b = Buffer.from(right, "utf8")
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  if (len < 126) {
    const header = Buffer.allocUnsafe(2)
    header[0] = 0x80 | opcode
    header[1] = len
    return Buffer.concat([header, payload])
  }
  if (len < 65_536) {
    const header = Buffer.allocUnsafe(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
    return Buffer.concat([header, payload])
  }
  const header = Buffer.allocUnsafe(10)
  header[0] = 0x80 | opcode
  header[1] = 127
  header.writeBigUInt64BE(BigInt(len), 2)
  return Buffer.concat([header, payload])
}

function extractBearerToken(req: http.IncomingMessage) {
  const authHeader = req.headers.authorization
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim()
    if (token.length > 0) return { token, subprotocol: undefined }
  }
  const rawProtocol = req.headers["sec-websocket-protocol"]
  if (typeof rawProtocol === "string") {
    const entries = rawProtocol.split(",").map((item) => item.trim())
    const authEntry = entries.find((item) => item.startsWith("omnixa.auth."))
    if (authEntry) {
      const token = authEntry.slice("omnixa.auth.".length)
      const subprotocol = entries.includes("omnixa.v1") ? "omnixa.v1" : undefined
      if (token.length > 0) return { token, subprotocol }
    }
  }
  return undefined
}

async function readJsonBody(req: http.IncomingMessage, maxBytes = 16_384): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) throw new Error("Request body too large")
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString("utf8")
  return JSON.parse(text)
}

export async function startExtensionBridge(options: ExtensionBridgeOptions): Promise<ExtensionBridge> {
  const allowedOrigins = new Set(options.allowedOrigins)
  const store = options.store ?? createMemoryCredentialStore()
  const pairingTtlMs = options.pairingTtlMs ?? DEFAULT_PAIRING_TTL_MS
  const rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS
  const instanceID = `desktop_${crypto.randomUUID()}`

  const pairingCodes = new Map<string, { readonly expiresAt: number }>()
  const pending = new Map<string, PendingRpc>()
  let activeSocket: ActiveSocket | undefined

  const failPending = (reason: string) => {
    const entries = [...pending.values()]
    pending.clear()
    const error = new BridgeTransportLostError(reason)
    for (const item of entries) {
      clearTimeout(item.timer)
      item.cleanup?.()
      item.reject(error)
    }
  }

  const verifyOrigin = (origin: string | undefined): origin is string =>
    origin !== undefined && allowedOrigins.has(origin)

  const matchCredential = (token: string, origin: string) => {
    const hash = sha256Hex(token)
    return store.list().find((row) => row.origin === origin && safeEqualHex(row.tokenHash, hash))
  }

  const handleMessage = (raw: string, extensionInstanceID: string) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!isRecord(parsed)) return
    if (parsed.type === "response" && typeof parsed.id === "string") {
      const entry = pending.get(parsed.id)
      if (!entry) return
      pending.delete(parsed.id)
      clearTimeout(entry.timer)
      entry.cleanup?.()
      if (parsed.ok === true) {
        entry.resolve(parsed.result)
        return
      }
      entry.reject(new Error(typeof parsed.error === "string" ? parsed.error : "Extension command failed"))
      return
    }
    if (parsed.type === "event" && isRecord(parsed.event)) {
      const event = parseBridgeEvent(parsed.event)
      if (event) options.onEvent?.(event, extensionInstanceID)
      return
    }
    const event = parseBridgeEvent(parsed)
    if (event) options.onEvent?.(event, extensionInstanceID)
  }

  const attachSocket = (socket: Duplex, extensionInstanceID: string) => {
    if (activeSocket) {
      const previous = activeSocket
      activeSocket = undefined
      failPending("External browser extension connection was replaced; in-flight outcome is unknown.")
      previous.close(4001, "replaced")
    }

    let socketClosed = false
    let disconnected = false
    let buffer: Buffer = Buffer.alloc(0)
    let fragments: Buffer[] = []
    let fragmentOpcode = 0

    const sendText = (payload: string) => {
      if (socketClosed || socket.destroyed || socket.writableEnded) return
      socket.write(encodeWsFrame(0x1, Buffer.from(payload, "utf8")))
    }

    const closeSocket = (code = 1000, reason = "") => {
      if (socketClosed) return
      socketClosed = true
      if (!socket.destroyed && !socket.writableEnded) {
        const reasonBytes = Buffer.from(reason, "utf8")
        const payload = Buffer.allocUnsafe(2 + reasonBytes.length)
        payload.writeUInt16BE(code, 0)
        reasonBytes.copy(payload, 2)
        socket.write(encodeWsFrame(0x8, payload))
        socket.end()
      }
    }

    const onDisconnect = (reason: string) => {
      if (disconnected) return
      disconnected = true
      if (activeSocket?.socket === socket) {
        activeSocket = undefined
        failPending(
          `External browser extension disconnected (${reason}); in-flight command outcome is unknown and must not be automatically replayed.`,
        )
        options.onDisconnected?.(extensionInstanceID, reason)
      }
    }

    const current: ActiveSocket = { extensionInstanceID, socket, sendText, close: closeSocket }
    activeSocket = current
    options.onConnected?.(extensionInstanceID)

    socket.on("data", (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])
      while (buffer.length >= 2) {
        const first = buffer.readUInt8(0)
        const second = buffer.readUInt8(1)
        const fin = (first & 0x80) !== 0
        const opcode = first & 0x0f
        const masked = (second & 0x80) !== 0
        if (!masked) {
          closeSocket(1002, "unmasked frame")
          onDisconnect("protocol_error")
          return
        }
        let length = second & 0x7f
        let offset = 2
        if (length === 126) {
          if (buffer.length < 4) return
          length = buffer.readUInt16BE(2)
          offset = 4
        } else if (length === 127) {
          if (buffer.length < 10) return
          const big = buffer.readBigUInt64BE(2)
          if (big > BigInt(MAX_FRAME_BYTES)) {
            closeSocket(1009, "frame too large")
            onDisconnect("frame_too_large")
            return
          }
          length = Number(big)
          offset = 10
        }
        if (length > MAX_FRAME_BYTES) {
          closeSocket(1009, "frame too large")
          onDisconnect("frame_too_large")
          return
        }
        if (buffer.length < offset + 4 + length) return
        const mask = buffer.subarray(offset, offset + 4)
        const payload = Buffer.allocUnsafe(length)
        for (let i = 0; i < length; i++) {
          payload[i] = buffer.readUInt8(offset + 4 + i) ^ mask.readUInt8(i & 3)
        }
        buffer = buffer.subarray(offset + 4 + length)

        if (opcode === 0x8) {
          closeSocket(1000, "closed")
          onDisconnect("client_closed")
          return
        }
        if (opcode === 0x9) {
          if (!socket.destroyed) socket.write(encodeWsFrame(0xa, payload))
          continue
        }
        if (opcode === 0xa) continue

        if (opcode === 0x1 || opcode === 0x2) {
          fragmentOpcode = opcode
          fragments = [payload]
        } else if (opcode === 0x0) {
          fragments.push(payload)
        } else {
          continue
        }

        if (fin && fragmentOpcode === 0x1) {
          const text = Buffer.concat(fragments).toString("utf8")
          fragments = []
          fragmentOpcode = 0
          handleMessage(text, extensionInstanceID)
        }
      }
    })

    socket.on("close", () => onDisconnect("socket_closed"))
    socket.on("error", () => onDisconnect("socket_error"))
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin
    const urlPath = (req.url ?? "/").split("?")[0]

    if (req.method === "OPTIONS") {
      if (!verifyOrigin(origin)) {
        res.writeHead(403).end("Forbidden origin")
        return
      }
      res.writeHead(204, {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
        vary: "Origin",
      })
      res.end()
      return
    }

    if (req.method === "GET" && urlPath === "/ping") {
      if (!verifyOrigin(origin)) {
        res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "forbidden_origin" }))
        return
      }
      res.writeHead(200, {
        "content-type": "application/json",
        "access-control-allow-origin": origin,
        "cache-control": "no-store",
        vary: "Origin",
      })
      res.end(
        JSON.stringify({
          ok: true,
          protocol: "omnixa-chrome-bridge",
          version: 1,
          instanceID,
          paired: store.list().some((row) => row.origin === origin),
        }),
      )
      return
    }

    if (req.method === "POST" && urlPath === "/pair") {
      if (!verifyOrigin(origin)) {
        res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "forbidden_origin" }))
        return
      }
      void readJsonBody(req)
        .then((body) => {
          if (!body || typeof body !== "object") {
            res.writeHead(400, {
              "content-type": "application/json",
              "access-control-allow-origin": origin,
              vary: "Origin",
            })
            res.end(JSON.stringify({ error: "invalid_body" }))
            return
          }
          const pairingCode =
            "pairingCode" in body && typeof body.pairingCode === "string" ? body.pairingCode.trim() : ""
          const extensionInstanceID =
            "extensionInstanceID" in body && typeof body.extensionInstanceID === "string"
              ? body.extensionInstanceID.trim()
              : ""
          if (!pairingCode || !extensionInstanceID || extensionInstanceID.length > 128) {
            res.writeHead(400, {
              "content-type": "application/json",
              "access-control-allow-origin": origin,
              vary: "Origin",
            })
            res.end(JSON.stringify({ error: "invalid_pairing_input" }))
            return
          }
          const entry = pairingCodes.get(pairingCode)
          // Single-use: consume immediately regardless of expiry.
          pairingCodes.delete(pairingCode)
          if (!entry || entry.expiresAt < Date.now()) {
            res.writeHead(401, {
              "content-type": "application/json",
              "access-control-allow-origin": origin,
              vary: "Origin",
            })
            res.end(JSON.stringify({ error: "invalid_or_expired_pairing_code" }))
            return
          }
          const bearerToken = crypto.randomBytes(32).toString("base64url")
          store.save({
            extensionInstanceID,
            tokenHash: sha256Hex(bearerToken),
            origin,
            createdAt: Date.now(),
          })
          res.writeHead(200, {
            "content-type": "application/json",
            "access-control-allow-origin": origin,
            "cache-control": "no-store",
            vary: "Origin",
          })
          res.end(JSON.stringify({ extensionInstanceID, bearerToken, instanceID }))
        })
        .catch(() => {
          res.writeHead(400, {
            "content-type": "application/json",
            "access-control-allow-origin": origin,
            vary: "Origin",
          })
          res.end(JSON.stringify({ error: "invalid_json" }))
        })
      return
    }

    res.writeHead(404).end("Not found")
  })

  server.on("upgrade", (req, socket) => {
    const rejectUpgrade = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    }
    const urlPath = (req.url ?? "/").split("?")[0]
    if (urlPath !== "/ws") {
      rejectUpgrade("404 Not Found")
      return
    }
    const origin = req.headers.origin
    if (!verifyOrigin(origin)) {
      rejectUpgrade("403 Forbidden")
      return
    }
    const auth = extractBearerToken(req)
    if (!auth) {
      rejectUpgrade("401 Unauthorized")
      return
    }
    const matched = matchCredential(auth.token, origin)
    if (!matched) {
      rejectUpgrade("401 Unauthorized")
      return
    }
    const key = req.headers["sec-websocket-key"]
    if (typeof key !== "string" || key.length === 0) {
      rejectUpgrade("400 Bad Request")
      return
    }
    const accept = crypto
      .createHash("sha1")
      .update(key + WS_MAGIC)
      .digest("base64")
    const headers = [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      ...(auth.subprotocol ? [`Sec-WebSocket-Protocol: ${auth.subprotocol}`] : []),
      "",
      "",
    ].join("\r\n")
    socket.write(headers)
    attachSocket(socket, matched.extensionInstanceID)
  })

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject)
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address()
      if (!address || typeof address !== "object") {
        reject(new Error("Failed to bind extension bridge port"))
        return
      }
      resolve(address.port)
    })
  })

  return {
    port,
    instanceID,
    createPairingCode() {
      const now = Date.now()
      for (const [key, item] of pairingCodes) {
        if (item.expiresAt < now) pairingCodes.delete(key)
      }
      const code = crypto.randomBytes(16).toString("hex")
      const expiresAt = now + pairingTtlMs
      pairingCodes.set(code, { expiresAt })
      return { code, expiresAt }
    },
    listPaired: () => store.list(),
    revoke(extensionInstanceID) {
      const removed = store.remove(extensionInstanceID)
      if (activeSocket?.extensionInstanceID === extensionInstanceID) {
        const current = activeSocket
        activeSocket = undefined
        failPending("External browser extension pairing token was revoked.")
        current.close(4003, "revoked")
        options.onDisconnected?.(extensionInstanceID, "revoked")
      }
      return removed
    },
    revokeAll() {
      store.clear()
      if (activeSocket) {
        const current = activeSocket
        activeSocket = undefined
        failPending("All external browser extension pairing tokens were revoked.")
        current.close(4003, "revoked")
        options.onDisconnected?.(current.extensionInstanceID, "revoked")
      }
    },
    connectedInstanceID: () => activeSocket?.extensionInstanceID,
    call(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal) {
      const current = activeSocket
      if (!current) {
        return Promise.reject(
          new BridgeTransportLostError(
            "External Chrome extension is not connected. Pair and connect the Omnixa browser extension first.",
          ),
        )
      }
      if (signal?.aborted) {
        return Promise.reject(new Error("External browser request was cancelled before dispatch."))
      }
      const id = crypto.randomUUID()
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          cleanup?.()
          reject(
            new BridgeTransportLostError(
              `External browser extension call '${method}' timed out after ${rpcTimeoutMs}ms; outcome is unknown.`,
            ),
          )
        }, rpcTimeoutMs)
        const onAbort = () => {
          pending.delete(id)
          clearTimeout(timer)
          reject(new Error(`External browser extension call '${method}' was cancelled.`))
        }
        signal?.addEventListener("abort", onAbort, { once: true })
        const cleanup = signal ? () => signal.removeEventListener("abort", onAbort) : undefined
        pending.set(id, {
          resolve,
          reject,
          timer,
          cleanup,
        })
        current.sendText(JSON.stringify({ type: "request", id, method, params }))
      })
    },
    async close() {
      if (activeSocket) {
        const current = activeSocket
        activeSocket = undefined
        failPending("External browser extension bridge closed.")
        current.close(1001, "going_away")
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    },
  }
}
