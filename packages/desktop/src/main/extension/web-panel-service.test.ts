import http from "node:http"
import { createHash, randomBytes } from "node:crypto"
import { describe, expect, test } from "bun:test"
import { Data, Option, Predicate, Schema } from "effect"
import { Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { openDatabase } from "../storage/database"
import { webPanelActivation, webPanelArtifact, webPanelGrant, webPanelStorage } from "../storage/schema"
import type { ExtensionEndpoint } from "../../shared/ipc-rpc/extensions"
import { attachWebPanelBridge } from "./web-panel-bridge"
import { createNativeWebPanelConfirm, type WebPanelConfirmDialog } from "./web-panel-confirmation"
import { authorizeManagementCall, createWebPanelService } from "./web-panel-service"
import type { WebPanelHostWindow, WebPanelServiceWindows } from "./web-panel-windows"
import { SidecarCredentials } from "../service/sidecar-credentials"
import {
  managementInputDigest,
  verifyManagementExecutionToken,
  verifyManagementWriteToken,
} from "@omnixa/plugin/package-grant"
import type { RpcError } from "@omnixa/client/promise"
import { Location } from "@omnixa/schema/location"
import { deriveManagementLeaseKeys } from "@omnixa/plugin/management-lease"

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

const BridgeReply = Schema.Struct({
  mountID: Schema.String,
  epoch: Schema.Number,
  id: Schema.String,
  ok: Schema.Boolean,
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Unknown),
})

const decodeBridgeReply = Schema.decodeUnknownOption(BridgeReply)

function sendBridgeRequest(
  port: MessagePort,
  request: {
    readonly mountID: string
    readonly epoch: number
    readonly id: string
    readonly method: string
    readonly params?: unknown
  },
) {
  return new Promise<typeof BridgeReply.Type>((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const parsed = decodeBridgeReply(event.data)

      if (Option.isNone(parsed) || parsed.value.id !== request.id) return
      port.removeEventListener("message", onMessage)
      expect(parsed.value.mountID).toBe(request.mountID)
      expect(parsed.value.epoch).toBe(request.epoch)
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
  test("list reports packaged state while admitting /2 preview, install, enable, and mount in packaged builds", async () => {
    const { db, close } = openDatabase(":memory:")
    const servers = new Map<number, readonly ExtensionEndpoint[]>()
    const harness = createBridgeTestHarness(1)

    const service = createWebPanelService({
      db,
      servers,
      packaged: true,
      windows: harness.windows,
      confirm: () => true,
    })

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
          capabilities: ["panel.storage"],
        }),
        "index.html": "<html><body>hi</body></html>",
      })

      const preview = await service.preview(archive)
      expect(preview.manifest.id).toBe("acme.pkg")
      const installed = await service.install(1, "/repo/app", archive)
      const enabled = await service.enable(1, "/repo/app", "acme.pkg", installed.contentDigest, true)
      expect(enabled.status).toBe("pending_mount")

      const mount = service.mount(1, "acme.pkg", {
        serverID: "srv-test",
        serverAttempt: 1,
        locationDirectory: "/repo/app",
      })

      expect(service.serveAsset(new Request(mount.entryUrl), new URL(mount.entryUrl)).status).toBe(200)
      expect(service.list().packaged).toBe(true)
      expect(service.list().panels.find((p) => p.id === "acme.pkg")).toMatchObject({ enabled: true })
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

    if (address === null || Predicate.isString(address)) throw new Error("Missing TCP test server address")
    const port = address.port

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
    const port1 = addr1 && !Predicate.isString(addr1) ? addr1.port : 0
    const port2 = addr2 && !Predicate.isString(addr2) ? addr2.port : 0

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

const backendDigest = "b".repeat(64)

const packageID = "acme.pool"

const serverID = "acme.pool.server"

const rpcID = "acme.pool.rpc"

const page = "acme.pool.page"

const directory = "/repo/app"

const managementManifest = {
  schema: "omnixa.gui-extension/2",
  runtime: "web_panel",
  id: "acme.pool.panel",
  name: "Acme Pool",
  version: "1.0.0",
  webPanel: { entry: "index.html", slot: "management_page", title: "Acme Pool" },
  management: {
    server: { id: serverID, packageID },
    page,
    rpc: { id: rpcID, methods: ["listAccounts", "addAccount"] },
  },
  capabilities: ["management.rpc"],
}

const inventory = (overrides?: {
  readonly version?: string
  readonly status?: "active" | "failed" | "policy_blocked"
  readonly registrationID?: string | null
  readonly methods?: readonly string[]
  readonly digest?: string
  readonly serverID?: string
  readonly packageID?: string
  readonly rpc?: string
  readonly generation?: string
  readonly error?: string
  readonly instance?: string
  readonly locationDirectory?: string
}) => {
  const serverPackageBase = {
    id: overrides?.packageID ?? packageID,
    serverID: overrides?.serverID ?? serverID,
    digest: overrides?.digest ?? backendDigest,
    activationGeneration: overrides?.generation ?? "gen-1",
    ...(overrides?.registrationID === undefined
      ? { registrationID: "reg_1" }
      : overrides.registrationID === null
        ? {}
        : { registrationID: overrides.registrationID }),
    managementRpc: overrides?.rpc ?? rpcID,
    methods: overrides?.methods ?? ["listAccounts", "addAccount"],
    status: overrides?.status ?? "active",
  }

  const serverPackage = overrides?.error ? { ...serverPackageBase, error: overrides.error } : serverPackageBase

  return {
    instance: overrides?.instance ?? "instance-1",
    location: {
      directory: overrides?.locationDirectory ?? directory,
      project: { id: "proj-1", directory, canonical: directory },
    },
    packages: [
      {
        selected: {
          id: overrides?.packageID ?? packageID,
          version: overrides?.version ?? "1.0.0",
          digest: overrides?.digest ?? backendDigest,
          name: "Acme Pool Backend",
          capabilities: ["server.rpc"],
          management: { rpc: overrides?.rpc ?? rpcID },
        },
        enabled: true,
      },
    ],
    active: [overrides?.digest ?? backendDigest],
    serverPackages: [serverPackage],
  }
}

async function openManagementService(options: {
  readonly confirm?: Parameters<typeof createWebPanelService>[0]["confirm"]
  readonly loadPackageMirror?: Parameters<typeof createWebPanelService>[0]["loadPackageMirror"]
  readonly read?: () => { readonly status: number; readonly body: unknown }
  readonly rpc?: () => { readonly status: number; readonly body: unknown }
}) {
  const { db, close } = openDatabase(":memory:")
  const bindingBodies: Schema.JsonObject[] = []
  const proofHeaders: (string | undefined)[] = []
  const rpcRequests: { readonly url: string; readonly body: Schema.JsonObject; readonly execution?: string }[] = []
  const parseBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject))

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8")
      const parsed = parseBody(raw)

      if (Option.isNone(parsed)) {
        res.writeHead(400)
        res.end()

        return
      }

      const body = parsed.value

      if (req.url === "/api/local-package-binding") {
        bindingBodies.push(body)
        const proof = req.headers["x-omnixa-management-proof"]
        proofHeaders.push(Predicate.isString(proof) ? proof : undefined)

        const reply = options.read?.() ?? {
          status: 200,
          body: inventory({ locationDirectory: Predicate.isString(body.directory) ? body.directory : directory }),
        }

        res.writeHead(reply.status, { "Content-Type": "application/json" })
        res.end(JSON.stringify(reply.body))

        return
      }

      if (req.url?.startsWith("/api/rpc/")) {
        const execution = req.headers["x-omnixa-management-execution"]
        rpcRequests.push({ url: req.url, body, execution: Predicate.isString(execution) ? execution : undefined })

        const reply = options.rpc?.() ?? { status: 200, body: { output: { accounts: ["a"] } } }

        res.writeHead(reply.status, { "Content-Type": "application/json" })
        res.end(JSON.stringify(reply.body))

        return
      }

      res.writeHead(404)
      res.end()
    })
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const address = server.address()

  if (address === null || Predicate.isString(address)) throw new Error("Missing TCP test server address")
  const port = address.port
  const url = `http://127.0.0.1:${port}`
  const instance = "instance-1"
  const key = randomBytes(32).toString("base64url")
  const harness = createBridgeTestHarness(1)
  const servers = new Map<number, readonly ExtensionEndpoint[]>([[1, [{ id: "sidecar", url, attempt: 1 }]]])

  const service = createWebPanelService({
    db,
    servers,
    packaged: false,
    windows: harness.windows,
    confirm: options.confirm ?? (() => true),
    loadPackageMirror: options.loadPackageMirror,
  })

  const archive = await packZip({
    "manifest.json": JSON.stringify(managementManifest),
    "index.html": "<!doctype html><html><body>mgmt</body></html>",
  })

  const installed = await service.install(1, directory, archive)
  await service.enable(1, directory, "acme.pool.panel", installed.contentDigest, true)
  const target = { serverID: "sidecar", serverAttempt: 1, locationDirectory: directory }

  const closeAll = () => {
    service.dispose()
    server.close()
    close()
  }

  return {
    db,
    service,
    servers,
    harness,
    target,
    url,
    instance,
    key,
    installed,
    bindingBodies,
    proofHeaders,
    rpcRequests,
    closeAll,
  }
}

describe("G01-e management surface", () => {
  test("cancels a window switch and rechecks the chosen registration before mounting a different backend", async () => {
    const state = { digest: backendDigest, version: "1.0.0", generation: "first" }
    const next = "c".repeat(64)
    const prompts: string[] = []

    const fixture = await openManagementService({
      read: () => ({ status: 200, body: inventory(state) }),
      confirm(request, dialog) {
        if (request.action !== "management_switch") return true
        prompts.push(dialog.detail)

        if (prompts.length === 2) state.generation = "restarted"

        return prompts.length !== 1
      },
    })

    const previous = SidecarCredentials.get()

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
    }

    SidecarCredentials.set(sidecar)
    const open = () => fixture.service.mountManagement(1, managementManifest.id, fixture.target)

    try {
      const first = await open()
      fixture.service.unmount(1, first.mountID)
      Object.assign(state, { digest: next, version: "2.0.0" })
      await expect(open()).rejects.toMatchObject({ code: "aborted", message: "Management version switch canceled." })

      for (const field of [directory, backendDigest, next, "1.0.0", "2.0.0"]) expect(prompts[0]).toContain(field)
      Object.assign(state, { digest: backendDigest, version: "1.0.0" })
      await open()
      expect(prompts).toHaveLength(1)
      Object.assign(state, { digest: next, version: "2.0.0" })
      await expect(open()).rejects.toThrow("changed during confirmation")
      const accepted = await open()
      expect((await open()).mountID).toBe(accepted.mountID)
      expect(prompts).toHaveLength(3)
      expect(fixture.rpcRequests).toHaveLength(0)
    } finally {
      SidecarCredentials.clear(sidecar)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("uses the enabled digest across upgrades and rollbacks, without disrupting another window", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
    }

    SidecarCredentials.set(sidecar)

    try {
      const id = managementManifest.id

      const next = await fixture.service.install(
        1,
        directory,
        await packZip({
          "manifest.json": JSON.stringify({ ...managementManifest, version: "2.0.0" }),
          "index.html": "<!doctype html><html><body>v2</body></html>",
        }),
      )

      for (const digest of [next.contentDigest, fixture.installed.contentDigest]) {
        await fixture.service.enable(1, directory, id, digest, true)
        expect((await fixture.service.managementStatus(1, id, fixture.target)).available).toBe(true)
        const mount = await fixture.service.mountManagement(1, id, fixture.target)
        expect(mount.contentDigest).toBe(digest)
        expect((await fixture.service.managementStatus(2, id, fixture.target)).available).toBe(false)
        expect((await fixture.service.mountManagement(1, id, fixture.target)).mountID).toBe(mount.mountID)
      }
    } finally {
      SidecarCredentials.clear(sidecar)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("drops a binding response when the server reconnects before management dispatch", async () => {
    let reconnect: (() => void) | undefined

    const fixture = await openManagementService({
      read: () => {
        reconnect?.()

        return { status: 200, body: inventory() }
      },
    })

    const previous = SidecarCredentials.get()

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
    }

    SidecarCredentials.set(sidecar)

    try {
      const mount = await fixture.service.mountManagement(1, managementManifest.id, fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(true)
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("missing port")
      const identity = { mountID: mount.mountID, epoch: mount.epoch }
      await sendBridgeRequest(port, { ...identity, id: "ready", method: "host.ready" })
      reconnect = () => fixture.servers.set(1, [{ id: "sidecar", url: fixture.url, attempt: 2 }])

      const reply = await sendBridgeRequest(port, {
        ...identity,
        id: "write",
        method: "management.rpc.call",
        params: { method: "addAccount" },
      })

      expect(reply).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(fixture.rpcRequests).toHaveLength(0)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(false)
    } finally {
      SidecarCredentials.clear(sidecar)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("opens a management mount only after the authoritative binding matches and forwards one guarded RPC call", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()

    try {
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
      })
      const status = await fixture.service.managementStatus(1, "acme.pool.panel", fixture.target)
      expect(status).toEqual({ available: true, managementPage: page, rpcID })
      expect(fixture.proofHeaders[0]).toMatch(/^[0-9a-f]{64}$/)
      expect(fixture.bindingBodies[0]).toEqual({ instance: fixture.instance, directory })

      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(mount.extensionID).toBe("acme.pool.panel")
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("Expected management port")
      await sendBridgeRequest(port, { mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" })

      const reply = await sendBridgeRequest(port, {
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-1",
        method: "management.rpc.call",
        params: { method: "listAccounts", input: { filter: "active" } },
      })

      expect(reply).toMatchObject({ ok: true, result: { output: { accounts: ["a"] } } })
      expect(fixture.rpcRequests).toHaveLength(1)
      expect(fixture.rpcRequests[0]?.url).toBe(
        `/api/rpc/${encodeURIComponent(rpcID)}/listAccounts?location%5Bdirectory%5D=${encodeURIComponent(directory)}`,
      )
      expect(fixture.rpcRequests[0]?.body).toEqual({
        input: { filter: "active" },
        managed: {
          packageID,
          digest: backendDigest,
          pluginID: serverID,
          activationGeneration: "gen-1",
        },
      })
      // status, mount, and one binding read before and after the RPC call.
      expect(fixture.bindingBodies).toHaveLength(4)
      fixture.servers.set(1, [{ id: "sidecar", url: fixture.url, attempt: 2 }])
      fixture.service.endpointsChanged(1)
      expect(fixture.service.serveAsset(new Request(mount.entryUrl), new URL(mount.entryUrl)).status).toBe(404)
    } finally {
      if (previous) SidecarCredentials.set(previous)
      else {
        const current = SidecarCredentials.get()

        if (current) SidecarCredentials.clear(current)
      }

      fixture.closeAll()
    }
  })

  test("drops a late RPC error after the backend activation changes", async () => {
    let generation = "gen-1"

    const fixture = await openManagementService({
      read: () => ({ status: 200, body: inventory({ generation }) }),
      rpc: () => {
        generation = "gen-2"

        return {
          status: 400,
          body: Data.taggedEnum<RpcError>().RpcError({ type: "rpc.invalid_input", message: "old input" }),
        }
      },
    })

    const previous = SidecarCredentials.get()

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
    }

    SidecarCredentials.set(sidecar)

    try {
      const mount = await fixture.service.mountManagement(1, managementManifest.id, fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(true)
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("missing port")
      const identity = { mountID: mount.mountID, epoch: mount.epoch }
      await sendBridgeRequest(port, { ...identity, id: "ready", method: "host.ready" })

      const reply = await sendBridgeRequest(port, {
        ...identity,
        id: "write",
        method: "management.rpc.call",
        params: { method: "addAccount" },
      })

      expect(reply).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(JSON.stringify(reply)).not.toContain("old input")
      expect(fixture.rpcRequests).toHaveLength(1)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(false)
    } finally {
      SidecarCredentials.clear(sidecar)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("closes the entry and rejects management mounts for every mismatched binding field", async () => {
    const cases: readonly {
      readonly name: string
      readonly inventory: unknown
      readonly status?: number
      readonly reason: string
    }[] = [
      {
        name: "missing active snapshot",
        inventory: { ...inventory(), active: undefined },
        reason: "backend_package_not_active",
      },
      {
        name: "non-active backend status",
        inventory: inventory({ status: "policy_blocked" }),
        reason: "backend_package_not_active",
      },
      {
        name: "registration changed",
        inventory: inventory({ status: "failed", error: "management_registration_changed: acme.pool.rpc" }),
        reason: "management_registration_changed",
      },
      {
        name: "missing registration id",
        inventory: inventory({ registrationID: null }),
        reason: "management_registration_changed",
      },
      {
        name: "method set mismatch",
        inventory: inventory({ methods: ["listAccounts"] }),
        reason: "management_methods_mismatch",
      },
      {
        name: "duplicate method",
        inventory: inventory({ methods: ["listAccounts", "listAccounts"] }),
        reason: "management_methods_mismatch",
      },
      {
        name: "backend rpc mismatch",
        inventory: inventory({ rpc: "acme.pool.other" }),
        reason: "backend_management_rpc_mismatch",
      },
      {
        name: "server id mismatch",
        inventory: inventory({ serverID: "other.server" }),
        reason: "backend_package_unavailable",
      },
      {
        name: "package id mismatch",
        inventory: inventory({ packageID: "other.pkg" }),
        reason: "backend_package_unavailable",
      },
      {
        name: "digest mismatch",
        inventory: {
          ...inventory(),
          packages: [
            { ...inventory().packages[0], selected: { ...inventory().packages[0].selected, digest: "c".repeat(64) } },
          ],
        },
        reason: "backend_package_unavailable",
      },
      {
        name: "missing activation generation",
        inventory: {
          ...inventory(),
          serverPackages: [{ ...inventory().serverPackages[0], activationGeneration: undefined }],
        },
        reason: "activation_generation_missing",
      },
      {
        name: "location mismatch",
        inventory: inventory({ locationDirectory: "/repo/other" }),
        reason: "binding_location_mismatch",
      },
      { name: "unauthorized binding read", inventory: {}, status: 401, reason: "binding_query_failed" },
      { name: "missing management read credential", inventory: inventory(), reason: "management_read_unavailable" },
    ]

    for (const entry of cases) {
      const omitCredential = entry.reason === "management_read_unavailable"

      const fixture = await openManagementService({
        read: () => ({ status: entry.status ?? 200, body: entry.inventory }),
      })

      const previous = SidecarCredentials.get()

      try {
        const sidecar: SidecarCredentials.Data = {
          url: fixture.url,
          password: "pw",
        }

        if (!omitCredential)
          sidecar.managementRead = { instance: fixture.instance, key: fixture.key, directories: [directory] }

        SidecarCredentials.set(sidecar)
        const status = await fixture.service.managementStatus(1, "acme.pool.panel", fixture.target)
        expect(status.available, entry.name).toBe(false)
        expect(status.reason, entry.name).toBe(entry.reason)
        await expect(
          fixture.service.mountManagement(1, "acme.pool.panel", fixture.target),
          entry.name,
        ).rejects.toMatchObject({
          code: "unavailable",
        })
        expect(fixture.rpcRequests, entry.name).toHaveLength(0)
      } finally {
        if (previous) SidecarCredentials.set(previous)
        else {
          const current = SidecarCredentials.get()

          if (current) SidecarCredentials.clear(current)
        }

        fixture.closeAll()
      }
    }
  })

  test("rejects workspace and session targets before any binding read", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()

    try {
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
      })

      const workspace = await fixture.service.managementStatus(1, "acme.pool.panel", {
        ...fixture.target,
        locationWorkspaceID: "ws-1",
      })

      expect(workspace).toEqual({ available: false, reason: "workspace_not_supported" })

      const session = await fixture.service.managementStatus(1, "acme.pool.panel", {
        ...fixture.target,
        sessionID: "sess-1",
      })

      expect(session).toEqual({ available: false, reason: "session_target_not_supported" })
      expect(fixture.bindingBodies).toHaveLength(0)
    } finally {
      if (previous) SidecarCredentials.set(previous)
      else {
        const current = SidecarCredentials.get()

        if (current) SidecarCredentials.clear(current)
      }

      fixture.closeAll()
    }
  })

  test("rejects management RPC methods outside the manifest whitelist and output with credential fields", async () => {
    const fixture = await openManagementService({
      rpc: () => ({ status: 200, body: { output: { accounts: ["a"], nested: { apiKey: "leaked" } } } }),
    })

    const previous = SidecarCredentials.get()

    try {
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
      })
      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("Expected management port")
      await sendBridgeRequest(port, { mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" })

      const undeclared = await sendBridgeRequest(port, {
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-undeclared",
        method: "management.rpc.call",
        params: { method: "deleteEverything" },
      })

      expect(undeclared).toMatchObject({ ok: false, error: { code: "unauthorized" } })
      expect(fixture.rpcRequests).toHaveLength(0)

      const leaked = await sendBridgeRequest(port, {
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-leaked",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })

      expect(leaked).toMatchObject({ ok: false, error: { code: "invalid_output" } })
      expect(leaked).not.toHaveProperty("result")
      expect(fixture.rpcRequests).toHaveLength(1)
    } finally {
      if (previous) SidecarCredentials.set(previous)
      else {
        const current = SidecarCredentials.get()

        if (current) SidecarCredentials.clear(current)
      }

      fixture.closeAll()
    }
  })

  test("withdraws an idle management page after the backend fails without a panel RPC", async () => {
    let failed = false

    const fixture = await openManagementService({
      read: () => ({ status: 200, body: inventory({ status: failed ? "failed" : "active" }) }),
    })

    const previous = SidecarCredentials.get()

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
    }

    try {
      SidecarCredentials.set(sidecar)
      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("Expected management port")
      await sendBridgeRequest(port, { mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" })

      const isRevoked = Schema.is(
        Schema.Struct({
          mountID: Schema.Literal(mount.mountID),
          epoch: Schema.Literal(mount.epoch),
          event: Schema.Literal("revoked"),
        }),
      )

      const revoked = new Promise<void>((resolve) => {
        port.addEventListener("message", (event) => {
          if (isRevoked(event.data)) resolve()
        })
      })

      failed = true
      await revoked
      expect(fixture.bindingBodies.length).toBeGreaterThan(1)
      expect(fixture.rpcRequests).toHaveLength(0)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(false)
    } finally {
      SidecarCredentials.clear(sidecar)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  }, 12_000)

  test("discards a result when the binding changes during the call and fails closed when it changes before", async () => {
    let reads = 0
    let mode: "after" | "before" = "after"

    const fixture = await openManagementService({
      read: () => {
        reads += 1

        if (mode === "before" && reads >= 1) return { status: 200, body: inventory({ generation: "gen-2" }) }

        if (mode === "after" && reads >= 2) return { status: 200, body: inventory({ generation: "gen-2" }) }

        return { status: 200, body: inventory() }
      },
    })

    const previous = SidecarCredentials.get()

    try {
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
      })
      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("Expected management port")
      await sendBridgeRequest(port, { mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" })

      // Binding changes before the call: zero management Rpc.call dispatch and the stale mount is revoked.
      mode = "before"
      reads = 0

      const before = await sendBridgeRequest(port, {
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-before",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })

      expect(before).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(fixture.rpcRequests).toHaveLength(0)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: false })

      // Re-mount, then change the binding during the call: late result is discarded and the mount invalidated.
      mode = "after"
      reads = 0
      const fresh = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, fresh.mountID, fresh.epoch)).toEqual({ granted: true })
      const freshPort = fixture.harness.portFor(fresh.mountID, fresh.epoch)

      if (!freshPort) throw new Error("Expected fresh management port")
      await sendBridgeRequest(freshPort, {
        mountID: fresh.mountID,
        epoch: fresh.epoch,
        id: "ready",
        method: "host.ready",
      })
      reads = 0

      const late = await sendBridgeRequest(freshPort, {
        mountID: fresh.mountID,
        epoch: fresh.epoch,
        id: "mgmt-after",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })

      expect(late).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(late).not.toHaveProperty("result")
      expect(fixture.rpcRequests).toHaveLength(1)
      expect(fixture.service.handoffPort(1, fresh.mountID, fresh.epoch)).toEqual({ granted: false })
    } finally {
      if (previous) SidecarCredentials.set(previous)
      else {
        const current = SidecarCredentials.get()

        if (current) SidecarCredentials.clear(current)
      }

      fixture.closeAll()
    }
  })

  test("revokes management mounts on disable, and a superseded target replaces the old mount", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()

    try {
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { instance: fixture.instance, key: fixture.key, directories: [directory] },
      })
      const first = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      const reused = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(reused.mountID).toBe(first.mountID)

      const other = await fixture.service.mountManagement(1, "acme.pool.panel", {
        ...fixture.target,
        locationDirectory: "/repo/other",
      })

      expect(other.mountID).not.toBe(first.mountID)
      expect(fixture.service.handoffPort(1, first.mountID, first.epoch)).toEqual({ granted: false })

      // Management pages cannot use the side-panel mount or target/hide entry points.
      expect(() => fixture.service.mount(1, "acme.pool.panel", fixture.target)).toThrow()
      expect(fixture.service.updateTarget(1, other.mountID, fixture.target)).toBeNull()
      expect(fixture.service.setHidden(1, other.mountID, true)).toBeNull()

      await fixture.service.disable("acme.pool.panel")
      expect(fixture.service.handoffPort(1, other.mountID, other.epoch)).toEqual({ granted: false })
      const status = await fixture.service.managementStatus(1, "acme.pool.panel", fixture.target)
      expect(status).toEqual({ available: false, reason: "management_not_enabled" })
    } finally {
      if (previous) SidecarCredentials.set(previous)
      else {
        const current = SidecarCredentials.get()

        if (current) SidecarCredentials.clear(current)
      }

      fixture.closeAll()
    }
  })
})

describe("S4-1b lease-bound management surface", () => {
  const leaseID = "lease-1"

  const lease = (fixture: { readonly instance: string; readonly key: string }, expiresAt = Date.now() + 60_000) => {
    const { readKey, executionKey } = deriveManagementLeaseKeys(Buffer.from(fixture.key, "base64url"))

    return {
      readKey,
      executionKey,
      expiresAt,
      read: { instance: fixture.instance, key: readKey, directories: [directory], leaseID, expiresAt },
      execution: { instance: fixture.instance, leaseID, key: executionKey, expiresAt },
    }
  }

  test("keeps the matching management surface only while the Desktop mirror agrees", async () => {
    let agrees = false

    const fixture = await openManagementService({
      loadPackageMirror: async () => (location, selection) =>
        agrees && location.directory === directory && selection.selected.digest === backendDigest,
    })

    const prior = SidecarCredentials.get()
    const keys = lease(fixture)

    const sidecar = {
      url: fixture.url,
      password: "pw",
      managementRead: keys.read,
      managementExecution: keys.execution,
      lifecycle: {
        ...keys.read,
        control: async () => {
          throw new Error("unexpected control")
        },
      },
    }

    SidecarCredentials.set(sidecar)

    try {
      const id = managementManifest.id
      expect((await fixture.service.managementStatus(1, id, fixture.target)).available).toBe(false)
      agrees = true
      const mount = await fixture.service.mountManagement(1, id, fixture.target)
      fixture.service.revokePackage(fixture.instance, directory + "-other")
      fixture.service.revokePackage(fixture.instance, directory, packageID, "other")
      expect((await fixture.service.mountManagement(1, id, fixture.target)).mountID).toBe(mount.mountID)
      fixture.service.revokePackage(fixture.instance, directory, packageID, backendDigest)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch).granted).toBe(false)
      expect(fixture.rpcRequests).toHaveLength(0)
    } finally {
      SidecarCredentials.clear(sidecar)

      if (prior) SidecarCredentials.set(prior)
      fixture.closeAll()
    }
  })

  test("sends a lease-bound execution token, verifies its claims, and rejects a lease mismatch", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()
    const keys = lease(fixture)
    SidecarCredentials.set({
      url: fixture.url,
      password: "pw",
      managementRead: keys.read,
      managementExecution: keys.execution,
    })

    try {
      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      const port = fixture.harness.portFor(mount.mountID, mount.epoch)

      if (!port) throw new Error("Expected management port")
      await sendBridgeRequest(port, { mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" })

      const reply = await sendBridgeRequest(port, {
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-lease",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })

      expect(reply).toMatchObject({ ok: true, result: { output: { accounts: ["a"] } } })
      expect(fixture.rpcRequests).toHaveLength(1)
      const token = fixture.rpcRequests[0]?.execution
      expect(token).toBeDefined()
      const claims = verifyManagementExecutionToken(keys.executionKey, token)
      expect(claims).toMatchObject({
        instance: fixture.instance,
        leaseID,
        windowID: 1,
        mountID: mount.mountID,
        epoch: mount.epoch,
        serverAttempt: 1,
        directory,
        packageID,
        digest: backendDigest,
        pluginID: serverID,
        activationGeneration: "gen-1",
        registrationID: "reg_1",
        rpcID,
        method: "listAccounts",
      })
      // The read key must never produce a valid execution token.
      expect(verifyManagementExecutionToken(keys.readKey, token)).toBeUndefined()

      // Changing only the lease credentials revokes the mount without any new RPC call.
      SidecarCredentials.set({
        url: fixture.url,
        password: "pw",
        managementRead: { ...keys.read, leaseID: "lease-2" },
        managementExecution: { ...keys.execution, leaseID: "lease-2" },
      })
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: false })
      expect(fixture.rpcRequests).toHaveLength(1)
    } finally {
      SidecarCredentials.clear(SidecarCredentials.get()!)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("refuses an expired lease before any binding read or dispatch and revokes the mount", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()
    const keys = lease(fixture, Date.now() - 1)
    SidecarCredentials.set({
      url: fixture.url,
      password: "pw",
      managementRead: keys.read,
      managementExecution: keys.execution,
    })

    try {
      const status = await fixture.service.managementStatus(1, "acme.pool.panel", fixture.target)
      expect(status).toEqual({ available: false, reason: "management_lease_unavailable" })
      expect(fixture.bindingBodies).toHaveLength(0)
      expect(fixture.rpcRequests).toHaveLength(0)
    } finally {
      SidecarCredentials.clear(SidecarCredentials.get()!)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })

  test("a credential change revokes mounted management pages and drops the old execution path", async () => {
    const fixture = await openManagementService({})
    const previous = SidecarCredentials.get()
    const keys = lease(fixture)
    SidecarCredentials.set({
      url: fixture.url,
      password: "pw",
      managementRead: keys.read,
      managementExecution: keys.execution,
    })

    try {
      const mount = await fixture.service.mountManagement(1, "acme.pool.panel", fixture.target)
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: true })
      // A reconnect replaces credentials with an ordinary-only handoff (no management lease).
      SidecarCredentials.set({ url: fixture.url, password: "pw" })
      expect(fixture.service.handoffPort(1, mount.mountID, mount.epoch)).toEqual({ granted: false })
      expect(fixture.rpcRequests).toHaveLength(0)
    } finally {
      SidecarCredentials.clear(SidecarCredentials.get()!)

      if (previous) SidecarCredentials.set(previous)
      fixture.closeAll()
    }
  })
})

describe("ordinary management write confirmation", () => {
  function setup() {
    const dialogs: WebPanelConfirmDialog[] = []
    const state = { live: true, destroyed: false, response: 1, checks: 0, binding: true }
    const window = { isDestroyed: () => state.destroyed }
    const policy = { packageID, digest: backendDigest, rpcID, methods: ["listAccounts"], writes: ["addAccount"] }

    const input = {
      policy: [policy],
      execution: { key: randomBytes(32).toString("base64url"), expiresAt: Date.now() + 60_000 },
      extensionID: managementManifest.id,
      contentDigest: "a".repeat(64),
      revision: 2,
      project: Schema.decodeUnknownSync(Location.PublicInfo)(inventory().location).project,
      input: { name: "Mira", limit: 3 },
      call: {
        instance: "instance-1",
        leaseID: "lease-1",
        windowID: 4,
        mountID: "management-page",
        epoch: 2,
        serverAttempt: 3,
        directory,
        packageID,
        digest: backendDigest,
        pluginID: serverID,
        activationGeneration: "gen-1",
        registrationID: "reg_1",
        rpcID,
        method: "addAccount",
      },
      confirm: createNativeWebPanelConfirm({
        resolveWindow: (id) => (id === 4 ? window : undefined),
        showMessageBox: async (parent, dialog) => {
          expect(parent).toBe(window)
          dialogs.push(dialog)

          return { response: state.response }
        },
      }),
      live: () => state.live,
      recheck: async () => {
        state.checks++

        return state.binding
      },
    }

    return { dialogs, input, policy, state }
  }

  test("confirms each W once on its own window and signs the exact request in an independent domain", async () => {
    const fixture = setup()
    const input = fixture.input
    const first = await authorizeManagementCall(input)
    const second = await authorizeManagementCall(input)

    if (!first.ok || !second.ok) throw new Error("expected confirmed writes")
    expect(fixture.state.checks).toBe(2)
    expect(fixture.dialogs).toHaveLength(2)

    for (const dialog of fixture.dialogs) {
      expect(dialog).toMatchObject({ cancelId: 0, defaultId: 0, noLink: true })

      for (const value of [
        packageID,
        backendDigest,
        input.contentDigest,
        directory,
        rpcID,
        input.call.method,
        JSON.stringify(input.input),
      ]) {
        expect(dialog.detail).toContain(value)
      }

      expect(dialog.detail).not.toContain(input.execution.key)
      expect(dialog.detail).not.toContain(input.call.leaseID)
    }

    expect(verifyManagementExecutionToken(input.execution.key, first.token)).toBeUndefined()
    const claims = verifyManagementWriteToken(input.execution.key, first.token)
    expect(claims).toMatchObject({
      ...input.call,
      v: 2,
      revision: input.revision,
      contentDigest: input.contentDigest,
      extensionID: input.extensionID,
      project: input.project,
      inputDigest: managementInputDigest(input.input),
    })

    if (!claims) throw new Error("expected write scope")
    expect(claims.expiresAt - claims.confirmedAt).toBeLessThanOrEqual(30_000)
    expect(claims.nonce).not.toBe(verifyManagementWriteToken(input.execution.key, second.token)?.nonce)
    expect(managementInputDigest(undefined)).not.toBe(managementInputDigest(null))
  })

  test("cancellation and lost window, lease, binding or arguments return no token and never replay", async () => {
    const fixture = setup()
    const input = fixture.input
    fixture.state.response = 0
    expect(await authorizeManagementCall(input)).toMatchObject({ ok: false, code: "unauthorized" })
    expect(fixture.state.checks).toBe(0)
    fixture.state.response = 1
    fixture.state.destroyed = true
    expect((await authorizeManagementCall(input)).ok).toBe(false)
    fixture.state.destroyed = false
    expect(
      (await authorizeManagementCall({ ...input, execution: { ...input.execution, expiresAt: Date.now() - 1 } })).ok,
    ).toBe(false)
    expect(fixture.dialogs).toHaveLength(1)
    fixture.state.binding = false
    expect(await authorizeManagementCall(input)).toMatchObject({ ok: false, invalidate: true })
    fixture.state.binding = true
    expect(
      (
        await authorizeManagementCall({
          ...input,
          recheck: async () => {
            input.input.limit++

            return true
          },
        })
      ).ok,
    ).toBe(false)

    const stale = await authorizeManagementCall({
      ...input,
      confirm: async (request, dialog) => {
        const result = await input.confirm(request, dialog)
        fixture.state.live = false

        return result
      },
    })

    expect(stale).toMatchObject({ ok: false, invalidate: true })
    expect(fixture.dialogs).toHaveLength(4)
    expect(fixture.state.checks).toBe(1)
  })

  test("ambiguous policy, unreviewed writes and credential fields never prompt; R only receives v1", async () => {
    const fixture = setup()
    const input = fixture.input
    const policy = fixture.policy

    for (const entries of [
      [],
      [policy, policy],
      [{ ...policy, methods: ["addAccount"] }],
      [{ ...policy, writes: [] }],
    ]) {
      expect(await authorizeManagementCall({ ...input, policy: entries })).toMatchObject({
        ok: false,
        code: "unauthorized",
      })
    }

    expect(await authorizeManagementCall({ ...input, input: { nested: { access_token: "redacted" } } })).toMatchObject({
      ok: false,
      code: "invalid_input",
    })
    expect(await authorizeManagementCall({ ...input, input: { name: "a".repeat(4096) } })).toMatchObject({
      ok: false,
      code: "payload_too_large",
    })
    const read = await authorizeManagementCall({ ...input, call: { ...input.call, method: "listAccounts" } })

    if (!read.ok) throw new Error("expected R authorization")
    expect(verifyManagementExecutionToken(input.execution.key, read.token)?.v).toBe(1)
    expect(verifyManagementWriteToken(input.execution.key, read.token)).toBeUndefined()
    expect(fixture.dialogs).toHaveLength(0)
    expect(fixture.state.checks).toBe(0)
  })
})
