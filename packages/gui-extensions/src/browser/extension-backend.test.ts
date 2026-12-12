import { afterEach, describe, expect, test } from "bun:test"
import crypto from "node:crypto"
import { readFile } from "node:fs/promises"
import http from "node:http"
import path from "node:path"
import type { Duplex } from "node:stream"
import { Browser } from "@omnixa/plugin-browser/rpc"
import { Schema } from "effect"
import { BrowserCodeError, browserFailure } from "./errors"
import { createExtensionBackend, type ExtensionBackend } from "./extension-backend"
import { startExtensionBridge, type BridgeChromeTab, type ExtensionBridge } from "./extension-bridge"

const PairResponseSchema = Schema.Struct({
  extensionInstanceID: Schema.String,
  bearerToken: Schema.String,
  instanceID: Schema.String,
})

const SnapshotValueSchema = Schema.Struct({
  tab: Browser.Tab,
  content: Schema.String,
  truncated: Schema.Boolean,
})

const ConsoleValueSchema = Schema.Struct({
  tab: Browser.Tab,
  messages: Schema.Array(Browser.ConsoleEntry),
  truncated: Schema.Boolean,
  dropped: Schema.Number,
})

const NetworkListValueSchema = Schema.Struct({
  tab: Browser.Tab,
  requests: Schema.Array(Browser.NetworkRequest),
  truncated: Schema.Boolean,
  dropped: Schema.Number,
})

const NetworkDetailValueSchema = Schema.Struct({
  tab: Browser.Tab,
  request: Browser.NetworkRequest,
  requestHeaders: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  responseHeaders: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  responseBody: Browser.Body,
})

const IncomingRequestSchema = Schema.Struct({
  type: Schema.Literal("request"),
  id: Schema.String,
  method: Schema.String,
  params: Schema.Record(Schema.String, Schema.Unknown),
})

function decodeRecord(value: unknown): Record<string, unknown> {
  return Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(value)
}

const ALLOWED_ORIGIN = "chrome-extension://omnixa-ext-test-id"
const FOREIGN_ORIGIN = "https://evil.example"

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn?.().catch(() => undefined)
  }
})

function httpRequest(input: {
  readonly port: number
  readonly method: "GET" | "POST"
  readonly path: string
  readonly headers?: Record<string, string>
  readonly body?: string
}) {
  return new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: input.port,
        method: input.method,
        path: input.path,
        headers: input.headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }))
      },
    )
    req.once("error", reject)
    if (input.body !== undefined) req.write(input.body)
    req.end()
  })
}

function encodeClientMaskedFrame(opcode: number, payload: Buffer): Buffer {
  const mask = crypto.randomBytes(4)
  const len = payload.length
  const header =
    len < 126
      ? Buffer.from([0x80 | opcode, 0x80 | len])
      : len < 65_536
        ? (() => {
            const h = Buffer.allocUnsafe(4)
            h[0] = 0x80 | opcode
            h[1] = 0x80 | 126
            h.writeUInt16BE(len, 2)
            return h
          })()
        : (() => {
            const h = Buffer.allocUnsafe(10)
            h[0] = 0x80 | opcode
            h[1] = 0x80 | 127
            h.writeBigUInt64BE(BigInt(len), 2)
            return h
          })()
  const masked = Buffer.allocUnsafe(len)
  for (let i = 0; i < len; i++) masked[i] = payload.readUInt8(i) ^ mask.readUInt8(i & 3)
  return Buffer.concat([header, mask, masked])
}

interface MockExtensionSocket {
  readonly send: (text: string) => void
  readonly close: () => void
  readonly closed: Promise<void>
}

async function openMockExtensionSocket(input: {
  readonly port: number
  readonly origin: string
  readonly token?: string
  readonly useSubprotocolAuth?: boolean
  readonly onRequest?: (req: {
    readonly id: string
    readonly method: string
    readonly params: Record<string, unknown>
  }) =>
    | Promise<{ readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly error: string }>
    | { readonly ok: true; readonly result: unknown }
    | { readonly ok: false; readonly error: string }
    | undefined
}): Promise<MockExtensionSocket> {
  const headers: Record<string, string> = {
    Connection: "Upgrade",
    Upgrade: "websocket",
    "Sec-WebSocket-Version": "13",
    "Sec-WebSocket-Key": crypto.randomBytes(16).toString("base64"),
    Origin: input.origin,
  }
  if (input.token && input.useSubprotocolAuth) {
    headers["Sec-WebSocket-Protocol"] = `omnixa.v1, omnixa.auth.${input.token}`
  } else if (input.token) {
    headers.Authorization = `Bearer ${input.token}`
  }

  const { socket, head } = await new Promise<{ readonly socket: Duplex; readonly head: Buffer }>((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port: input.port,
      path: "/ws",
      headers,
      agent: false,
    })
    req.once("upgrade", (_res, upgraded, initialHead) => resolve({ socket: upgraded, head: initialHead }))
    req.once("response", (res) => {
      res.resume()
      reject(new Error(`WebSocket handshake rejected with HTTP ${res.statusCode ?? 0}`))
    })
    req.once("error", reject)
    req.end()
  })

  let buf: Buffer = Buffer.alloc(0)
  const closed = new Promise<void>((resolve) => {
    socket.once("close", () => resolve())
  })

  const sendText = (text: string) => {
    if (!socket.destroyed) socket.write(encodeClientMaskedFrame(0x1, Buffer.from(text, "utf8")))
  }

  const processChunk = (chunk: Buffer) => {
    if (chunk.length === 0) return
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk])
    while (buf.length >= 2) {
      const opcode = buf.readUInt8(0) & 0x0f
      let len = buf.readUInt8(1) & 0x7f
      let offset = 2
      if (len === 126) {
        if (buf.length < 4) return
        len = buf.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (buf.length < 10) return
        len = Number(buf.readBigUInt64BE(2))
        offset = 10
      }
      if (buf.length < offset + len) return
      const payload = buf.subarray(offset, offset + len)
      buf = buf.subarray(offset + len)
      if (opcode === 0x8) {
        socket.end()
        return
      }
      if (opcode === 0x1 && input.onRequest) {
        const parsed = Schema.decodeUnknownOption(IncomingRequestSchema)(JSON.parse(payload.toString("utf8")))
        if (parsed._tag === "Some") {
          const msg = parsed.value
          void Promise.resolve(input.onRequest(msg)).then((reply) => {
            if (reply) sendText(JSON.stringify({ type: "response", id: msg.id, ...reply }))
          })
        }
      }
    }
  }

  socket.on("data", processChunk)
  if (head.length > 0) processChunk(head)

  const close = () => {
    if (!socket.destroyed && !socket.writableEnded) {
      socket.write(encodeClientMaskedFrame(0x8, Buffer.alloc(0)))
      socket.end()
    }
  }

  cleanups.push(async () => {
    close()
  })

  return { send: sendText, close, closed }
}

async function pairExtension(bridge: ExtensionBridge, extensionInstanceID = "ext_inst_1") {
  const { code } = bridge.createPairingCode()
  const resp = await httpRequest({
    port: bridge.port,
    method: "POST",
    path: "/pair",
    headers: { Origin: ALLOWED_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ pairingCode: code, extensionInstanceID }),
  })
  expect(resp.status).toBe(200)
  return Schema.decodeUnknownSync(PairResponseSchema)(JSON.parse(resp.body))
}

describe("Candidate 1 external Chrome bridge security", () => {
  test("enforces pinned Origin on /ping, single-use pairing code on /pair, Bearer auth on /ws, and revocation", async () => {
    const bridge = await startExtensionBridge({ allowedOrigins: [ALLOWED_ORIGIN] })
    cleanups.push(() => bridge.close())

    // 1. /ping rejects missing or foreign Origin, allows pinned Origin.
    const pingNoOrigin = await httpRequest({ port: bridge.port, method: "GET", path: "/ping" })
    expect(pingNoOrigin.status).toBe(403)
    const pingForeign = await httpRequest({
      port: bridge.port,
      method: "GET",
      path: "/ping",
      headers: { Origin: FOREIGN_ORIGIN },
    })
    expect(pingForeign.status).toBe(403)
    const pingAllowed = await httpRequest({
      port: bridge.port,
      method: "GET",
      path: "/ping",
      headers: { Origin: ALLOWED_ORIGIN },
    })
    expect(pingAllowed.status).toBe(200)
    expect(JSON.parse(pingAllowed.body)).toMatchObject({ ok: true, protocol: "omnixa-chrome-bridge", paired: false })

    // 2. /pair requires pinned Origin and single-use pairing code.
    const { code } = bridge.createPairingCode()
    const pairForeign = await httpRequest({
      port: bridge.port,
      method: "POST",
      path: "/pair",
      headers: { Origin: FOREIGN_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: code, extensionInstanceID: "ext_bad" }),
    })
    expect(pairForeign.status).toBe(403)

    const pairOk = await httpRequest({
      port: bridge.port,
      method: "POST",
      path: "/pair",
      headers: { Origin: ALLOWED_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: code, extensionInstanceID: "ext_1" }),
    })
    expect(pairOk.status).toBe(200)
    const { bearerToken } = Schema.decodeUnknownSync(PairResponseSchema)(JSON.parse(pairOk.body))
    expect(bearerToken.length).toBeGreaterThanOrEqual(32)

    // Reusing the same single-use code is rejected.
    const pairReuse = await httpRequest({
      port: bridge.port,
      method: "POST",
      path: "/pair",
      headers: { Origin: ALLOWED_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ pairingCode: code, extensionInstanceID: "ext_2" }),
    })
    expect(pairReuse.status).toBe(401)

    // 3. /ws rejects foreign Origin or invalid token, accepts paired token via Sec-WebSocket-Protocol (MV3) and Bearer.
    await expect(
      openMockExtensionSocket({ port: bridge.port, origin: FOREIGN_ORIGIN, token: bearerToken }),
    ).rejects.toThrow("403")
    await expect(
      openMockExtensionSocket({ port: bridge.port, origin: ALLOWED_ORIGIN, token: "wrong-token" }),
    ).rejects.toThrow("401")

    const ws = await openMockExtensionSocket({
      port: bridge.port,
      origin: ALLOWED_ORIGIN,
      token: bearerToken,
      useSubprotocolAuth: true,
    })
    expect(bridge.connectedInstanceID()).toBe("ext_1")

    // 4. One-click revoke disconnects active WS and blocks reconnect.
    expect(bridge.revoke("ext_1")).toBe(true)
    await ws.closed
    expect(bridge.connectedInstanceID()).toBeUndefined()
    await expect(
      openMockExtensionSocket({ port: bridge.port, origin: ALLOWED_ORIGIN, token: bearerToken }),
    ).rejects.toThrow("401")
  })
})

describe("External Chrome backend minimal loop & 3-state debugger machine", () => {
  test("runs minimal CDP loop, enforces unclaimed tab & target drift, handles user_revoked/release/transport_lost, and returns deterministic unsupported", async () => {
    let backend: ExtensionBackend | undefined
    const bridge = await startExtensionBridge({
      allowedOrigins: [ALLOWED_ORIGIN],
      onEvent: (event) => backend?.handleEvent(event),
      onDisconnected: () => backend?.handleTransportLost(),
      onConnected: () => backend?.handleTransportReconnected(),
    })
    cleanups.push(() => bridge.close())
    backend = createExtensionBackend({ bridge })

    const { bearerToken } = await pairExtension(bridge, "ext_loop")
    const attachedChromeTabs = new Set<number>()
    let attachCalls = 0
    let detachCalls = 0
    const cdpLog: Array<{ readonly method: string; readonly params: Record<string, unknown> }> = []
    let holdNextCommand = false

    const tabs: BridgeChromeTab[] = [
      {
        chromeTabId: 101,
        windowId: 1,
        url: "https://app.example/dashboard",
        title: "Dashboard",
        active: true,
        omnixaOwned: false,
      },
    ]

    const ws = await openMockExtensionSocket({
      port: bridge.port,
      origin: ALLOWED_ORIGIN,
      token: bearerToken,
      onRequest: (req) => {
        if (holdNextCommand) {
          holdNextCommand = false
          return undefined
        }
        if (req.method === "tabs.list") return { ok: true, result: { tabs } }
        if (req.method === "tabs.create") {
          const created: BridgeChromeTab = {
            chromeTabId: 202,
            windowId: 2,
            url: String(req.params.url ?? "about:blank"),
            title: "Omnixa Tab",
            active: true,
            omnixaOwned: true,
          }
          tabs.push(created)
          return { ok: true, result: created }
        }
        if (req.method === "debugger.attach") {
          attachCalls++
          attachedChromeTabs.add(Number(req.params.chromeTabId))
          return { ok: true, result: {} }
        }
        if (req.method === "debugger.detach") {
          detachCalls++
          attachedChromeTabs.delete(Number(req.params.chromeTabId))
          return { ok: true, result: {} }
        }
        if (req.method === "debugger.sendCommand") {
          const method = String(req.params.method)
          const params = req.params.params !== undefined ? decodeRecord(req.params.params) : {}
          cdpLog.push({ method, params })
          if (method === "Accessibility.getFullAXTree") {
            return {
              ok: true,
              result: {
                nodes: [
                  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Dashboard" }, childIds: ["2", "3"] },
                  { nodeId: "2", role: { value: "button" }, name: { value: "Submit" }, backendDOMNodeId: 501 },
                  { nodeId: "3", role: { value: "textbox" }, name: { value: "Query" }, backendDOMNodeId: 502 },
                ],
              },
            }
          }
          if (method === "DOM.getBoxModel") {
            return { ok: true, result: { model: { content: [10, 20, 110, 20, 110, 60, 10, 60] } } }
          }
          if (method === "DOM.resolveNode") {
            return { ok: true, result: { object: { objectId: "obj_502" } } }
          }
          if (method === "Runtime.callFunctionOn") {
            return { ok: true, result: { result: { value: "text" } } }
          }
          if (method === "Runtime.evaluate") {
            return { ok: true, result: { result: { value: { ok: true } } } }
          }
          if (method === "Page.captureScreenshot") {
            return { ok: true, result: { data: Buffer.from("fake-png-bytes").toString("base64") } }
          }
          if (method === "Network.getResponseBody") {
            return { ok: true, result: { body: '{"items":[1,2]}', base64Encoded: false } }
          }
          return { ok: true, result: {} }
        }
        return { ok: false, error: `Unknown method ${req.method}` }
      },
    })

    const signal = new AbortController().signal

    // 1. tabs.list reports backend=extension, networkHost=desktop, and unclaimed user tab.
    const listed = await backend.execute({ action: { type: "tabs.list" }, files: [] }, signal)
    const state = Schema.decodeUnknownSync(Browser.State)(listed.value)
    expect(state.backend).toBe("extension")
    expect(state.networkHost).toBe("desktop")
    expect(state.tabs).toHaveLength(1)
    const firstTab = state.tabs[0]
    if (!firstTab) throw new Error("Expected at least one tab")
    const userTabID = firstTab.id
    expect(firstTab.claimed).toBe(false)

    // 2. Unclaimed user tab rejects snapshot/evaluate on desktop side too.
    await expect(
      backend.execute({ action: { type: "snapshot", tabID: userTabID }, files: [] }, signal),
    ).rejects.toThrow(BrowserCodeError)

    // 3. Explicit tabs.claim enables snapshot, click, fill, console, network, screenshot.
    const claimed = await backend.execute({ action: { type: "tabs.claim", tabID: userTabID }, files: [] }, signal)
    expect(Schema.decodeUnknownSync(Browser.Tab)(claimed.value).claimed).toBe(true)

    const snap = await backend.execute({ action: { type: "snapshot", tabID: userTabID }, files: [] }, signal)
    const snapValue = Schema.decodeUnknownSync(SnapshotValueSchema)(snap.value)
    expect(snapValue.content).toContain('@e1 [button] "Submit"')
    expect(snapValue.content).toContain('@e2 [textbox] "Query"')
    expect(backend.debuggerState(userTabID)).toBe("attached")

    const found = await backend.execute(
      { action: { type: "find", tabID: userTabID, text: "submit" }, files: [] },
      signal,
    )
    expect(Schema.decodeUnknownSync(SnapshotValueSchema)(found.value).content).toContain('[button] "Submit"')

    await backend.execute(
      { action: { type: "click", tabID: userTabID, ref: Browser.Ref.make("@e3") }, files: [] },
      signal,
    )
    expect(cdpLog.some((c) => c.method === "Input.dispatchMouseEvent" && c.params.type === "mousePressed")).toBe(true)

    await backend.execute(
      { action: { type: "fill", tabID: userTabID, ref: Browser.Ref.make("@e4"), text: "hello" }, files: [] },
      signal,
    )
    expect(cdpLog.some((c) => c.method === "Runtime.callFunctionOn")).toBe(true)
    expect(cdpLog.some((c) => c.method === "Input.insertText" && c.params.text === "hello")).toBe(true)

    await backend.execute({ action: { type: "press", tabID: userTabID, key: "Enter" }, files: [] }, signal)
    expect(cdpLog.some((c) => c.method === "Input.dispatchKeyEvent" && c.params.key === "Enter")).toBe(true)

    // Simulate real CDP console + network events streamed from Chrome extension (including sensitive headers).
    ws.send(
      JSON.stringify({
        type: "event",
        event: {
          type: "debugger.event",
          chromeTabId: 101,
          method: "Runtime.consoleAPICalled",
          params: { type: "error", args: [{ value: "boom" }], timestamp: 1234 },
        },
      }),
    )
    ws.send(
      JSON.stringify({
        type: "event",
        event: {
          type: "debugger.event",
          chromeTabId: 101,
          method: "Network.requestWillBeSent",
          params: {
            requestId: "req_1",
            timestamp: 100,
            wallTime: 1700000000,
            request: {
              url: "https://app.example/api",
              method: "GET",
              headers: {
                Authorization: "Bearer super-secret-token",
                Cookie: "sid=secret-cookie",
                Accept: "application/json",
              },
            },
            type: "Fetch",
          },
        },
      }),
    )
    ws.send(
      JSON.stringify({
        type: "event",
        event: {
          type: "debugger.event",
          chromeTabId: 101,
          method: "Network.responseReceived",
          params: {
            requestId: "req_1",
            response: {
              status: 200,
              mimeType: "application/json",
              headers: { "content-type": "application/json", "Set-Cookie": "session=xyz" },
            },
          },
        },
      }),
    )
    ws.send(
      JSON.stringify({
        type: "event",
        event: {
          type: "debugger.event",
          chromeTabId: 101,
          method: "Network.loadingFinished",
          params: { requestId: "req_1", timestamp: 100.05 },
        },
      }),
    )
    await new Promise((r) => setTimeout(r, 30))

    const consoleOut = await backend.execute({ action: { type: "console", tabID: userTabID }, files: [] }, signal)
    expect(Schema.decodeUnknownSync(ConsoleValueSchema)(consoleOut.value).messages[0]?.text).toBe("boom")

    const netList = await backend.execute({ action: { type: "network.list", tabID: userTabID }, files: [] }, signal)
    const firstRequest = Schema.decodeUnknownSync(NetworkListValueSchema)(netList.value).requests[0]
    if (!firstRequest) throw new Error("Expected captured network request")
    expect(firstRequest.url).toBe("https://app.example/api")

    const netDetail = await backend.execute(
      { action: { type: "network.get", tabID: userTabID, id: firstRequest.id, includeBody: true }, files: [] },
      signal,
    )
    const parsedDetail = Schema.decodeUnknownSync(NetworkDetailValueSchema)(netDetail.value)
    expect(parsedDetail.responseBody).toEqual({
      state: "text",
      text: '{"items":[1,2]}',
      truncated: false,
    })
    // Shared zero-Electron diagnostics redacts sensitive auth/cookie headers identically to IAB.
    expect(parsedDetail.requestHeaders.find((h) => h.name === "authorization")?.value).toBe("<redacted>")
    expect(parsedDetail.requestHeaders.find((h) => h.name === "cookie")?.value).toBe("<redacted>")
    expect(parsedDetail.responseHeaders.find((h) => h.name === "set-cookie")?.value).toBe("<redacted>")

    const shot = await backend.execute({ action: { type: "screenshot", tabID: userTabID }, files: [] }, signal)
    expect(shot.files).toHaveLength(1)
    expect(shot.files[0]?.mime).toBe("image/png")

    // 4. Target drift check on Desktop rejects stale generation or drifted origin before touching CDP.
    const cdpCountBeforeDrift = cdpLog.length
    await expect(
      backend.execute(
        {
          action: { type: "evaluate", tabID: userTabID, script: "1" },
          generation: 999,
          files: [],
        },
        signal,
      ),
    ).rejects.toThrow("Tab generation changed")
    expect(cdpLog.length).toBe(cdpCountBeforeDrift)

    // 4b. R11: Same-URL top-level reload (new loaderId) advances generation, clears stale refs,
    //     and rejects commands still carrying the pre-reload generation.
    const genBeforeReload = backend.state().tabs.find((t) => t.id === userTabID)?.generation
    ws.send(
      JSON.stringify({
        type: "event",
        event: {
          type: "debugger.event",
          chromeTabId: 101,
          method: "Page.frameNavigated",
          params: { frame: { id: "main", loaderId: "loader_reload_2", url: "https://app.example/dashboard" } },
        },
      }),
    )
    await new Promise((r) => setTimeout(r, 30))
    const genAfterReload = backend.state().tabs.find((t) => t.id === userTabID)?.generation
    expect(genAfterReload).toBe((genBeforeReload ?? 0) + 1)
    await expect(
      backend.execute(
        {
          action: { type: "evaluate", tabID: userTabID, script: "1" },
          generation: genBeforeReload,
          files: [],
        },
        signal,
      ),
    ).rejects.toThrow("Tab generation changed")

    // 5. Intentional release detaches cleanly to detached_idle and permits later on-demand re-attach.
    const attachesBeforeRelease = attachCalls
    await backend.releaseAll("session_idle")
    expect(backend.debuggerState(userTabID)).toBe("detached_idle")
    expect(detachCalls).toBe(1)
    await backend.execute({ action: { type: "evaluate", tabID: userTabID, script: "1" }, files: [] }, signal)
    expect(attachCalls).toBe(attachesBeforeRelease + 1)
    expect(backend.debuggerState(userTabID)).toBe("attached")

    // 6. User-revoked detach (canceled_by_user) strictly forbids automatic re-attach.
    ws.send(
      JSON.stringify({
        type: "event",
        event: { type: "debugger.detached", chromeTabId: 101, reason: "canceled_by_user" },
      }),
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(backend.debuggerState(userTabID)).toBe("user_revoked")
    const attachesAfterRevoke = attachCalls
    let revokedFailure: unknown
    try {
      await backend.execute({ action: { type: "evaluate", tabID: userTabID, script: "1" }, files: [] }, signal)
    } catch (error) {
      revokedFailure = error
    }
    expect(revokedFailure).toBeInstanceOf(BrowserCodeError)
    expect(browserFailure({ type: "evaluate", tabID: userTabID, script: "1" }, revokedFailure).code).toBe(
      "user_revoked",
    )
    expect(attachCalls).toBe(attachesAfterRevoke)

    // Explicit re-claim transitions out of user_revoked back to detached_idle.
    await backend.execute({ action: { type: "tabs.claim", tabID: userTabID }, files: [] }, signal)
    expect(backend.debuggerState(userTabID)).toBe("detached_idle")

    // 7. Unsupported IAB-only operations fail deterministically with browser.unsupported.
    for (const unsupportedAction of [
      { type: "lighthouse", tabID: userTabID },
      { type: "trace.start", tabID: userTabID },
      { type: "cpu.start", tabID: userTabID },
      { type: "heap.snapshot", tabID: userTabID },
      { type: "recording.start", tabID: userTabID },
      { type: "recording.stop", tabID: userTabID },
      { type: "files.list", tabID: userTabID },
      { type: "preview", path: "/tmp/a.png" },
    ] as const) {
      let caught: unknown
      try {
        await backend.execute({ action: unsupportedAction, files: [] }, signal)
      } catch (error) {
        caught = error
      }
      expect(browserFailure(unsupportedAction, caught).code).toBe("unsupported")
    }

    // 8. TransportLost fails in-flight command without replay and marks tab transport_lost.
    holdNextCommand = true
    const inFlight = backend.execute({ action: { type: "evaluate", tabID: userTabID, script: "1" }, files: [] }, signal)
    await new Promise((r) => setTimeout(r, 20))
    ws.close()
    let lostError: unknown
    try {
      await inFlight
    } catch (error) {
      lostError = error
    }
    expect(browserFailure({ type: "evaluate", tabID: userTabID, script: "1" }, lostError).code).toBe("transport_lost")
    expect(backend.debuggerState(userTabID)).toBe("transport_lost")
  })

  test("shared pure-CDP, diagnostics, recording controller, and extension modules have zero Electron imports", async () => {
    const dir = import.meta.dir
    const zeroElectronFiles = [
      "cdp-core.ts",
      "diagnostics.ts",
      "files.ts",
      "recording.ts",
      "extension-bridge.ts",
      "extension-backend.ts",
    ]
    for (const file of zeroElectronFiles) {
      const source = await readFile(path.join(dir, file), "utf8")
      expect(source).not.toMatch(/from\s+["']electron["']/)
      expect(source).not.toMatch(/import\s+["']electron["']/)
      expect(source).not.toMatch(/require\(\s*["']electron["']\s*\)/)
    }
  })
})
