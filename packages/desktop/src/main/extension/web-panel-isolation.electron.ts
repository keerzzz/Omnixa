import { Predicate } from "effect"
import { spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { Readable } from "node:stream"
import { text } from "node:stream/consumers"
import { openPackageChannel } from "../service/package-channel"
import { SidecarCredentials } from "../service/sidecar-credentials"
import { createWebPanelService } from "./web-panel-service"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, protocol, session } from "electron"
import { openDatabase } from "../storage/database"
import { wireNavigationPolicy } from "../windows/security"
import { attachWebPanelBridge, type BridgeResponse } from "./web-panel-bridge"
import { handoffWebPanelPort, wireWebPanelWindowSecurity } from "./web-panel-host"
import { createWebPanelManager } from "./web-panel-manager"
import { createWebPanelRegistry } from "./web-panel-protocol"

// Prevent Electron from ever opening a blocking native GUI error dialog.
dialog.showErrorBox = (title, content) => {
  console.error("[electron dialog.showErrorBox]", title, content)
}

process.on("uncaughtException", (error) => {
  console.error("[electron uncaughtException]", error)
  process.exit(1)
})

process.on("unhandledRejection", (error) => {
  console.error("[electron unhandledRejection]", error)
  process.exit(1)
})

protocol.registerSchemesAsPrivileged([
  {
    scheme: "oc",
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)

const INTER_FONT_PATH = path.resolve(process.cwd(), "../ui/src/assets/fonts/Inter.ttf")

if (!fs.existsSync(INTER_FONT_PATH)) {
  throw new Error(`Expected valid repository font fixture at ${INTER_FONT_PATH}`)
}

const VALID_FONT_BYTES = fs.readFileSync(INTER_FONT_PATH)

async function packZip(files: Record<string, string | Uint8Array>) {
  const writer = new ZipWriter(new Uint8ArrayWriter())

  for (const [name, content] of Object.entries(files)) {
    const bytes = Predicate.isString(content) ? new TextEncoder().encode(content) : content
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

function makePanelFiles(id: string, probeOrigin: string, otherNoncePlaceholder: string) {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <div id="marker">isolated</div>
  <img id="local-img" src="./pixel.png" />
  <a id="dl-link" href="./pixel.png" download="pixel.png">download</a>
  <a id="blank-link" href="${probeOrigin}/blank" target="_blank">blank</a>
  <script src="./classic.js"></script>
  <script type="module" src="./mod.js"></script>
  <script src="./probe.js" data-probe="${probeOrigin}" data-other="${otherNoncePlaceholder}"></script>
</body>
</html>`

  const css = `
@font-face {
  font-family: "PanelTestFont";
  src: url("./panel.ttf") format("truetype");
}
#marker {
  color: rgb(21, 42, 63);
  font-family: "PanelTestFont", sans-serif;
}
`

  const classicJs = `window.__classicLoaded = true;`
  const modJs = `window.__moduleLoaded = true;`

  const probeJs = `
(async () => {
  const probeScript = document.currentScript || document.querySelector("script[data-probe]")
  const probeOrigin = probeScript?.dataset?.probe || ""
  const otherNonce = probeScript?.dataset?.other || ""

  if (document.readyState !== "complete") {
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }))
  }
  let fontLoaded = false
  let fontStatus = "unloaded"
  try {
    const faces = await document.fonts.load('16px "PanelTestFont"')
    const face = faces.find((entry) => entry.family.replace(/^["']|["']$/g, "") === "PanelTestFont")
    fontStatus = face ? face.status : "missing"
    fontLoaded = Boolean(face && face.status === "loaded")
  } catch {
    fontStatus = "error"
    fontLoaded = false
  }
  const img = document.getElementById("local-img")
  const cssColor = getComputedStyle(document.getElementById("marker")).color

  const result = {
    classicLoaded: Boolean(window.__classicLoaded),
    moduleLoaded: Boolean(window.__moduleLoaded),
    cssLoaded: cssColor === "rgb(21, 42, 63)",
    imgLoaded: Boolean(img && img.complete && img.naturalWidth === 1),
    fontLoaded,
    fontStatus,
    noRequire: typeof require === "undefined",
    noProcess: typeof process === "undefined",
    noHostPreloadBridge: typeof window.omnixaHostBridge === "undefined",
    localStorageBlocked: false,
    crossPanelDomBlocked: false,
    crossPanelScriptBlocked: false,
    topNavBlocked: false,
    fetchBlocked: false,
    xhrBlocked: false,
    wsBlocked: false,
    sseBlocked: false,
    popupBlocked: false,
    extImgBlocked: false,
    extScriptBlocked: false,
    portCount: 0,
    bridgeReadyOk: false,
    storageRoundTripOk: false,
    afterNavReplyReceived: false,
  }

  try {
    localStorage.setItem("k", "v")
  } catch {
    result.localStorageBlocked = true
  }

  try {
    void window.parent.document.body
  } catch {
    result.crossPanelDomBlocked = true
  }

  try {
    window.top.location.href = probeOrigin + "/top-nav"
  } catch {
    result.topNavBlocked = true
  }

  result.crossPanelScriptBlocked = await new Promise((resolve) => {
    const s = document.createElement("script")
    s.onload = () => resolve(false)
    s.onerror = () => resolve(true)
    s.src = "oc://ext-panel/" + otherNonce + "/classic.js"
    document.body.appendChild(s)
  })

  try {
    await fetch(probeOrigin + "/fetch")
  } catch {
    result.fetchBlocked = true
  }

  result.xhrBlocked = await new Promise((resolve) => {
    try {
      const xhr = new XMLHttpRequest()
      xhr.open("GET", probeOrigin + "/xhr")
      xhr.onload = () => resolve(false)
      xhr.onerror = () => resolve(true)
      xhr.send()
    } catch {
      resolve(true)
    }
  })

  result.wsBlocked = await new Promise((resolve) => {
    try {
      const ws = new WebSocket(probeOrigin.replace("http://", "ws://") + "/ws")
      ws.onopen = () => { ws.close(); resolve(false) }
      ws.onerror = () => resolve(true)
    } catch {
      resolve(true)
    }
  })

  result.sseBlocked = await new Promise((resolve) => {
    try {
      const es = new EventSource(probeOrigin + "/sse")
      es.onopen = () => { es.close(); resolve(false) }
      es.onerror = () => { es.close(); resolve(true) }
    } catch {
      resolve(true)
    }
  })

  try {
    navigator.sendBeacon(probeOrigin + "/beacon", "x")
  } catch {}

  try {
    const w = window.open(probeOrigin + "/popup", "_blank")
    result.popupBlocked = w === null
  } catch {
    result.popupBlocked = true
  }

  document.getElementById("blank-link")?.click()

  result.extImgBlocked = await new Promise((resolve) => {
    const ext = document.createElement("img")
    ext.onload = () => resolve(false)
    ext.onerror = () => resolve(true)
    ext.src = probeOrigin + "/ext-img.png"
    document.body.appendChild(ext)
  })

  result.extScriptBlocked = await new Promise((resolve) => {
    const s = document.createElement("script")
    s.onload = () => resolve(false)
    s.onerror = () => resolve(true)
    s.src = probeOrigin + "/ext.js"
    document.body.appendChild(s)
  })

  // Raw window.parent.postMessage business RPC must be ignored by host.
  window.parent.postMessage({ mountID: "raw", epoch: 1, id: "raw-rpc", method: "panel.storage.get", params: { key: "k" } }, "*")

  window.addEventListener("message", (event) => {
    if (event.data && event.data.type === "omnixa:panel:init" && event.ports && event.ports[0]) {
      result.portCount += 1
      const port = event.ports[0]
      window.__panelPort = port
      const mountID = event.data.mountID
      const epoch = event.data.epoch
      port.onmessage = (e) => {
        if (e.data && e.data.id === "ready-1" && e.data.ok === true) {
          result.bridgeReadyOk = true
          port.postMessage({ mountID, epoch, id: "set-1", method: "panel.storage.set", params: { key: "hello", value: "world" } })
          return
        }
        if (e.data && e.data.id === "set-1" && e.data.ok === true) {
          result.storageRoundTripOk = true
          window.parent.postMessage({ type: "fixture:panel:snapshot", snapshot: result }, "*")
          return
        }
        if (e.data && e.data.id === "after-nav") {
          result.afterNavReplyReceived = true
          window.parent.postMessage({ type: "fixture:panel:snapshot", snapshot: result }, "*")
        }
      }
      port.start()
      port.postMessage({ mountID, epoch, id: "ready-1", method: "host.ready" })
    }
  })

  window.parent.postMessage({ type: "fixture:panel:loaded", snapshot: result }, "*")
})()
`

  return {
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id,
      name: id,
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: id },
      capabilities: ["panel.storage"],
    }),
    "index.html": html,
    "style.css": css,
    "classic.js": classicJs,
    "mod.js": modJs,
    "probe.js": probeJs,
    "pixel.png": PNG_1X1,
    "panel.ttf": VALID_FONT_BYTES,
  }
}

function makeRedirectingPanelFiles(id: string, redirectTargetUrl: string) {
  return {
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id,
      name: id,
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: id },
      capabilities: ["panel.storage"],
    }),
    "index.html": `<!doctype html><html><body><script src="./redirect.js" data-target="${redirectTargetUrl}"></script></body></html>`,
    "redirect.js": `
(() => {
  const s = document.currentScript || document.querySelector("script[data-target]")
  const target = s?.dataset?.target || ""
  window.parent.postMessage({ type: "fixture:n1:attempting", target }, "*")
  location.href = target
})()
`,
  }
}

function makeSimpleStoragePanelFiles(id: string) {
  return {
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id,
      name: id,
      version: "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: id },
      capabilities: ["panel.storage"],
    }),
    "index.html": `<!doctype html><html><body><script src="./app.js"></script></body></html>`,
    "app.js": `
(() => {
  window.addEventListener("message", (event) => {
    if (event.data && event.data.type === "omnixa:panel:init" && event.ports && event.ports[0]) {
      const port = event.ports[0]
      window.__panelPort = port
      const mountID = event.data.mountID
      const epoch = event.data.epoch
      port.onmessage = (e) => {
        if (e.data && e.data.id === "ready-1" && e.data.ok === true) {
          window.parent.postMessage({ type: "fixture:simple:ready", mountID }, "*")
          port.postMessage({ mountID, epoch, id: "set-1", method: "panel.storage.set", params: { key: "hello", value: "from-doc" } })
          return
        }
        if (e.data && e.data.id === "set-1" && e.data.ok === true) {
          window.parent.postMessage({ type: "fixture:simple:stored", mountID }, "*")
        }
      }
      port.start()
      port.postMessage({ mountID, epoch, id: "ready-1", method: "host.ready" })
    }
  })
  window.parent.postMessage({ type: "fixture:simple:loaded", url: location.href }, "*")
})()
`,
  }
}

async function waitUntil(label: string, predicate: () => Promise<boolean> | boolean, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const remaining = Math.max(1, deadline - Date.now())

    const matched = await Promise.race([
      Promise.resolve()
        .then(() => predicate())
        .catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), remaining)),
    ])

    if (matched) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  throw new Error(`Timed out waiting for condition: ${label}`)
}

function managementFiles(id: string, origin: string) {
  return {
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id,
      name: "Controls",
      version: "1",
      webPanel: { entry: "index.html", slot: "management_page", title: "Controls" },
      capabilities: ["management.rpc"],
      management: {
        page: "controls",
        server: { id: "acme.server", packageID: "acme.backend" },
        rpc: { id: "acme.control", methods: ["read", "increment"] },
      },
    }),
    "index.html": '<!doctype html><script src="./controls.js"></script>',
    "controls.js": `
      window.addEventListener("message", async (event) => {
        if (event.source !== parent || event.data?.type !== "omnixa:panel:init") return
        const port = event.ports[0]
        const {mountID, epoch} = event.data
        const isolated = !window.electron && !window.omnixaHostBridge && !window.require && !window.process && !document.referrer
        const blocked = await fetch(${JSON.stringify(origin + "/management")}).then(() => false, () => true)
        port.onmessage = ({data}) => {
          if (data.id === "ready" && data.ok) parent.postMessage({ready: true, isolated, blocked, fields: Object.keys(data.result).sort()}, "*")
          if (data.id === "call") parent.postMessage({reply: data.ok ? data.result.output : data.error.code}, "*")
        }
        window.addEventListener("message", e => {
          if (e.source === parent && e.data?.call) port.postMessage({mountID, epoch, id: "call", method: "management.rpc.call", params: {method: e.data.call, input: {}}})
        })
        port.postMessage({mountID, epoch, id: "ready", method: "host.ready"})
      })
    `,
  }
}

const managementHost = `<!doctype html><body><script>
  let panel
  let resolveCall
  window.addEventListener("message", event => {
    if (event.source === window && event.data?.type === "omnixa:preload:panel-port" && panel.src === event.data.meta.entryUrl) {
      const {mountID,epoch} = event.data.meta
      panel.contentWindow.postMessage({type:"omnixa:panel:init",mountID,epoch}, "*", [event.ports[0]])
    }
    if (event.source !== panel?.contentWindow) return
    if (event.data.ready) {
      window.handshake = event.data
      window.ready = true
    }
    if ("reply" in event.data) resolveCall(event.data.reply)
  })
  window.openPanel = mount => {
    window.ready = false
    panel?.remove()
    panel = document.createElement("iframe")
    panel.sandbox = "allow-scripts"
    panel.referrerPolicy = "no-referrer"
    panel.src = mount.entryUrl
    panel.onload = () => window.omnixaHostBridge.requestHandoff(mount.mountID, mount.epoch)
    document.body.appendChild(panel)
  }
  window.call = call => new Promise(resolve => {
    resolveCall = resolve
    panel.contentWindow.postMessage({call}, "*")
  })
</script></body>`

// The test backend uses the production Server, Core and PackageStore with an isolated archive grant.
async function managementJourney(preload: string, probeOrigin: string) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "omnixa-g01e-")))
  const directory = path.join(root, "project")

  const child = spawn(process.env.FIXTURE_BUN!, [path.resolve("../server/test/fixture/web-panel-management.ts")], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      OMNIXA_TEST_HOME: root,
      HOME: root,
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      XDG_STATE_HOME: path.join(root, "state"),
      TMPDIR: root,
      OMNIXA_DISABLE_MODELS_FETCH: "true",
    },
    stdio: ["pipe", "ignore", "inherit", "pipe"],
    timeout: 25_000,
  })

  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()))
  const { db, close } = openDatabase(":memory:")

  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })

  let channel: ReturnType<typeof openPackageChannel> | undefined
  let service: ReturnType<typeof createWebPanelService> | undefined

  try {
    const pipe = child.stdio[3]

    if (!(pipe instanceof Readable)) throw new Error("No fixture pipe")
    const handoff: unknown = JSON.parse(await text(pipe))
    const archive = fs.readFileSync(path.join(root, "backend.zip"))
    const digest = createHash("sha256").update(archive).digest("hex")
    const backend = openPackageChannel(handoff, [directory], fetch, digest)
    channel = backend
    const connection = backend.connection()

    if (!connection) throw new Error("Missing test grant")
    SidecarCredentials.set(backend.sidecar)
    const base = { directory, instance: connection.instance }

    const apply = async (action: "install" | "enable" | "disable") => {
      const view = await backend.request(base)

      const command = {
        action,
        operation: randomUUID(),
        confirmed: Date.now(),
        window: win.id,
        port: 1,
        before: view.packages[0] ?? null,
        location: view.location,
        id: "acme.backend",
        version: "1",
        digest,
      }

      const request =
        action === "install" ? { ...base, command, source: archive.toString("base64") } : { ...base, command }

      return backend.request(request)
    }

    const target = { serverID: "sidecar", serverAttempt: 1, locationDirectory: directory }

    const panels = createWebPanelService({
      db,
      packaged: app.isPackaged,
      confirm: () => true,
      servers: new Map([[win.id, [{ id: "sidecar", attempt: 1, url: connection.server }]]]),
      windows: {
        listMainWindows: () => [win],
        getWindowById: (id) => BrowserWindow.fromId(id),
        onMainWindow: () => () => {},
        wireWindowSecurity: (_, registry, options) => wireWebPanelWindowSecurity(win, registry, options),
        handoffPort: (input) => handoffWebPanelPort({ ...input, win, portChannel: "fixture:panel-port" }),
      },
    })

    service = panels
    const extension = "acme.controls"
    const front = await panels.install(win.id, directory, await packZip(managementFiles(extension, probeOrigin)))
    await panels.enable(win.id, directory, extension, front.contentDigest, true)
    await apply("install")
    const beforeEnable = await panels.managementStatus(win.id, extension, target)
    const first = await apply("enable")
    const state = first.serverPackages?.[0]

    if (state?.status !== "active") throw new Error("Management backend did not activate: " + state?.error)
    ipcMain.handle("fixture:handoff", (_event, payload) => panels.handoffPort(win.id, payload.mountID, payload.epoch))

    const open = async () => {
      const mount = await panels.mountManagement(win.id, extension, target)
      await win.webContents.executeJavaScript("window.openPanel(" + JSON.stringify(mount) + ")")
      await waitUntil("management handshake", () => win.webContents.executeJavaScript("window.ready === true"))

      return mount
    }

    session.defaultSession.protocol.handle("oc", (request) => {
      const url = new URL(request.url)

      if (url.href === "oc://renderer/management.html")
        return new Response(managementHost, { headers: { "Content-Type": "text/html" } })

      return panels.serveAsset(request, url)
    })
    await win.loadURL("oc://renderer/management.html")
    const old = await open()
    const handshake = await win.webContents.executeJavaScript("window.handshake")
    const increment = await win.webContents.executeJavaScript('window.call("increment")')
    const read = await win.webContents.executeJavaScript('window.call("read")')
    const denied = await win.webContents.executeJavaScript('window.call("other")')
    await apply("disable")
    const next = (await apply("enable")).serverPackages?.[0]
    const stale = await win.webContents.executeJavaScript('window.call("increment")')
    const revoked = panels.serveAsset(new Request(old.entryUrl), new URL(old.entryUrl)).status
    const fresh = await open()
    const afterRestart = await win.webContents.executeJavaScript('window.call("read")')
    await panels.disable(extension)
    const disabled = panels.serveAsset(new Request(fresh.entryUrl), new URL(fresh.entryUrl)).status
    await apply("disable")

    return {
      beforeEnable: beforeEnable.available,
      handshake,
      increment,
      read,
      denied,
      stale,
      revoked,
      afterRestart,
      disabled,
      newGeneration:
        next?.status === "active" &&
        next.activationGeneration !== state.activationGeneration &&
        next.registrationID !== state.registrationID,
    }
  } finally {
    service?.dispose()
    channel?.close()
    win.destroy()
    close()
    child.stdin?.end()
    await closed
    fs.rmSync(root, { recursive: true, force: true })
  }
}

async function run() {
  const probeHits: string[] = []

  const server = http.createServer((req, res) => {
    probeHits.push(`${req.method} ${req.url}`)
    res.writeHead(200, { "Content-Type": "text/plain" })
    res.end("ok")
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()

  if (!address || Predicate.isString(address)) throw new Error("Failed to bind loopback probe server.")
  const probeOrigin = `http://127.0.0.1:${address.port}`

  const preloadDir = fs.mkdtempSync(path.join(os.tmpdir(), "omnixa-g01b-preload-"))
  const preloadPath = path.join(preloadDir, "host-preload.cjs")
  fs.writeFileSync(
    preloadPath,
    `const { contextBridge, ipcRenderer } = require("electron");
ipcRenderer.on("fixture:panel-port", (event, meta) => {
  window.postMessage({ type: "omnixa:preload:panel-port", meta }, "*", [event.ports[0]]);
});
contextBridge.exposeInMainWorld("omnixaHostBridge", {
  token: "HOST_ONLY_SECRET",
  requestHandoff: (mountID, epoch) => ipcRenderer.invoke("fixture:handoff", { mountID, epoch }),
});
`,
  )

  app.on("window-all-closed", () => undefined)
  await app.whenReady()
  const { db, close } = openDatabase(":memory:")

  let activeWin: BrowserWindow | undefined

  try {
    const manager = createWebPanelManager(db, { confirm: () => true })
    const registry = createWebPanelRegistry(db)
    const confirmTarget = { windowId: 1, directory: "/synthetic/workspace", isValid: () => true }

    // 1. Verify B1 directly: Electron MessageChannelMain + production attachWebPanelBridge
    const mainInstalled = await manager.install(
      await packZip(makePanelFiles("acme.mainport", probeOrigin, "unused")),
      confirmTarget,
    )

    const mainEnabled = await manager.authorizeAndEnable("acme.mainport", mainInstalled.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (mainEnabled.status !== "ready") throw new Error("Expected acme.mainport ready")

    const mainMount = registry.createMount({
      extensionID: "acme.mainport",
      contentDigest: mainInstalled.contentDigest,
      revision: mainEnabled.revision,
      windowID: 1,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    const mainChannel = new MessageChannelMain()

    const mainBridge = attachWebPanelBridge(mainChannel.port1, mainMount.mountID, mainMount.epoch, {
      registry,
      manager,
      host: { getTheme: () => "dark", getLocale: () => "en" },
    })

    const mainResponses = new Map<string, (frame: BridgeResponse) => void>()

    const isBridgeResponse = (value: unknown): value is BridgeResponse =>
      Predicate.isObjectOrArray(value) &&
      "id" in value &&
      Predicate.isString(value.id) &&
      "ok" in value &&
      Predicate.isBoolean(value.ok)

    mainChannel.port2.on("message", (event) => {
      if (isBridgeResponse(event.data)) {
        mainResponses.get(event.data.id)?.(event.data)
        mainResponses.delete(event.data.id)
      }
    })
    mainChannel.port2.start()

    const sendMain = (frame: { mountID: string; epoch: number; id: string; method: string }) =>
      new Promise<BridgeResponse>((resolve) => {
        mainResponses.set(frame.id, resolve)
        mainChannel.port2.postMessage(frame)
      })

    const mainReady = await sendMain({
      mountID: mainMount.mountID,
      epoch: mainMount.epoch,
      id: "m-ready",
      method: "host.ready",
    })

    const mainUnauth = await sendMain({
      mountID: mainMount.mountID,
      epoch: mainMount.epoch,
      id: "m-unauth",
      method: "session.context.read",
    })

    registry.revokeMount(mainMount.mountID, "test_revoke")
    const mainClosedAfterRevoke = mainBridge.closed
    mainChannel.port2.close()

    // 2. Real BrowserWindow + host preload + production registry.serveAsset + wireWebPanelWindowSecurity + MessageChannelMain
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })

    activeWin = win
    win.webContents.on("console-message", (details) => {
      if (details.level === "error") console.error("[renderer console]", details.message)
    })
    const security = wireWebPanelWindowSecurity(win, registry)

    // Install panel B first so panel A can attempt cross-panel nonce access to B.
    const installB = await manager.install(
      await packZip(makePanelFiles("acme.panelb", probeOrigin, "nonexistent")),
      confirmTarget,
    )

    const enableB = await manager.authorizeAndEnable("acme.panelb", installB.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableB.status !== "ready") throw new Error("Expected acme.panelb ready")

    const mountB = registry.createMount({
      extensionID: "acme.panelb",
      contentDigest: installB.contentDigest,
      revision: enableB.revision,
      windowID: win.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    const installA = await manager.install(
      await packZip(makePanelFiles("acme.panela", probeOrigin, mountB.nonce)),
      confirmTarget,
    )

    const enableA = await manager.authorizeAndEnable("acme.panela", installA.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableA.status !== "ready") throw new Error("Expected acme.panela ready")

    const mountA = registry.createMount({
      extensionID: "acme.panela",
      contentDigest: installA.contentDigest,
      revision: enableA.revision,
      windowID: win.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    let fontAssetServed200 = false
    const bridgesByMount = new Map<string, ReturnType<typeof attachWebPanelBridge>>()
    const windowsByMount = new Map<string, BrowserWindow>()
    windowsByMount.set(mountA.mountID, win)
    windowsByMount.set(mountB.mountID, win)
    let duplicateHandoffRejected = false

    ipcMain.handle("fixture:handoff", (_event, payload: { readonly mountID: string; readonly epoch: number }) => {
      const targetWin = windowsByMount.get(payload.mountID)

      if (!targetWin) return { granted: false }

      const res = handoffWebPanelPort({
        win: targetWin,
        registry,
        mountID: payload.mountID,
        epoch: payload.epoch,
        portChannel: "fixture:panel-port",
        bridgeDeps: {
          registry,
          manager,
          host: { getTheme: () => "dark", getLocale: () => "en" },
        },
      })

      if (!res.granted) return { granted: false }
      bridgesByMount.set(payload.mountID, res.bridge)

      return { granted: true, frameToken: res.frameToken, frameTreeNodeId: res.frameTreeNodeId }
    })

    const hostPages = new Map<string, string>()
    hostPages.set(
      "/host.html",
      `<!doctype html><html><body>
          <script>
            window.__hostPreloadPresent = Boolean(window.omnixaHostBridge && window.omnixaHostBridge.token === "HOST_ONLY_SECRET");
            window.__latestPanelSnapshot = null;
            window.__rawWindowRpcIgnored = true;
            window.__handoffResult = null;
            const iframesByMount = new Map();
            let panelA = null;
            window.addEventListener("message", async (event) => {
              if (event.source === window && event.data && event.data.type === "omnixa:preload:panel-port" && event.ports && event.ports[0]) {
                const meta = event.data.meta;
                const targetFrame = iframesByMount.get(meta.mountID);
                if (targetFrame && targetFrame.src === meta.entryUrl) {
                  targetFrame.contentWindow.postMessage({ type: "omnixa:panel:init", mountID: meta.mountID, epoch: meta.epoch }, "*", [event.ports[0]]);
                }
                return;
              }
              if (panelA && event.data && event.data.type === "fixture:panel:loaded" && event.source === panelA.contentWindow) {
                window.__latestPanelSnapshot = event.data.snapshot;
                window.__handoffResult = await window.omnixaHostBridge.requestHandoff(${JSON.stringify(mountA.mountID)}, ${mountA.epoch});
                return;
              }
              if (panelA && event.data && event.data.type === "fixture:panel:snapshot" && event.source === panelA.contentWindow) {
                window.__latestPanelSnapshot = event.data.snapshot;
                return;
              }
              if (event.data && typeof event.data.method === "string") {
                window.__rawWindowRpcIgnored = true;
              }
            });
            panelA = document.createElement("iframe");
            panelA.id = "panel-a";
            panelA.setAttribute("sandbox", "allow-scripts");
            panelA.src = ${JSON.stringify(mountA.entryUrl)};
            iframesByMount.set(${JSON.stringify(mountA.mountID)}, panelA);
            document.body.appendChild(panelA);
            const panelB = document.createElement("iframe");
            panelB.id = "panel-b";
            panelB.setAttribute("sandbox", "allow-scripts");
            panelB.src = ${JSON.stringify(mountB.entryUrl)};
            iframesByMount.set(${JSON.stringify(mountB.mountID)}, panelB);
            document.body.appendChild(panelB);
          </script>
        </body></html>`,
    )

    session.defaultSession.protocol.handle("oc", (request) => {
      const url = new URL(request.url)

      if (url.host === "renderer") {
        const html = hostPages.get(url.pathname)

        if (html) return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } })
      }

      if (url.host === "ext-panel") {
        const response = registry.serveAsset(request, url)

        if (url.pathname.endsWith("/panel.ttf") && response.status === 200) fontAssetServed200 = true

        return response
      }

      return new Response(null, { status: 404 })
    })

    await win.loadURL("oc://renderer/host.html")

    await waitUntil("panel A bridge ready and storage round-trip", () =>
      win.webContents.executeJavaScript(
        "Boolean(window.__latestPanelSnapshot?.bridgeReadyOk && window.__latestPanelSnapshot?.storageRoundTripOk)",
      ),
    ).catch(async (err) => {
      const diag = await win.webContents.executeJavaScript(
        "({ hostPreloadPresent: window.__hostPreloadPresent, handoffResult: window.__handoffResult, snap: window.__latestPanelSnapshot })",
      )

      throw new Error(`${String(err)} | diag=${JSON.stringify(diag)}`)
    })

    const hostPreloadPresent = await win.webContents.executeJavaScript("Boolean(window.__hostPreloadPresent)")
    const storedValueInDb = manager.storageGet("acme.panela", installA.contentDigest, "hello")
    duplicateHandoffRejected = !registry.claimPortHandoff(mountA.mountID, mountA.epoch, mountA.entryUrl)
    const panelResultBeforeNav = await win.webContents.executeJavaScript("window.__latestPanelSnapshot")

    // Trigger download attempt + subframe navigation escape -> handled by production wireWebPanelWindowSecurity -> revokes mount & closes bridge.
    const frameA = win.webContents.mainFrame.framesInSubtree.find(
      (f) => f !== win.webContents.mainFrame && f.url.includes(mountA.nonce),
    )

    if (!frameA) throw new Error("Failed to locate panel A subframe in BrowserWindow.")
    await frameA.executeJavaScript(`document.getElementById("dl-link")?.click()`).catch(() => {})
    await frameA.executeJavaScript(`location.href = ${JSON.stringify(probeOrigin + "/escape")}`).catch(() => {})

    await waitUntil("wireWebPanelWindowSecurity revokes mountA and closes bridge", () =>
      Boolean(security.stats.blockedNavigations.length > 0 && bridgesByMount.get(mountA.mountID)?.closed),
    )

    // Attempt to reuse old port after navigation revocation -> must receive zero replies; revoked nonce must return 404.
    await frameA
      .executeJavaScript(
        `window.__panelPort?.postMessage({ mountID: ${JSON.stringify(mountA.mountID)}, epoch: ${mountA.epoch}, id: "after-nav", method: "host.ready" })`,
      )
      .catch(() => {})
    const revokedNonceStatus = registry.serveAsset(new Request(mountA.entryUrl), new URL(mountA.entryUrl)).status
    const regrantAfterNav = registry.claimPortHandoff(mountA.mountID, mountA.epoch, mountA.entryUrl)
    const panelResultAfterNav = await win.webContents.executeJavaScript("window.__latestPanelSnapshot")

    // Hide mount B -> old nonce immediately 404.
    registry.setHidden(mountB.mountID, true)
    const hiddenNonceStatus = registry.serveAsset(new Request(mountB.entryUrl), new URL(mountB.entryUrl)).status
    const bridgeClosedAfterNav = Boolean(bridgesByMount.get(mountA.mountID)?.closed)

    security.dispose()
    win.destroy()

    // 3. N1 regression: panel A attempts cross-panel A->B navigation before initial handoff.
    // Must be blocked, mountA revoked, zero port mis-grant, zero writes to A storage, sibling B unaffected.
    const winN1 = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })

    activeWin = winN1
    const securityN1 = wireWebPanelWindowSecurity(winN1, registry)

    const installN1B = await manager.install(await packZip(makeSimpleStoragePanelFiles("acme.n1b")), confirmTarget)

    const enableN1B = await manager.authorizeAndEnable("acme.n1b", installN1B.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableN1B.status !== "ready") throw new Error("Expected acme.n1b ready")

    const mountN1B = registry.createMount({
      extensionID: "acme.n1b",
      contentDigest: installN1B.contentDigest,
      revision: enableN1B.revision,
      windowID: winN1.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    const installN1A = await manager.install(
      await packZip(makeRedirectingPanelFiles("acme.n1a", mountN1B.entryUrl)),
      confirmTarget,
    )

    const enableN1A = await manager.authorizeAndEnable("acme.n1a", installN1A.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableN1A.status !== "ready") throw new Error("Expected acme.n1a ready")

    const mountN1A = registry.createMount({
      extensionID: "acme.n1a",
      contentDigest: installN1A.contentDigest,
      revision: enableN1A.revision,
      windowID: winN1.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    // Defense-in-depth mountC: never loaded in any iframe in winN1 -> handoffWebPanelPort must reject it.
    const installN1C = await manager.install(await packZip(makeSimpleStoragePanelFiles("acme.n1c")), confirmTarget)

    const enableN1C = await manager.authorizeAndEnable("acme.n1c", installN1C.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableN1C.status !== "ready") throw new Error("Expected acme.n1c ready")

    const mountN1C = registry.createMount({
      extensionID: "acme.n1c",
      contentDigest: installN1C.contentDigest,
      revision: enableN1C.revision,
      windowID: winN1.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    windowsByMount.set(mountN1A.mountID, winN1)
    windowsByMount.set(mountN1B.mountID, winN1)
    windowsByMount.set(mountN1C.mountID, winN1)

    hostPages.set(
      "/host-n1.html",
      `<!doctype html><html><body>
        <script>
          window.__n1Attempted = false;
          window.__n1HandoffResult = null;
          window.__n1PortForwarded = false;
          const iframesByMount = new Map();
          window.addEventListener("message", async (event) => {
            if (event.source === window && event.data && event.data.type === "omnixa:preload:panel-port" && event.ports && event.ports[0]) {
              window.__n1PortForwarded = true;
              const meta = event.data.meta;
              const targetFrame = iframesByMount.get(meta.mountID);
              if (targetFrame) {
                targetFrame.contentWindow.postMessage({ type: "omnixa:panel:init", mountID: meta.mountID, epoch: meta.epoch }, "*", [event.ports[0]]);
              }
              return;
            }
            if (event.data && event.data.type === "fixture:n1:attempting") {
              window.__n1Attempted = true;
              return;
            }
            if (event.data && event.data.type === "fixture:simple:loaded" && event.source === panelA.contentWindow) {
              window.__n1HandoffResult = await window.omnixaHostBridge.requestHandoff(${JSON.stringify(mountN1A.mountID)}, ${mountN1A.epoch});
            }
          });
          const panelB = document.createElement("iframe");
          panelB.id = "n1-panel-b";
          panelB.setAttribute("sandbox", "allow-scripts");
          panelB.src = ${JSON.stringify(mountN1B.entryUrl)};
          iframesByMount.set(${JSON.stringify(mountN1B.mountID)}, panelB);
          document.body.appendChild(panelB);

          const panelA = document.createElement("iframe");
          panelA.id = "n1-panel-a";
          panelA.setAttribute("sandbox", "allow-scripts");
          panelA.src = ${JSON.stringify(mountN1A.entryUrl)};
          iframesByMount.set(${JSON.stringify(mountN1A.mountID)}, panelA);
          document.body.appendChild(panelA);
        </script>
      </body></html>`,
    )

    // Do not await loadURL here: panelA synchronously initiates an A->B redirect during initial load,
    // which wireWebPanelWindowSecurity aborts via preventDefault() and can stall did-finish-load.
    void winN1.loadURL("oc://renderer/host-n1.html").catch(() => {})
    await waitUntil(
      "N1 cross-panel A->B navigation blocked and mountA revoked",
      () => securityN1.stats.blockedNavigations.includes(mountN1B.entryUrl) && !registry.isLive(mountN1A.mountID),
    )

    // Explicitly invoke handoff for revoked mountN1A and unloaded mountN1C -> both must be denied.
    const n1HandoffA = handoffWebPanelPort({
      win: winN1,
      registry,
      mountID: mountN1A.mountID,
      epoch: mountN1A.epoch,
      portChannel: "fixture:panel-port",
      bridgeDeps: { registry, manager, host: { getTheme: () => "dark", getLocale: () => "en" } },
    })

    const n1HandoffUnloadedC = handoffWebPanelPort({
      win: winN1,
      registry,
      mountID: mountN1C.mountID,
      epoch: mountN1C.epoch,
      portChannel: "fixture:panel-port",
      bridgeDeps: { registry, manager, host: { getTheme: () => "dark", getLocale: () => "en" } },
    })

    const n1Evidence = {
      navBlocked: securityN1.stats.blockedNavigations.includes(mountN1B.entryUrl),
      mountAAlive: registry.isLive(mountN1A.mountID),
      mountANonceStatus: registry.serveAsset(new Request(mountN1A.entryUrl), new URL(mountN1A.entryUrl)).status,
      mountBAlive: registry.isLive(mountN1B.mountID),
      handoffAGranted: n1HandoffA.granted,
      handoffUnloadedCGranted: n1HandoffUnloadedC.granted,
      portForwarded: Boolean(await winN1.webContents.executeJavaScript("window.__n1PortForwarded")),
      storageAValueInDb: manager.storageGet("acme.n1a", installN1A.contentDigest, "hello") ?? null,
    }

    securityN1.dispose()
    winN1.destroy()

    // 4. N2 regression: same-entry reload (`location.href = location.href`) after port handoff
    // must be blocked, immediately close bridge, revoke mount, return 404 on old nonce, and refuse regrant.
    const winN2 = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })

    activeWin = winN2
    const securityN2 = wireWebPanelWindowSecurity(winN2, registry)

    const installN2 = await manager.install(await packZip(makeSimpleStoragePanelFiles("acme.n2")), confirmTarget)

    const enableN2 = await manager.authorizeAndEnable("acme.n2", installN2.contentDigest, confirmTarget, {
      mount: () => undefined,
    })

    if (enableN2.status !== "ready") throw new Error("Expected acme.n2 ready")

    const mountN2 = registry.createMount({
      extensionID: "acme.n2",
      contentDigest: installN2.contentDigest,
      revision: enableN2.revision,
      windowID: winN2.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    windowsByMount.set(mountN2.mountID, winN2)

    hostPages.set(
      "/host-n2.html",
      `<!doctype html><html><body>
        <script>
          window.__n2Ready = false;
          window.__n2Handoff = null;
          let panel = null;
          window.addEventListener("message", async (event) => {
            if (event.source === window && event.data && event.data.type === "omnixa:preload:panel-port" && event.ports && event.ports[0]) {
              const meta = event.data.meta;
              if (panel && panel.src === meta.entryUrl) {
                panel.contentWindow.postMessage({ type: "omnixa:panel:init", mountID: meta.mountID, epoch: meta.epoch }, "*", [event.ports[0]]);
              }
              return;
            }
            if (panel && event.data && event.data.type === "fixture:simple:loaded" && event.source === panel.contentWindow) {
              window.__n2Handoff = await window.omnixaHostBridge.requestHandoff(${JSON.stringify(mountN2.mountID)}, ${mountN2.epoch});
              return;
            }
            if (panel && event.data && event.data.type === "fixture:simple:ready" && event.source === panel.contentWindow) {
              window.__n2Ready = true;
            }
          });
          panel = document.createElement("iframe");
          panel.id = "n2-panel";
          panel.setAttribute("sandbox", "allow-scripts");
          panel.src = ${JSON.stringify(mountN2.entryUrl)};
          document.body.appendChild(panel);
        </script>
      </body></html>`,
    )

    await winN2.loadURL("oc://renderer/host-n2.html")
    await waitUntil("N2 panel initial handoff and ready", () =>
      winN2.webContents.executeJavaScript("Boolean(window.__n2Ready)"),
    )

    const frameN2 = winN2.webContents.mainFrame.framesInSubtree.find(
      (f) => f !== winN2.webContents.mainFrame && f.url === mountN2.entryUrl,
    )

    if (!frameN2) throw new Error("Failed to locate N2 panel subframe.")
    await frameN2.executeJavaScript("location.href = location.href").catch(() => {})
    await waitUntil("N2 same-entry reload blocked and bridge closed", () =>
      Boolean(
        securityN2.stats.blockedNavigations.includes(mountN2.entryUrl) &&
          bridgesByMount.get(mountN2.mountID)?.closed &&
          !registry.isLive(mountN2.mountID, mountN2.epoch),
      ),
    )

    const n2Regrant = handoffWebPanelPort({
      win: winN2,
      registry,
      mountID: mountN2.mountID,
      epoch: mountN2.epoch,
      portChannel: "fixture:panel-port",
      bridgeDeps: { registry, manager, host: { getTheme: () => "dark", getLocale: () => "en" } },
    })

    const n2Evidence = {
      initialReady: Boolean(await winN2.webContents.executeJavaScript("window.__n2Ready")),
      reloadBlocked: securityN2.stats.blockedNavigations.includes(mountN2.entryUrl),
      bridgeClosed: Boolean(bridgesByMount.get(mountN2.mountID)?.closed),
      mountStillLive: registry.isLive(mountN2.mountID, mountN2.epoch),
      oldNonceStatus: registry.serveAsset(new Request(mountN2.entryUrl), new URL(mountN2.entryUrl)).status,
      regrantAfterReload: n2Regrant.granted,
    }

    securityN2.dispose()
    winN2.destroy()
    activeWin = undefined

    // 7. G01-c: Coexistence with host wireNavigationPolicy, host blob artifact iframe, and host downloads
    const winCoexist = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(preloadDir, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    activeWin = winCoexist
    const hostExternalUrls: string[] = []
    wireNavigationPolicy(winCoexist, (url) => hostExternalUrls.push(url))
    const securityCoexist = wireWebPanelWindowSecurity(winCoexist, registry)

    const panelCoexistArchive = await packZip(makeSimpleStoragePanelFiles("acme.coexist"))

    const installedCoexist = await manager.install(panelCoexistArchive, {
      windowId: winCoexist.id,
      directory: "/synthetic/workspace",
      isValid: () => !winCoexist.isDestroyed(),
    })

    const enableCoexist = await manager.authorizeAndEnable("acme.coexist", installedCoexist.contentDigest, {
      windowId: winCoexist.id,
      directory: "/synthetic/workspace",
      isValid: () => !winCoexist.isDestroyed(),
    })

    const mountCoexist = registry.createMount({
      extensionID: "acme.coexist",
      contentDigest: installedCoexist.contentDigest,
      revision: enableCoexist.revision,
      windowID: winCoexist.id,
      target: {
        serverID: "srv-1",
        serverAttempt: 1,
        locationDirectory: "/synthetic/workspace",
        sessionID: "sess-1",
      },
    })

    hostPages.set(
      "/host-coexist.html",
      `<!doctype html><html><body>
        <iframe id="panel" sandbox="allow-scripts" src="${mountCoexist.entryUrl}"></iframe>
        <iframe id="host-blob" sandbox="allow-scripts" src="about:blank"></iframe>
        <a id="host-dl" href="data:text/plain,ok" download="host.txt">dl</a>
        <script src="oc://renderer/coexist.js"></script>
      </body></html>`,
    )
    hostPages.set(
      "/coexist.js",
      `(() => {
        window.__panelLoaded = false
        window.__blobLoaded = false
        window.addEventListener("message", (event) => {
          if (event.data?.type === "fixture:simple:loaded") window.__panelLoaded = true
          if (event.data?.type === "fixture:blob:loaded") window.__blobLoaded = true
        })
        const blob = new Blob(['<!doctype html><html><body><script>window.parent.postMessage({ type: "fixture:blob:loaded" }, "*")</script></body></html>'], { type: "text/html" })
        const blobUrl = URL.createObjectURL(blob)
        document.getElementById("host-blob").src = blobUrl
      })()`,
    )

    let hostDownloadObserved = false
    let hostDownloadPrevented = false

    const onCoexistDownload = (event: Electron.Event, item: Electron.DownloadItem) => {
      if (item.getFilename() === "host.txt" || item.getURL().startsWith("data:text/plain")) {
        hostDownloadObserved = true
        hostDownloadPrevented = event.defaultPrevented
        event.preventDefault()
      }
    }

    winCoexist.webContents.session.on("will-download", onCoexistDownload)

    await winCoexist.loadURL("oc://renderer/host-coexist.html")
    await waitUntil("coexist panel and host blob subframe loaded", () =>
      winCoexist.webContents.executeJavaScript("Boolean(window.__panelLoaded && window.__blobLoaded)"),
    )
    await winCoexist.webContents.executeJavaScript('window.open("https://example.com/host-external", "_blank")')
    await winCoexist.webContents.executeJavaScript('document.getElementById("host-dl").click()')
    await waitUntil("host download event observed", () => hostDownloadObserved)

    winCoexist.webContents.session.off("will-download", onCoexistDownload)

    const coexistEvidence = {
      panelLoaded: Boolean(await winCoexist.webContents.executeJavaScript("window.__panelLoaded")),
      hostBlobFrameLoaded: Boolean(await winCoexist.webContents.executeJavaScript("window.__blobLoaded")),
      hostExternalOpened: hostExternalUrls.includes("https://example.com/host-external"),
      hostDownloadAllowedPastWebPanelGuard: hostDownloadObserved && !hostDownloadPrevented,
      coexistMountStillLive: registry.isLive(mountCoexist.mountID, mountCoexist.epoch),
    }

    securityCoexist.dispose()
    winCoexist.destroy()
    activeWin = undefined

    ipcMain.removeHandler("fixture:handoff")
    session.defaultSession.protocol.unhandle("oc")
    const management = await managementJourney(preloadPath, probeOrigin)
    console.log(
      "ELECTRON_ISOLATION_EVIDENCE=" +
        JSON.stringify({
          electronVersion: process.versions.electron,
          isPackaged: app.isPackaged,
          osSandboxEnabled: !process.argv.includes("--no-sandbox"),
          mainPort: {
            readyOk: mainReady.ok,
            unauthCode: mainUnauth.ok ? null : mainUnauth.error.code,
            closedAfterRevoke: mainClosedAfterRevoke,
          },
          hostPreloadPresent,
          fontAssetServed200,
          storedValueInDb,
          duplicateHandoffRejected,
          probeHits,
          blockedNavigations: security.stats.blockedNavigations,
          blockedDownloads: security.stats.blockedDownloads,
          bridgeClosedAfterNav,
          revokedNonceStatus,
          regrantAfterNav,
          hiddenNonceStatus,
          panelResultBeforeNav,
          panelResultAfterNav,
          n1Evidence,
          n2Evidence,
          coexistEvidence,
          management,
        }),
    )
  } finally {
    if (activeWin && !activeWin.isDestroyed()) activeWin.destroy()
    close()
    server.close()
    fs.rmSync(preloadDir, { recursive: true, force: true })
  }

  process.exit(0)
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
