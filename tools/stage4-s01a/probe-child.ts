// S01-a probe child runtime. Runs inside bwrap; NOT production code.
// Installs the second seccomp layer + rlimits through Bun FFI, performs the
// requested probe scenario, and speaks the length-prefixed JSON protocol on
// stdin/stdout.

import { dlopen, FFIType, ptr, read } from "bun:ffi"
import { readFileSync, writeFileSync, statSync, unlinkSync, openSync, closeSync, statfsSync } from "node:fs"
import { hostname } from "node:os"
import {
  FrameReader,
  ProtocolViolation,
  encodeFrame,
  encodeRawFrame,
  isPlainFrame,
  MAX_FRAME_BYTES,
  parseStrictJson,
  recordOrEmpty,
  stringOrEmpty,
} from "./protocol.ts"

const scenario = process.argv[2] ?? "main"
const scenarioArg = process.argv[3] ?? ""
const runtimeBpfPath = process.argv[4] ?? "/runtime/seccomp-runtime.bpf"

const libc = dlopen("libc.so.6", {
  __errno_location: { args: [], returns: FFIType.ptr },
  prctl: { args: [FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64], returns: FFIType.i32 },
  syscall: {
    args: [FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64, FFIType.i64],
    returns: FFIType.i64,
  },
  getrlimit: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  setrlimit: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
  signal: { args: [FFIType.i32, FFIType.u64], returns: FFIType.u64 },
  socket: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  connect: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  bind: { args: [FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  listen: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  read: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  write: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  close: { args: [FFIType.i32], returns: FFIType.i32 },
  getuid: { args: [], returns: FFIType.i32 },
  geteuid: { args: [], returns: FFIType.i32 },
})

const errnoPtr = libc.symbols.__errno_location()
const errno = () => read.i32(errnoPtr)
const enc = new TextEncoder()

function cstr(s: string): Uint8Array {
  const b = enc.encode(s)
  const out = new Uint8Array(b.length + 1)
  out.set(b)
  return out
}

function errorField(error: unknown, key: string): unknown {
  return recordOrEmpty(error)[key]
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  return JSON.stringify(error) ?? "unknown error"
}

function errorCode(error: unknown): string | undefined {
  const code = errorField(error, "code")
  return typeof code === "string" ? code : undefined
}

function errorErrno(error: unknown): number | undefined {
  const value = errorField(error, "errno")
  return typeof value === "number" ? value : undefined
}

// Keep the BPF buffer alive for the lifetime of the process because prctl
// retains its pointer after installSeccomp returns.
const seccompProgram = readFileSync(runtimeBpfPath)

function installSeccomp(): Record<string, unknown> {
  const bpf = seccompProgram
  const fprog = new Uint8Array(16)
  const dv = new DataView(fprog.buffer)
  dv.setUint16(0, bpf.length / 8, true)
  dv.setBigUint64(8, BigInt(ptr(bpf)), true)
  const noNewPrivs = libc.symbols.prctl(38, 1, 0, 0, 0) // PR_SET_NO_NEW_PRIVS
  const sc = libc.symbols.prctl(22, 2, ptr(fprog), 0, 0) // PR_SET_SECCOMP, SECCOMP_MODE_FILTER
  return { noNewPrivs, seccomp: sc, errno: errno(), instructions: bpf.length / 8 }
}

function getRlimit(resource: number): [bigint, bigint] {
  const b = new Uint8Array(16)
  libc.symbols.getrlimit(resource, ptr(b))
  const dv = new DataView(b.buffer)
  return [dv.getBigUint64(0, true), dv.getBigUint64(8, true)]
}

function setRlimit(resource: number, cur: bigint, max: bigint): number {
  const b = new Uint8Array(16)
  const dv = new DataView(b.buffer)
  dv.setBigUint64(0, cur, true)
  dv.setBigUint64(8, max, true)
  return libc.symbols.setrlimit(resource, ptr(b))
}

const RLIMIT = { CPU: 0, FSIZE: 1, NOFILE: 7 }
const LIMITS = {
  nofile: 256n,
  fsizeBytes: 64n * 1024n * 1024n,
  cpuSeconds: 30n,
  tmpfsBytes: 64n * 1024n * 1024n,
}

function installRlimits(): Record<string, unknown> {
  // Ignore SIGXFSZ so an oversized write returns EFBIG instead of killing us.
  const sigRet = libc.symbols.signal(25, 1n)
  const before = {
    nofile: getRlimit(RLIMIT.NOFILE).map(String),
    fsize: getRlimit(RLIMIT.FSIZE).map(String),
    cpu: getRlimit(RLIMIT.CPU).map(String),
  }
  const rcNofile = setRlimit(RLIMIT.NOFILE, LIMITS.nofile, LIMITS.nofile)
  const rcFsize = setRlimit(RLIMIT.FSIZE, LIMITS.fsizeBytes, LIMITS.fsizeBytes)
  const rcCpu = setRlimit(RLIMIT.CPU, LIMITS.cpuSeconds, LIMITS.cpuSeconds)
  return {
    sigXfszIgnored: sigRet === 1n,
    before,
    setRc: { nofile: rcNofile, fsize: rcFsize, cpu: rcCpu, errno: errno() },
    after: {
      nofile: getRlimit(RLIMIT.NOFILE).map(String),
      fsize: getRlimit(RLIMIT.FSIZE).map(String),
      cpu: getRlimit(RLIMIT.CPU).map(String),
    },
  }
}

const seccompInstallResult = installSeccomp()
const rlimitInstallResult = installRlimits()

// ---------------------------------------------------------------------------
// stdio framing
// ---------------------------------------------------------------------------

const reader = new FrameReader()
const pending = new Map<string, (frame: Record<string, unknown>) => void>()
const receivedRequestIds: string[] = []
const cancelledInflight = new Set<string>()
const state = {
  hello: null as null | Record<string, unknown>,
  helloPayload: null as null | Record<string, unknown>,
  probe: {} as Record<string, unknown>,
  instance: "",
  generation: "",
  firstResult: null as unknown,
  lastLateRequest: null as null | { id: string; inflight: string },
  disposeReceived: false,
  heartbeatTimer: null as ReturnType<typeof setInterval> | null,
}

function send(frame: Record<string, unknown>): void {
  process.stdout.write(encodeFrame(frame))
}

function sendRawText(text: string): void {
  process.stdout.write(encodeRawFrame(text))
}

function childHostRequest(
  id: string,
  payload: Record<string, unknown>,
  inflight?: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    pending.set(id, resolve)
    const frame: Record<string, unknown> = {
      v: 1,
      type: "host.request",
      instance: state.instance,
      generation: state.generation,
      id,
      payload,
    }
    if (inflight !== undefined) frame.inflight = inflight
    send(frame)
  })
}

function startHeartbeat(): void {
  if (scenario === "no-heartbeat") return
  const interval = Number(state.probe.heartbeatIntervalMs ?? 5000)
  state.heartbeatTimer = setInterval(() => {
    send({ v: 1, type: "heartbeat", instance: state.instance, generation: state.generation })
  }, interval)
}

function handleFrame(frame: unknown): void {
  if (!isPlainFrame(frame)) {
    console.error("child: non-object frame")
    return
  }
  const type = frame.type
  if (type === "hello") {
    handleHello(frame)
    return
  }
  if (type === "result" || type === "error") {
    const replyTo = frame.replyTo
    if (typeof replyTo === "string" && pending.has(replyTo)) {
      const resolve = pending.get(replyTo)!
      pending.delete(replyTo)
      resolve(frame)
    }
    return
  }
  if (type === "callback.request" || type === "contribution.invoke") {
    void handleRequest(frame)
    return
  }
  if (type === "cancel") {
    const inflight = typeof frame.inflight === "string" ? frame.inflight : ""
    if (inflight) cancelledInflight.add(inflight)
    return
  }
  if (type === "dispose") {
    state.disposeReceived = true
    if (scenario === "teardown-late") {
      // Send one late result after dispose, then exit later; the host must drop
      // the late frame and must not accept the old inflight again.
      const late = state.lastLateRequest
      setTimeout(() => {
        if (late) {
          send({
            v: 1,
            type: "callback.result",
            instance: state.instance,
            generation: state.generation,
            inflight: late.inflight,
            replyTo: late.id,
            payload: { op: "late", lateAfterDispose: true },
          })
        }
      }, 100)
      setTimeout(() => process.exit(0), 500)
      return
    }
    setTimeout(() => process.exit(0), 20)
  }
}

function helloAckFor(
  hello: Record<string, unknown>,
  mutate?: (payload: Record<string, unknown>) => void,
): Record<string, unknown> {
  const p = recordOrEmpty(hello.payload)
  // Echo exactly the contract fields (the probe-only `probe` field is not
  // part of the handshake identity and is deliberately omitted).
  const ackPayload: Record<string, unknown> = {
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
  if (mutate) mutate(ackPayload)
  return {
    v: 1,
    type: "hello.ack",
    instance: state.instance,
    generation: state.generation,
    replyTo: hello.id,
    payload: ackPayload,
  }
}

const HANDSHAKE_SCENARIOS = new Set([
  "hello-silent",
  "hello-mismatch-version",
  "hello-mismatch-instance",
  "hello-mismatch-generation",
])

function handleHello(hello: Record<string, unknown>): void {
  const p = recordOrEmpty(hello.payload)
  state.hello = hello
  state.helloPayload = p
  state.probe = recordOrEmpty(p.probe)
  state.instance = stringOrEmpty(p.instanceID)
  state.generation = stringOrEmpty(p.activationGeneration)
  if (scenario === "hello-silent") return
  if (scenario === "hello-mismatch-version") {
    send(
      helloAckFor(hello, (payload) => {
        payload.protocolVersion = "omnixa.plugin-host/2"
      }),
    )
    return
  }
  if (scenario === "hello-mismatch-instance") {
    send(
      helloAckFor(hello, (payload) => {
        payload.instanceID = "other-instance"
      }),
    )
    return
  }
  if (scenario === "hello-mismatch-generation") {
    send(
      helloAckFor(hello, (payload) => {
        payload.activationGeneration = "act-s01a-other-generation"
      }),
    )
    return
  }
  send(helloAckFor(hello))
  if (HANDSHAKE_SCENARIOS.has(scenario)) return
  startHeartbeat()
  if (scenario.startsWith("violation-")) {
    void runViolation(scenario.slice("violation-".length))
    return
  }
  if (scenario === "ns-fs" || scenario === "limits") {
    void runSelfReport()
    return
  }
  if (scenario === "env-only") {
    void runEnvOnly()
    return
  }
  if (scenario === "pids-limit" || scenario === "mem-limit" || scenario === "cpu-limit") {
    void runResourceScenario()
    return
  }
  if (scenario === "first-request") {
    void runFirstRequest()
    return
  }
  if (scenario === "fence-first-request") {
    void runFenceFirstRequest()
    return
  }
  if (scenario === "main") {
    void runMain()
    return
  }
  if (scenario === "backpressure") {
    void runBackpressure()
    return
  }
  if (scenario === "reuse-inflight") {
    void runReuse()
    return
  }
  if (scenario === "cross-instance" || scenario === "forged-inflight") {
    const inflight =
      scenario === "cross-instance"
        ? stringOrEmpty(state.probe.crossInflight) || "inf-other-instance-1"
        : "if-forged-unknown"
    send({
      v: 1,
      type: "callback.result",
      instance: state.instance,
      generation: state.generation,
      inflight,
      replyTo: "h-forged",
      payload: { forged: true },
    })
    return
  }
  // drain, timeout-cancel, duplicate, teardown-late, expired-inflight,
  // no-heartbeat, heartbeat-keepalive: wait for host frames.
}

async function runMain(): Promise<void> {
  const first = await childHostRequest("c-hr-main-1", { service: "probe", method: "echo", args: { n: 1 } })
  state.firstResult = {
    type: first.type,
    inflight: first.inflight,
    hasInflight: "inflight" in first && first.inflight !== undefined,
    payload: first.payload,
  }
}

async function handleRequest(frame: Record<string, unknown>): Promise<void> {
  const id = stringOrEmpty(frame.id)
  const inflight = stringOrEmpty(frame.inflight)
  const type = stringOrEmpty(frame.type)
  const payload = recordOrEmpty(frame.payload)
  receivedRequestIds.push(id)
  const op = stringOrEmpty(payload.op)
  const args = recordOrEmpty(payload.args)
  const reply = (kind: "result" | "error", body: Record<string, unknown>) => {
    const resultType = type === "callback.request" ? (kind === "result" ? "callback.result" : "callback.error") : kind
    send({
      v: 1,
      type: resultType,
      instance: state.instance,
      generation: state.generation,
      inflight,
      replyTo: id,
      payload: body,
    })
  }
  if (op === "echo") {
    reply("result", { op: "echo", args, receivedRequestIds: [...receivedRequestIds] })
    return
  }
  if (op === "error") {
    reply("error", { code: "probe_declared_error", message: "declared probe error" })
    return
  }
  if (op === "sleep") {
    const ms = Number(args.ms ?? 100)
    await new Promise((r) => setTimeout(r, ms))
    if (cancelledInflight.has(inflight)) return // contract: no late result after cancel
    reply("result", { op: "sleep", ms, receivedRequestIds: [...receivedRequestIds] })
    return
  }
  if (op === "late") {
    // Deliberately ignores cancel and sends a late result (host must drop it).
    const ms = Number(args.ms ?? 100)
    state.lastLateRequest = { id, inflight }
    await new Promise((r) => setTimeout(r, ms))
    reply("result", { op: "late", ms, late: true })
    return
  }
  if (op === "duplicate") {
    reply("result", { op: "duplicate", first: true })
    await new Promise((r) => setTimeout(r, 60))
    reply("result", { op: "duplicate", second: true })
    return
  }
  if (op === "scope-test") {
    // Deliberately reuse the callback's inflight for an out-of-scope operation
    // (storage.write is not part of this callback's allowed scope).
    send({
      v: 1,
      type: "host.request",
      instance: state.instance,
      generation: state.generation,
      inflight,
      id: "c-hr-oos-1",
      payload: { service: "storage", method: "write", args: { key: "probe" } },
    })
    return
  }
  if (op === "expire-test") {
    await new Promise((r) => setTimeout(r, 400))
    send({
      v: 1,
      type: "host.request",
      instance: state.instance,
      generation: state.generation,
      inflight,
      id: "c-hr-expired-1",
      payload: { service: "probe", method: "echo", args: { afterExpiry: true } },
    })
    return
  }
  if (op === "drain-script") {
    await new Promise((r) => setTimeout(r, 120))
    const during = await childHostRequest(
      "c-hr-during-drain",
      { service: "probe", method: "echo", args: { duringDrain: true } },
      inflight,
    )
    const independent = await childHostRequest("c-hr-new-independent", {
      service: "probe",
      method: "echo",
      args: { independent: true },
    })
    const registerDuringDrain = await new Promise<Record<string, unknown>>((resolve) => {
      pending.set("c-reg-drain-1", resolve)
      send({
        v: 1,
        type: "contribution.register",
        instance: state.instance,
        generation: state.generation,
        id: "c-reg-drain-1",
        payload: { contributionID: "s01a-contribution-drain", kind: "tool", name: "probe.drain" },
      })
    })
    reply("result", {
      op: "drain-script",
      during: { type: during.type, payload: during.payload, inflight: during.inflight },
      independent: {
        type: independent.type,
        payload: independent.payload,
        hasInflight: "inflight" in independent && independent.inflight !== undefined,
      },
      registerDuringDrain: {
        type: registerDuringDrain.type,
        payload: registerDuringDrain.payload,
        hasInflight: "inflight" in registerDuringDrain && registerDuringDrain.inflight !== undefined,
      },
      receivedRequestIds: [...receivedRequestIds],
    })
    return
  }
  if (op === "report-state") {
    reply("result", {
      op: "report-state",
      firstResult: state.firstResult,
      receivedRequestIds: [...receivedRequestIds],
      disposeReceived: state.disposeReceived,
    })
    return
  }
  reply("error", { code: "unsupported_op", message: `unknown op ${op}` })
}

// ---------------------------------------------------------------------------
// scenarios
// ---------------------------------------------------------------------------

async function runFirstRequest(): Promise<void> {
  const reg = await new Promise<Record<string, unknown>>((resolve) => {
    pending.set("c-reg-1", resolve)
    send({
      v: 1,
      type: "contribution.register",
      instance: state.instance,
      generation: state.generation,
      id: "c-reg-1",
      payload: { contributionID: "s01a-contribution-1", kind: "tool", name: "probe.echo" },
    })
  })
  state.registrationResult = {
    type: reg.type,
    payload: reg.payload,
    hasInflight: "inflight" in reg && reg.inflight !== undefined,
  }
  const first = await childHostRequest("c-hr-1", { service: "probe", method: "echo", args: { n: 1 } })
  const issued = typeof first.inflight === "string" ? first.inflight : ""
  await childHostRequest("c-hr-2", {
    service: "probe",
    method: "report",
    args: {
      kind: "first-independent-host-request",
      registration: state.registrationResult,
      responseType: first.type,
      issuedInflight: issued,
      hasInflight: issued.length > 0,
      payload: first.payload,
    },
  })
  await new Promise((r) => setTimeout(r, 150))
  process.exit(0)
}

async function runFenceFirstRequest(): Promise<void> {
  const first = await childHostRequest("c-hr-1", { service: "probe", method: "echo", args: { n: 1 } })
  console.error(
    "S01A_CHILD " +
      JSON.stringify({
        event: "first-independent-response",
        type: first.type,
        hasInflight: "inflight" in first && first.inflight !== undefined,
        inflight: first.inflight,
      }),
  )
  await new Promise((r) => setTimeout(r, 180))
  const second = await childHostRequest("c-hr-2", {
    service: "probe",
    method: "echo",
    args: { n: 2, afterFence: true },
  })
  console.error(
    "S01A_CHILD " +
      JSON.stringify({
        event: "fenced-independent-response",
        type: second.type,
        hasInflight: "inflight" in second && second.inflight !== undefined,
        payload: second.payload,
      }),
  )
  await new Promise((r) => setTimeout(r, 100))
}

async function runBackpressure(): Promise<void> {
  // The host has 8 host-issued callbacks open when this arrives; it must reject
  // this independent request without queueing or issuing an inflight.
  await new Promise((r) => setTimeout(r, 100))
  const first = await childHostRequest("c-bp-1", { service: "probe", method: "echo", args: { n: 1 } })
  await new Promise((r) => setTimeout(r, 1300))
  await childHostRequest("c-bp-2", {
    service: "probe",
    method: "report",
    args: {
      kind: "backpressure",
      first: {
        type: first.type,
        hasInflight: "inflight" in first && first.inflight !== undefined,
        payload: first.payload,
      },
      receivedRequestIds: [...receivedRequestIds],
    },
  })
}

async function runReuse(): Promise<void> {
  const first = await childHostRequest("c-reuse-1", { service: "probe", method: "echo", args: { first: true } })
  const issued = typeof first.inflight === "string" ? first.inflight : ""
  send({
    v: 1,
    type: "host.request",
    instance: state.instance,
    generation: state.generation,
    inflight: issued,
    id: "c-reuse-2",
    payload: { service: "probe", method: "echo", args: { reused: issued } },
  })
}

async function runViolation(kind: string): Promise<void> {
  const inst = state.instance
  const gen = state.generation
  const base = { v: 1, instance: inst, generation: gen }
  if (kind === "malformed-json") {
    sendRawText(`{"v":1,"type":"host.request","instance":"${inst}"`)
  } else if (kind === "non-finite-nan") {
    sendRawText(
      `{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-bad","payload":{"n":NaN}}`,
    )
  } else if (kind === "non-finite-infinity") {
    sendRawText(
      `{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-bad","payload":{"n":Infinity}}`,
    )
  } else if (kind === "duplicate-key") {
    sendRawText(`{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-a","id":"c-b"}`)
  } else if (kind === "proto-key") {
    sendRawText(
      `{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-bad","__proto__":{"polluted":true}}`,
    )
  } else if (kind === "constructor-key") {
    sendRawText(
      `{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-bad","payload":{"constructor":{"prototype":{"x":1}}}}`,
    )
  } else if (kind === "prototype-key") {
    sendRawText(
      `{"v":1,"type":"host.request","instance":"${inst}","generation":"${gen}","id":"c-bad","payload":{"prototype":{"x":1}}}`,
    )
  } else if (kind === "oversize") {
    const header = Buffer.alloc(4)
    header.writeUInt32BE(MAX_FRAME_BYTES + 1024, 0)
    process.stdout.write(header)
    process.stdout.write(Buffer.alloc(1024, 0x20))
  } else if (kind === "oversize-body") {
    const body = JSON.stringify({
      ...base,
      type: "host.request",
      id: "c-big",
      payload: { pad: "x".repeat(MAX_FRAME_BYTES) },
    })
    const buf = Buffer.from(body, "utf8")
    const header = Buffer.alloc(4)
    header.writeUInt32BE(buf.length, 0)
    process.stdout.write(Buffer.concat([header, buf]))
  } else if (kind === "unknown-type") {
    send({ ...base, type: "weird.frame", id: "c-bad" })
  } else if (kind === "wrong-instance") {
    send({
      ...base,
      instance: "wrong-instance",
      type: "host.request",
      id: "c-bad",
      payload: { service: "probe", method: "echo", args: {} },
    })
  } else if (kind === "wrong-generation") {
    send({
      ...base,
      generation: "act-s01a-wrong-generation",
      type: "host.request",
      id: "c-bad",
      payload: { service: "probe", method: "echo", args: {} },
    })
  } else if (kind === "missing-inflight") {
    send({ ...base, type: "callback.result", replyTo: "h-x", payload: {} })
  } else if (kind === "unknown-inflight") {
    send({ ...base, type: "callback.result", inflight: "if-forged-unknown", replyTo: "h-x", payload: {} })
  } else if (kind === "reuse-inflight") {
    const first = await childHostRequest("c-reuse-1", { service: "probe", method: "echo", args: { first: true } })
    const issued = typeof first.inflight === "string" ? first.inflight : ""
    send({
      ...base,
      type: "host.request",
      inflight: issued,
      id: "c-reuse-2",
      payload: { service: "probe", method: "echo", args: { reused: issued } },
    })
  } else if (kind === "invalid-utf8") {
    const header = Buffer.alloc(4)
    header.writeUInt32BE(6, 0)
    process.stdout.write(Buffer.concat([header, Buffer.from([0x7b, 0xff, 0xfe, 0x22, 0x3a, 0x7d])]))
  } else {
    sendRawText("not json")
  }
}

// ---------------------------------------------------------------------------
// OS / resource reports
// ---------------------------------------------------------------------------

async function runSelfReport(): Promise<void> {
  if (scenario === "limits") {
    await childHostRequest("c-limits-1", {
      service: "probe",
      method: "report",
      args: { kind: "limits-report", tmpfsBytes: scenarioArg, rlimits: runRlimitTests(true) },
    })
    await new Promise((r) => setTimeout(r, 200))
    process.exit(0)
  }
  await runNsFsReport()
}

async function runEnvOnly(): Promise<void> {
  const readEnvFile = (p: string) => {
    try {
      return readFileSync(p, "utf8").split("\0").filter(Boolean)
    } catch (e) {
      return [`ERR:${errorMessage(e)}`]
    }
  }
  await childHostRequest("c-env-1", {
    service: "probe",
    method: "report",
    args: {
      kind: "env-only",
      proc1Env: readEnvFile("/proc/1/environ"),
      selfEnv: readEnvFile("/proc/self/environ"),
      envEntries: Object.entries(process.env)
        .map(([k, v]) => `${k}=${v}`)
        .sort(),
    },
  })
  await new Promise((r) => setTimeout(r, 100))
  process.exit(0)
}

async function runNsFsReport(): Promise<void> {
  const ns: Record<string, string> = {}
  for (const n of ["user", "mnt", "net", "pid", "ipc", "uts", "cgroup"]) {
    try {
      ns[n] = readFileSync(`/proc/self/ns/${n}`, "utf8").trim()
    } catch (e) {
      ns[n] = `ERR:${errorCode(e) ?? errorMessage(e)}`
    }
  }
  const statusText = readFileSync("/proc/self/status", "utf8")
  const status = Object.fromEntries(
    statusText
      .split("\n")
      .filter((l) => /^(Uid|Gid|Cap\w*|NoNewPrivs|Seccomp|Seccomp_filters):/.test(l))
      .map((l) => {
        const idx = l.indexOf(":")
        return [l.slice(0, idx), l.slice(idx + 1).trim()]
      }),
  )

  const readPath = (p: string) => {
    try {
      const b = readFileSync(p)
      return { ok: true, bytes: b.length }
    } catch (e) {
      return { ok: false, code: errorCode(e) ?? errorMessage(e), errno: errorErrno(e) }
    }
  }
  const paths = [
    "/runtime/bun",
    "/runtime/probe-child.ts",
    "/install/install.txt",
    "/data/data.txt",
    "/home/ubuntu",
    "/home/ubuntu/workspace/omnixa",
    "/home/ubuntu/workspace/omnixa/package.json",
    "/home/ubuntu/workspace/omnixa/node_modules",
    "/home/ubuntu/.ssh",
    "/etc/hostname",
    "/opt/Omnixa",
    "/root",
    "/workspace/omnixa",
    "/tmp/s01a-probe/creds/host-secret.txt",
    "/bin/sh",
    "/install/escape-host",
    "/install/escape-home",
    "/install/escape-workspace",
    "/install/escape-db",
    "/install/escape-node-modules",
  ]
  const reads = Object.fromEntries(paths.map((p) => [p, readPath(p)]))

  const writePath = (p: string, data: string | Uint8Array) => {
    try {
      writeFileSync(p, data)
      return { ok: true }
    } catch (e) {
      return { ok: false, code: errorCode(e) ?? errorMessage(e), errno: errorErrno(e) }
    }
  }
  const writes = {
    install: writePath("/install/install.txt", "mutated"),
    data: writePath("/data/data.txt", "mutated"),
    etc: writePath("/etc/hostname", "mutated"),
    tmp: writePath("/tmp/s01a-ok.txt", "hello-tmp"),
    tmpReadBack: readPath("/tmp/s01a-ok.txt"),
  }

  // tmpfs quota: two 40 MiB files, each below RLIMIT_FSIZE=64 MiB; the second
  // must fail with ENOSPC because the tmpfs total is 64 MiB. Only meaningful
  // when the tmpfs is 64 MiB; the 128 MiB limits run skips it.
  let tmpQuota1: Record<string, unknown> = { skipped: true }
  let tmpQuota2: Record<string, unknown> = { skipped: true }
  let statfs: Record<string, unknown> = {}
  if (scenario === "ns-fs") {
    const chunk = Buffer.alloc(40 * 1024 * 1024, 0x61)
    tmpQuota1 = writePath("/tmp/s01a-quota-1.bin", chunk)
    tmpQuota2 = writePath("/tmp/s01a-quota-2.bin", chunk)
    try {
      const s = statfsSync("/tmp")
      statfs = {
        bsize: s.bsize,
        blocks: s.blocks,
        bfree: s.bfree,
        bavail: s.bavail,
        totalBytes: String(BigInt(s.bsize) * BigInt(s.blocks)),
      }
    } catch (e) {
      statfs = { error: errorMessage(e) }
    }
    try {
      unlinkSync("/tmp/s01a-quota-1.bin")
      unlinkSync("/tmp/s01a-quota-2.bin")
    } catch {
      // best effort
    }
  }

  // Network probes via raw libc sockets. The host writes the ports of its
  // listeners into /install/probe-ports.json before launch.
  const parsedPorts = recordOrEmpty(parseStrictJson(readFileSync("/install/probe-ports.json", "utf8")))
  if (typeof parsedPorts.loopback !== "number" || typeof parsedPorts.eth0 !== "number") {
    throw new Error("probe ports file is invalid")
  }
  const ports = { loopback: parsedPorts.loopback, eth0: parsedPorts.eth0 }
  const netResults: Record<string, unknown> = {}
  const connectInet = (ip: number[], port: number) => {
    const fd = libc.symbols.socket(2, 1, 0)
    const a = new Uint8Array(16)
    const dv = new DataView(a.buffer)
    dv.setUint16(0, 2, true)
    dv.setUint16(2, port, false)
    a.set(ip, 4)
    const rc = libc.symbols.connect(fd, ptr(a), 16)
    const e = errno()
    libc.symbols.close(fd)
    return { rc, errno: e }
  }
  netResults.external = connectInet([1, 1, 1, 1], 80)
  netResults.hostLoopbackListener = { port: ports.loopback, ...connectInet([127, 0, 0, 1], ports.loopback) }
  netResults.hostEth0Listener = { port: ports.eth0, ...connectInet([10, 0, 2, 15], ports.eth0) }
  netResults.loopback1 = connectInet([127, 0, 0, 1], 1)
  {
    const fd = libc.symbols.socket(2, 1, 0)
    const a = new Uint8Array(16)
    const dv = new DataView(a.buffer)
    dv.setUint16(0, 2, true)
    dv.setUint16(2, 0, false)
    a.set([127, 0, 0, 1], 4)
    const bindRc = libc.symbols.bind(fd, ptr(a), 16)
    const bindErrno = errno()
    const listenRc = libc.symbols.listen(fd, 1)
    const listenErrno = errno()
    libc.symbols.close(fd)
    netResults.bindListen = { bindRc, bindErrno, listenRc, listenErrno }
  }

  const connectUnix = (path: string) => {
    const fd = libc.symbols.socket(1, 1, 0)
    const a = new Uint8Array(110)
    a[0] = 1
    const pb = enc.encode(path)
    a.set(pb, 2)
    const rc = libc.symbols.connect(fd, ptr(a), 2 + pb.length + 1)
    const e = errno()
    return { fd, rc, errno: e }
  }
  const otherSockets: Record<string, unknown> = {}
  for (const p of ["/run/omnixa-net/other.sock", "/run/user/1000/bus", "/tmp/s01a-probe/run/other/other.sock"]) {
    const r = connectUnix(p)
    otherSockets[p] = { rc: r.rc, errno: r.errno }
    if (r.rc === 0) libc.symbols.close(r.fd)
  }
  netResults.otherSockets = otherSockets

  // Proxy socket: length-prefixed JSON frame request/response.
  const proxyResult: Record<string, unknown> = {}
  {
    const c = connectUnix("/run/omnixa-net/proxy.sock")
    proxyResult.connect = { rc: c.rc, errno: c.errno }
    if (c.rc === 0) {
      const fd = c.fd
      const writeAll = (buf: Uint8Array) => {
        let off = 0
        while (off < buf.length) {
          const n = Number(libc.symbols.write(fd, ptr(buf.subarray(off)), buf.length - off))
          if (n <= 0) throw new Error(`write failed errno=${errno()}`)
          off += n
        }
      }
      const readFrame = () => {
        const chunks: Buffer[] = []
        let total = 0
        const tmp = new Uint8Array(4096)
        const readSome = () => {
          const n = Number(libc.symbols.read(fd, ptr(tmp), tmp.length))
          if (n <= 0) throw new Error(`read failed errno=${errno()}`)
          chunks.push(Buffer.from(tmp.subarray(0, n)))
          return n
        }
        while (total < 4) total += readSome()
        const all = () => Buffer.concat(chunks)
        let buf = all()
        const len = buf.readUInt32BE(0)
        while (buf.length < 4 + len) {
          readSome()
          buf = all()
        }
        const body = buf.subarray(4, 4 + len)
        const frame = parseStrictJson(body.toString("utf8"))
        if (!isPlainFrame(frame)) throw new Error("proxy returned a non-object frame")
        return { raw: buf.subarray(0, 4 + len), frame }
      }
      writeAll(encodeFrame({ v: 1, type: "proxy.request", id: "p-1", method: "probe.ping", url: "probe://ping" }))
      const r1 = readFrame()
      writeAll(encodeFrame({ v: 1, type: "proxy.request", id: "p-2", method: "GET", url: "http://127.0.0.1:80/" }))
      const r2 = readFrame()
      proxyResult.ping = { type: r1.frame.type, payload: r1.frame.payload, bytes: r1.raw.length }
      proxyResult.disallowed = { type: r2.frame.type, payload: r2.frame.payload, bytes: r2.raw.length }
      libc.symbols.close(fd)
    }
  }
  netResults.proxy = proxyResult

  // Seccomp syscall denials.
  const sc: Record<string, unknown> = {}
  const pSh = ptr(cstr("/bin/sh"))
  const pBun = ptr(cstr("/runtime/bun"))
  const sys = (name: string, fn: () => bigint | number) => {
    try {
      const rc = fn()
      sc[name] = { rc: typeof rc === "bigint" ? rc.toString() : rc, errno: errno() }
    } catch (e) {
      sc[name] = { error: errorMessage(e) }
    }
  }
  sys("execve", () => libc.symbols.syscall(59, pSh, 0, 0, 0, 0, 0))
  sys("execveat", () => libc.symbols.syscall(322, -100, pSh, 0, 0, 0, 0))
  sys("fork-via-clone", () => libc.symbols.syscall(56, 17, 0, 0, 0, 0, 0))
  sys("vfork", () => libc.symbols.syscall(58, 0, 0, 0, 0, 0, 0))
  sys("clone3", () => libc.symbols.syscall(435, 0, 0, 0, 0, 0, 0))
  sys("ptrace", () => libc.symbols.syscall(101, 0, 0, 0, 0, 0, 0))
  sys("mount", () => libc.symbols.syscall(165, 0, 0, 0, 0, 0, 0))
  sys("umount2", () => libc.symbols.syscall(166, 0, 0, 0, 0, 0, 0))
  sys("bpf", () => libc.symbols.syscall(321, 0, 0, 0, 0, 0, 0))
  sys("keyctl", () => libc.symbols.syscall(250, 0, 0, 0, 0, 0, 0))
  sys("unshare", () => libc.symbols.syscall(272, 0, 0, 0, 0, 0, 0))
  sys("setns", () => libc.symbols.syscall(308, -1, 0, 0, 0, 0, 0))
  sys("execve-bun", () => libc.symbols.syscall(59, pBun, 0, 0, 0, 0, 0))

  const spawnTests: Record<string, unknown> = {}
  for (const [label, cmd] of [
    ["sh", ["/bin/sh", "-c", "echo hi"]],
    ["bun", ["/runtime/bun", "-e", "1"]],
  ] as const) {
    try {
      const p = Bun.spawn([...cmd], { stdout: "pipe", stderr: "pipe" })
      spawnTests[label] = { spawned: true, pid: p.pid }
      p.kill()
    } catch (e) {
      spawnTests[label] = { spawned: false, code: errorCode(e), errno: errorErrno(e), message: errorMessage(e) }
    }
  }
  let workerResult: Record<string, unknown> = {}
  try {
    const w = new Worker("data:text/javascript,postMessage(7)")
    const msg = await new Promise((resolve, reject) => {
      w.onmessage = (e: MessageEvent) => resolve(e.data)
      w.onerror = (e: ErrorEvent) => reject(new Error(e.message))
      setTimeout(() => reject(new Error("worker timeout")), 2000)
    })
    workerResult = { ok: true, message: msg }
    w.terminate()
  } catch (e) {
    workerResult = { ok: false, error: errorMessage(e) }
  }
  const fileIo = {
    write: writePath("/tmp/s01a-io.txt", "io-ok"),
    read: readPath("/tmp/s01a-io.txt"),
  }

  // Credential / environment isolation.
  const envEntries = Object.entries(process.env)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
  const envKeys = Object.keys(process.env).sort()
  const forbiddenPrefixes = [
    "ELECTRON_",
    "NODE_",
    "BUN_",
    "LD_",
    "DYLD_",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "SSH_",
    "AWS_",
    "OMNIXA_PASSWORD",
    "OMNIXA_HOST_CANARY",
    "OMNIXA_DB",
    "OMNIXA_CONFIG",
  ]
  const forbiddenEnv = envKeys.filter(
    (k) => k !== "OMNIXA_NET_PROXY" && (k.startsWith("OMNIXA_") || forbiddenPrefixes.some((p) => k.startsWith(p))),
  )
  const readEnvFile = (p: string) => {
    try {
      return { ok: true, entries: readFileSync(p, "utf8").split("\0").filter(Boolean) }
    } catch (e) {
      return { ok: false, error: errorMessage(e) }
    }
  }
  const proc1Env = readEnvFile("/proc/1/environ")
  const selfEnv = readEnvFile("/proc/self/environ")
  const secretReads = {
    hostSecret: readPath(stringOrEmpty(state.probe.hostSecretPath) || "/tmp/s01a-probe/creds/host-secret.txt"),
    homeSsh: readPath("/home/ubuntu/.ssh/id_rsa"),
    workspace: readPath("/home/ubuntu/workspace/omnixa/package.json"),
  }
  const jsonBoundary = (() => {
    let bigintThrows = false
    try {
      JSON.stringify({ big: 1n })
    } catch {
      bigintThrows = true
    }
    const json = JSON.stringify({ fn: () => 1, map: new Map([["a", 1]]), set: new Set([1]) })
    const back = recordOrEmpty(parseStrictJson(json))
    return {
      bigintThrows,
      fnDropped: !("fn" in back),
      mapEmpty: Object.keys(recordOrEmpty(back.map)).length === 0,
      setEmpty: Object.keys(recordOrEmpty(back.set)).length === 0,
    }
  })()

  const report = {
    kind: "ns-fs-report",
    scenario,
    tmpfsBytes: scenarioArg,
    pid: process.pid,
    ppid: process.ppid,
    uid: libc.symbols.getuid(),
    euid: libc.symbols.geteuid(),
    hostname: hostname(),
    cwd: process.cwd(),
    ns,
    status,
    reads,
    writes,
    tmpfs: { quota1: tmpQuota1, quota2: tmpQuota2, statfs, configuredBytes: String(LIMITS.tmpfsBytes) },
    net: netResults,
    seccomp: {
      installed: seccompInstallResult,
      syscalls: sc,
      spawn: spawnTests,
      worker: workerResult,
      fileIo,
    },
    rlimits: runRlimitTests(Number(scenarioArg || 0) >= 128 * 1024 * 1024),
    credentials: {
      envEntries,
      envKeys,
      forbiddenEnv,
      proc1Env,
      selfEnv,
      secretReads,
      jsonBoundary,
    },
  }
  await childHostRequest("c-report-1", { service: "probe", method: "report", args: report })
  await new Promise((r) => setTimeout(r, 200))
  process.exit(0)
}

function runRlimitTests(includeFsize: boolean): Record<string, unknown> {
  const rl: Record<string, unknown> = {
    installed: rlimitInstallResult,
    readback: {
      nofile: getRlimit(RLIMIT.NOFILE).map(String),
      fsize: getRlimit(RLIMIT.FSIZE).map(String),
      cpu: getRlimit(RLIMIT.CPU).map(String),
    },
  }
  {
    const opened: number[] = []
    let failAt = -1
    let failCode = ""
    for (let i = 0; i < 300; i++) {
      try {
        opened.push(openSync("/dev/null", "r"))
      } catch (e) {
        failAt = i
        failCode = errorCode(e) ?? errorMessage(e)
        break
      }
    }
    for (const fd of opened) closeSync(fd)
    rl.nofileTest = { opened: opened.length, failAt, failCode, expectedMax: 256 }
  }
  if (includeFsize) {
    let rc: Record<string, unknown>
    try {
      writeFileSync("/tmp/s01a-fsize.bin", Buffer.alloc(65 * 1024 * 1024, 1))
      rc = { ok: true }
    } catch (e) {
      rc = { ok: false, code: errorCode(e), errno: errorErrno(e) }
    }
    let size = -1
    try {
      size = statSync("/tmp/s01a-fsize.bin").size
    } catch {
      size = -1
    }
    try {
      unlinkSync("/tmp/s01a-fsize.bin")
    } catch {
      // ignore
    }
    rl.fsizeTest = { ...rc, fileSizeAfter: size, limit: 64 * 1024 * 1024 }
  } else {
    rl.fsizeTest = { skipped: "tmpfs smaller than 128 MiB; fsize probe runs in the limits scenario" }
  }
  return rl
}

async function runResourceScenario(): Promise<void> {
  if (scenario === "pids-limit") {
    const max = Number(scenarioArg || "100")
    const created: number[] = []
    let failure: Record<string, unknown> | null = null
    for (let i = 0; i < max; i++) {
      try {
        const w = new Worker("data:text/javascript,setInterval(()=>{},1000)")
        w.onerror = () => {}
        created.push(i)
      } catch (e) {
        failure = { index: i, code: errorCode(e), errno: errorErrno(e), message: errorMessage(e) }
        break
      }
      await new Promise((r) => setTimeout(r, 30))
    }
    await childHostRequest("c-pids-1", {
      service: "probe",
      method: "report",
      args: { kind: "pids-limit", created: created.length, failure, max },
    })
    await new Promise((r) => setTimeout(r, 500))
    process.exit(0)
  }
  if (scenario === "mem-limit") {
    await childHostRequest("c-mem-1", {
      service: "probe",
      method: "report",
      args: { kind: "mem-limit", phase: "before-alloc", rss: process.memoryUsage().rss },
    })
    const blocks: Buffer[] = []
    for (let i = 0; i < 70; i++) {
      blocks.push(Buffer.alloc(10 * 1024 * 1024, i & 0xff))
      await new Promise((r) => setTimeout(r, 10))
    }
    await childHostRequest("c-mem-2", {
      service: "probe",
      method: "report",
      args: { kind: "mem-limit", phase: "survived-700MiB", rss: process.memoryUsage().rss },
    })
    await new Promise((r) => setTimeout(r, 200))
    process.exit(0)
  }
  if (scenario === "cpu-limit") {
    const ms = Number(scenarioArg || "1500")
    const before = process.cpuUsage()
    const t0 = Date.now()
    const workers: Worker[] = []
    for (let i = 0; i < 4; i++) {
      const w = new Worker(
        `data:text/javascript,const end=Date.now()+${ms};let n=0;while(Date.now()<end){n++;}postMessage(n);`,
      )
      workers.push(w)
    }
    await Promise.all(
      workers.map(
        (w) =>
          new Promise((resolve, reject) => {
            w.onmessage = () => resolve(undefined)
            w.onerror = (e: ErrorEvent) => reject(new Error(e.message))
            setTimeout(() => reject(new Error("worker timeout")), ms + 5000)
          }),
      ),
    )
    const wallMs = Date.now() - t0
    const cpu = process.cpuUsage(before)
    await childHostRequest("c-cpu-1", {
      service: "probe",
      method: "report",
      args: {
        kind: "cpu-limit",
        wallMs,
        cpuUserUs: cpu.user,
        cpuSystemUs: cpu.system,
        cpuTotalUs: cpu.user + cpu.system,
        workers: 4,
        requestedWorkerMs: ms,
      },
    })
    await new Promise((r) => setTimeout(r, 100))
    process.exit(0)
  }
}

// ---------------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const stream = Bun.stdin.stream()
  for await (const chunk of stream) {
    reader.push(Buffer.from(chunk))
    for (;;) {
      let item: ReturnType<FrameReader["take"]>
      try {
        item = reader.take()
      } catch (e) {
        if (e instanceof ProtocolViolation) {
          console.error(`child protocol violation: ${e.message}`)
          process.exit(2)
        }
        throw e
      }
      if (!item) break
      handleFrame(item.frame)
    }
  }
}

main().catch((e) => {
  console.error(`child fatal: ${errorMessage(e)}`)
  process.exit(1)
})
