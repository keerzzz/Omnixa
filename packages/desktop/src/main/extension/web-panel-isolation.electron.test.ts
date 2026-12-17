import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"

const require = createRequire(import.meta.url)
const desktopDir = path.resolve(import.meta.dir, "../../..")
const electronBin = String(require("electron"))
const fixtureEntry = path.join(import.meta.dir, "web-panel-isolation.electron.ts")

describe("G01-b real Electron production isolation fixture", () => {
  test("verifies production registry, MessageChannelMain bridge, wireWebPanelWindowSecurity, preload isolation, and asset/network gates in real Electron", async () => {
    expect(existsSync(electronBin)).toBe(true)
    expect(existsSync(fixtureEntry)).toBe(true)

    const buildDir = mkdtempSync(path.join(os.tmpdir(), "omnixa-g01b-electron-"))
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

      // Preserve Chromium OS sandbox by default; only allow `--no-sandbox` when explicitly requested for restricted dev kernels.
      const allowUnsandboxedDev = process.env.OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV === "1"
      const electronArgs = allowUnsandboxedDev
        ? ["--no-sandbox", "--disable-gpu", builtScript]
        : ["--disable-gpu", builtScript]
      const needsXvfb = process.platform === "linux" && !process.env.DISPLAY && Bun.which("xvfb-run") !== null
      const cmd = needsXvfb ? ["xvfb-run", "-a", electronBin, ...electronArgs] : [electronBin, ...electronArgs]

      const proc = Bun.spawn(cmd, {
        cwd: desktopDir,
        env: {
          ...process.env,
          XDG_CONFIG_HOME: path.join(xdgDir, "config"),
          XDG_CACHE_HOME: path.join(xdgDir, "cache"),
          XDG_DATA_HOME: path.join(xdgDir, "data"),
        },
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
        `Electron fixture exited ${exitCode}.\nNote: if Linux AppArmor/SUID restricts chrome-sandbox, fix chrome-sandbox SUID/AppArmor profile or explicitly pass OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV=1 for non-OS-sandbox dev verification.\n${stderr}`,
      ).toBe(0)

      const marker = "ELECTRON_ISOLATION_EVIDENCE="
      const line = stdout.split("\n").find((entry) => entry.startsWith(marker))
      expect(line, `Missing evidence marker in stdout:\n${stdout}`).toBeDefined()

      const evidence = JSON.parse(line!.slice(marker.length)) as {
        electronVersion: string
        osSandboxEnabled: boolean
        mainPort: {
          readyOk: boolean
          unauthCode: string | null
          closedAfterRevoke: boolean
        }
        hostPreloadPresent: boolean
        fontAssetServed200: boolean
        storedValueInDb: unknown
        duplicateHandoffRejected: boolean
        probeHits: string[]
        blockedNavigations: string[]
        blockedDownloads: string[]
        bridgeClosedAfterNav: boolean
        revokedNonceStatus: number
        regrantAfterNav: boolean
        hiddenNonceStatus: number
        panelResultBeforeNav: {
          classicLoaded: boolean
          moduleLoaded: boolean
          cssLoaded: boolean
          imgLoaded: boolean
          fontLoaded: boolean
          fontStatus: string
          noRequire: boolean
          noProcess: boolean
          noHostPreloadBridge: boolean
          localStorageBlocked: boolean
          crossPanelDomBlocked: boolean
          crossPanelScriptBlocked: boolean
          topNavBlocked: boolean
          fetchBlocked: boolean
          xhrBlocked: boolean
          wsBlocked: boolean
          sseBlocked: boolean
          popupBlocked: boolean
          extImgBlocked: boolean
          extScriptBlocked: boolean
          portCount: number
          bridgeReadyOk: boolean
          storageRoundTripOk: boolean
        }
        panelResultAfterNav: {
          portCount: number
          afterNavReplyReceived: boolean
        }
        n1Evidence: {
          navBlocked: boolean
          mountAAlive: boolean
          mountANonceStatus: number
          mountBAlive: boolean
          handoffAGranted: boolean
          handoffUnloadedCGranted: boolean
          portForwarded: boolean
          storageAValueInDb: unknown
        }
        n2Evidence: {
          initialReady: boolean
          reloadBlocked: boolean
          bridgeClosed: boolean
          mountStillLive: boolean
          oldNonceStatus: number
          regrantAfterReload: boolean
        }
      }

      // 1. B1: real Electron MessageChannelMain + production attachWebPanelBridge
      expect(evidence.mainPort.readyOk).toBe(true)
      expect(evidence.mainPort.unauthCode).toBe("unauthorized")
      expect(evidence.mainPort.closedAfterRevoke).toBe(true)

      // 2. Positive asset loading through production registry.serveAsset (HTML, classic JS, ES module, CSS, PNG, valid Inter.ttf font)
      expect(evidence.panelResultBeforeNav.classicLoaded).toBe(true)
      expect(evidence.panelResultBeforeNav.moduleLoaded).toBe(true)
      expect(evidence.panelResultBeforeNav.cssLoaded).toBe(true)
      expect(evidence.panelResultBeforeNav.imgLoaded).toBe(true)
      expect(evidence.panelResultBeforeNav.fontLoaded).toBe(true)
      expect(evidence.panelResultBeforeNav.fontStatus).toBe("loaded")
      expect(evidence.fontAssetServed200).toBe(true)

      // 3. Negative isolation: zero outbound hits to local loopback probe server + top/subframe navigation & popup blocking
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

      // 4. Host preload/IPC unreachable from panel while genuinely present in host BrowserWindow + cross-panel isolation
      expect(evidence.hostPreloadPresent).toBe(true)
      expect(evidence.panelResultBeforeNav.noRequire).toBe(true)
      expect(evidence.panelResultBeforeNav.noProcess).toBe(true)
      expect(evidence.panelResultBeforeNav.noHostPreloadBridge).toBe(true)
      expect(evidence.panelResultBeforeNav.localStorageBlocked).toBe(true)
      expect(evidence.panelResultBeforeNav.crossPanelDomBlocked).toBe(true)
      expect(evidence.panelResultBeforeNav.crossPanelScriptBlocked).toBe(true)

      // 5. Production port handoff, SQLite storage round-trip, navigation revocation via wireWebPanelWindowSecurity, hide revocation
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

      // 6. N1: cross-panel A->B navigation before handoff is blocked, revokes mountA, never mis-grants port or writes A storage
      expect(evidence.n1Evidence.navBlocked).toBe(true)
      expect(evidence.n1Evidence.mountAAlive).toBe(false)
      expect(evidence.n1Evidence.mountANonceStatus).toBe(404)
      expect(evidence.n1Evidence.mountBAlive).toBe(true)
      expect(evidence.n1Evidence.handoffAGranted).toBe(false)
      expect(evidence.n1Evidence.handoffUnloadedCGranted).toBe(false)
      expect(evidence.n1Evidence.portForwarded).toBe(false)
      expect(evidence.n1Evidence.storageAValueInDb).toBeNull()

      // 7. N2: same-entry reload after handoff is blocked, closes bridge, revokes mount & nonce (404), and denies regrant
      expect(evidence.n2Evidence.initialReady).toBe(true)
      expect(evidence.n2Evidence.reloadBlocked).toBe(true)
      expect(evidence.n2Evidence.bridgeClosed).toBe(true)
      expect(evidence.n2Evidence.mountStillLive).toBe(false)
      expect(evidence.n2Evidence.oldNonceStatus).toBe(404)
      expect(evidence.n2Evidence.regrantAfterReload).toBe(false)
    } finally {
      rmSync(buildDir, { recursive: true, force: true })
    }
  })
})
