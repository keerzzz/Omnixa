import { expect } from "bun:test"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { Schema } from "effect"

const require = createRequire(import.meta.url)

const desktopDir = path.resolve(import.meta.dir, "..")

const electronDist = path.dirname(String(require("electron")))

const fixtureEntry = path.join(desktopDir, "src/main/extension/web-panel-isolation.electron.ts")

const EvidenceSchema = Schema.Struct({
  electronVersion: Schema.String,
  isPackaged: Schema.Boolean,
  osSandboxEnabled: Schema.Boolean,
  management: Schema.Struct({
    beforeEnable: Schema.Boolean,
    handshake: Schema.Struct({
      ready: Schema.Boolean,
      isolated: Schema.Boolean,
      blocked: Schema.Boolean,
      fields: Schema.Array(Schema.String),
    }),
    increment: Schema.Number,
    read: Schema.Number,
    denied: Schema.String,
    stale: Schema.String,
    revoked: Schema.Number,
    afterRestart: Schema.Number,
    disabled: Schema.Number,
    newGeneration: Schema.Boolean,
  }),
  mainPort: Schema.Struct({
    readyOk: Schema.Boolean,
    unauthCode: Schema.NullOr(Schema.String),
    closedAfterRevoke: Schema.Boolean,
  }),
  hostPreloadPresent: Schema.Boolean,
  fontAssetServed200: Schema.Boolean,
  storedValueInDb: Schema.Unknown,
  duplicateHandoffRejected: Schema.Boolean,
  probeHits: Schema.Array(Schema.String),
  blockedNavigations: Schema.Array(Schema.String),
  blockedDownloads: Schema.Array(Schema.String),
  bridgeClosedAfterNav: Schema.Boolean,
  revokedNonceStatus: Schema.Number,
  regrantAfterNav: Schema.Boolean,
  hiddenNonceStatus: Schema.Number,
  panelResultBeforeNav: Schema.Struct({
    classicLoaded: Schema.Boolean,
    moduleLoaded: Schema.Boolean,
    cssLoaded: Schema.Boolean,
    imgLoaded: Schema.Boolean,
    fontLoaded: Schema.Boolean,
    fontStatus: Schema.String,
    noRequire: Schema.Boolean,
    noProcess: Schema.Boolean,
    noHostPreloadBridge: Schema.Boolean,
    localStorageBlocked: Schema.Boolean,
    crossPanelDomBlocked: Schema.Boolean,
    crossPanelScriptBlocked: Schema.Boolean,
    topNavBlocked: Schema.Boolean,
    fetchBlocked: Schema.Boolean,
    xhrBlocked: Schema.Boolean,
    wsBlocked: Schema.Boolean,
    sseBlocked: Schema.Boolean,
    popupBlocked: Schema.Boolean,
    extImgBlocked: Schema.Boolean,
    extScriptBlocked: Schema.Boolean,
    portCount: Schema.Number,
    bridgeReadyOk: Schema.Boolean,
    storageRoundTripOk: Schema.Boolean,
  }),
  panelResultAfterNav: Schema.Struct({
    portCount: Schema.Number,
    afterNavReplyReceived: Schema.Boolean,
  }),
  n1Evidence: Schema.Struct({
    navBlocked: Schema.Boolean,
    mountAAlive: Schema.Boolean,
    mountANonceStatus: Schema.Number,
    mountBAlive: Schema.Boolean,
    handoffAGranted: Schema.Boolean,
    handoffUnloadedCGranted: Schema.Boolean,
    portForwarded: Schema.Boolean,
    storageAValueInDb: Schema.Unknown,
  }),
  n2Evidence: Schema.Struct({
    initialReady: Schema.Boolean,
    reloadBlocked: Schema.Boolean,
    bridgeClosed: Schema.Boolean,
    mountStillLive: Schema.Boolean,
    oldNonceStatus: Schema.Number,
    regrantAfterReload: Schema.Boolean,
  }),
  coexistEvidence: Schema.Struct({
    panelLoaded: Schema.Boolean,
    hostBlobFrameLoaded: Schema.Boolean,
    hostExternalOpened: Schema.Boolean,
    hostDownloadAllowedPastWebPanelGuard: Schema.Boolean,
    coexistMountStillLive: Schema.Boolean,
  }),
})

function decodeEvidence(data: string) {
  const evidence = Schema.decodeUnknownSync(Schema.fromJsonString(EvidenceSchema))(data)
  expect(evidence.management).toEqual({
    beforeEnable: false,
    handshake: { ready: true, isolated: true, blocked: true, fields: ["capabilities", "locale", "theme"] },
    increment: 1,
    read: 1,
    denied: "unauthorized",
    stale: "unavailable",
    revoked: 404,
    afterRestart: 0,
    disabled: 404,
    newGeneration: true,
  })

  return evidence
}

function buildElectronLayout(root: string, fixtureScript: string, packaged: boolean) {
  if (!packaged && process.platform !== "linux") return String(require("electron"))
  const binaryName = packaged ? "ai.omnixa.desktop.dev" : "electron"
  const binary = path.join(root, binaryName)
  cpSync(path.join(electronDist, "electron"), binary)
  chmodSync(binary, 0o755)

  for (const entry of readdirSync(electronDist)) {
    // Write the fixture only under the temporary root, never through a symlink into node_modules.
    if (entry === "electron" || entry === "resources") continue
    symlinkSync(path.join(electronDist, entry), path.join(root, entry))
  }

  const resources = path.join(root, "resources")
  mkdirSync(resources)

  if (!packaged) {
    cpSync(path.join(electronDist, "resources", "default_app.asar"), path.join(resources, "default_app.asar"))

    return binary
  }

  const appDir = path.join(resources, "app")
  mkdirSync(appDir)
  cpSync(fixtureScript, path.join(appDir, "fixture.mjs"))
  writeFileSync(
    path.join(appDir, "package.json"),
    JSON.stringify({ name: "omnixa-packaged-fixture", version: "0.0.0", type: "module", main: "fixture.mjs" }),
  )

  return binary
}

export async function verifyIsolation(packaged: boolean) {
  expect(existsSync(electronDist)).toBe(true)
  expect(existsSync(fixtureEntry)).toBe(true)

  const buildDir = mkdtempSync(path.join(os.tmpdir(), "omnixa-g01d-packaged-"))
  const xdgDir = path.join(buildDir, "xdg")

  try {
    const built = await Bun.build({
      entrypoints: [fixtureEntry],
      outdir: buildDir,
      target: "node",
      format: "esm",
      naming: "fixture.mjs",
      external: ["electron"],
    })

    expect(built.success, built.logs.map((log) => log.message).join("\n")).toBe(true)
    const builtScript = path.join(buildDir, "fixture.mjs")

    const packagedRoot = path.join(buildDir, "packaged")
    mkdirSync(packagedRoot, { recursive: true })
    const packagedBinary = buildElectronLayout(packagedRoot, builtScript, packaged)

    const allowUnsandboxedDev = process.env.OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV === "1"

    const electronArgs = [
      ...(allowUnsandboxedDev ? ["--no-sandbox"] : []),
      "--disable-gpu",
      ...(packaged ? [] : [builtScript]),
    ]

    const needsXvfb = process.platform === "linux" && !process.env.DISPLAY && Bun.which("xvfb-run") !== null
    const cmd = needsXvfb ? ["xvfb-run", "-a", packagedBinary, ...electronArgs] : [packagedBinary, ...electronArgs]

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      FIXTURE_BUN: process.execPath,
      HOME: xdgDir,
      XDG_CONFIG_HOME: path.join(xdgDir, "config"),
      XDG_CACHE_HOME: path.join(xdgDir, "cache"),
      XDG_DATA_HOME: path.join(xdgDir, "data"),
    }

    delete env.ELECTRON_RUN_AS_NODE

    const proc = Bun.spawn(cmd, {
      cwd: desktopDir,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])

    expect(
      exitCode,
      `Electron fixture exited ${exitCode}.\nNote: if Linux AppArmor/SUID restricts chrome-sandbox, explicitly pass OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1 for non-OS-sandbox dev verification.\n${stderr}`,
    ).toBe(0)

    const marker = "ELECTRON_ISOLATION_EVIDENCE="
    const line = stdout.split("\n").find((entry) => entry.startsWith(marker))
    expect(line, `Missing evidence marker in stdout:\n${stdout}`).toBeDefined()

    if (!line) throw new Error("Missing evidence marker")

    const evidence = decodeEvidence(line.slice(marker.length))
    expect(evidence.osSandboxEnabled).toBe(!allowUnsandboxedDev)
    expect(evidence.isPackaged).toBe(packaged)

    // 1. Production bridge port, auth, and revocation still hold in packaged Electron.
    expect(evidence.mainPort.readyOk).toBe(true)
    expect(evidence.mainPort.unauthCode).toBe("unauthorized")
    expect(evidence.mainPort.closedAfterRevoke).toBe(true)

    // 2. Positive resource loading through production registry.serveAsset.
    expect(evidence.panelResultBeforeNav.classicLoaded).toBe(true)
    expect(evidence.panelResultBeforeNav.moduleLoaded).toBe(true)
    expect(evidence.panelResultBeforeNav.cssLoaded).toBe(true)
    expect(evidence.panelResultBeforeNav.imgLoaded).toBe(true)
    expect(evidence.panelResultBeforeNav.fontLoaded).toBe(true)
    expect(evidence.panelResultBeforeNav.fontStatus).toBe("loaded")
    expect(evidence.fontAssetServed200).toBe(true)

    // 3. Negative isolation: zero outbound hits, blocked navigations, popups, downloads, and subframes.
    expect(evidence.probeHits).toEqual([])
    expect(evidence.panelResultBeforeNav.fetchBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.xhrBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.wsBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.sseBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.extImgBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.extScriptBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.popupBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.topNavBlocked).toBe(true)
    expect(evidence.blockedDownloads).toEqual([])

    // 4. Host preload/IPC unreachable from panel while present in the host window; cross-panel isolation.
    expect(evidence.hostPreloadPresent).toBe(true)
    expect(evidence.panelResultBeforeNav.noRequire).toBe(true)
    expect(evidence.panelResultBeforeNav.noProcess).toBe(true)
    expect(evidence.panelResultBeforeNav.noHostPreloadBridge).toBe(true)
    expect(evidence.panelResultBeforeNav.localStorageBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.crossPanelDomBlocked).toBe(true)
    expect(evidence.panelResultBeforeNav.crossPanelScriptBlocked).toBe(true)

    // 5. Production port handoff, storage round-trip, navigation and hide revocation.
    expect(evidence.panelResultBeforeNav.portCount).toBe(1)
    expect(evidence.panelResultBeforeNav.bridgeReadyOk).toBe(true)
    expect(evidence.panelResultBeforeNav.storageRoundTripOk).toBe(true)
    expect(evidence.storedValueInDb).toBe("world")
    expect(evidence.duplicateHandoffRejected).toBe(true)
    expect(evidence.blockedNavigations.length).toBeGreaterThan(0)
    expect(evidence.bridgeClosedAfterNav).toBe(true)
    expect(evidence.revokedNonceStatus).toBe(404)
    expect(evidence.regrantAfterNav).toBe(false)
    expect(evidence.panelResultAfterNav.portCount).toBe(1)
    expect(evidence.panelResultAfterNav.afterNavReplyReceived).toBe(false)
    expect(evidence.hiddenNonceStatus).toBe(404)

    // 6. N1/N2 regressions remain enforced in packaged builds.
    expect(evidence.n1Evidence.navBlocked).toBe(true)
    expect(evidence.n1Evidence.mountAAlive).toBe(false)
    expect(evidence.n1Evidence.mountANonceStatus).toBe(404)
    expect(evidence.n1Evidence.mountBAlive).toBe(true)
    expect(evidence.n1Evidence.handoffAGranted).toBe(false)
    expect(evidence.n1Evidence.handoffUnloadedCGranted).toBe(false)
    expect(evidence.n1Evidence.portForwarded).toBe(false)
    expect(evidence.n1Evidence.storageAValueInDb).toBeNull()
    expect(evidence.n2Evidence.initialReady).toBe(true)
    expect(evidence.n2Evidence.reloadBlocked).toBe(true)
    expect(evidence.n2Evidence.bridgeClosed).toBe(true)
    expect(evidence.n2Evidence.mountStillLive).toBe(false)
    expect(evidence.n2Evidence.oldNonceStatus).toBe(404)
    expect(evidence.n2Evidence.regrantAfterReload).toBe(false)

    // 7. Host navigation policy, blob artifact iframe, external links, and downloads coexist.
    expect(evidence.coexistEvidence.panelLoaded).toBe(true)
    expect(evidence.coexistEvidence.hostBlobFrameLoaded).toBe(true)
    expect(evidence.coexistEvidence.hostExternalOpened).toBe(true)
    expect(evidence.coexistEvidence.hostDownloadAllowedPastWebPanelGuard).toBe(true)
    expect(evidence.coexistEvidence.coexistMountStillLive).toBe(true)
  } finally {
    rmSync(buildDir, { recursive: true, force: true })
  }
}
