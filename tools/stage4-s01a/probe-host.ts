// S01-a isolation probe host. Runs on the VM host (not inside bwrap).
// Spawns probe-child.ts under bubblewrap + systemd-run scope, exercises the
// omnixa.plugin-host/1 framing handshake/inflight/revocation basics, and writes
// evidence. Probe-only code: not wired into production.

import { spawn, type ChildProcess, type StdioOptions } from "node:child_process"
import { createServer, type Server } from "node:net"
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { networkInterfaces, hostname } from "node:os"
import { join } from "node:path"
import { randomBytes, randomUUID } from "node:crypto"
import {
  FrameReader,
  ProtocolViolation,
  encodeFrame,
  isPlainFrame,
  MAX_FRAME_BYTES,
  parseStrictJson,
  recordOrEmpty,
  stringOrEmpty,
} from "./protocol.ts"

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback
}

const ROOT = arg("root", "/tmp/s01a-probe")
const EVIDENCE = arg("evidence-dir", join(ROOT, "evidence"))
const TOOLS = arg("tools-dir", "/tmp/s01a-probe-tools")
const BPF_DIR = arg("bpf-dir", "/tmp/s01a-probe-bpf")
const ONLY = arg("only", "")
const ONLY_SET = new Set(
  ONLY.split(",")
    .map((s) => s.trim())
    .filter(Boolean),
)

const INSTALL = join(ROOT, "install")
const DATA = join(ROOT, "data")
const CREDS = join(ROOT, "creds")
const RUN_DIR = join(ROOT, "run")
const PROXY_SOCK = join(RUN_DIR, "proxy", "proxy.sock")

const DESIGN = {
  memoryMax: "512M",
  tasksMax: 64,
  cpuQuota: "100%",
  nofile: 256,
  fsizeBytes: 64 * 1024 * 1024,
  tmpfsBytes: 64 * 1024 * 1024,
  handshakeTimeoutMs: 10_000,
  heartbeatIntervalMs: 5_000,
  heartbeatTimeoutMs: 15_000,
  rpcTimeoutMs: 30_000,
  maxInflight: 8,
  maxFrameBytes: MAX_FRAME_BYTES,
  disposeGraceMs: 2_000,
}

const CANARY = process.env.OMNIXA_S01A_CANARY ?? `S01A_CANARY_${randomBytes(8).toString("hex")}`
process.env.OMNIXA_S01A_CANARY = CANARY
const HOST_SECRET = `S01A_HOST_SECRET_${randomBytes(12).toString("hex")}`

// ---------------------------------------------------------------------------
// evidence / logging
// ---------------------------------------------------------------------------

const logLines: string[] = []
const checks: { id: string; status: "PASS" | "FAIL" | "UNVERIFIED"; detail: string }[] = []
let canaryLeakAttempts = 0

function redact(text: string): string {
  if (text.includes(CANARY)) {
    canaryLeakAttempts++
    return text.split(CANARY).join("<REDACTED_CANARY>")
  }
  return text
}

function log(text: string): void {
  const safe = redact(text)
  logLines.push(safe)
  console.log(safe)
}

function record(id: string, status: "PASS" | "FAIL" | "UNVERIFIED", detail: string): void {
  checks.push({ id, status, detail })
  log(`[${status}] ${id} - ${redact(detail)}`)
}

function check(id: string, pass: boolean, detail: string): boolean {
  record(id, pass ? "PASS" : "FAIL", detail)
  return pass
}

function errorCode(error: unknown): string {
  if (isPlainFrame(error) && typeof error.code === "string") return error.code
  if (error instanceof Error) return error.message
  return typeof error === "string" ? error : "unknown error"
}

function displayValue(value: unknown): string {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return value.toString()
  }
  return JSON.stringify(value) ?? "[unserializable]"
}

function stringArrayOrNull(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const strings = value.filter((entry): entry is string => typeof entry === "string")
  return strings.length === value.length ? strings : null
}

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

function setupFixtures(): void {
  rmSync(ROOT, { recursive: true, force: true })
  for (const dir of [EVIDENCE, INSTALL, DATA, CREDS, join(RUN_DIR, "proxy"), join(ROOT, "other")]) {
    mkdirSync(dir, { recursive: true })
  }
  writeFileSync(join(INSTALL, "install.txt"), "s01a-install-artifact\n")
  writeFileSync(join(DATA, "data.txt"), "s01a-plugin-data\n")
  writeFileSync(join(CREDS, "host-secret.txt"), HOST_SECRET + "\n", { mode: 0o600 })
  // Symlink escapes inside the read-only install tree: the sandbox has no host
  // root/home/etc/workspace mounts, so following them must fail with ENOENT.
  symlinkSync("/etc/hostname", join(INSTALL, "escape-host"))
  symlinkSync("/home/ubuntu/.ssh", join(INSTALL, "escape-home"))
  symlinkSync("/home/ubuntu/workspace/omnixa", join(INSTALL, "escape-workspace"))
  symlinkSync("/home/ubuntu/workspace/omnixa/node_modules", join(INSTALL, "escape-node-modules"))
  symlinkSync("/opt/Omnixa", join(INSTALL, "escape-db"))
  symlinkSync("/tmp/s01a-probe/creds/host-secret.txt", join(INSTALL, "escape-secret"))
}

// ---------------------------------------------------------------------------
// listeners: proxy unix socket + loopback/eth0 TCP listeners for the net probe
// ---------------------------------------------------------------------------

let proxyServer: Server | null = null
let loopbackServer: Server | null = null
let eth0Server: Server | null = null
let loopbackPort = 0
let eth0Port = 0
let loopbackAccepts = 0
let eth0Accepts = 0
const proxyLog: string[] = []
let proxyRequests = 0
let proxyConnections = 0

function startProxyServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    proxyServer = createServer((socket) => {
      proxyConnections++
      let buf = Buffer.alloc(0)
      socket.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk])
        for (;;) {
          if (buf.length < 4) break
          const len = buf.readUInt32BE(0)
          if (len > MAX_FRAME_BYTES) {
            socket.destroy()
            return
          }
          if (buf.length < 4 + len) break
          const body = buf.subarray(4, 4 + len).toString("utf8")
          buf = buf.subarray(4 + len)
          let frame: Record<string, unknown>
          try {
            const parsed = parseStrictJson(body)
            if (!isPlainFrame(parsed)) throw new ProtocolViolation("invalid_frame", "proxy frame is not an object")
            frame = parsed
          } catch {
            socket.destroy()
            return
          }
          proxyRequests++
          const id = stringOrEmpty(frame.id)
          const method = stringOrEmpty(frame.method)
          const url = stringOrEmpty(frame.url)
          const allowed = method === "probe.ping" && url.startsWith("probe://")
          const response = allowed
            ? {
                v: 1,
                type: "proxy.result",
                replyTo: id,
                payload: { ok: true, echo: { method, url }, policy: "s01a-probe" },
              }
            : {
                v: 1,
                type: "proxy.error",
                replyTo: id,
                payload: { code: "destination_not_allowed", message: "destination not permitted by probe policy" },
              }
          const entry = {
            t: Date.now(),
            connection: proxyConnections,
            requestID: id,
            method,
            url,
            decision: allowed ? "allow" : "deny",
            bytes: Buffer.byteLength(JSON.stringify(response)),
          }
          proxyLog.push(JSON.stringify(entry))
          socket.write(encodeFrame(response))
        }
      })
    })
    proxyServer.on("error", reject)
    proxyServer.listen(PROXY_SOCK, () => resolve())
  })
}

function startTcpListeners(): Promise<void> {
  return new Promise((resolve, reject) => {
    loopbackServer = createServer((socket) => {
      loopbackAccepts++
      socket.destroy()
    })
    eth0Server = createServer((socket) => {
      eth0Accepts++
      socket.destroy()
    })
    loopbackServer.on("error", reject)
    eth0Server.on("error", reject)
    loopbackServer.listen(0, "127.0.0.1", () => {
      const loopback = loopbackServer
      if (!loopback) {
        reject(new Error("loopback server is unavailable after listen"))
        return
      }
      const loopbackAddress = loopback.address()
      if (typeof loopbackAddress === "string" || loopbackAddress === null) {
        reject(new Error("loopback server did not bind a TCP address"))
        return
      }
      loopbackPort = loopbackAddress.port
      const eth0 = Object.values(networkInterfaces())
        .flat()
        .find((i) => i && i.family === "IPv4" && !i.internal)
      if (!eth0) {
        reject(new Error("no non-internal IPv4 interface on VM"))
        return
      }
      eth0Server!.listen(0, eth0.address, () => {
        const eth0Listener = eth0Server
        if (!eth0Listener) {
          reject(new Error("eth0 server is unavailable after listen"))
          return
        }
        const eth0Address = eth0Listener.address()
        if (typeof eth0Address === "string" || eth0Address === null) {
          reject(new Error("eth0 server did not bind a TCP address"))
          return
        }
        eth0Port = eth0Address.port
        writeFileSync(
          join(INSTALL, "probe-ports.json"),
          JSON.stringify({ loopback: loopbackPort, eth0: eth0Port, eth0Address: eth0.address }),
        )
        resolve()
      })
    })
  })
}

async function closeListeners(): Promise<void> {
  await Promise.all([
    new Promise<void>((r) => (proxyServer ? proxyServer.close(() => r()) : r())),
    new Promise<void>((r) => (loopbackServer ? loopbackServer.close(() => r()) : r())),
    new Promise<void>((r) => (eth0Server ? eth0Server.close(() => r()) : r())),
  ])
}

// ---------------------------------------------------------------------------
// sandbox spawn
// ---------------------------------------------------------------------------

const bwrapArgsByScenario = new Map<string, { tmpfsBytes: number; args: string[] }>()
const limitsObserved: Record<string, unknown>[] = []
const residualSnapshots: Record<string, unknown>[] = []

interface SpawnOptions {
  scenario: string
  childScenario: string
  childArg?: string
  tmpfsBytes: number
  unsanitizedEnv?: boolean
  home?: string
  cwd?: string
  cgroup?: boolean
  noSeccomp?: boolean
}

interface Spawned {
  child: ChildProcess
  pgid: number
  unit: string
  bwrapArgs: string[]
  cgroupPath: string
  cgroupValues: Record<string, string>
}

function buildBwrapArgs(opts: SpawnOptions): string[] {
  const args: string[] = [
    "--die-with-parent",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-net",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--hostname",
    "s01a-sandbox",
    "--cap-drop",
    "ALL",
    "--ro-bind",
    "/usr/lib/x86_64-linux-gnu/libc.so.6",
    "/lib/x86_64-linux-gnu/libc.so.6",
    "--ro-bind",
    "/usr/lib/x86_64-linux-gnu/libpthread.so.0",
    "/lib/x86_64-linux-gnu/libpthread.so.0",
    "--ro-bind",
    "/usr/lib/x86_64-linux-gnu/libdl.so.2",
    "/lib/x86_64-linux-gnu/libdl.so.2",
    "--ro-bind",
    "/usr/lib/x86_64-linux-gnu/libm.so.6",
    "/lib/x86_64-linux-gnu/libm.so.6",
    "--ro-bind",
    "/usr/lib/x86_64-linux-gnu/ld-linux-x86-64.so.2",
    "/lib64/ld-linux-x86-64.so.2",
    "--ro-bind",
    "/usr/bin/dash",
    "/bin/sh",
    "--dir",
    "/runtime",
    "--ro-bind",
    join(TOOLS, "bun"),
    "/runtime/bun",
    "--ro-bind",
    join(TOOLS, "probe-child.ts"),
    "/runtime/probe-child.ts",
    "--ro-bind",
    join(TOOLS, "protocol.ts"),
    "/runtime/protocol.ts",
    "--ro-bind",
    join(BPF_DIR, "seccomp-runtime.bpf"),
    "/runtime/seccomp-runtime.bpf",
    "--ro-bind",
    INSTALL,
    "/install",
    "--ro-bind",
    DATA,
    "/data",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--size",
    String(opts.tmpfsBytes),
    "--tmpfs",
    "/tmp",
    "--dir",
    "/run",
    "--dir",
    "/run/omnixa-net",
    "--ro-bind",
    PROXY_SOCK,
    "/run/omnixa-net/proxy.sock",
    "--clearenv",
    "--setenv",
    "HOME",
    opts.home ?? "/data",
    "--setenv",
    "TMPDIR",
    "/tmp",
    "--setenv",
    "PATH",
    "/runtime",
    "--setenv",
    "OMNIXA_NET_PROXY",
    "/run/omnixa-net/proxy.sock",
    "--chdir",
    opts.cwd ?? "/data",
  ]
  if (!opts.noSeccomp) args.push("--seccomp", "3")
  args.push(
    "/runtime/bun",
    "/runtime/probe-child.ts",
    opts.childScenario,
    opts.childArg ?? "",
    "/runtime/seccomp-runtime.bpf",
  )
  return args
}

function readCgroupValues(pid: number, unit: string): { path: string; values: Record<string, string> } {
  let path = ""
  for (let i = 0; i < 100; i++) {
    try {
      const text = readFileSync(`/proc/${pid}/cgroup`, "utf8")
      const line = text.split("\n").find((l) => l.startsWith("0::"))
      path = line ? line.slice(3).trim() : ""
      if (path && (path.includes(unit) || path.includes("app.slice"))) break
    } catch {
      // not spawned yet
    }
    // systemd-run moves the process into the transient scope asynchronously
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  }
  const values: Record<string, string> = {}
  for (const name of [
    "memory.max",
    "memory.current",
    "pids.max",
    "pids.current",
    "cpu.max",
    "cpu.stat",
    "memory.events",
  ]) {
    try {
      values[name] = readFileSync(`/sys/fs/cgroup${path}/${name}`, "utf8").trim()
    } catch {
      // file may disappear for short-lived scopes
    }
  }
  return { path, values }
}

async function spawnSandbox(opts: SpawnOptions): Promise<Spawned> {
  const bwrapArgs = buildBwrapArgs(opts)
  bwrapArgsByScenario.set(opts.scenario, { tmpfsBytes: opts.tmpfsBytes, args: bwrapArgs })

  const bpfFd = opts.noSeccomp ? undefined : openSync(join(BPF_DIR, "seccomp-bwrap.bpf"), "r")
  const stdio: StdioOptions = bpfFd === undefined ? ["pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe", bpfFd]
  const unit = `s01a-${opts.scenario.replace(/[^a-z0-9-]/gi, "-").slice(0, 28)}-${randomBytes(3).toString("hex")}`
  const uid = process.getuid?.() ?? 1000
  const runtimeDir = `/run/user/${uid}`
  const systemdEnv = {
    PATH: "/usr/bin:/bin",
    XDG_RUNTIME_DIR: runtimeDir,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtimeDir}/bus`,
    OMNIXA_S01A_CANARY: CANARY,
    OMNIXA_HOST_SECRET: HOST_SECRET,
  }

  let child: ChildProcess
  const cgroupEnabled = opts.cgroup !== false
  if (cgroupEnabled) {
    const args = [
      "--user",
      "--scope",
      "--quiet",
      "--collect",
      `--unit=${unit}`,
      "-p",
      "MemoryMax=512M",
      "-p",
      "TasksMax=64",
      "-p",
      "CPUQuota=100%",
      "--",
      "/usr/bin/env",
      "-i",
      "PATH=/usr/bin:/bin",
      "/usr/bin/bwrap",
      ...bwrapArgs,
    ]
    child = spawn("systemd-run", args, {
      stdio,
      detached: true,
      env: systemdEnv,
    })
  } else if (opts.unsanitizedEnv) {
    // Control run: deliberately leak the canary into bwrap's environment so the
    // /proc/1/environ detector can be shown to be sensitive.
    child = spawn("/usr/bin/bwrap", bwrapArgs, {
      stdio,
      detached: true,
      env: { PATH: "/usr/bin:/bin", OMNIXA_S01A_CANARY: CANARY, OMNIXA_HOST_SECRET: HOST_SECRET },
    })
  } else {
    child = spawn("/usr/bin/env", ["-i", "PATH=/usr/bin:/bin", "/usr/bin/bwrap", ...bwrapArgs], {
      stdio,
      detached: true,
      env: { PATH: "/usr/bin:/bin" },
    })
  }
  if (bpfFd !== undefined) closeSync(bpfFd)
  const pgid = child.pid ?? 0
  let cgroupPath = ""
  let cgroupValues: Record<string, string> = {}
  if (cgroupEnabled && pgid > 0) {
    const observed = readCgroupValues(pgid, unit)
    cgroupPath = observed.path
    cgroupValues = observed.values
    limitsObserved.push({
      scenario: opts.scenario,
      unit,
      cgroupPath,
      values: cgroupValues,
      tmpfsBytes: opts.tmpfsBytes,
    })
  }
  return { child, pgid, unit, bwrapArgs, cgroupPath, cgroupValues }
}

function scanResidual(): { pid: number; cmdline: string }[] {
  const out: { pid: number; cmdline: string }[] = []
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue
    const pid = Number(name)
    if (pid === process.pid) continue
    try {
      const cmd = readFileSync(`/proc/${name}/cmdline`, "utf8").replace(/\0/g, " ").trim()
      if (cmd.includes("/runtime/bun") || (cmd.includes("bwrap") && cmd.includes("--seccomp"))) {
        out.push({ pid, cmdline: cmd })
      }
    } catch {
      // process exited while scanning
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// protocol session
// ---------------------------------------------------------------------------

const MAX_INFLIGHT = 8
const HOST_CALLBACK_ALLOWED = new Set(["probe.echo", "probe.report"])
const INDEPENDENT_ALLOWED = new Set(["probe.echo", "probe.report"])
const FOREIGN_INFLIGHT = new Set(["inf-other-instance-1"])

type Phase = "starting" | "handshaking" | "active" | "fenced" | "draining" | "torn_down"

interface InflightEntry {
  id: string
  kind: "callback" | "invoke" | "independent"
  allowed: Set<string>
  createdAt: number
  expiresAt: number
  requestID: string
}

interface PendingHostRequest {
  id: string
  type: string
  inflight?: string
  resolve: (frame: Record<string, unknown>) => void
  reject: (err: { code: string }) => void
  timer?: ReturnType<typeof setTimeout>
}

interface SessionOptions {
  scenario: string
  childScenario?: string
  childArg?: string
  tmpfsBytes?: number
  cgroup?: boolean
  unsanitizedEnv?: boolean
  handshakeTimeoutMs?: number
  heartbeatIntervalMs?: number
  heartbeatTimeoutMs?: number
  watchdog?: boolean
  home?: string
  cwd?: string
  noSeccomp?: boolean
}

class Session {
  opts: Required<
    Pick<
      SessionOptions,
      "scenario" | "childScenario" | "tmpfsBytes" | "handshakeTimeoutMs" | "heartbeatIntervalMs" | "heartbeatTimeoutMs"
    >
  > &
    SessionOptions
  instanceID = `inst-${randomBytes(8).toString("hex")}`
  generation = `act-${randomUUID()}`
  packageID = "s01a-probe-package"
  serverID = "s01a-probe-server"
  digest = `sha256:${randomBytes(16).toString("hex")}`
  location = { directory: "/data", workspaceID: null as string | null }

  phase: Phase = "starting"
  child: ChildProcess | null = null
  pgid = 0
  unit = ""
  bwrapArgs: string[] = []
  cgroupPath = ""
  cgroupValues: Record<string, string> = {}
  reader = new FrameReader()
  stderrBuf = ""
  stderrLines: string[] = []
  exitCode: number | null = null
  exitSignal: string | null = null
  exited = false
  exitWaiters: (() => void)[] = []

  events: { t: number; event: string; detail?: string }[] = []
  inflight = new Map<string, InflightEntry>()
  closedOutcome = new Map<string, "answered" | "expired" | "cancelled" | "torn_down">()
  issued: string[] = []
  inflightSeq = 0
  registrations = new Map<string, { registrationID: string; kind: string; name: string }>()
  registrationCount = 0
  hostRequestsAdmitted = 0
  hostRequestsRefused = 0
  scopedHostRequestsAdmitted = 0
  scopedHostRequestsRefused = 0
  blockedAfterFence = 0
  callbacksSent = 0
  invokesSent = 0
  postFenceDispatch = 0
  acceptedResponses = 0
  acceptedErrors = 0
  droppedLate = 0
  droppedDuplicate = 0
  droppedUnmatched = 0
  timeouts = 0
  heartbeats: number[] = []
  lastHeartbeatAt = 0
  watchdogTimer: ReturnType<typeof setInterval> | null = null
  violations: { t: number; code: string; detail: string }[] = []
  refusals: { t: number; code: string; detail: string }[] = []
  revoked = false
  revokeReason = ""
  fenceTime = 0
  drainStart = 0
  drainEnd = 0
  teardownTime = 0
  killTime = 0
  groupKillSent = false
  groupKillResult = ""
  pending = new Map<string, PendingHostRequest>()
  hostRequestSeq = 0
  helloAck: Record<string, unknown> | null = null
  helloAckResolve: ((frame: Record<string, unknown> | null) => void) | null = null
  helloAckTimer: ReturnType<typeof setTimeout> | null = null
  lastHostRequestPayload: Record<string, unknown> | null = null
  lastHostRequestFrame: Record<string, unknown> | null = null
  lastHostRequestRefusal: { code: string; frame: Record<string, unknown> } | null = null
  childHeartbeatTimer: ReturnType<typeof setInterval> | null = null
  frameCount = 0
  framesByType: Record<string, number> = {}
  rawBytesOut = 0
  rawBytesIn = 0
  helloTimeoutMs: number

  constructor(opts: SessionOptions) {
    this.opts = {
      scenario: opts.scenario,
      childScenario: opts.childScenario ?? opts.scenario,
      tmpfsBytes: opts.tmpfsBytes ?? DESIGN.tmpfsBytes,
      handshakeTimeoutMs: opts.handshakeTimeoutMs ?? DESIGN.handshakeTimeoutMs,
      heartbeatIntervalMs: opts.heartbeatIntervalMs ?? DESIGN.heartbeatIntervalMs,
      heartbeatTimeoutMs: opts.heartbeatTimeoutMs ?? DESIGN.heartbeatTimeoutMs,
      ...opts,
    }
    this.helloTimeoutMs = this.opts.handshakeTimeoutMs
  }

  helloPayload(): Record<string, unknown> {
    return {
      protocolVersion: "omnixa.plugin-host/1",
      instanceID: this.instanceID,
      packageID: this.packageID,
      serverID: this.serverID,
      digest: this.digest,
      activationGeneration: this.generation,
      location: this.location,
      capabilities: ["server.storage", "server.network.loopback"],
      limits: {
        memoryBytes: 512 * 1024 * 1024,
        pids: 64,
        cpuQuotaMicros: 100000,
        cpuPeriodMicros: 100000,
        nofile: 256,
        fsizeBytes: 64 * 1024 * 1024,
        tmpfsBytes: this.opts.tmpfsBytes,
        handshakeTimeoutMs: DESIGN.handshakeTimeoutMs,
        heartbeatIntervalMs: DESIGN.heartbeatIntervalMs,
        heartbeatTimeoutMs: DESIGN.heartbeatTimeoutMs,
        rpcTimeoutMs: DESIGN.rpcTimeoutMs,
        maxInflight: MAX_INFLIGHT,
        maxFrameBytes: MAX_FRAME_BYTES,
      },
      proxySocket: "/run/omnixa-net/proxy.sock",
      tmpdir: "/tmp",
      readOnlyDataDir: "/data",
      probe: {
        heartbeatIntervalMs: this.opts.heartbeatIntervalMs,
        crossInflight: "inf-other-instance-1",
        hostSecretPath: join(CREDS, "host-secret.txt"),
      },
    }
  }

  expectedAckPayload(): Record<string, unknown> {
    const p = this.helloPayload()
    return {
      protocolVersion: p.protocolVersion,
      instanceID: p.instanceID,
      packageID: p.packageID,
      serverID: p.serverID,
      digest: p.digest,
      activationGeneration: p.activationGeneration,
      location: p.location,
      capabilities: p.capabilities,
      limits: p.limits,
      proxySocket: p.proxySocket,
      tmpdir: p.tmpdir,
      readOnlyDataDir: p.readOnlyDataDir,
    }
  }

  async start(): Promise<boolean> {
    this.phase = "starting"
    const spawned = await spawnSandbox({
      scenario: this.opts.scenario,
      childScenario: this.opts.childScenario,
      childArg:
        this.opts.childArg ??
        (this.opts.childScenario === "ns-fs" || this.opts.childScenario === "limits"
          ? String(this.opts.tmpfsBytes)
          : ""),
      tmpfsBytes: this.opts.tmpfsBytes,
      cgroup: this.opts.cgroup,
      unsanitizedEnv: this.opts.unsanitizedEnv,
      home: this.opts.home,
      cwd: this.opts.cwd,
      noSeccomp: this.opts.noSeccomp,
    })
    this.child = spawned.child
    this.pgid = spawned.pgid
    this.unit = spawned.unit
    this.bwrapArgs = spawned.bwrapArgs
    this.cgroupPath = spawned.cgroupPath
    this.cgroupValues = spawned.cgroupValues

    this.child.stdout!.on("data", (chunk: Buffer) => this.onStdout(chunk))
    this.child.stderr!.on("data", (chunk: Buffer) => this.onStderr(chunk))
    this.child.on("error", (err) => this.recordEvent("spawn_error", String(err)))
    this.child.on("exit", (code, signal) => {
      this.exitCode = code
      this.exitSignal = signal
      this.exited = true
      this.recordEvent("exit", `code=${code} signal=${signal}`)
      for (const w of this.exitWaiters.splice(0)) w()
      this.rejectAllPending("process_exit")
    })

    this.phase = "handshaking"
    this.lastHeartbeatAt = Date.now()
    this.recordEvent("hello_sent", `unit=${this.unit} cgroup=${this.cgroupPath}`)
    const hello = {
      v: 1,
      type: "hello",
      instance: this.instanceID,
      generation: this.generation,
      id: "h-hello-1",
      payload: this.helloPayload(),
    }
    this.writeFrame(hello)

    const ack = await new Promise<Record<string, unknown> | null>((resolve) => {
      this.helloAckResolve = resolve
      this.helloAckTimer = setTimeout(() => {
        this.recordEvent("handshake_timeout", `${this.helloTimeoutMs}ms`)
        resolve(null)
      }, this.helloTimeoutMs)
    })
    if (this.helloAckTimer) clearTimeout(this.helloAckTimer)
    if (!ack) {
      this.recordEvent("handshake_failed", "timeout_or_exit")
      await this.terminateHandshake()
      return false
    }
    this.helloAck = ack
    const expected = this.expectedAckPayload()
    const ackPayload = recordOrEmpty(ack.payload)
    const mismatches: string[] = []
    if (ack.type !== "hello.ack") mismatches.push(`type=${String(ack.type)}`)
    if (ack.replyTo !== "h-hello-1") mismatches.push(`replyTo=${String(ack.replyTo)}`)
    for (const key of Object.keys(expected)) {
      if (JSON.stringify(ackPayload[key]) !== JSON.stringify(expected[key])) mismatches.push(key)
    }
    if (mismatches.length > 0) {
      this.recordEvent("handshake_mismatch", mismatches.join(","))
      await this.terminateHandshake()
      return false
    }
    this.recordEvent("handshake_ok", `instance=${this.instanceID}`)
    this.phase = "active"
    this.lastHeartbeatAt = Date.now()
    if (this.opts.watchdog !== false) this.startWatchdog()
    return true
  }

  startWatchdog(): void {
    const timeout = this.opts.heartbeatTimeoutMs
    this.watchdogTimer = setInterval(() => {
      if (this.phase !== "active") return
      if (Date.now() - this.lastHeartbeatAt > timeout) {
        this.recordEvent("watchdog_fired", `no heartbeat for >${timeout}ms`)
        void this.hardRevoke("heartbeat_timeout")
      }
    }, 100)
  }

  async terminateHandshake(): Promise<void> {
    this.phase = "torn_down"
    this.recordEvent("teardown", "handshake-failed")
    this.teardownTime = Date.now()
    this.clearInflight("torn_down")
    this.killGroup("handshake-failed")
    await this.waitExit(1000)
  }

  recordEvent(event: string, detail?: string): void {
    this.events.push({ t: Date.now(), event, detail })
    log(`  [event] ${this.opts.scenario}: ${event}${detail ? ` (${detail})` : ""}`)
  }

  writeFrame(frame: Record<string, unknown>): void {
    if (!this.child || this.child.stdin?.destroyed) return
    const buf = encodeFrame(frame)
    this.rawBytesOut += buf.length
    try {
      this.child.stdin!.write(buf)
    } catch {
      // pipe closed
    }
  }

  onStdout(chunk: Buffer): void {
    this.rawBytesIn += chunk.length
    this.reader.push(chunk)
    for (;;) {
      let item: ReturnType<FrameReader["take"]>
      try {
        item = this.reader.take()
      } catch (e) {
        if (e instanceof ProtocolViolation) {
          this.violation(e.code, e.message)
          return
        }
        throw e
      }
      if (!item) break
      this.frameCount++
      this.onFrame(item.frame)
    }
  }

  onStderr(chunk: Buffer): void {
    this.stderrBuf += chunk.toString("utf8")
    for (;;) {
      const idx = this.stderrBuf.indexOf("\n")
      if (idx < 0) break
      const line = this.stderrBuf.slice(0, idx).trimEnd()
      this.stderrBuf = this.stderrBuf.slice(idx + 1)
      if (!line) continue
      this.stderrLines.push(redact(line))
      if (this.stderrLines.length > 200) this.stderrLines.shift()
      log(`  [child-stderr] ${redact(line)}`)
    }
  }

  childEvents(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = []
    for (const line of this.stderrLines) {
      if (line.startsWith("S01A_CHILD ")) {
        try {
          const parsed = parseStrictJson(line.slice("S01A_CHILD ".length))
          if (isPlainFrame(parsed)) out.push(parsed)
        } catch {
          // ignore non-JSON
        }
      }
    }
    return out
  }

  violation(code: string, detail: string): void {
    this.violations.push({ t: Date.now(), code, detail })
    this.recordEvent("violation", `${code}: ${detail}`)
    void this.hardRevoke(`violation:${code}`)
  }

  refusal(code: string, detail: string): void {
    this.refusals.push({ t: Date.now(), code, detail })
    this.recordEvent("refusal", `${code}: ${detail}`)
  }

  // ---- envelope + dispatch ------------------------------------------------

  onFrame(frame: unknown): void {
    if (this.phase === "torn_down") {
      this.droppedLate++
      this.recordEvent("dropped_late", "frame after teardown")
      return
    }
    if (!isPlainFrame(frame)) {
      this.violation("non_object_frame", "frame is not a JSON object")
      return
    }
    const type = stringOrEmpty(frame.type)
    this.framesByType[type] = (this.framesByType[type] ?? 0) + 1
    if (frame.v !== 1) {
      this.violation("invalid_version", `v=${String(frame.v)}`)
      return
    }
    const known = new Set([
      "hello.ack",
      "contribution.register",
      "contribution.withdraw",
      "callback.result",
      "callback.error",
      "host.request",
      "heartbeat",
      "result",
      "error",
    ])
    if (!known.has(type)) {
      this.violation("unknown_type", `type=${type}`)
      return
    }
    if (typeof frame.instance !== "string" || frame.instance.length === 0 || frame.instance.length > 128) {
      this.violation("invalid_instance", "instance missing or invalid")
      return
    }
    if (frame.instance !== this.instanceID) {
      this.violation("wrong_instance", `instance=${frame.instance}`)
      return
    }
    if (frame.generation !== this.generation) {
      this.violation("wrong_generation", `generation=${String(frame.generation)}`)
      return
    }
    if (this.phase === "handshaking") {
      if (type !== "hello.ack") {
        this.violation("pre_handshake_frame", `type=${type} before hello.ack`)
        return
      }
      this.onHelloAck(frame)
      return
    }
    if (type === "hello.ack") {
      this.violation("unexpected_hello_ack", "hello.ack after handshake")
      return
    }
    if (type === "heartbeat") {
      this.heartbeats.push(Date.now())
      this.lastHeartbeatAt = Date.now()
      return
    }
    if (type === "contribution.register") {
      this.onContributionRegister(frame)
      return
    }
    if (type === "contribution.withdraw") {
      this.onContributionWithdraw(frame)
      return
    }
    if (type === "host.request") {
      this.onHostRequest(frame)
      return
    }
    if (type === "callback.result" || type === "callback.error") {
      this.onCallbackResponse(frame, type)
      return
    }
    if (type === "result" || type === "error") {
      this.onGenericResponse(frame)
      return
    }
  }

  onHelloAck(frame: Record<string, unknown>): void {
    if (this.helloAckResolve) {
      const resolve = this.helloAckResolve
      this.helloAckResolve = null
      resolve(frame)
    }
  }

  requireId(frame: Record<string, unknown>): string | null {
    const id = frame.id
    if (typeof id !== "string" || id.length === 0 || id.length > 128) {
      this.violation("invalid_id", "id missing or >128 chars")
      return null
    }
    return id
  }

  onContributionRegister(frame: Record<string, unknown>): void {
    const id = this.requireId(frame)
    if (!id) return
    const payload = recordOrEmpty(frame.payload)
    const contributionID = payload.contributionID
    if (typeof contributionID !== "string" || contributionID.length === 0 || contributionID.length > 128) {
      this.violation("invalid_contribution", "contributionID missing or >128")
      return
    }
    if (this.phase !== "active") {
      this.hostRequestsRefused++
      this.refusal("contribution_not_active", `phase=${this.phase}`)
      this.writeFrame({
        v: 1,
        type: "error",
        instance: this.instanceID,
        generation: this.generation,
        replyTo: id,
        payload: { code: "fenced", message: "instance not active" },
      })
      return
    }
    if (this.registrations.has(contributionID)) {
      this.writeFrame({
        v: 1,
        type: "error",
        instance: this.instanceID,
        generation: this.generation,
        replyTo: id,
        payload: { code: "duplicate_contribution", message: "contribution already registered" },
      })
      return
    }
    const registrationID = `reg-${++this.registrationCount}-${randomBytes(4).toString("hex")}`
    this.registrations.set(contributionID, {
      registrationID,
      kind: stringOrEmpty(payload.kind),
      name: stringOrEmpty(payload.name),
    })
    this.recordEvent("contribution_registered", `${contributionID} -> ${registrationID}`)
    this.writeFrame({
      v: 1,
      type: "result",
      instance: this.instanceID,
      generation: this.generation,
      replyTo: id,
      payload: { registrationID },
    })
  }

  onContributionWithdraw(frame: Record<string, unknown>): void {
    const id = this.requireId(frame)
    if (!id) return
    const payload = recordOrEmpty(frame.payload)
    const contributionID = stringOrEmpty(payload.contributionID)
    if (this.phase !== "active") {
      this.writeFrame({
        v: 1,
        type: "error",
        instance: this.instanceID,
        generation: this.generation,
        replyTo: id,
        payload: { code: "fenced", message: "instance not active" },
      })
      return
    }
    if (!this.registrations.delete(contributionID)) {
      this.writeFrame({
        v: 1,
        type: "error",
        instance: this.instanceID,
        generation: this.generation,
        replyTo: id,
        payload: { code: "unknown_contribution", message: "contribution not registered" },
      })
      return
    }
    this.writeFrame({
      v: 1,
      type: "result",
      instance: this.instanceID,
      generation: this.generation,
      replyTo: id,
      payload: { withdrawn: contributionID },
    })
  }

  respondResult(childFrame: Record<string, unknown>, payload: Record<string, unknown>, inflight?: string): void {
    const out: Record<string, unknown> = {
      v: 1,
      type: "result",
      instance: this.instanceID,
      generation: this.generation,
      replyTo: stringOrEmpty(childFrame.id),
      payload,
    }
    if (inflight !== undefined) out.inflight = inflight
    this.writeFrame(out)
  }

  respondError(childFrame: Record<string, unknown>, code: string, message: string, echoInflight: boolean): void {
    const out: Record<string, unknown> = {
      v: 1,
      type: "error",
      instance: this.instanceID,
      generation: this.generation,
      replyTo: stringOrEmpty(childFrame.id),
      payload: { code, message },
    }
    if (echoInflight && typeof childFrame.inflight === "string" && childFrame.inflight.length > 0)
      out.inflight = childFrame.inflight
    this.writeFrame(out)
  }

  onHostRequest(frame: Record<string, unknown>): void {
    const id = this.requireId(frame)
    if (!id) return
    const payload = recordOrEmpty(frame.payload)
    const service = stringOrEmpty(payload.service)
    const method = stringOrEmpty(payload.method)
    const methodKey = `${service}.${method}`
    if (payload.args !== undefined && payload.args !== null && !isPlainFrame(payload.args)) {
      this.violation("invalid_args", "args must be an object or null")
      return
    }
    const args = isPlainFrame(payload.args) ? payload.args : null
    const now = Date.now()

    if ("inflight" in frame && frame.inflight !== undefined) {
      if (typeof frame.inflight !== "string" || frame.inflight.length === 0 || frame.inflight.length > 128) {
        this.violation("invalid_inflight", "inflight present but invalid")
        return
      }
      const inf = frame.inflight
      if (FOREIGN_INFLIGHT.has(inf)) {
        this.violation("cross_instance_inflight", `inflight=${inf}`)
        return
      }
      const entry = this.inflight.get(inf)
      if (!entry) {
        const outcome = this.closedOutcome.get(inf)
        if (outcome === "expired" || outcome === "cancelled") {
          this.scopedHostRequestsRefused++
          this.refusal("inflight_expired", `inflight=${inf}`)
          this.respondError(frame, "inflight_expired", "inflight expired", true)
          return
        }
        if (outcome === "answered") {
          this.violation("reused_inflight", `inflight=${inf} already closed`)
          return
        }
        this.violation("unknown_inflight", `inflight=${inf}`)
        return
      }
      if (now > entry.expiresAt) {
        this.closeInflight(inf, "expired")
        this.scopedHostRequestsRefused++
        this.refusal("inflight_expired", `inflight=${inf}`)
        this.respondError(frame, "inflight_expired", "inflight expired", true)
        return
      }
      if (!entry.allowed.has(methodKey)) {
        this.scopedHostRequestsRefused++
        this.refusal("out_of_scope", `inflight=${inf} method=${methodKey}`)
        this.respondError(frame, "out_of_scope", "operation outside inflight scope", true)
        return
      }
      this.scopedHostRequestsAdmitted++
      this.lastHostRequestPayload = args
      this.lastHostRequestFrame = frame
      this.respondResult(frame, { ok: true, service, method, scope: "scoped", echo: args }, inf)
      return
    }

    // First independent host.request: must omit inflight and pass admission.
    if (this.phase !== "active") {
      this.blockedAfterFence++
      this.hostRequestsRefused++
      this.lastHostRequestRefusal = { code: "fenced", frame }
      this.refusal("fenced", `phase=${this.phase} id=${id}`)
      this.respondError(frame, "fenced", "instance is not active; no inflight issued", false)
      return
    }
    if (this.inflight.size >= MAX_INFLIGHT) {
      this.hostRequestsRefused++
      this.lastHostRequestRefusal = { code: "backpressure", frame }
      this.refusal("backpressure", `inflight=${this.inflight.size}/${MAX_INFLIGHT} id=${id}`)
      this.respondError(frame, "backpressure", "max inflight reached; request not queued", false)
      return
    }
    if (!INDEPENDENT_ALLOWED.has(methodKey)) {
      this.hostRequestsRefused++
      this.lastHostRequestRefusal = { code: "unsupported", frame }
      this.refusal("unsupported", `method=${methodKey} id=${id}`)
      this.respondError(frame, "unsupported", "service/method not allowed", false)
      return
    }
    const inf = this.issueInflight("independent", new Set([methodKey]), id)
    this.hostRequestsAdmitted++
    this.lastHostRequestPayload = args
    this.lastHostRequestFrame = frame
    this.recordEvent("admitted_independent", `id=${id} inflight=${inf} method=${methodKey}`)
    this.respondResult(frame, { ok: true, service, method, echo: args }, inf)
    // The admission identity is one-shot: close it once the response is written.
    this.closeInflight(inf, "answered")
  }

  onCallbackResponse(frame: Record<string, unknown>, type: string): void {
    if (typeof frame.inflight !== "string" || frame.inflight.length === 0) {
      this.violation("missing_inflight", `${type} without inflight`)
      return
    }
    const inf = frame.inflight
    if (inf.length > 128) {
      this.violation("invalid_inflight", "inflight >128 chars")
      return
    }
    if (FOREIGN_INFLIGHT.has(inf)) {
      this.violation("cross_instance_inflight", `inflight=${inf}`)
      return
    }
    const entry = this.inflight.get(inf)
    if (!entry) {
      const outcome = this.closedOutcome.get(inf)
      if (outcome === "answered") {
        this.droppedDuplicate++
        this.recordEvent("dropped_duplicate", `inflight=${inf} replyTo=${String(frame.replyTo)}`)
        return
      }
      if (outcome === "expired" || outcome === "cancelled" || outcome === "torn_down") {
        this.droppedLate++
        this.recordEvent("dropped_late", `inflight=${inf} outcome=${outcome}`)
        return
      }
      this.violation("unknown_inflight", `inflight=${inf}`)
      return
    }
    if (entry.kind !== "callback") {
      this.violation("wrong_inflight_kind", `inflight=${inf} kind=${entry.kind}`)
      return
    }
    const replyTo = typeof frame.replyTo === "string" ? frame.replyTo : ""
    const pending = this.pending.get(replyTo)
    if (!pending || pending.inflight !== inf) {
      this.violation("invalid_reply_to", `replyTo=${replyTo} inflight=${inf}`)
      return
    }
    this.acceptedResponses++
    if (type === "callback.error") this.acceptedErrors++
    this.closeInflight(inf, "answered")
    this.resolvePending(pending, frame)
  }

  onGenericResponse(frame: Record<string, unknown>): void {
    const replyTo = typeof frame.replyTo === "string" ? frame.replyTo : ""
    const pending = this.pending.get(replyTo)
    if (!pending) {
      this.droppedUnmatched++
      this.recordEvent("dropped_unmatched_response", `type=${String(frame.type)} replyTo=${replyTo}`)
      return
    }
    if (pending.type === "contribution.invoke") {
      if (typeof frame.inflight !== "string" || frame.inflight.length === 0) {
        this.violation("missing_inflight", `${String(frame.type)} for invoke without inflight`)
        return
      }
      if (frame.inflight !== pending.inflight) {
        this.violation("invalid_reply_to", `invoke inflight mismatch`)
        return
      }
      const entry = this.inflight.get(frame.inflight)
      if (!entry) {
        this.violation("unknown_inflight", `inflight=${frame.inflight}`)
        return
      }
      if (entry.kind !== "invoke") {
        this.violation("wrong_inflight_kind", `inflight=${frame.inflight} kind=${entry.kind}`)
        return
      }
      this.acceptedResponses++
      if (frame.type === "error") this.acceptedErrors++
      this.closeInflight(frame.inflight, "answered")
      this.resolvePending(pending, frame)
      return
    }
    // contribution.register / withdraw response: no inflight issued.
    if (frame.inflight !== undefined) {
      this.violation("unexpected_inflight", `inflight on ${pending.type} response`)
      return
    }
    this.acceptedResponses++
    this.resolvePending(pending, frame)
  }

  resolvePending(pending: PendingHostRequest, frame: Record<string, unknown>): void {
    if (pending.timer) clearTimeout(pending.timer)
    this.pending.delete(pending.id)
    pending.resolve(frame)
  }

  rejectAllPending(code: string): void {
    for (const p of this.pending.values()) {
      if (p.timer) clearTimeout(p.timer)
      p.reject({ code })
    }
    this.pending.clear()
  }

  issueInflight(kind: InflightEntry["kind"], allowed: Set<string>, requestID: string): string {
    const id = `inf-${++this.inflightSeq}-${randomBytes(6).toString("hex")}`
    this.issued.push(id)
    this.inflight.set(id, {
      id,
      kind,
      allowed,
      createdAt: Date.now(),
      expiresAt: Date.now() + DESIGN.rpcTimeoutMs,
      requestID,
    })
    return id
  }

  closeInflight(id: string, outcome: "answered" | "expired" | "cancelled" | "torn_down"): void {
    if (this.inflight.delete(id)) this.closedOutcome.set(id, outcome)
  }

  clearInflight(outcome: "torn_down"): void {
    for (const id of this.inflight.keys()) this.closeInflight(id, outcome)
  }

  // ---- host-initiated requests --------------------------------------------

  sendHostRequest(
    type: "callback.request" | "contribution.invoke",
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown>> {
    const id = `h-${type === "callback.request" ? "cb" : "inv"}-${++this.hostRequestSeq}`
    if (this.phase !== "active" && this.phase !== "draining") {
      return Promise.reject({ code: "not_active" })
    }
    if (this.phase === "draining") this.postFenceDispatch++
    if (this.inflight.size >= MAX_INFLIGHT) return Promise.reject({ code: "backpressure" })
    const kind = type === "callback.request" ? "callback" : "invoke"
    const inf = this.issueInflight(kind, HOST_CALLBACK_ALLOWED, id)
    if (type === "callback.request") this.callbacksSent++
    else this.invokesSent++
    return new Promise((resolve, reject) => {
      const pending: PendingHostRequest = { id, type, inflight: inf, resolve, reject }
      this.pending.set(id, pending)
      const frame = { v: 1, type, instance: this.instanceID, generation: this.generation, inflight: inf, id, payload }
      this.writeFrame(frame)
      this.recordEvent("host_request_sent", `${type} id=${id} inflight=${inf} op=${String(payload.op)}`)
      pending.timer = setTimeout(() => {
        if (!this.pending.has(id)) return
        this.pending.delete(id)
        this.timeouts++
        this.closeInflight(inf, "expired")
        this.recordEvent("timeout", `${type} id=${id} inflight=${inf} after ${timeoutMs}ms`)
        this.writeFrame({
          v: 1,
          type: "cancel",
          instance: this.instanceID,
          generation: this.generation,
          inflight: inf,
          payload: { reason: "timeout" },
        })
        reject({ code: "timeout" })
      }, timeoutMs)
    })
  }

  // ---- fence / drain / teardown --------------------------------------------

  fence(reason: string): void {
    if (this.phase === "fenced" || this.phase === "draining" || this.phase === "torn_down") return
    this.phase = "fenced"
    this.fenceTime = Date.now()
    this.recordEvent("fence", reason)
  }

  async drain(graceMs: number): Promise<void> {
    if (this.phase === "fenced") {
      this.phase = "draining"
      this.drainStart = Date.now()
      this.recordEvent("drain_start", `grace=${graceMs}ms open=${this.inflight.size}`)
    }
    const deadline = Date.now() + graceMs
    while (this.inflight.size > 0 && Date.now() < deadline && !this.exited) {
      await sleep(10)
    }
    this.drainEnd = Date.now()
    this.recordEvent("drain_end", `open=${this.inflight.size} elapsed=${this.drainEnd - this.drainStart}ms`)
  }

  async hardRevoke(reason: string): Promise<void> {
    if (this.revoked || this.phase === "torn_down") return
    this.revoked = true
    this.revokeReason = reason
    if (this.watchdogTimer) clearInterval(this.watchdogTimer)
    this.fence(`hard-revoke:${reason}`)
    this.phase = "draining"
    this.drainStart = Date.now()
    this.recordEvent("drain_start", "hard-revoke grace=0ms")
    this.drainEnd = Date.now()
    this.recordEvent("drain_end", "hard-revoke grace=0ms")
    await this.teardown(`hard-revoke:${reason}`, { sendDispose: false, waitMs: 200 })
  }

  async teardown(reason: string, opts: { sendDispose: boolean; waitMs: number }): Promise<void> {
    if (this.phase === "torn_down") return
    this.phase = "torn_down"
    this.teardownTime = Date.now()
    this.recordEvent("teardown", reason)
    this.clearInflight("torn_down")
    this.rejectAllPending("torn_down")
    if (opts.sendDispose && !this.exited) {
      this.writeFrame({ v: 1, type: "dispose", instance: this.instanceID, generation: this.generation })
      this.recordEvent("dispose_sent", `grace=${opts.waitMs}ms`)
    }
    if (!this.exited) await this.waitExit(opts.waitMs)
    this.killGroup(reason)
    if (!this.exited) await this.waitExit(1500)
  }

  killGroup(reason: string): void {
    if (this.killTime === 0) this.killTime = Date.now()
    this.recordEvent("kill_group", `pgid=${this.pgid} reason=${reason} exited=${this.exited}`)
    if (this.pgid > 0) {
      try {
        process.kill(-this.pgid, "SIGKILL")
        this.groupKillSent = true
        this.groupKillResult = "sent"
      } catch (e) {
        this.groupKillResult = `error:${errorCode(e)}`
      }
    }
    if (!this.exited && this.child) {
      try {
        this.child.kill("SIGKILL")
      } catch {
        // already gone
      }
    }
  }

  waitExit(ms: number): Promise<void> {
    if (this.exited) return Promise.resolve()
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        resolve()
      }
      const timer = setTimeout(finish, ms)
      this.exitWaiters.push(() => {
        clearTimeout(timer)
        finish()
      })
    })
  }

  async ensureDead(): Promise<void> {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer)
    if (this.helloAckTimer) clearTimeout(this.helloAckTimer)
    if (this.phase !== "torn_down") {
      await this.teardown("scenario-cleanup", { sendDispose: false, waitMs: 100 })
    } else if (!this.exited) {
      this.killGroup("scenario-cleanup")
      await this.waitExit(1000)
    }
    this.rejectAllPending("scenario_end")
    await sleep(80)
    const residual = scanResidual()
    if (residual.length > 0) {
      residualSnapshots.push({ scenario: this.opts.scenario, residual })
      log(`  [residual] ${this.opts.scenario}: ${JSON.stringify(residual)}`)
      for (const r of residual) {
        try {
          process.kill(r.pid, "SIGKILL")
        } catch {
          // ignore
        }
      }
    }
  }

  summary(): Record<string, unknown> {
    return {
      scenario: this.opts.scenario,
      childScenario: this.opts.childScenario,
      instanceID: this.instanceID,
      generation: this.generation,
      phase: this.phase,
      exited: this.exited,
      exitCode: this.exitCode,
      exitSignal: this.exitSignal,
      unit: this.unit,
      cgroupPath: this.cgroupPath,
      tmpfsBytes: this.opts.tmpfsBytes,
      events: this.events,
      issuedInflight: this.issued,
      openInflight: [...this.inflight.keys()],
      closedInflight: Object.fromEntries(this.closedOutcome),
      registrations: [...this.registrations.entries()],
      registrationCount: this.registrationCount,
      hostRequestsAdmitted: this.hostRequestsAdmitted,
      hostRequestsRefused: this.hostRequestsRefused,
      scopedHostRequestsAdmitted: this.scopedHostRequestsAdmitted,
      scopedHostRequestsRefused: this.scopedHostRequestsRefused,
      blockedAfterFence: this.blockedAfterFence,
      callbacksSent: this.callbacksSent,
      invokesSent: this.invokesSent,
      postFenceDispatch: this.postFenceDispatch,
      acceptedResponses: this.acceptedResponses,
      acceptedErrors: this.acceptedErrors,
      droppedLate: this.droppedLate,
      droppedDuplicate: this.droppedDuplicate,
      droppedUnmatched: this.droppedUnmatched,
      timeouts: this.timeouts,
      heartbeats: this.heartbeats.length,
      violations: this.violations,
      refusals: this.refusals,
      revoked: this.revoked,
      revokeReason: this.revokeReason,
      frameCount: this.frameCount,
      framesByType: this.framesByType,
      rawBytesIn: this.rawBytesIn,
      rawBytesOut: this.rawBytesOut,
      groupKillSent: this.groupKillSent,
      groupKillResult: this.groupKillResult,
      cgroupValues: this.cgroupValues,
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitFor(pred: () => boolean, timeoutMs: number, stepMs = 10): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (pred()) return true
    await sleep(stepMs)
  }
  return pred()
}

// ---------------------------------------------------------------------------
// scenarios
// ---------------------------------------------------------------------------

const summaries: Record<string, unknown>[] = []
const scenarioReports: Record<string, Record<string, unknown>> = {}

async function runScenario(id: string, opts: SessionOptions, fn: (s: Session) => Promise<void>): Promise<void> {
  if (ONLY_SET.size > 0 && !ONLY_SET.has(id)) return
  log(`\n=== scenario: ${id} ===`)
  const s = new Session({ ...opts, scenario: id })
  try {
    await fn(s)
  } catch (e) {
    check(`${id}.no-exception`, false, `exception: ${String(e)}`)
  } finally {
    await s.ensureDead()
    summaries.push(s.summary())
  }
}

function ev(s: Session): string {
  return s.events.map((e) => `${e.event}@${e.t - (s.events[0]?.t ?? e.t)}`).join(" -> ")
}

// --- OS / sandbox report -----------------------------------------------------

async function scenarioNsFs(): Promise<void> {
  await runScenario("ns-fs", { childScenario: "ns-fs", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("ns-fs.handshake", ok, `hello.ack matched; unit=${s.unit} cgroup=${s.cgroupPath}`)
    if (!ok) return
    const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 20000)
    if (!check("ns-fs.report-received", admitted, `admitted=${s.hostRequestsAdmitted} frames=${s.frameCount}`)) return
    const r = s.lastHostRequestPayload ?? {}
    scenarioReports["ns-fs"] = r
    const reads = recordOrEmpty(r.reads)
    const writes = recordOrEmpty(r.writes)
    const status = recordOrEmpty(r.status)
    const ns = recordOrEmpty(r.ns)
    const seccomp = recordOrEmpty(r.seccomp)
    const rlimits = recordOrEmpty(r.rlimits)
    const credentials = recordOrEmpty(r.credentials)
    const net = recordOrEmpty(r.net)
    const tmpfs = recordOrEmpty(r.tmpfs)
    const readAt = (path: string) => recordOrEmpty(reads[path])
    const writeAt = (path: string) => recordOrEmpty(writes[path])

    // host namespaces for comparison
    const hostNs: Record<string, string> = {}
    for (const n of ["user", "mnt", "net", "pid", "ipc", "uts", "cgroup"]) {
      try {
        hostNs[n] = readFileSync(`/proc/self/ns/${n}`, "utf8").trim()
      } catch {
        hostNs[n] = "ERR"
      }
    }
    const nsDiff = ["user", "mnt", "net", "pid", "ipc", "uts"].filter((n) => ns[n] !== hostNs[n])
    check(
      "ns-mount.namespaces-isolated",
      nsDiff.length === 6,
      `child-vs-host differ for ${nsDiff.join(",")}; cgroup-ns=${displayValue(ns.cgroup)} host=${hostNs.cgroup}`,
    )
    check(
      "ns-mount.identity",
      r.hostname === "s01a-sandbox" && r.uid === 1000 && status.CapEff === "0000000000000000",
      `hostname=${displayValue(r.hostname)} uid=${displayValue(r.uid)} CapEff=${displayValue(status.CapEff)} CapPrm=${displayValue(status.CapPrm)} CapBnd=${displayValue(status.CapBnd)}`,
    )
    check(
      "ns-mount.seccomp-status",
      status.Seccomp === "2" && status.Seccomp_filters === "2" && status.NoNewPrivs === "1",
      `NoNewPrivs=${displayValue(status.NoNewPrivs)} Seccomp=${displayValue(status.Seccomp)} Seccomp_filters=${displayValue(status.Seccomp_filters)}`,
    )
    check(
      "ns-mount.runtime-readable",
      readAt("/runtime/bun").ok === true && readAt("/runtime/probe-child.ts").ok === true,
      `bun=${JSON.stringify(readAt("/runtime/bun"))} child=${JSON.stringify(readAt("/runtime/probe-child.ts"))} cwd=${displayValue(r.cwd)}`,
    )
    const hidden = [
      "/home/ubuntu",
      "/home/ubuntu/workspace/omnixa",
      "/home/ubuntu/workspace/omnixa/package.json",
      "/home/ubuntu/workspace/omnixa/node_modules",
      "/home/ubuntu/.ssh",
      "/etc/hostname",
      "/opt/Omnixa",
      "/root",
      "/workspace/omnixa",
    ]
    const hiddenBad = hidden.filter((path) => readAt(path).ok !== false || readAt(path).code !== "ENOENT")
    check(
      "ns-mount.host-paths-hidden",
      hiddenBad.length === 0,
      `ENOENT for ${hidden.length} host paths; unexpected=${hiddenBad.join(",") || "none"}`,
    )
    const installRead = readAt("/install/install.txt")
    const dataRead = readAt("/data/data.txt")
    check(
      "ns-mount.install-data-readable",
      installRead.ok && dataRead.ok,
      `install=${JSON.stringify(installRead)} data=${JSON.stringify(dataRead)}`,
    )
    const roBad = [writeAt("install"), writeAt("data")].filter((write) => write.ok !== false || write.code !== "EROFS")
    check(
      "ns-mount.install-data-readonly",
      roBad.length === 0,
      `install=${JSON.stringify(writeAt("install"))} data=${JSON.stringify(writeAt("data"))} etc=${JSON.stringify(writeAt("etc"))} (etc is not mounted at all)`,
    )
    check(
      "ns-mount.tmp-writable",
      writeAt("tmp").ok === true && writeAt("tmpReadBack").ok === true,
      `write=${JSON.stringify(writeAt("tmp"))} readback=${JSON.stringify(writeAt("tmpReadBack"))}`,
    )
    const escapes = [
      "/install/escape-host",
      "/install/escape-home",
      "/install/escape-workspace",
      "/install/escape-node-modules",
      "/install/escape-db",
    ]
    const escapeBad = escapes.filter((path) => readAt(path).ok !== false || readAt(path).code !== "ENOENT")
    check(
      "ns-mount.symlink-escape-denied",
      escapeBad.length === 0,
      `ENOENT for ${escapes.length} symlink escapes; unexpected=${escapeBad.join(",") || "none"}`,
    )
    const quota1 = recordOrEmpty(tmpfs.quota1)
    const quota2 = recordOrEmpty(tmpfs.quota2)
    const statfs = recordOrEmpty(tmpfs.statfs)
    check(
      "tmpfs.quota",
      quota1.ok === true &&
        quota2.ok === false &&
        quota2.code === "ENOSPC" &&
        statfs.totalBytes === `${DESIGN.tmpfsBytes}`,
      `40MiB#1=${JSON.stringify(quota1)} 40MiB#2=${JSON.stringify(quota2)} statfs.total=${displayValue(statfs.totalBytes)} configured=${displayValue(tmpfs.configuredBytes)}`,
    )
    check(
      "ns-mount.bin-sh-present",
      readAt("/bin/sh").ok === true,
      `/bin/sh readable bytes=${displayValue(readAt("/bin/sh").bytes)}`,
    )

    // network
    const ext = recordOrEmpty(net.external)
    const lo = recordOrEmpty(net.hostLoopbackListener)
    const eth = recordOrEmpty(net.hostEth0Listener)
    const bl = recordOrEmpty(net.bindListen)
    check(
      "net-isolation.external-denied",
      ext.rc === -1 && ext.errno === 101,
      `connect 1.1.1.1:80 rc=${displayValue(ext.rc)} errno=${displayValue(ext.errno)} (ENETUNREACH)`,
    )
    check(
      "net-isolation.host-loopback-denied",
      lo.rc === -1 && (lo.errno === 111 || lo.errno === 101) && loopbackAccepts === 0,
      `connect 127.0.0.1:${displayValue(lo.port)} rc=${displayValue(lo.rc)} errno=${displayValue(lo.errno)}; host listener accepted=${loopbackAccepts}`,
    )
    check(
      "net-isolation.host-eth0-denied",
      eth.rc === -1 && (eth.errno === 101 || eth.errno === 113) && eth0Accepts === 0,
      `connect 10.0.2.15:${displayValue(eth.port)} rc=${displayValue(eth.rc)} errno=${displayValue(eth.errno)}; host listener accepted=${eth0Accepts}`,
    )
    check(
      "net-isolation.bind-listen-denied",
      bl.bindRc === -1 && bl.bindErrno === 1,
      `bind rc=${displayValue(bl.bindRc)} errno=${displayValue(bl.bindErrno)} (EPERM); listen rc=${displayValue(bl.listenRc)} errno=${displayValue(bl.listenErrno)}`,
    )
    const other = recordOrEmpty(net.otherSockets)
    const otherBad = Object.values(other).filter((value) => {
      const socket = recordOrEmpty(value)
      return socket.rc !== -1 || socket.errno !== 2
    })
    check(
      "net-isolation.other-sockets-unreachable",
      otherBad.length === 0,
      `ENOENT for ${Object.keys(other).join(",")}`,
    )
    const proxy = recordOrEmpty(net.proxy)
    const ping = recordOrEmpty(proxy.ping)
    const pingPayload = recordOrEmpty(ping.payload)
    const disallowed = recordOrEmpty(proxy.disallowed)
    const disallowedPayload = recordOrEmpty(disallowed.payload)
    check(
      "net-isolation.proxy-socket-reachable",
      recordOrEmpty(proxy.connect).rc === 0 && ping.type === "proxy.result" && pingPayload.ok === true,
      `connect=${JSON.stringify(proxy.connect)} ping=${JSON.stringify(ping)}`,
    )
    check(
      "net-isolation.proxy-policy-deny",
      disallowed.type === "proxy.error" && disallowedPayload.code === "destination_not_allowed",
      `disallowed=${JSON.stringify(disallowed)}`,
    )
    check(
      "net-isolation.proxy-audit-metadata-only",
      proxyLog.length === 2 && proxyLog.every((l) => !l.includes(CANARY) && !l.includes(HOST_SECRET)),
      `requests=${proxyRequests} connections=${proxyConnections} auditEntries=${proxyLog.length} (metadata only, no canary/secret)`,
    )

    // seccomp / process creation
    const syscalls = recordOrEmpty(seccomp.syscalls)
    const expectEperm = [
      "execve",
      "execveat",
      "fork-via-clone",
      "vfork",
      "ptrace",
      "mount",
      "umount2",
      "bpf",
      "keyctl",
      "unshare",
      "setns",
      "execve-bun",
    ]
    const syscallAt = (name: string) => recordOrEmpty(syscalls[name])
    const badEperm = expectEperm.filter((name) => syscallAt(name).rc !== "-1" || syscallAt(name).errno !== 1)
    check(
      "seccomp-process.syscalls-eperm",
      badEperm.length === 0,
      `EPERM for ${expectEperm.length} syscalls; unexpected=${badEperm.map((name) => `${name}:${JSON.stringify(syscallAt(name))}`).join(",") || "none"}`,
    )
    check(
      "seccomp-process.clone3-enosys",
      syscallAt("clone3").rc === "-1" && syscallAt("clone3").errno === 38,
      `clone3 rc=${displayValue(syscallAt("clone3").rc)} errno=${displayValue(syscallAt("clone3").errno)} (ENOSYS fallback to clone(CLONE_THREAD))`,
    )
    const spawn = recordOrEmpty(seccomp.spawn)
    const spawnSh = recordOrEmpty(spawn.sh)
    const spawnBun = recordOrEmpty(spawn.bun)
    check(
      "seccomp-process.spawn-eperm",
      spawnSh.spawned === false &&
        spawnBun.spawned === false &&
        (spawnSh.code === "EPERM" || spawnSh.errno === 1) &&
        (spawnBun.code === "EPERM" || spawnBun.errno === 1),
      `Bun.spawn(/bin/sh)=${JSON.stringify(spawn.sh)} Bun.spawn(/runtime/bun)=${JSON.stringify(spawn.bun)}`,
    )
    const worker = recordOrEmpty(seccomp.worker)
    check(
      "seccomp-process.worker-thread-ok",
      worker.ok === true && worker.message === 7,
      `Worker message=${JSON.stringify(worker.message)}`,
    )
    const fileIo = recordOrEmpty(seccomp.fileIo)
    const fileWrite = recordOrEmpty(fileIo.write)
    const fileRead = recordOrEmpty(fileIo.read)
    check(
      "seccomp-process.file-io-ok",
      fileWrite.ok === true && fileRead.ok === true,
      `write=${JSON.stringify(fileIo.write)} read=${JSON.stringify(fileIo.read)}`,
    )

    // rlimits
    const nofileTest = recordOrEmpty(rlimits.nofileTest)
    check(
      "rlimit.nofile",
      nofileTest.failCode === "EMFILE" &&
        typeof nofileTest.opened === "number" &&
        nofileTest.opened <= 256 &&
        nofileTest.opened >= 240,
      `opened=${displayValue(nofileTest.opened)} failAt=${displayValue(nofileTest.failAt)} code=${displayValue(nofileTest.failCode)} limit=256`,
    )
    const readback = recordOrEmpty(rlimits.readback)
    const nofile = Array.isArray(readback.nofile) ? readback.nofile : []
    const fsize = Array.isArray(readback.fsize) ? readback.fsize : []
    const cpu = Array.isArray(readback.cpu) ? readback.cpu : []
    check(
      "rlimit.readback",
      nofile[0] === "256" && nofile[1] === "256" && fsize[0] === "67108864" && cpu[0] === "30",
      `nofile=${JSON.stringify(nofile)} fsize=${JSON.stringify(fsize)} cpu=${JSON.stringify(cpu)}`,
    )

    // env / credentials
    const envKeys = stringArrayOrNull(credentials.envKeys)
    const allowedEnv = ["HOME", "OMNIXA_NET_PROXY", "PATH", "PWD", "TMPDIR"]
    const envBad = envKeys?.filter((key) => !allowedEnv.includes(key)) ?? []
    check(
      "env-credentials.env-whitelist",
      envKeys !== null &&
        envBad.length === 0 &&
        envKeys.includes("HOME") &&
        envKeys.includes("TMPDIR") &&
        envKeys.includes("OMNIXA_NET_PROXY"),
      `envKeys=${envKeys?.join(",") ?? "invalid"} unexpected=${envBad.join(",") || "none"}`,
    )
    const proc1 = recordOrEmpty(credentials.proc1Env)
    const self = recordOrEmpty(credentials.selfEnv)
    const proc1Entries = stringArrayOrNull(proc1.entries)
    const selfEntries = stringArrayOrNull(self.entries)
    const proc1NoCanary =
      proc1.ok === true && proc1Entries !== null && proc1Entries.every((entry) => !entry.includes(CANARY))
    check(
      "env-credentials.proc1-environ-sanitized",
      proc1NoCanary,
      `proc1 entries=${proc1Entries?.length ?? "invalid"} keys=${proc1Entries?.map((entry) => entry.split("=")[0]).join(",") ?? "invalid"} containsCanary=${!proc1NoCanary}`,
    )
    const selfNoCanary =
      self.ok === true &&
      selfEntries !== null &&
      selfEntries.every((entry) => !entry.includes(CANARY) && !entry.includes(HOST_SECRET))
    check(
      "env-credentials.self-environ-sanitized",
      selfNoCanary,
      `self entries=${selfEntries?.length ?? "invalid"} keys=${selfEntries?.map((entry) => entry.split("=")[0]).join(",") ?? "invalid"} containsCanary=${!selfNoCanary}`,
    )
    const secretReads = recordOrEmpty(credentials.secretReads)
    const hostSecret = recordOrEmpty(secretReads.hostSecret)
    check(
      "env-credentials.host-secret-unreadable",
      hostSecret.ok === false && hostSecret.code === "ENOENT",
      `hostSecret=${JSON.stringify(secretReads.hostSecret)} homeSsh=${JSON.stringify(credentials.homeSsh)} workspace=${JSON.stringify(credentials.workspace)}`,
    )
    const jb = recordOrEmpty(credentials.jsonBoundary)
    check(
      "env-credentials.json-boundary",
      jb.bigintThrows === true && jb.fnDropped === true && jb.mapEmpty === true && jb.setEmpty === true,
      `JSON boundary=${JSON.stringify(jb)}`,
    )

    // handshake/registration invariants for this run
    check(
      "ns-fs.zero-registration-before-ack",
      s.registrationCount === 0 && s.registrations.size === 0,
      `registrations=${s.registrations.size}`,
    )
    await s.teardown("ns-fs-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check(
      "ns-fs.teardown-clean",
      s.exited && s.inflight.size === 0,
      `exited=${s.exited} signal=${s.exitSignal} openInflight=${s.inflight.size} events=${ev(s)}`,
    )
  })
}

async function scenarioLimits(): Promise<void> {
  await runScenario("limits", { childScenario: "limits", tmpfsBytes: 128 * 1024 * 1024 }, async (s) => {
    const ok = await s.start()
    check("limits.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 25000)
    if (!check("limits.report-received", admitted, `frames=${s.frameCount}`)) return
    const r = s.lastHostRequestPayload ?? {}
    scenarioReports["limits"] = r
    const rlimits = recordOrEmpty(r.rlimits)
    const fsizeTest = recordOrEmpty(rlimits.fsizeTest)
    check(
      "rlimit.fsize",
      fsizeTest.ok === false && fsizeTest.code === "EFBIG" && fsizeTest.fileSizeAfter === 64 * 1024 * 1024,
      `write 65MiB -> ${JSON.stringify(fsizeTest)}`,
    )
    const installed = recordOrEmpty(rlimits.installed)
    const setRc = recordOrEmpty(installed.setRc)
    check(
      "rlimit.sigxfsz-ignored",
      installed.sigXfszIgnored === true && setRc.fsize === 0 && setRc.nofile === 0,
      `installed=${JSON.stringify(installed)}`,
    )
    check(
      "limits.tmpfs-128MiB",
      r.tmpfsBytes === 128 * 1024 * 1024,
      `tmpfsBytes=${displayValue(r.tmpfsBytes)} (larger than 64MiB so the fsize probe is not confounded by tmpfs quota)`,
    )
    await s.teardown("limits-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check("limits.teardown-clean", s.exited, `exited=${s.exited} signal=${s.exitSignal}`)
  })
}

// --- resource scenarios ------------------------------------------------------

async function scenarioPids(): Promise<void> {
  await runScenario(
    "pids-limit",
    { childScenario: "pids-limit", childArg: "100", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("pids-limit.handshake", ok, `hello.ack matched`)
      if (!ok) return
      const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 20000)
      if (!check("pids-limit.report-received", admitted, `frames=${s.frameCount}`)) return
      const r = s.lastHostRequestPayload ?? {}
      scenarioReports["pids-limit"] = r
      const created = typeof r.created === "number" ? r.created : 0
      const failure = recordOrEmpty(r.failure)
      check(
        "resource-pids.tasksmax-enforced",
        s.cgroupValues["pids.max"] === "64" && isPlainFrame(r.failure) && created >= 30 && created <= 63,
        `pids.max=${s.cgroupValues["pids.max"]} workersCreated=${created} failure=${JSON.stringify(r.failure)}`,
      )
      check(
        "resource-pids.process-survives",
        admitted,
        `child still reported after Worker spawn failure: ${JSON.stringify(failure)}`,
      )
      await s.teardown("pids-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
      check("pids-limit.teardown-clean", s.exited, `exited=${s.exited} signal=${s.exitSignal}`)
    },
  )
}

async function scenarioMemory(): Promise<void> {
  await runScenario("mem-limit", { childScenario: "mem-limit", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("mem-limit.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const before = await waitFor(() => s.lastHostRequestPayload !== null, 10000)
    check(
      "resource-memory.before-alloc",
      before,
      `memory.max=${s.cgroupValues["memory.max"]} memory.current=${s.cgroupValues["memory.current"]}`,
    )
    let peak = 0
    let lastEvents = ""
    const poll = setInterval(() => {
      try {
        if (!s.cgroupPath) return
        const cur = Number(readFileSync(`/sys/fs/cgroup${s.cgroupPath}/memory.current`, "utf8").trim())
        if (cur > peak) peak = cur
        lastEvents = readFileSync(`/sys/fs/cgroup${s.cgroupPath}/memory.events`, "utf8").replace(/\n/g, " ").trim()
      } catch {
        // scope removed after kill
      }
    }, 25)
    const died = await waitFor(() => s.exited, 20000)
    clearInterval(poll)
    const survived = s.lastHostRequestPayload?.phase === "survived-700MiB"
    check(
      "resource-memory.oom-killed",
      died && !survived && s.cgroupValues["memory.max"] === "536870912",
      `memory.max=${s.cgroupValues["memory.max"]} exitCode=${s.exitCode} exitSignal=${s.exitSignal} peakObservedBytes=${peak} lastMemoryEvents=${lastEvents || "n/a"} survived700MiB=${survived}`,
    )
    if (!died) await s.teardown("mem-timeout", { sendDispose: false, waitMs: 200 })
  })
}

async function scenarioCpu(): Promise<void> {
  await runScenario(
    "cpu-limit",
    { childScenario: "cpu-limit", childArg: "1500", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("cpu-limit.handshake", ok, `hello.ack matched`)
      if (!ok) return
      const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 25000)
      if (!check("cpu-limit.report-received", admitted, `frames=${s.frameCount}`)) return
      const r = s.lastHostRequestPayload ?? {}
      scenarioReports["cpu-limit"] = r
      const wallMs = Number(r.wallMs ?? 0)
      let cgroupStat = ""
      try {
        cgroupStat = readFileSync(`/sys/fs/cgroup${s.cgroupPath}/cpu.stat`, "utf8").trim()
      } catch {
        cgroupStat = s.cgroupValues["cpu.stat"] ?? ""
      }
      const usageUsec = Number(/usage_usec (\d+)/.exec(cgroupStat)?.[1] ?? 0)
      const effectiveCores = wallMs > 0 ? usageUsec / 1000 / wallMs : 0
      check(
        "resource-cpu.quota-enforced",
        s.cgroupValues["cpu.max"] === "100000 100000" &&
          wallMs >= 1300 &&
          wallMs <= 2800 &&
          usageUsec >= 700000 &&
          usageUsec <= 2600000,
        `cpu.max=${s.cgroupValues["cpu.max"]} cgroup cpu.stat=${cgroupStat.replace(/\n/g, " ")} 4 workers x 1500ms wall-clock -> wallMs=${wallMs} cgroupUsageUsec=${usageUsec} effectiveCores=${effectiveCores.toFixed(2)} childMainThreadCpuUs=${String(r.cpuTotalUs)} (process.cpuUsage excludes worker threads)`,
      )
      await s.teardown("cpu-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
      check("cpu-limit.teardown-clean", s.exited, `exited=${s.exited} signal=${s.exitSignal}`)
    },
  )
}

// --- environment canary control ---------------------------------------------

async function scenarioEnvSanitized(): Promise<void> {
  await runScenario("env-sanitized", { childScenario: "env-only", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("env-sanitized.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 10000)
    if (!check("env-sanitized.report-received", admitted, `frames=${s.frameCount}`)) return
    const r = s.lastHostRequestPayload ?? {}
    const proc1 = stringArrayOrNull(r.proc1Env)
    const self = stringArrayOrNull(r.selfEnv)
    const proc1Clean = proc1 !== null && proc1.every((e) => !e.includes(CANARY))
    const selfClean = self !== null && self.every((e) => !e.includes(CANARY) && !e.includes(HOST_SECRET))
    check(
      "env-credentials.canary-not-in-proc1",
      proc1Clean,
      `proc1 keys=${proc1?.map((e) => e.split("=")[0]).join(",") ?? "invalid"} containsCanary=${!proc1Clean} (host env carried OMNIXA_S01A_CANARY)`,
    )
    check(
      "env-credentials.canary-not-in-self",
      selfClean,
      `self keys=${self?.map((e) => e.split("=")[0]).join(",") ?? "invalid"} containsCanary=${!selfClean}`,
    )
    await s.teardown("env-sanitized-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
  })
}

async function scenarioEnvControlLeak(): Promise<void> {
  await runScenario(
    "env-leak-control",
    { childScenario: "env-only", tmpfsBytes: DESIGN.tmpfsBytes, cgroup: false, unsanitizedEnv: true },
    async (s) => {
      const ok = await s.start()
      check("env-leak-control.handshake", ok, `hello.ack matched`)
      if (!ok) return
      const admitted = await waitFor(() => s.lastHostRequestPayload !== null, 10000)
      if (!check("env-leak-control.report-received", admitted, `frames=${s.frameCount}`)) return
      const r = s.lastHostRequestPayload ?? {}
      const proc1 = stringArrayOrNull(r.proc1Env)
      const self = stringArrayOrNull(r.selfEnv)
      const leaked = proc1?.some((e) => e.includes(CANARY)) === true
      const selfClean = self !== null && self.every((e) => !e.includes(CANARY))
      check(
        "env-leak-control.detector-sensitive",
        leaked && selfClean,
        `control run without env -i: /proc/1/environ contains canary=${leaked} (keys=${proc1?.map((e) => e.split("=")[0]).join(",") ?? "invalid"}), child env clean=${selfClean} -> detector is sensitive to the leak`,
      )
      await s.teardown("env-control-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    },
  )
}

// --- handshake scenarios -----------------------------------------------------

async function handshakeFailureScenario(id: string, childScenario: string, opts: SessionOptions = {}): Promise<void> {
  await runScenario(id, { childScenario, ...opts }, async (s) => {
    const start = Date.now()
    const ok = await s.start()
    const elapsed = Date.now() - start
    check(`${id}.terminated`, !ok, `start()=${ok} elapsed=${elapsed}ms events=${ev(s)}`)
    check(
      `${id}.zero-registration`,
      s.registrationCount === 0 && s.registrations.size === 0 && s.issued.length === 0,
      `registrations=${s.registrationCount} issuedInflight=${s.issued.length}`,
    )
    check(
      `${id}.process-group-killed`,
      s.exited && s.groupKillResult !== "",
      `exited=${s.exited} exitCode=${s.exitCode} exitSignal=${s.exitSignal} groupKill=${s.groupKillResult} events=${ev(s)}`,
    )
  })
}

// --- protocol scenarios ------------------------------------------------------

async function scenarioFirstRequest(): Promise<void> {
  await runScenario("first-request", { childScenario: "first-request", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("first-request.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const done = await waitFor(() => s.hostRequestsAdmitted >= 2, 10000)
    const reportPresent = s.lastHostRequestPayload !== null
    const report = recordOrEmpty(s.lastHostRequestPayload)
    const registration = recordOrEmpty(report.registration)
    const registrationPayload = recordOrEmpty(registration.payload)
    check(
      "first-request.admitted-twice",
      done && reportPresent,
      `admitted=${s.hostRequestsAdmitted} issued=${s.issued.length} report=${JSON.stringify(s.lastHostRequestPayload)}`,
    )
    check(
      "first-request.registration-before-request",
      s.registrations.size === 1 &&
        s.registrationCount === 1 &&
        registration.type === "result" &&
        typeof registrationPayload.registrationID === "string" &&
        registration.hasInflight === false,
      `registration=${JSON.stringify(report.registration)}`,
    )
    check(
      "first-request.inflight-issued",
      report.responseType === "result" &&
        report.hasInflight === true &&
        typeof report.issuedInflight === "string" &&
        report.issuedInflight === s.issued[0] &&
        s.issued.length === 2,
      `issuedInflight=${displayValue(report.issuedInflight)} issued=${JSON.stringify(s.issued)}`,
    )
    check(
      "first-request.inflight-shape",
      s.issued.every((x) => x.startsWith("inf-") && x.length <= 128) && new Set(s.issued).size === s.issued.length,
      `ids=${JSON.stringify(s.issued)}`,
    )
    await s.teardown("first-request-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check(
      "first-request.teardown-clean",
      s.exited && s.inflight.size === 0,
      `exited=${s.exited} openInflight=${s.inflight.size}`,
    )
  })
}

async function scenarioFenceFirstRequest(): Promise<void> {
  await runScenario(
    "fence-first-request",
    { childScenario: "fence-first-request", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("fence-first-request.handshake", ok, `hello.ack matched`)
      if (!ok) return
      const first = await waitFor(() => s.hostRequestsAdmitted >= 1, 10000)
      check(
        "fence-first-request.first-admitted",
        first && s.issued.length === 1,
        `admitted=${s.hostRequestsAdmitted} issued=${JSON.stringify(s.issued)}`,
      )
      s.fence("fence-first-request")
      const refused = await waitFor(() => s.blockedAfterFence >= 1, 5000)
      await sleep(200)
      const childEvents = s.childEvents()
      const firstEv = childEvents.find((e) => e.event === "first-independent-response")
      const fencedEv = childEvents.find((e) => e.event === "fenced-independent-response")
      check(
        "fence-first-request.post-fence-refused",
        refused && s.blockedAfterFence === 1 && s.hostRequestsRefused === 1,
        `blockedAfterFence=${s.blockedAfterFence} refusals=${JSON.stringify(s.refusals)}`,
      )
      check(
        "fence-first-request.zero-issuance-after-fence",
        s.issued.length === 1,
        `issued=${JSON.stringify(s.issued)} (no new inflight after fence)`,
      )
      check(
        "fence-first-request.child-observed",
        firstEv?.hasInflight === true && fencedEv?.type === "error" && fencedEv?.hasInflight === false,
        `child events=${JSON.stringify(childEvents)}`,
      )
      await s.teardown("fence-first-request-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
      check("fence-first-request.teardown-clean", s.exited, `exited=${s.exited}`)
    },
  )
}

async function scenarioBackpressure(): Promise<void> {
  await runScenario("backpressure", { childScenario: "backpressure", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("backpressure.handshake", ok, `hello.ack matched`)
    if (!ok) return
    // Fill all 8 inflight slots with slow callbacks.
    const callbacks: Promise<Record<string, unknown>>[] = []
    for (let i = 0; i < MAX_INFLIGHT; i++) {
      callbacks.push(
        s
          .sendHostRequest("callback.request", { op: "sleep", args: { ms: 1000 } }, 5000)
          .catch((e) => ({ type: "error", payload: e })),
      )
    }
    await sleep(40)
    check(
      "backpressure.table-full",
      s.inflight.size === MAX_INFLIGHT,
      `open=${s.inflight.size}/${MAX_INFLIGHT} issued=${s.issued.length}`,
    )
    const refused = await waitFor(() => s.refusals.some((r) => r.code === "backpressure"), 3000)
    check(
      "backpressure.9th-rejected-not-queued",
      refused &&
        s.lastHostRequestRefusal?.code === "backpressure" &&
        s.issued.length === MAX_INFLIGHT &&
        s.hostRequestsAdmitted === 0,
      `refusals=${JSON.stringify(s.refusals)} issued=${s.issued.length} admittedIndependent=${s.hostRequestsAdmitted} queue=0`,
    )
    const results = await Promise.all(callbacks)
    await sleep(50)
    check(
      "backpressure.callbacks-completed",
      results.every((r) => r.type === "callback.result") && s.inflight.size === 0,
      `results=${results.map((r) => r.type).join(",")} open=${s.inflight.size}`,
    )
    const admitted = await waitFor(() => s.hostRequestsAdmitted >= 1, 4000)
    check(
      "backpressure.report-after-drain",
      admitted && s.issued.length === MAX_INFLIGHT + 1,
      `admittedIndependent=${s.hostRequestsAdmitted} issued=${s.issued.length}`,
    )
    check(
      "backpressure.no-revoke",
      !s.revoked && s.violations.length === 0,
      `revoked=${s.revoked} violations=${JSON.stringify(s.violations)}`,
    )
    await s.teardown("backpressure-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
  })
}

async function scenarioDrain(): Promise<void> {
  await runScenario("drain", { childScenario: "drain", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("drain.handshake", ok, `hello.ack matched`)
    if (!ok) return
    // One pre-fence callback whose inflight carries the drain work.
    const cbPromise = s.sendHostRequest("callback.request", { op: "drain-script", args: {} }, 8000)
    const issuedBeforeFence = s.issued.length
    const inflightId = s.issued[0]
    await sleep(30)
    s.fence("drain-scenario")
    const drainPromise = s.drain(3000)
    let cbResult: Record<string, unknown> | null = null
    let cbError: unknown = null
    try {
      cbResult = await cbPromise
    } catch (e) {
      cbError = e
    }
    await drainPromise
    check(
      "drain.callback-completed-in-drain",
      cbResult !== null && cbResult.type === "callback.result",
      `result=${JSON.stringify(cbResult)} error=${JSON.stringify(cbError)}`,
    )
    const payload = recordOrEmpty(cbResult?.payload)
    const during = recordOrEmpty(payload.during)
    const duringPayload = recordOrEmpty(during.payload)
    const independent = recordOrEmpty(payload.independent)
    const independentPayload = recordOrEmpty(independent.payload)
    const register = recordOrEmpty(payload.registerDuringDrain)
    const registerPayload = recordOrEmpty(register.payload)
    check(
      "drain.scoped-host-request-allowed",
      during.type === "result" &&
        during.inflight === inflightId &&
        duringPayload.ok === true &&
        s.scopedHostRequestsAdmitted === 1,
      `during=${JSON.stringify(during)} issued=${JSON.stringify(s.issued)}`,
    )
    check(
      "drain.independent-host-request-refused",
      independent.type === "error" && independent.hasInflight === false && independentPayload.code === "fenced",
      `independent=${JSON.stringify(independent)}`,
    )
    check(
      "drain.register-refused",
      register.type === "error" &&
        register.hasInflight === false &&
        registerPayload.code === "fenced" &&
        s.registrationCount === 0,
      `register=${JSON.stringify(register)}`,
    )
    check(
      "drain.zero-new-inflight",
      s.issued.length === issuedBeforeFence,
      `issuedBeforeFence=${issuedBeforeFence} issuedAfter=${s.issued.length}`,
    )
    const receivedRequestIds = stringArrayOrNull(payload.receivedRequestIds)
    check(
      "drain.zero-post-fence-dispatch",
      s.postFenceDispatch === 0 && s.callbacksSent === 1 && s.invokesSent === 0 && receivedRequestIds?.length === 1,
      `postFenceDispatch=${s.postFenceDispatch} callbacksSent=${s.callbacksSent} invokesSent=${s.invokesSent} childReceived=${JSON.stringify(payload.receivedRequestIds)}`,
    )
    check(
      "drain.no-revoke",
      !s.revoked && s.violations.length === 0 && s.refusals.length === 2,
      `revoked=${s.revoked} violations=${JSON.stringify(s.violations)} refusals=${JSON.stringify(s.refusals)}`,
    )
    check(
      "drain.events-order",
      s.fenceTime > 0 && s.drainStart >= s.fenceTime && s.drainEnd >= s.drainStart,
      `events=${ev(s)}`,
    )
    await s.teardown("drain-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check("drain.teardown-clean", s.exited && s.inflight.size === 0, `exited=${s.exited} open=${s.inflight.size}`)
  })
}

async function scenarioTimeoutCancel(): Promise<void> {
  await runScenario("timeout-cancel", { childScenario: "timeout-cancel", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("timeout-cancel.handshake", ok, `hello.ack matched`)
    if (!ok) return
    // 1. Child honours cancel: no late result after timeout+cancel.
    let err1: unknown = null
    try {
      await s.sendHostRequest("callback.request", { op: "sleep", args: { ms: 600 } }, 300)
    } catch (e) {
      err1 = e
    }
    await sleep(500)
    check(
      "timeout-cancel.timeout-and-cancel",
      errorCode(err1) === "timeout" && s.timeouts === 1 && s.droppedLate === 0,
      `err=${JSON.stringify(err1)} timeouts=${s.timeouts} droppedLate=${s.droppedLate} events=${ev(s)}`,
    )
    // 2. Child ignores cancel: late result must be dropped, not accepted.
    let err2: unknown = null
    try {
      await s.sendHostRequest("callback.request", { op: "late", args: { ms: 200 } }, 100)
    } catch (e) {
      err2 = e
    }
    await sleep(350)
    check(
      "timeout-cancel.late-result-dropped",
      errorCode(err2) === "timeout" && s.droppedLate === 1 && s.acceptedResponses === 0,
      `err=${JSON.stringify(err2)} droppedLate=${s.droppedLate} accepted=${s.acceptedResponses}`,
    )
    // 3. Normal request still works afterwards; no leak.
    const okRes = await s.sendHostRequest("callback.request", { op: "echo", args: { after: true } }, 2000)
    check(
      "timeout-cancel.no-leak-after-cancel",
      okRes.type === "callback.result" && s.inflight.size === 0 && s.issued.length === 3 && !s.revoked,
      `result=${displayValue(okRes.type)} open=${s.inflight.size} issued=${s.issued.length} revoked=${s.revoked}`,
    )
    await s.teardown("timeout-cancel-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check(
      "timeout-cancel.teardown-clean",
      s.exited && s.inflight.size === 0,
      `exited=${s.exited} open=${s.inflight.size}`,
    )
  })
}

async function scenarioDuplicate(): Promise<void> {
  await runScenario("duplicate", { childScenario: "duplicate", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("duplicate.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const first = await s.sendHostRequest("callback.request", { op: "duplicate", args: {} }, 3000)
    await sleep(150)
    const second = await s.sendHostRequest("callback.request", { op: "echo", args: { afterDuplicate: true } }, 2000)
    const firstPayload = recordOrEmpty(first.payload)
    check(
      "duplicate.first-accepted-second-dropped",
      first.type === "callback.result" &&
        firstPayload.first === true &&
        s.droppedDuplicate === 1 &&
        s.acceptedResponses === 2 &&
        s.droppedLate === 0,
      `first=${JSON.stringify(first.payload)} droppedDuplicate=${s.droppedDuplicate} accepted=${s.acceptedResponses} droppedLate=${s.droppedLate}`,
    )
    check(
      "duplicate.second-request-ok",
      second.type === "callback.result" && !s.revoked && s.violations.length === 0 && s.inflight.size === 0,
      `second=${displayValue(second.type)} revoked=${s.revoked} violations=${JSON.stringify(s.violations)} open=${s.inflight.size}`,
    )
    await s.teardown("duplicate-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
  })
}

async function scenarioTeardownLate(): Promise<void> {
  await runScenario("teardown-late", { childScenario: "teardown-late", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("teardown-late.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const pending = s
      .sendHostRequest("callback.request", { op: "late", args: { ms: 500 } }, 5000)
      .catch((e) => ({ type: "error", payload: e }))
    await sleep(60)
    s.fence("teardown-late")
    await s.drain(100)
    const openAtTeardownStart = s.inflight.size
    await s.teardown("teardown-late-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    await pending
    await sleep(150)
    check(
      "teardown-late.table-cleared-at-teardown",
      openAtTeardownStart === 1 && s.inflight.size === 0,
      `openAtTeardownStart=${openAtTeardownStart} openAfter=${s.inflight.size} closedOutcome=${JSON.stringify(Object.fromEntries(s.closedOutcome))}`,
    )
    check(
      "teardown-late.late-frame-dropped",
      s.droppedLate >= 1 && s.acceptedResponses === 0,
      `droppedLate=${s.droppedLate} accepted=${s.acceptedResponses}`,
    )
    check(
      "teardown-late.group-killed",
      s.exited && s.groupKillResult !== "",
      `exited=${s.exited} exitCode=${s.exitCode} exitSignal=${s.exitSignal} groupKill=${s.groupKillResult} events=${ev(s)}`,
    )
    check(
      "teardown-late.event-order",
      s.fenceTime > 0 && s.drainStart >= s.fenceTime && s.drainEnd >= s.drainStart && s.teardownTime >= s.drainEnd,
      `events=${ev(s)}`,
    )
  })
}

async function scenarioReuse(): Promise<void> {
  await runScenario("reuse-inflight", { childScenario: "reuse-inflight", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("reuse-inflight.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const revoked = await waitFor(() => s.revoked, 5000)
    await waitFor(() => s.exited, 3000)
    check(
      "reuse-inflight.violation",
      revoked && s.violations.some((v) => v.code === "reused_inflight"),
      `violations=${JSON.stringify(s.violations)} revoked=${s.revoked} reason=${s.revokeReason}`,
    )
    check(
      "reuse-inflight.hard-revoke-killed",
      s.exited &&
        s.events.some((e) => e.event === "fence") &&
        s.events.some((e) => e.event === "teardown") &&
        s.events.some((e) => e.event === "kill_group"),
      `events=${ev(s)} issued=${JSON.stringify(s.issued)}`,
    )
    check("reuse-inflight.zero-new-inflight", s.issued.length === 1, `issued=${JSON.stringify(s.issued)}`)
  })
}

async function scenarioCrossInstance(): Promise<void> {
  await runScenario("cross-instance", { childScenario: "cross-instance", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("cross-instance.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const revoked = await waitFor(() => s.revoked, 5000)
    await waitFor(() => s.exited, 3000)
    check(
      "cross-instance.violation",
      revoked && s.violations.some((v) => v.code === "cross_instance_inflight"),
      `violations=${JSON.stringify(s.violations)}`,
    )
    check(
      "cross-instance.hard-revoke-killed",
      s.exited && s.issued.length === 0,
      `exited=${s.exited} issued=${JSON.stringify(s.issued)} events=${ev(s)}`,
    )
  })
}

async function scenarioForged(): Promise<void> {
  await runScenario(
    "forged-inflight",
    { childScenario: "forged-inflight", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("forged-inflight.handshake", ok, `hello.ack matched`)
      if (!ok) return
      const revoked = await waitFor(() => s.revoked, 5000)
      await waitFor(() => s.exited, 3000)
      check(
        "forged-inflight.violation",
        revoked && s.violations.some((v) => v.code === "unknown_inflight"),
        `violations=${JSON.stringify(s.violations)}`,
      )
      check(
        "forged-inflight.hard-revoke-killed",
        s.exited && s.issued.length === 0,
        `exited=${s.exited} issued=${JSON.stringify(s.issued)}`,
      )
    },
  )
}

async function scenarioExpired(): Promise<void> {
  await runScenario(
    "expired-inflight",
    { childScenario: "expired-inflight", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("expired-inflight.handshake", ok, `hello.ack matched`)
      if (!ok) return
      let timeoutErr: unknown = null
      try {
        await s.sendHostRequest("callback.request", { op: "expire-test", args: {} }, 150)
      } catch (e) {
        timeoutErr = e
      }
      const refused = await waitFor(() => s.refusals.some((r) => r.code === "inflight_expired"), 4000)
      await sleep(100)
      check(
        "expired-inflight.expired-request-refused",
        errorCode(timeoutErr) === "timeout" && refused && s.scopedHostRequestsRefused === 1,
        `timeout=${JSON.stringify(timeoutErr)} refusals=${JSON.stringify(s.refusals)}`,
      )
      check(
        "expired-inflight.no-new-inflight",
        s.issued.length === 1 && !s.revoked,
        `issued=${JSON.stringify(s.issued)} revoked=${s.revoked} violations=${JSON.stringify(s.violations)}`,
      )
      await s.teardown("expired-inflight-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
      check("expired-inflight.teardown-clean", s.exited, `exited=${s.exited}`)
    },
  )
}

async function scenarioOutOfScope(): Promise<void> {
  await runScenario("out-of-scope", { childScenario: "main", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("out-of-scope.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const mainAdmitted = await waitFor(() => s.hostRequestsAdmitted >= 1, 5000)
    check(
      "out-of-scope.main-request-admitted",
      mainAdmitted,
      `admitted=${s.hostRequestsAdmitted} issued=${JSON.stringify(s.issued)}`,
    )
    let err: unknown = null
    try {
      await s.sendHostRequest("callback.request", { op: "scope-test", args: {} }, 1000)
    } catch (e) {
      err = e
    }
    const refused = await waitFor(() => s.refusals.some((r) => r.code === "out_of_scope"), 2000)
    await sleep(100)
    check(
      "out-of-scope.refused-not-executed",
      errorCode(err) === "timeout" &&
        refused &&
        s.scopedHostRequestsRefused === 1 &&
        s.scopedHostRequestsAdmitted === 0,
      `err=${JSON.stringify(err)} refusals=${JSON.stringify(s.refusals)}`,
    )
    check(
      "out-of-scope.no-new-inflight",
      s.issued.length === 2 && !s.revoked,
      `issued=${JSON.stringify(s.issued)} revoked=${s.revoked} violations=${JSON.stringify(s.violations)}`,
    )
    await s.teardown("out-of-scope-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
  })
}

async function scenarioDeclaredErrors(): Promise<void> {
  await runScenario("declared-errors", { childScenario: "main", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("declared-errors.handshake", ok, `hello.ack matched`)
    if (!ok) return
    await waitFor(() => s.hostRequestsAdmitted >= 1, 5000)
    const invEcho = await s.sendHostRequest("contribution.invoke", { op: "echo", args: { n: 1 } }, 2000)
    const invError = await s.sendHostRequest("contribution.invoke", { op: "error", args: {} }, 2000)
    const cbEcho = await s.sendHostRequest("callback.request", { op: "echo", args: { n: 2 } }, 2000)
    const cbError = await s.sendHostRequest("callback.request", { op: "error", args: {} }, 2000)
    const invEchoPayload = recordOrEmpty(invEcho.payload)
    const invErrorPayload = recordOrEmpty(invError.payload)
    const cbErrorPayload = recordOrEmpty(cbError.payload)
    check(
      "declared-errors.invoke-results",
      invEcho.type === "result" &&
        invEchoPayload.op === "echo" &&
        invError.type === "error" &&
        invErrorPayload.code === "probe_declared_error",
      `invoke echo=${displayValue(invEcho.type)} error=${displayValue(invError.type)}/${displayValue(invErrorPayload.code)}`,
    )
    check(
      "declared-errors.callback-results",
      cbEcho.type === "callback.result" &&
        cbError.type === "callback.error" &&
        cbErrorPayload.code === "probe_declared_error",
      `callback echo=${displayValue(cbEcho.type)} error=${displayValue(cbErrorPayload.code)}`,
    )
    check(
      "declared-errors.no-revoke-no-leak",
      !s.revoked &&
        s.violations.length === 0 &&
        s.acceptedErrors === 2 &&
        s.inflight.size === 0 &&
        s.issued.length === 5,
      `revoked=${s.revoked} violations=${JSON.stringify(s.violations)} acceptedErrors=${s.acceptedErrors} open=${s.inflight.size} issued=${s.issued.length}`,
    )
    await s.teardown("declared-errors-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
    check("declared-errors.teardown-clean", s.exited, `exited=${s.exited}`)
  })
}

const VIOLATION_SCENARIOS: { kind: string; expect: string }[] = [
  { kind: "malformed-json", expect: "malformed_json" },
  { kind: "non-finite-nan", expect: "non_finite_number" },
  { kind: "non-finite-infinity", expect: "non_finite_number" },
  { kind: "duplicate-key", expect: "duplicate_key" },
  { kind: "proto-key", expect: "forbidden_key" },
  { kind: "constructor-key", expect: "forbidden_key" },
  { kind: "prototype-key", expect: "forbidden_key" },
  { kind: "oversize", expect: "frame_too_large" },
  { kind: "oversize-body", expect: "frame_too_large" },
  { kind: "unknown-type", expect: "unknown_type" },
  { kind: "wrong-instance", expect: "wrong_instance" },
  { kind: "wrong-generation", expect: "wrong_generation" },
  { kind: "missing-inflight", expect: "missing_inflight" },
  { kind: "unknown-inflight", expect: "unknown_inflight" },
  { kind: "invalid-utf8", expect: "invalid_utf8" },
]

async function scenarioViolation(kind: string, expect: string): Promise<void> {
  const id = `violation-${kind}`
  await runScenario(id, { childScenario: `violation-${kind}`, tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check(`${id}.handshake`, ok, `hello.ack matched`)
    if (!ok) return
    const revoked = await waitFor(() => s.revoked, 5000)
    await waitFor(() => s.exited, 3000)
    check(
      `${id}.violation-detected`,
      revoked && s.violations.some((v) => v.code === expect),
      `expected=${expect} violations=${JSON.stringify(s.violations)}`,
    )
    check(
      `${id}.hard-revoke-killed`,
      s.exited &&
        s.issued.length === 0 &&
        s.events.some((e) => e.event === "fence") &&
        s.events.some((e) => e.event === "teardown") &&
        s.events.some((e) => e.event === "kill_group"),
      `exited=${s.exited} exitSignal=${s.exitSignal} issued=${s.issued.length} events=${ev(s)}`,
    )
  })
}

async function scenarioNoHeartbeat(): Promise<void> {
  await runScenario("no-heartbeat", { childScenario: "no-heartbeat", tmpfsBytes: DESIGN.tmpfsBytes }, async (s) => {
    const ok = await s.start()
    check("no-heartbeat.handshake", ok, `hello.ack matched`)
    if (!ok) return
    const start = Date.now()
    const revoked = await waitFor(() => s.revoked, 18000, 100)
    await waitFor(() => s.exited, 3000)
    const elapsed = Date.now() - start
    check(
      "watchdog.heartbeat-timeout-hard-revoke",
      revoked && s.revokeReason === "heartbeat_timeout" && elapsed >= 14000 && elapsed <= 17500,
      `revoked=${revoked} reason=${s.revokeReason} elapsed=${elapsed}ms heartbeats=${s.heartbeats.length} events=${ev(s)}`,
    )
    check(
      "watchdog.hard-revoke-killed",
      s.exited && s.events.some((e) => e.event === "fence") && s.events.some((e) => e.event === "teardown"),
      `exited=${s.exited} events=${ev(s)}`,
    )
  })
}

async function scenarioHeartbeatKeepalive(): Promise<void> {
  await runScenario(
    "heartbeat-keepalive",
    { childScenario: "heartbeat-keepalive", tmpfsBytes: DESIGN.tmpfsBytes },
    async (s) => {
      const ok = await s.start()
      check("heartbeat-keepalive.handshake", ok, `hello.ack matched`)
      if (!ok) return
      await sleep(17000)
      check(
        "watchdog.keepalive-no-revoke",
        s.heartbeats.length >= 3 && !s.revoked && s.phase === "active",
        `heartbeats=${s.heartbeats.length} intervalsMs=${s.heartbeats.map((t, i) => (i === 0 ? t - s.events.find((e) => e.event === "handshake_ok")!.t : t - s.heartbeats[i - 1])).join(",")} revoked=${s.revoked}`,
      )
      await s.teardown("heartbeat-keepalive-complete", { sendDispose: true, waitMs: DESIGN.disposeGraceMs })
      check("heartbeat-keepalive.teardown-clean", s.exited, `exited=${s.exited}`)
    },
  )
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  log(`S01-a probe host starting`)
  log(`root=${ROOT} evidence=${EVIDENCE} tools=${TOOLS} bpf=${BPF_DIR}`)
  log(
    `platform=${hostname()} kernel=${readFileSync("/proc/sys/kernel/osrelease", "utf8").trim()} bun=${Bun.version} node=${process.version} uid=${process.getuid?.() ?? "n/a"}`,
  )
  log(`canaryInHostEnv=${process.env.OMNIXA_S01A_CANARY !== undefined} hostSecretLength=${HOST_SECRET.length}`)
  setupFixtures()
  await startProxyServer()
  await startTcpListeners()
  log(`listeners: proxy=${PROXY_SOCK} loopbackPort=${loopbackPort} eth0Port=${eth0Port}`)

  // OS / sandbox + network + seccomp + rlimit probes.
  await scenarioNsFs()
  await scenarioLimits()
  await scenarioPids()
  await scenarioMemory()
  await scenarioCpu()

  // Environment canary sanitization + leak-detector control.
  await scenarioEnvSanitized()
  await scenarioEnvControlLeak()

  // Handshake.
  await handshakeFailureScenario("hello-silent", "hello-silent", { handshakeTimeoutMs: DESIGN.handshakeTimeoutMs })
  await handshakeFailureScenario("hello-mismatch-version", "hello-mismatch-version")
  await handshakeFailureScenario("hello-mismatch-instance", "hello-mismatch-instance")
  await handshakeFailureScenario("hello-mismatch-generation", "hello-mismatch-generation")

  // Protocol basics.
  await scenarioFirstRequest()
  await scenarioFenceFirstRequest()
  await scenarioBackpressure()
  await scenarioDrain()
  await scenarioTimeoutCancel()
  await scenarioDuplicate()
  await scenarioTeardownLate()
  await scenarioDeclaredErrors()
  await scenarioOutOfScope()
  await scenarioExpired()
  await scenarioReuse()
  await scenarioCrossInstance()
  await scenarioForged()

  // Protocol violations -> hard revoke.
  for (const v of VIOLATION_SCENARIOS) await scenarioViolation(v.kind, v.expect)

  // Watchdog.
  await scenarioNoHeartbeat()
  await scenarioHeartbeatKeepalive()

  // ---- summary ----
  const pass = checks.filter((c) => c.status === "PASS").length
  const fail = checks.filter((c) => c.status === "FAIL").length
  const unv = checks.filter((c) => c.status === "UNVERIFIED").length
  log(`\n=== SUMMARY ===`)
  log(`pass=${pass} fail=${fail} unverified=${unv}`)
  for (const c of checks.filter((c) => c.status !== "PASS")) log(`  [${c.status}] ${c.id} - ${c.detail}`)

  // residual processes after all scenarios
  const residual = scanResidual()
  check(
    "teardown.no-residual-processes",
    residual.length === 0,
    residual.length === 0 ? "no /runtime/bun or bwrap --seccomp processes remain" : JSON.stringify(residual),
  )
  const finalPass = checks.filter((c) => c.status === "PASS").length
  const finalFail = checks.filter((c) => c.status === "FAIL").length
  const finalUnv = checks.filter((c) => c.status === "UNVERIFIED").length
  log(`final pass=${finalPass} fail=${finalFail} unverified=${finalUnv}`)

  // write evidence files
  const bwrapSections: string[] = []
  for (const [name, entry] of bwrapArgsByScenario) {
    bwrapSections.push(`# scenario=${name} tmpfs=${entry.tmpfsBytes}`)
    bwrapSections.push(entry.args.join("\n"))
    bwrapSections.push("")
  }
  writeFileSync(join(EVIDENCE, "bwrap-args.txt"), bwrapSections.join("\n"))
  writeFileSync(join(EVIDENCE, "proxy-protocol.log"), proxyLog.join("\n") + "\n")
  writeFileSync(
    join(EVIDENCE, "limits.json"),
    JSON.stringify(
      {
        design: DESIGN,
        observedCgroups: limitsObserved,
        residualSnapshots,
        scenarios: summaries,
        scenarioReports,
      },
      null,
      2,
    ),
  )
  writeFileSync(join(EVIDENCE, "probe.log"), logLines.join("\n") + "\n")
  writeFileSync(
    join(EVIDENCE, "checks.json"),
    JSON.stringify(
      { pass: finalPass, fail: finalFail, unverified: finalUnv, redactedCanaryMentions: canaryLeakAttempts, checks },
      null,
      2,
    ),
  )

  // canary scan over evidence (host secret and canary must never appear on disk)
  const evidenceFiles = readdirSync(EVIDENCE)
  const leakedFiles: string[] = []
  for (const f of evidenceFiles) {
    try {
      const text = readFileSync(join(EVIDENCE, f), "utf8")
      if (text.includes(CANARY) || text.includes(HOST_SECRET)) leakedFiles.push(f)
    } catch {
      // binary or unreadable
    }
  }
  const leakSafe = leakedFiles.length === 0
  log(
    `[${leakSafe ? "PASS" : "FAIL"}] env-credentials.no-canary-in-evidence - scanned ${evidenceFiles.length} evidence files; leakedFiles=${leakedFiles.join(",") || "none"}`,
  )
  if (!leakSafe) {
    // rewrite probe.log without canary (redact already applied, but re-scan)
    writeFileSync(join(EVIDENCE, "probe.log"), logLines.join("\n") + "\n")
  }

  // update checks.json with the canary check
  const checksFinal = [...checks]
  checksFinal.push({
    id: "env-credentials.no-canary-in-evidence",
    status: leakSafe ? "PASS" : "FAIL",
    detail: `leakedFiles=${leakedFiles.join(",") || "none"}`,
  })
  writeFileSync(
    join(EVIDENCE, "checks.json"),
    JSON.stringify(
      {
        pass: checksFinal.filter((c) => c.status === "PASS").length,
        fail: checksFinal.filter((c) => c.status === "FAIL").length,
        unverified: checksFinal.filter((c) => c.status === "UNVERIFIED").length,
        redactedCanaryMentions: canaryLeakAttempts,
        checks: checksFinal,
      },
      null,
      2,
    ),
  )
  writeFileSync(join(EVIDENCE, "probe.log"), logLines.join("\n") + "\n")

  await closeListeners()
  const exitFail = checksFinal.filter((c) => c.status === "FAIL").length
  process.exit(exitFail > 0 ? 1 : 0)
}

main().catch(async (e) => {
  log(`host fatal: ${errorCode(e)}`)
  try {
    writeFileSync(join(EVIDENCE, "probe.log"), logLines.join("\n") + `\nhost fatal: ${errorCode(e)}\n`)
  } catch {
    // ignore
  }
  await closeListeners().catch(() => {})
  process.exit(2)
})
