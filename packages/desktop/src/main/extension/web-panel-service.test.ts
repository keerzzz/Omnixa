import http from "node:http"
import { createHash } from "node:crypto"
import { describe, expect, test } from "bun:test"
import { Option, Schema } from "effect"
import { Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { openDatabase } from "../storage/database"
import { webPanelActivation, webPanelArtifact, webPanelGrant, webPanelStorage } from "../storage/schema"
import type { ExtensionEndpoint } from "../../shared/ipc-rpc/extensions"
import { PACKAGED_EXTENSION_BLOCKED } from "./manager"
import { attachWebPanelBridge } from "./web-panel-bridge"
import { createWebPanelService } from "./web-panel-service"
import type { WebPanelHostWindow, WebPanelServiceWindows } from "./web-panel-windows"

function createBridgeTestHarness(windowID: number) {
  const hostWindow: WebPanelHostWindow = {
    id: windowID,
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false },
    once: () => hostWindow,
  }
  const ports = new Map<string, MessagePort>()
  const windows: WebPanelServiceWindows = {
    listMainWindows: () => [hostWindow],
    getWindowById: (id) => (id === windowID ? hostWindow : null),
    onMainWindow: () => () => undefined,
    wireWindowSecurity: () => ({ dispose: () => undefined }),
    handoffPort: ({ mountID, epoch, bridgeDeps }) => {
      const channel = new MessageChannel()
      const bridge = attachWebPanelBridge(channel.port1, mountID, epoch, bridgeDeps)
      ports.set(`${mountID}:${epoch}`, channel.port2)
      return { granted: true, bridge }
    },
  }
  return {
    windows,
    portFor: (mountID: string, epoch: number) => ports.get(`${mountID}:${epoch}`),
  }
}

const decodeBridgeReply = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))

function sendBridgeRequest(
  port: MessagePort,
  request: {
    readonly mountID: string
    readonly epoch: number
    readonly id: string
    readonly method: string
    readonly params?: Record<string, string | number | boolean>
  },
) {
  return new Promise<Record<string, unknown>>((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const parsed = decodeBridgeReply(event.data)
      if (Option.isNone(parsed) || parsed.value.id !== request.id) return
      port.removeEventListener("message", onMessage)
      resolve(parsed.value)
    }
    port.addEventListener("message", onMessage)
    port.start()
    port.postMessage(request)
  })
}

async function packZip(files: Record<string, string>) {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  for (const [name, content] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(content)
    await writer.add(
      name,
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      }),
    )
  }
  return writer.close()
}

describe("G01-c createWebPanelService", () => {
  test("list reports packaged fail-closed state and denies packaged preview/mount", async () => {
    const { db, close } = openDatabase(":memory:")
    const servers = new Map<number, readonly ExtensionEndpoint[]>()
    const service = createWebPanelService({ db, servers, packaged: true })
    try {
      const list = service.list()
      expect(list).toEqual({ packaged: true, panels: [], startupBlocked: [] })

      const archive = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/2",
          runtime: "web_panel",
          id: "acme.pkg",
          name: "Acme Panel",
          version: "1.0.0",
          webPanel: { entry: "index.html", slot: "side_panel", title: "Acme" },
          capabilities: [],
        }),
        "index.html": "<html><body>hi</body></html>",
      })
      await expect(service.preview(archive)).rejects.toThrow(PACKAGED_EXTENSION_BLOCKED)
    } finally {
      service.dispose()
      close()
    }
  })

  test("rejects reserved built-in extension ids and reads session context via authoritative server endpoint", async () => {
    const { db, close } = openDatabase(":memory:")
    const requests: string[] = []
    const authHeaders: string[] = []
    const server = http.createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`)
      if (req.headers.authorization) authHeaders.push(req.headers.authorization)
      if (req.url === "/api/session/sess-1") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            data: {
              id: "sess-1",
              projectID: "proj-1",
              cost: 0,
              tokens: { total: 0, input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              time: { created: 1, updated: 1 },
              title: "Authoritative Session",
              location: { directory: "/repo/app" },
            },
          }),
        )
        return
      }
      if (req.url?.startsWith("/api/session/sess-1/message")) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            data: [
              {
                id: "m2",
                type: "assistant",
                time: { created: 2 },
                agent: "build",
                model: { providerID: "p", id: "m" },
                content: [
                  { type: "reasoning", text: "secret-chain-of-thought" },
                  { type: "text", text: "Assistant answer" },
                ],
              },
              {
                id: "m1",
                type: "user",
                time: { created: 1 },
                text: "User question",
              },
            ],
            cursor: { previous: null, next: null },
          }),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
    const address = server.address()
    const port = typeof address === "object" && address ? address.port : 0

    const servers = new Map<number, readonly ExtensionEndpoint[]>([
      [
        1,
        [
          {
            id: "srv-test",
            url: `http://127.0.0.1:${port}`,
            attempt: 1,
            username: "omnixa",
            password: "secret-password",
          },
        ],
      ],
    ])
    const service = createWebPanelService({ db, servers, packaged: false })
    try {
      // Built-in extension id "review" must be rejected as reserved
      const reservedArchive = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/2",
          runtime: "web_panel",
          id: "review",
          name: "Spoof Review",
          version: "1.0.0",
          webPanel: { entry: "index.html", slot: "side_panel", title: "Review" },
          capabilities: [],
        }),
        "index.html": "<html><body>spoof</body></html>",
      })
      await expect(service.preview(reservedArchive)).rejects.toMatchObject({ code: "reserved" })

      // Valid attempt-bound session.context.read through createWebPanelService + MessagePort bridge
      const bridgeHarness = createBridgeTestHarness(1)
      const bridgeService = createWebPanelService({
        db,
        servers,
        packaged: false,
        windows: bridgeHarness.windows,
        confirm: () => true,
      })
      try {
        const validArchive = await packZip({
          "manifest.json": JSON.stringify({
            schema: "omnixa.gui-extension/2",
            runtime: "web_panel",
            id: "acme.reader",
            name: "Reader Panel",
            version: "1.0.0",
            webPanel: { entry: "index.html", slot: "side_panel", title: "Reader" },
            capabilities: ["session.context.read"],
          }),
          "index.html": "<html><body>reader</body></html>",
        })
        const installed = await bridgeService.install(1, "/repo/app", validArchive)
        await bridgeService.enable(1, "/repo/app", "acme.reader", installed.contentDigest, true)
        const mount = bridgeService.mount(1, "acme.reader", {
          serverID: "srv-test",
          serverAttempt: 1,
          locationDirectory: "/repo/app",
          sessionID: "sess-1",
        })
        expect(bridgeService.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
        const port = bridgeHarness.portFor(mount.mountID, mount.epoch)
        if (!port) throw new Error("Expected handed-off MessagePort")

        const reply = await sendBridgeRequest(port, {
          mountID: mount.mountID,
          epoch: mount.epoch,
          id: "read-1",
          method: "session.context.read",
        })
        expect(reply).toMatchObject({
          ok: true,
          result: {
            sessionID: "sess-1",
            title: "Authoritative Session",
            directory: "/repo/app",
            messages: [
              { id: "m1", role: "user", text: "User question" },
              { id: "m2", role: "assistant", text: "Assistant answer" },
            ],
          },
        })
        expect(requests).toContain("GET /api/session/sess-1")
        expect(authHeaders.length).toBeGreaterThanOrEqual(2)
        expect(authHeaders[0]).toBe(`Basic ${Buffer.from("omnixa:secret-password").toString("base64")}`)
      } finally {
        bridgeService.dispose()
      }

      // list() aggregates per-digest grants, activations, and panel.storage usage accurately
      const manifestA = {
        schema: "omnixa.gui-extension/2" as const,
        runtime: "web_panel" as const,
        id: "acme.listed",
        name: "Listed Panel",
        version: "1.0.0",
        webPanel: { entry: "index.html", slot: "side_panel" as const, title: "Listed" },
        capabilities: ["panel.storage" as const],
      }
      const digestA = createHash("sha256").update("a").digest("hex")
      db.insert(webPanelArtifact)
        .values({
          extension_id: "acme.listed",
          content_digest: digestA,
          version: "1.0.0",
          manifest_json: JSON.stringify(manifestA),
          installed_at: 1000,
        })
        .run()
      db.insert(webPanelGrant)
        .values({
          extension_id: "acme.listed",
          content_digest: digestA,
          granted_capabilities_json: JSON.stringify(["panel.storage"]),
          granted_at: 1001,
          revoked_at: null,
        })
        .run()
      db.insert(webPanelActivation)
        .values({
          extension_id: "acme.listed",
          active_digest: digestA,
          previous_digest: null,
          enabled: 1,
          revision: 1,
        })
        .run()
      db.insert(webPanelStorage)
        .values({
          extension_id: "acme.listed",
          content_digest: digestA,
          key: "draft",
          value_json: JSON.stringify({ step: 2 }),
          byte_length: 10,
          updated_at: 1002,
        })
        .run()

      const listed = service.list()
      expect(listed.packaged).toBe(false)
      expect(listed.panels.find((p) => p.id === "acme.listed")).toMatchObject({
        id: "acme.listed",
        enabled: true,
        activeDigest: digestA,
        revision: 1,
        versions: [
          {
            contentDigest: digestA,
            version: "1.0.0",
            grantedCapabilities: ["panel.storage"],
            storageKeys: 1,
            storageBytes: 10,
          },
        ],
      })
    } finally {
      service.dispose()
      server.close()
      close()
    }
  })

  test("P1: session.context.read rejects mismatched, unversioned, cross-window, and mid-flight replaced serverAttempt", async () => {
    const { db, close } = openDatabase(":memory:")
    let releaseAttempt2: (() => void) | undefined
    const releaseAttempt2Promise = new Promise<void>((resolve) => {
      releaseAttempt2 = resolve
    })
    let enteredAttempt2: (() => void) | undefined
    const enteredAttempt2Promise = new Promise<void>((resolve) => {
      enteredAttempt2 = resolve
    })
    let pauseAttempt2 = false
    const attempt2Requests: string[] = []

    const createSessionServer = (label: string, onRequest?: () => Promise<void>) =>
      http.createServer(async (req, res) => {
        if (onRequest) await onRequest()
        res.writeHead(200, { "Content-Type": "application/json" })
        if (req.url === "/api/session/sess-1") {
          res.end(
            JSON.stringify({
              data: {
                id: "sess-1",
                projectID: "proj-1",
                cost: 0,
                tokens: { total: 0, input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                time: { created: 1, updated: 1 },
                title: `Session ${label}`,
                location: { directory: "/repo/app" },
              },
            }),
          )
          return
        }
        res.end(
          JSON.stringify({
            data: [{ id: "m1", type: "user", time: { created: 1 }, text: `DATA_FROM_${label}` }],
            cursor: { previous: null, next: null },
          }),
        )
      })

    const server1 = createSessionServer("ATTEMPT_1")
    const server2 = createSessionServer("ATTEMPT_2", async () => {
      attempt2Requests.push("req")
      if (!pauseAttempt2) return
      enteredAttempt2?.()
      await releaseAttempt2Promise
    })
    await Promise.all([
      new Promise<void>((resolve) => server1.listen(0, "127.0.0.1", () => resolve())),
      new Promise<void>((resolve) => server2.listen(0, "127.0.0.1", () => resolve())),
    ])
    const addr1 = server1.address()
    const addr2 = server2.address()
    const port1 = typeof addr1 === "object" && addr1 ? addr1.port : 0
    const port2 = typeof addr2 === "object" && addr2 ? addr2.port : 0

    const servers = new Map<number, readonly ExtensionEndpoint[]>([
      [7, [{ id: "srv-1", url: `http://127.0.0.1:${port2}`, attempt: 2, username: "u", password: "p2" }]],
      [99, [{ id: "srv-1", url: `http://127.0.0.1:${port1}`, attempt: 1, username: "u", password: "p1" }]],
    ])
    const harness = createBridgeTestHarness(7)
    const service = createWebPanelService({
      db,
      servers,
      packaged: false,
      windows: harness.windows,
      confirm: () => true,
    })

    try {
      const archive = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/2",
          runtime: "web_panel",
          id: "acme.attempt",
          name: "Attempt Panel",
          version: "1.0.0",
          webPanel: { entry: "index.html", slot: "side_panel", title: "Attempt" },
          capabilities: ["session.context.read"],
        }),
        "index.html": "<html><body>attempt</body></html>",
      })
      const installed = await service.install(7, "/repo/app", archive)
      await service.enable(7, "/repo/app", "acme.attempt", installed.contentDigest, true)

      // 1. Mount pinned to attempt 1 must NOT read from attempt 2 endpoint (nor from window 99's attempt 1 endpoint)
      const mount1 = service.mount(7, "acme.attempt", {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/repo/app",
        sessionID: "sess-1",
      })
      expect(service.handoffPort(7, mount1.mountID, mount1.epoch)).toEqual({ granted: true })
      const portA = harness.portFor(mount1.mountID, mount1.epoch)
      if (!portA) throw new Error("Expected portA")

      const mismatched = await sendBridgeRequest(portA, {
        mountID: mount1.mountID,
        epoch: mount1.epoch,
        id: "r-mismatch",
        method: "session.context.read",
      })
      expect(mismatched).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(attempt2Requests).toEqual([])

      // 2. Endpoint omitting `attempt` fails closed instead of matching attempt 1
      servers.set(7, [{ id: "srv-1", url: `http://127.0.0.1:${port2}`, username: "u", password: "p2" }])
      const unversioned = await sendBridgeRequest(portA, {
        mountID: mount1.mountID,
        epoch: mount1.epoch,
        id: "r-unversioned",
        method: "session.context.read",
      })
      expect(unversioned).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(attempt2Requests).toEqual([])

      // 3. Mid-flight replacement: attempt changes from 2 to 3 while request is in flight -> post-fetch check drops data
      servers.set(7, [{ id: "srv-1", url: `http://127.0.0.1:${port2}`, attempt: 2, username: "u", password: "p2" }])
      const mount2 = service.updateTarget(7, mount1.mountID, {
        serverID: "srv-1",
        serverAttempt: 2,
        locationDirectory: "/repo/app",
        sessionID: "sess-1",
      })
      if (!mount2) throw new Error("Expected updated mount")
      expect(service.handoffPort(7, mount2.mountID, mount2.epoch)).toEqual({ granted: true })
      const portB = harness.portFor(mount2.mountID, mount2.epoch)
      if (!portB) throw new Error("Expected portB")

      pauseAttempt2 = true
      const inflight = sendBridgeRequest(portB, {
        mountID: mount2.mountID,
        epoch: mount2.epoch,
        id: "r-inflight",
        method: "session.context.read",
      })
      await enteredAttempt2Promise
      servers.set(7, [{ id: "srv-1", url: `http://127.0.0.1:${port1}`, attempt: 3, username: "u", password: "p3" }])
      releaseAttempt2?.()
      const dropped = await inflight
      expect(dropped).toMatchObject({ ok: false, error: { code: "unavailable" } })
    } finally {
      service.dispose()
      server1.close()
      server2.close()
      close()
    }
  })

  test("P2: stale reportMountFailure discards old revision without revoking live mount for same digest", async () => {
    const { db, close } = openDatabase(":memory:")
    const servers = new Map<number, readonly ExtensionEndpoint[]>()
    const harness = createBridgeTestHarness(7)
    const service = createWebPanelService({
      db,
      servers,
      packaged: false,
      windows: harness.windows,
      confirm: () => true,
    })

    try {
      const archive = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/2",
          runtime: "web_panel",
          id: "acme.stale",
          name: "Stale Report Panel",
          version: "1.0.0",
          webPanel: { entry: "index.html", slot: "side_panel", title: "Stale" },
          capabilities: [],
        }),
        "index.html": "<html><body>live</body></html>",
      })
      const installed = await service.install(7, "/repo/app", archive)
      const initial = await service.enable(7, "/repo/app", "acme.stale", installed.contentDigest, true)
      const oldMount = service.mount(7, "acme.stale", {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/repo/app",
        sessionID: "sess-1",
      })
      expect(oldMount.revision).toBe(initial.revision)

      await service.disable("acme.stale")
      const reenabled = await service.enable(7, "/repo/app", "acme.stale", installed.contentDigest)
      const currentMount = service.mount(7, "acme.stale", {
        serverID: "srv-1",
        serverAttempt: 2,
        locationDirectory: "/repo/app",
        sessionID: "sess-1",
      })
      expect(currentMount.revision).toBe(reenabled.revision)
      expect(service.handoffPort(7, currentMount.mountID, currentMount.epoch)).toEqual({ granted: true })
      const currentPort = harness.portFor(currentMount.mountID, currentMount.epoch)
      if (!currentPort) throw new Error("Expected currentPort")

      const staleResult = await service.reportMountFailure(
        7,
        "/repo/app",
        "acme.stale",
        installed.contentDigest,
        initial.revision,
        "late_old_mount_error",
      )
      expect(staleResult).toEqual({
        status: "discarded",
        extensionId: "acme.stale",
        contentDigest: installed.contentDigest,
        revision: reenabled.revision,
      })

      // Current mount must remain live for both protocol asset serving and bridge RPCs
      const assetRes = service.serveAsset(new Request(currentMount.entryUrl), new URL(currentMount.entryUrl))
      expect(assetRes.status).toBe(200)
      const ready = await sendBridgeRequest(currentPort, {
        mountID: currentMount.mountID,
        epoch: currentMount.epoch,
        id: "ready-after-stale",
        method: "host.ready",
      })
      expect(ready).toMatchObject({ ok: true })
      expect(service.list().panels.find((p) => p.id === "acme.stale")).toMatchObject({
        enabled: true,
        activeDigest: installed.contentDigest,
        revision: reenabled.revision,
      })
    } finally {
      service.dispose()
      close()
    }
  })
})
