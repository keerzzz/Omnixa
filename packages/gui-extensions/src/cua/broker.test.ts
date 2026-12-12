import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { createCuaBroker } from "./broker"
import { launchCuaHelper } from "./helper-client"
import type { CuaAction, CuaHelperTransport, DesktopSnapshot } from "./protocol"

const ReadyMetaSchema = Schema.Struct({
  dbus: Schema.String,
  display: Schema.String,
})

const GtkEventSchema = Schema.Struct({
  kind: Schema.String,
  detail: Schema.String,
})

const CRATE_DIR = path.join(import.meta.dir, "native", "linux")
const TARGET_DIR = path.join(os.tmpdir(), "omnixa-cua-spike-target")
const BINARY_PATH = path.join(TARGET_DIR, "debug", "omnixa-cua-helper")

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()
    await fn?.().catch(() => undefined)
  }
})

beforeAll(() => {
  if (process.platform !== "linux") return
  const build = spawnSync("cargo", ["build", "--target-dir", TARGET_DIR], {
    cwd: CRATE_DIR,
    encoding: "utf8",
  })
  if (build.status !== 0) {
    throw new Error(`Failed to build omnixa-cua-helper: ${build.stderr}`)
  }
})

async function fileExists(target: string) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

function sendRawSocketLine(socketPath: string, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(socketPath)
    let data = ""
    sock.setEncoding("utf8")
    sock.once("error", reject)
    sock.on("data", (chunk: string) => {
      data += chunk
      if (data.includes("\n")) {
        sock.destroy()
        resolve(data.trim())
      }
    })
    sock.once("connect", () => {
      sock.write(`${payload}\n`)
    })
  })
}

const rootAttribution = {
  sessionID: "ses_root_1",
  messageID: "msg_1",
  toolCallID: "call_1",
}

const subagentAttribution = {
  sessionID: "ses_child_1",
  messageID: "msg_2",
  toolCallID: "call_2",
  isSubagent: true,
  parentSessionID: "ses_root_1",
}

describe("Phase 3-Spike CUA Broker state machine & security boundaries", () => {
  test("rejects subagents, non-Linux platforms, concurrent same-stateID, stale stateID, lease preemption, and Esc KillSwitch races", async () => {
    let helperExecuteCalls = 0
    let helperKillCalls = 0
    let releaseInFlight: (() => void) | undefined

    const stubSnapshot: DesktopSnapshot = {
      focusWindow: 1001,
      pointer: { x: 10, y: 20 },
      nodes: [],
    }

    const controlledHelper: CuaHelperTransport = {
      observe: async () => stubSnapshot,
      execute: async (_actionID, _action: CuaAction) => {
        helperExecuteCalls++
        await new Promise<void>((resolve) => {
          releaseInFlight = resolve
        })
        return { ok: true, dispatched: true }
      },
      kill: async () => {
        helperKillCalls++
        releaseInFlight?.()
      },
    }

    // 1. Non-Linux platforms explicitly return HELPER_UNAVAILABLE without dispatch.
    const macBroker = createCuaBroker({ platform: "darwin", helper: controlledHelper })
    const macLease = macBroker.acquireLease({ connectionID: "conn_mac", attribution: rootAttribution })
    expect(macLease.ok).toBe(false)
    if (!macLease.ok) expect(macLease.code).toBe("HELPER_UNAVAILABLE")

    // 2. Child/subagent sessions are rejected at acquireLease, observe, and act.
    const broker = createCuaBroker({ platform: "linux", helper: controlledHelper })
    const subLease = broker.acquireLease({ connectionID: "conn_1", attribution: subagentAttribution })
    expect(subLease.ok).toBe(false)
    if (!subLease.ok) expect(subLease.code).toBe("SUBAGENT_FORBIDDEN")

    const acquired = broker.acquireLease({ connectionID: "conn_1", attribution: rootAttribution })
    expect(acquired.ok).toBe(true)
    if (!acquired.ok) throw new Error("Expected root lease")

    const obs = await broker.observe({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      attribution: rootAttribution,
    })
    expect(obs.ok).toBe(true)
    if (!obs.ok) throw new Error("Expected observation")

    const subAct = await broker.act({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: subagentAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 50, y: 50 },
    })
    expect(subAct).toMatchObject({ ok: false, code: "SUBAGENT_FORBIDDEN", dispatchStatus: "not_sent", actionSent: false })
    expect(helperExecuteCalls).toBe(0)

    // 3. Concurrent actions on the same stateID: second is rejected with CONCURRENT_ACTION (not_sent).
    const firstAct = broker.act({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 50, y: 50 },
    })
    const secondAct = await broker.act({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 60, y: 60 },
    })
    expect(secondAct).toMatchObject({
      ok: false,
      code: "CONCURRENT_ACTION",
      dispatchStatus: "not_sent",
      actionSent: false,
    })
    expect(helperExecuteCalls).toBe(1)

    // Finish first action; reusing the consumed stateID fails with STALE_STATE (not_sent).
    releaseInFlight?.()
    const firstOutcome = await firstAct
    expect(firstOutcome).toMatchObject({ ok: true, dispatchStatus: "sent", actionSent: true })

    const staleOutcome = await broker.act({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 50, y: 50 },
    })
    expect(staleOutcome).toMatchObject({ ok: false, code: "STALE_STATE", dispatchStatus: "not_sent", actionSent: false })

    // 4. Connection replacement while action is in flight discards late Helper reply.
    const obs2 = await broker.observe({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      attribution: rootAttribution,
    })
    if (!obs2.ok) throw new Error("Expected second observation")
    const racingAct = broker.act({
      connectionID: "conn_1",
      leaseID: acquired.lease.leaseID,
      stateID: obs2.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 50, y: 50 },
    })
    await broker.replaceConnection("conn_2")
    releaseInFlight?.()
    const racingOutcome = await racingAct
    expect(racingOutcome).toMatchObject({ ok: false, code: "CONTROL_STOPPED" })

    // 5. Esc KillSwitch race while action is in flight kills Helper, bumps leaseGeneration, and invalidates result.
    const acquired2 = broker.acquireLease({ connectionID: "conn_2", attribution: rootAttribution })
    if (!acquired2.ok) throw new Error("Expected new lease")
    const genBeforeKill = broker.leaseGeneration()
    const obs3 = await broker.observe({
      connectionID: "conn_2",
      leaseID: acquired2.lease.leaseID,
      attribution: rootAttribution,
    })
    if (!obs3.ok) throw new Error("Expected third observation")
    const killRaceAct = broker.act({
      connectionID: "conn_2",
      leaseID: acquired2.lease.leaseID,
      stateID: obs3.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 70, y: 70 },
    })
    await broker.triggerKillSwitch("esc_kill_switch")
    const killRaceOutcome = await killRaceAct
    expect(killRaceOutcome).toMatchObject({ ok: false, code: "CONTROL_STOPPED" })
    expect(broker.phase()).toBe("stopped")
    expect(broker.leaseGeneration()).toBeGreaterThan(genBeforeKill)
    expect(helperKillCalls).toBe(1)
  })
})

describe("Phase 3-Spike Linux native Rust cua-helper anti-bypass & possibly_sent", () => {
  test("rejects same-UID non-Broker caller without 256-bit stdin token and unlinks UDS immediately after Broker auth", async () => {
    if (process.platform !== "linux") return

    const helper = await launchCuaHelper({ binaryPath: BINARY_PATH, deferAuth: true })
    cleanups.push(() => helper.kill())

    // Socket exists before Broker authenticates, owned 0600 inside 0700 temp dir.
    expect(await fileExists(helper.socketPath)).toBe(true)

    // Rogue same-UID process connects without valid capabilityToken -> UNAUTHORIZED_CALLER.
    const rogueNoToken = await sendRawSocketLine(
      helper.socketPath,
      JSON.stringify({ id: "rogue_1", op: "observe" }),
    )
    expect(JSON.parse(rogueNoToken)).toMatchObject({ ok: false, code: "UNAUTHORIZED_CALLER" })

    const rogueWrongToken = await sendRawSocketLine(
      helper.socketPath,
      JSON.stringify({ id: "rogue_2", op: "auth", token: "0".repeat(64) }),
    )
    expect(JSON.parse(rogueWrongToken)).toMatchObject({ ok: false, code: "UNAUTHORIZED_CALLER" })

    // Broker authenticates with the real stdin-delivered 256-bit token.
    await helper.authenticate()

    // Immediately after Broker auth, the socket path is unlinked so NO other process can connect.
    await new Promise((r) => setTimeout(r, 30))
    expect(await fileExists(helper.socketPath)).toBe(false)
    await expect(
      sendRawSocketLine(helper.socketPath, JSON.stringify({ id: "rogue_3", op: "observe" })),
    ).rejects.toThrow()
  })

  test("returns possibly_sent (actionSent=true) with ZERO replay when Helper drops connection after receiving action", async () => {
    if (process.platform !== "linux") return

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "omnixa-cua-drop-"))
    cleanups.push(() => rm(tmpDir, { recursive: true, force: true }))
    const markerPath = path.join(tmpDir, "received.log")

    const helper = await launchCuaHelper({
      binaryPath: BINARY_PATH,
      extraArgs: ["--test-drop-after-receive", markerPath],
    })
    cleanups.push(() => helper.kill())

    const broker = createCuaBroker({ platform: "linux", helper })
    const leaseRes = broker.acquireLease({ connectionID: "conn_drop", attribution: rootAttribution })
    if (!leaseRes.ok) throw new Error("Expected lease")

    const obs = await broker.observe({
      connectionID: "conn_drop",
      leaseID: leaseRes.lease.leaseID,
      attribution: rootAttribution,
    })
    if (!obs.ok) throw new Error("Expected observation")

    const actionID = "act_drop_once"
    const outcome = await broker.act({
      actionID,
      connectionID: "conn_drop",
      leaseID: leaseRes.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 100, y: 100 },
    })

    expect(outcome).toMatchObject({
      ok: false,
      actionID,
      dispatchStatus: "possibly_sent",
      actionSent: true,
      code: "HELPER_UNAVAILABLE",
    })
    expect(broker.phase()).toBe("unknown_outcome")

    // Verify Helper received the action EXACTLY once (0 replays).
    const lines = (await readFile(markerPath, "utf8")).trim().split("\n").filter(Boolean)
    expect(lines).toEqual([actionID])

    // Subsequent action with old stateID is rejected as STALE_STATE until re-observation.
    const retry = await broker.act({
      connectionID: "conn_drop",
      leaseID: leaseRes.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: { kind: "xtest_click", tier: "tier3_xtest", x: 100, y: 100 },
    })
    expect(retry).toMatchObject({ ok: false, code: "STALE_STATE", dispatchStatus: "not_sent", actionSent: false })
  })
})

describe("Phase 3-Spike real Linux Xvfb + AT-SPI2 + GTK3 empirical tier measurement", () => {
  test("measures Tier 1 AT-SPI2 background action (no focus steal, no pointer move) vs Tier 3 XTest foreground click (moves pointer)", async () => {
    if (process.platform !== "linux") return
    const hasXvfb = spawnSync("which", ["Xvfb"]).status === 0
    const hasDbus = spawnSync("which", ["dbus-run-session"]).status === 0
    if (!hasXvfb || !hasDbus) return

    const workDir = await mkdtemp(path.join(os.tmpdir(), "omnixa-cua-xvfb-"))
    cleanups.push(() => rm(workDir, { recursive: true, force: true }))

    // Pick a free X11 display number in :75..:99 to never touch the user's live DISPLAY=:0.
    let displayNum = 88
    for (let candidate = 75; candidate <= 99; candidate++) {
      if (!(await fileExists(`/tmp/.X${candidate}-lock`))) {
        displayNum = candidate
        break
      }
    }
    const display = `:${displayNum}`
    const xvfb = spawn("Xvfb", [display, "-screen", "0", "1024x768x24", "-nolisten", "tcp"], {
      stdio: "ignore",
    })
    cleanups.push(async () => {
      if (xvfb.exitCode === null) xvfb.kill("SIGKILL")
    })

    // Wait for Xvfb socket.
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await fileExists(`/tmp/.X11-unix/X${displayNum}`)) break
      await new Promise((r) => setTimeout(r, 50))
    }

    const eventsLog = path.join(workDir, "gtk-events.jsonl")
    const readyFile = path.join(workDir, "gtk-ready.json")
    const fixtureScript = path.join(workDir, "fixture.py")

    await writeFile(
      fixtureScript,
      `
import json, os, subprocess, sys, time
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib

events_path = sys.argv[1]
ready_path = sys.argv[2]

def log_event(kind, detail=""):
    with open(events_path, "a", encoding="utf-8") as f:
        f.write(json.dumps({"kind": kind, "detail": detail}) + "\\n")

# Start isolated AT-SPI2 bus inside this dbus-run-session.
launcher = "/usr/libexec/at-spi-bus-launcher"
if os.path.exists(launcher):
    subprocess.Popen([launcher, "--launch-immediately"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.4)

# Target background window at (320, 140)
target_win = Gtk.Window(title="OmnixaTargetWindow")
target_win.set_default_size(320, 180)
target_win.move(320, 140)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
btn = Gtk.Button(label="SpikeTrigger")
btn.connect("clicked", lambda _w: log_event("button_clicked", "SpikeTrigger"))
entry = Gtk.Entry()
entry.get_accessible().set_name("SpikeInput")
entry.connect("changed", lambda w: log_event("entry_changed", w.get_text()))
box.pack_start(btn, True, True, 0)
box.pack_start(entry, True, True, 0)
target_win.add(box)
target_win.show_all()

# Foreground focused decoy window at (20, 20)
decoy_win = Gtk.Window(title="OmnixaDecoyWindow")
decoy_win.set_default_size(220, 120)
decoy_win.move(20, 20)
decoy_entry = Gtk.Entry()
decoy_win.add(decoy_entry)
decoy_win.show_all()

def mark_ready():
    decoy_win.present()
    decoy_entry.grab_focus()
    with open(ready_path, "w", encoding="utf-8") as f:
        json.dump({
            "dbus": os.environ.get("DBUS_SESSION_BUS_ADDRESS", ""),
            "display": os.environ.get("DISPLAY", ""),
            "pid": os.getpid(),
        }, f)
    return False

GLib.timeout_add(350, mark_ready)
Gtk.main()
`,
    )

    const sessionProc: ChildProcess = spawn(
      "dbus-run-session",
      ["--", "python3", fixtureScript, eventsLog, readyFile],
      {
        env: {
          ...process.env,
          DISPLAY: display,
          NO_AT_BRIDGE: "0",
          ACCESSIBILITY_ENABLED: "1",
          GTK_A11Y: "atspi",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    )
    cleanups.push(async () => {
      if (sessionProc.exitCode === null) sessionProc.kill("SIGKILL")
    })

    for (let attempt = 0; attempt < 60; attempt++) {
      if (await fileExists(readyFile)) break
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(await fileExists(readyFile)).toBe(true)
    const readyMeta = Schema.decodeUnknownSync(ReadyMetaSchema)(JSON.parse(await readFile(readyFile, "utf8")))

    const helper = await launchCuaHelper({
      binaryPath: BINARY_PATH,
      env: {
        ...process.env,
        DISPLAY: display,
        DBUS_SESSION_BUS_ADDRESS: readyMeta.dbus,
        NO_AT_BRIDGE: "0",
      },
    })
    cleanups.push(() => helper.kill())

    const broker = createCuaBroker({ platform: "linux", helper })
    const leaseRes = broker.acquireLease({ connectionID: "conn_xvfb", attribution: rootAttribution })
    if (!leaseRes.ok) throw new Error("Expected lease")

    // Poll observe briefly until AT-SPI2 registers the GTK3 window tree.
    let obs = await broker.observe({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      attribution: rootAttribution,
    })
    for (let attempt = 0; attempt < 20; attempt++) {
      if (obs.ok && obs.observation.snapshot.nodes.some((n) => n.name === "SpikeTrigger")) break
      await new Promise((r) => setTimeout(r, 150))
      obs = await broker.observe({
        connectionID: "conn_xvfb",
        leaseID: leaseRes.lease.leaseID,
        attribution: rootAttribution,
      })
    }
    expect(obs.ok).toBe(true)
    if (!obs.ok) throw new Error("Expected observation")

    const triggerNode = obs.observation.snapshot.nodes.find((n) => n.name === "SpikeTrigger")
    const inputNode = obs.observation.snapshot.nodes.find((n) => n.name === "SpikeInput")
    expect(triggerNode).toBeDefined()
    expect(inputNode).toBeDefined()
    expect(inputNode?.editable).toBe(true)

    // --- Empirical Check 1: Tier 1 AT-SPI2 button click on background window ---
    const tier1Click = await broker.act({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      stateID: obs.observation.stateID,
      attribution: rootAttribution,
      action: {
        kind: "atspi_click",
        tier: "tier1_atspi",
        appName: triggerNode?.appName ?? "",
        role: "push button",
        name: "SpikeTrigger",
      },
    })
    expect(tier1Click.ok).toBe(true)
    expect(tier1Click.tier).toBe("tier1_atspi")
    expect(tier1Click.measurement?.focusChanged).toBe(false)
    expect(tier1Click.measurement?.pointerMoved).toBe(false)

    // --- Empirical Check 2: Tier 1 AT-SPI2 EditableText on background window ---
    const obs2 = await broker.observe({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      attribution: rootAttribution,
    })
    if (!obs2.ok) throw new Error("Expected observation 2")
    const tier1Text = await broker.act({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      stateID: obs2.observation.stateID,
      attribution: rootAttribution,
      action: {
        kind: "atspi_set_text",
        tier: "tier1_atspi",
        appName: inputNode?.appName ?? "",
        role: "text",
        name: "SpikeInput",
        text: "tier1-bg-ok",
      },
    })
    expect(tier1Text.ok).toBe(true)
    expect(tier1Text.tier).toBe("tier1_atspi")
    expect(tier1Text.measurement?.focusChanged).toBe(false)
    expect(tier1Text.measurement?.pointerMoved).toBe(false)

    // --- Empirical Check 3: Tier 3 XTest foreground click moves X11 pointer ---
    const obs3 = await broker.observe({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      attribution: rootAttribution,
    })
    if (!obs3.ok) throw new Error("Expected observation 3")
    const rect = triggerNode?.rect
    if (!rect) throw new Error("Expected AT-SPI2 screen bounding box for SpikeTrigger")
    expect(rect.width).toBeGreaterThan(0)
    expect(rect.height).toBeGreaterThan(0)
    const targetX = rect.x + Math.max(10, Math.floor(rect.width / 2))
    const targetY = rect.y + Math.max(10, Math.floor(rect.height / 2))
    const tier3Click = await broker.act({
      connectionID: "conn_xvfb",
      leaseID: leaseRes.lease.leaseID,
      stateID: obs3.observation.stateID,
      attribution: rootAttribution,
      action: {
        kind: "xtest_click",
        tier: "tier3_xtest",
        x: targetX,
        y: targetY,
        button: 1,
      },
    })
    expect(tier3Click.ok).toBe(true)
    expect(tier3Click.tier).toBe("tier3_xtest")
    expect(tier3Click.measurement?.pointerMoved).toBe(true)
    expect(tier3Click.measurement?.pointerAfter).toEqual({ x: targetX, y: targetY })

    // Verify GTK3 target application genuinely received both clicks and the text edit.
    await new Promise((r) => setTimeout(r, 100))
    const recorded = (await readFile(eventsLog, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => Schema.decodeUnknownSync(GtkEventSchema)(JSON.parse(line)))
    const clicks = recorded.filter((e) => e.kind === "button_clicked" && e.detail === "SpikeTrigger")
    const edits = recorded.filter((e) => e.kind === "entry_changed" && e.detail === "tier1-bg-ok")
    expect(clicks.length).toBeGreaterThanOrEqual(2)
    expect(edits.length).toBeGreaterThanOrEqual(1)
  }, 25_000)
})
