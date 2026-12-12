// Phase 3-Spike Broker-exclusive Helper launcher and Unix-socket client.
// Security model:
// 1. Creates a fresh 0o700 temp directory with a random per-instance UDS path (never a fixed well-known socket).
// 2. Generates a 256-bit random capabilityToken and passes it ONLY via the child's private stdin pipe
//    (never argv, never env, never written to disk).
// 3. Helper authenticates the Broker's first connection in constant time, then immediately closes its listener
//    and unlinks the socket path so no same-UID process can ever connect.
// 4. Distinguishes pre-write failures (`dispatched: false`) from post-write response loss (`dispatched: true`).

import { spawn, type ChildProcess } from "node:child_process"
import crypto from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import net, { type Socket } from "node:net"
import os from "node:os"
import path from "node:path"
import { Schema } from "effect"
import type {
  CuaAction,
  CuaErrorCode,
  CuaHelperDispatchResult,
  CuaHelperTransport,
  DesktopSnapshot,
  TierMeasurement,
} from "./protocol"

const PointSchema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
const RectSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
})
const AccessibleNodeSchema = Schema.Struct({
  nodeID: Schema.String,
  appName: Schema.String,
  windowTitle: Schema.String,
  role: Schema.String,
  name: Schema.String,
  actions: Schema.Array(Schema.String),
  editable: Schema.Boolean,
  rect: RectSchema,
})
const SnapshotSchema = Schema.Struct({
  focusWindow: Schema.Finite,
  pointer: PointSchema,
  nodes: Schema.Array(AccessibleNodeSchema),
})
const MeasurementSchema = Schema.Struct({
  focusBefore: Schema.Finite,
  focusAfter: Schema.Finite,
  focusChanged: Schema.Boolean,
  pointerBefore: PointSchema,
  pointerAfter: PointSchema,
  pointerMoved: Schema.Boolean,
})
const ErrorCodeSchema = Schema.Literals([
  "STALE_STATE",
  "CONCURRENT_ACTION",
  "CONTROL_STOPPED",
  "HELPER_UNAVAILABLE",
  "SUBAGENT_FORBIDDEN",
  "UNAUTHORIZED_CALLER",
  "INVALID_ARGUMENT",
  "ACTION_FAILED",
])
const HelperResponseSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  ok: Schema.Boolean,
  code: Schema.optionalKey(ErrorCodeSchema),
  message: Schema.optionalKey(Schema.String),
  snapshot: Schema.optionalKey(SnapshotSchema),
  measurement: Schema.optionalKey(MeasurementSchema),
})

export interface LaunchedCuaHelper extends CuaHelperTransport {
  readonly socketPath: string
  readonly pid: number
  readonly authenticate: () => Promise<void>
  readonly closeConnection: () => Promise<void>
}

export async function launchCuaHelper(input: {
  readonly binaryPath: string
  readonly env?: Record<string, string | undefined>
  readonly extraArgs?: readonly string[]
  readonly deferAuth?: boolean
  readonly readyTimeoutMs?: number
}): Promise<LaunchedCuaHelper> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "omnixa-cua-"))
  const socketPath = path.join(dir, `${crypto.randomUUID()}.sock`)
  const token = crypto.randomBytes(32).toString("hex")

  const child: ChildProcess = spawn(input.binaryPath, ["--socket", socketPath, ...(input.extraArgs ?? [])], {
    stdio: ["pipe", "pipe", "pipe"],
    env: input.env ?? process.env,
  })

  if (!child.stdin || !child.stdout || !child.stderr || child.pid === undefined) {
    child.kill("SIGKILL")
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw new Error("Failed to spawn cua-helper with private stdio pipes.")
  }

  const stderrLines: string[] = []
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => stderrLines.push(chunk))

  // Wait for the Helper to emit `READY\n` on stdout after binding the 0600 socket.
  const readyTimeoutMs = input.readyTimeoutMs ?? 5_000
  const ready = new Promise<void>((resolve, reject) => {
    let stdoutBuf = ""
    const timer = setTimeout(() => {
      reject(new Error(`cua-helper did not become ready within ${readyTimeoutMs}ms: ${stderrLines.join("")}`))
    }, readyTimeoutMs)
    const onData = (chunk: string) => {
      stdoutBuf += chunk
      if (stdoutBuf.includes("READY\n")) {
        cleanup()
        resolve()
      }
    }
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup()
      reject(
        new Error(
          `cua-helper exited before ready (code=${String(code)}, signal=${String(signal)}): ${stderrLines.join("")}`,
        ),
      )
    }
    const cleanup = () => {
      clearTimeout(timer)
      child.stdout?.off("data", onData)
      child.off("exit", onExit)
    }
    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", onData)
    child.once("exit", onExit)
  })

  // Deliver the 256-bit capabilityToken exclusively over the private stdin pipe and close stdin.
  child.stdin.write(`${token}\n`)
  child.stdin.end()

  try {
    await ready
  } catch (error) {
    child.kill("SIGKILL")
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  let socket: Socket | undefined
  let lineBuffer = ""
  const pending = new Map<
    string,
    {
      readonly resolve: (value: Schema.Schema.Type<typeof HelperResponseSchema>) => void
      readonly reject: (error: Error) => void
    }
  >()
  let killed = false

  const failAllPending = (reason: string) => {
    for (const [id, entry] of pending) {
      pending.delete(id)
      entry.reject(new Error(reason))
    }
  }

  const processLines = (chunk: string) => {
    lineBuffer += chunk
    while (true) {
      const idx = lineBuffer.indexOf("\n")
      if (idx < 0) break
      const line = lineBuffer.slice(0, idx).trim()
      lineBuffer = lineBuffer.slice(idx + 1)
      if (!line) continue
      const parsed = Schema.decodeUnknownOption(HelperResponseSchema)(JSON.parse(line))
      if (parsed._tag !== "Some") continue
      const msg = parsed.value
      const id = msg.id ?? "__auth__"
      const entry = pending.get(id)
      if (entry) {
        pending.delete(id)
        entry.resolve(msg)
      }
    }
  }

  const sendLine = (
    id: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{
    readonly dispatched: boolean
    readonly response?: Schema.Schema.Type<typeof HelperResponseSchema>
    readonly error?: string
  }> => {
    const sock = socket
    if (killed || !sock || sock.destroyed || !sock.writable) {
      return Promise.resolve({ dispatched: false, error: "Helper socket is not connected." })
    }
    if (signal?.aborted) {
      return Promise.resolve({ dispatched: false, error: "Request cancelled before write." })
    }

    return new Promise((resolve) => {
      // Conservative dispatch boundary: once we hand bytes to `sock.write`, the kernel may deliver
      // the frame to the Helper even if the caller aborts synchronously on the same tick.
      let dispatched = false
      let settled = false
      const finish = (result: {
        readonly dispatched: boolean
        readonly response?: Schema.Schema.Type<typeof HelperResponseSchema>
        readonly error?: string
      }) => {
        if (settled) return
        settled = true
        signal?.removeEventListener("abort", onAbort)
        pending.delete(id)
        resolve(result)
      }
      const onAbort = () => {
        finish({ dispatched, error: "Request cancelled while waiting for Helper response." })
      }
      signal?.addEventListener("abort", onAbort, { once: true })

      pending.set(id, {
        resolve: (response) => finish({ dispatched: true, response }),
        reject: (error) => finish({ dispatched, error: error.message }),
      })

      const encoded = `${JSON.stringify({ id, ...payload })}\n`
      dispatched = true
      try {
        sock.write(encoded, (writeErr) => {
          if (writeErr) {
            finish({ dispatched: false, error: writeErr.message })
          }
        })
      } catch (writeErr) {
        finish({ dispatched: false, error: writeErr instanceof Error ? writeErr.message : String(writeErr) })
      }
    })
  }

  const authenticate = async () => {
    if (socket && !socket.destroyed) return
    const connected = await new Promise<Socket>((resolve, reject) => {
      const s = net.createConnection(socketPath)
      s.once("connect", () => resolve(s))
      s.once("error", reject)
    })
    connected.setEncoding("utf8")
    connected.on("data", (chunk: string) => processLines(chunk))
    connected.once("close", () => failAllPending("Helper connection closed before response arrived."))
    connected.once("error", (err) => failAllPending(`Helper socket error: ${err.message}`))
    socket = connected

    const auth = await sendLine("__auth__", { op: "auth", token })
    if (!auth.response?.ok) {
      connected.destroy()
      socket = undefined
      throw new Error(auth.response?.message ?? auth.error ?? "Helper authentication failed.")
    }
  }

  if (!input.deferAuth) {
    await authenticate()
  }

  const kill = async () => {
    if (killed) return
    killed = true
    failAllPending("Helper killed by Broker.")
    if (socket && !socket.destroyed) socket.destroy()
    socket = undefined
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
      child.kill("SIGKILL")
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2_000))])
    }
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }

  return {
    socketPath,
    pid: child.pid,
    authenticate,
    async closeConnection() {
      if (socket && !socket.destroyed) socket.end()
      socket = undefined
    },
    async observe(signal?: AbortSignal): Promise<DesktopSnapshot> {
      const id = `obs_${crypto.randomUUID()}`
      const res = await sendLine(id, { op: "observe" }, signal)
      if (!res.response?.ok || !res.response.snapshot) {
        throw new Error(res.response?.message ?? res.error ?? "Helper observe failed.")
      }
      return res.response.snapshot
    },
    async execute(actionID: string, action: CuaAction, signal?: AbortSignal): Promise<CuaHelperDispatchResult> {
      const res = await sendLine(actionID, { op: "act", action }, signal)
      if (!res.response) {
        return {
          ok: false,
          dispatched: res.dispatched,
          code: "HELPER_UNAVAILABLE",
          message: res.error ?? "Helper response lost.",
        }
      }
      const code: CuaErrorCode | undefined = res.response.code
      const measurement: TierMeasurement | undefined = res.response.measurement
      return {
        ok: res.response.ok,
        dispatched: true,
        ...(code ? { code } : {}),
        ...(res.response.message ? { message: res.response.message } : {}),
        ...(measurement ? { measurement } : {}),
        ...(res.response.snapshot ? { snapshot: res.response.snapshot } : {}),
      }
    },
    kill,
  }
}
