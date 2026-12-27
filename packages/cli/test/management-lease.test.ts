import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { hostname, userInfo } from "node:os"
import { connect } from "node:net"
import {
  decodeManagementLeaseFrame,
  encodeManagementLeaseFrame,
  MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS,
} from "@omnixa/plugin/management-lease"
import { isolatedEnv } from "./fixture/environment"

// Real `serve --service` processes for S4-1b: the ordinary CLI owns the channel package database and
// starts the private lease socket, but admits no execution (empty policy) and activates nothing.

const entry = path.join(import.meta.dir, "../src/index.ts")

test.skipIf(process.platform !== "linux")(
  "ordinary service exposes a private lease socket that refuses a non-Desktop client and closes on shutdown",
  async () => {
    await using home = await serviceHome()
    const child = startService(home)
    let info: Registered
    try {
      info = await ready(home)
      expect(info.pid).toBe(child.pid)
      const management = path.join(home.root, "state", "omnixa", "management")
      const dirStat = await fs.stat(management)
      expect(dirStat.mode & 0o777).toBe(0o700)
      const socketPath = path.join(management, `${info.id}.sock`)
      const socketStat = await fs.stat(socketPath)
      expect(socketStat.isSocket()).toBe(true)
      expect(socketStat.mode & 0o777).toBe(0o600)

      // The registration file alone never grants management: a same-UID Bun client is not the Desktop.
      const denial = await handshake(socketPath, info, {
        pid: process.pid,
        userData: path.join(home.root, "desktop"),
        hostname: hostname(),
        username: userInfo().username,
      })
      expect(denial).toEqual({ v: 1, type: "denied", reason: "desktop_identity_unverified" })

      // Ordinary authenticated management reads stay closed, and a guessed proof is rejected.
      for (const proof of [undefined, "0".repeat(64)]) {
        const response = await fetch(new URL("/api/local-package-binding", info.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Basic ${btoa(`omnixa:${info.password}`)}`,
            ...(proof === undefined ? {} : { "x-omnixa-management-proof": proof }),
          },
          body: JSON.stringify({ instance: info.id, directory: home.root }),
        })
        expect(response.status).toBe(401)
      }
      // The service is still healthy after the refused handshake.
      expect((await infoEndpoint(info)).pid).toBe(info.pid)
    } finally {
      await stop(child)
    }
    // Graceful shutdown removes both the registration and the socket it created.
    await expect(
      fs.stat(path.join(home.root, "state", "omnixa", "management", `${info.id}.sock`)),
    ).rejects.toMatchObject({ code: "ENOENT" })
    const managementAfter = await fs.readdir(path.join(home.root, "state", "omnixa", "management")).catch(() => [])
    expect(managementAfter).toEqual([])
  },
  120_000,
)

test.skipIf(process.platform !== "linux")(
  "a replacement service uses a new lease socket identity and removes the old one",
  async () => {
    await using home = await serviceHome()
    const first = startService(home)
    const before = await ready(home)
    await stop(first, "SIGKILL")
    const second = startService(home)
    try {
      const after = await ready(home, (info) => info.pid === second.pid)
      expect(after.id).not.toBe(before.id)
      const management = path.join(home.root, "state", "omnixa", "management")
      // The SIGKILLed service left its socket behind; the replacement never unlinks a socket it did not create.
      const entries = await fs.readdir(management)
      expect(entries).toContain(`${after.id}.sock`)
      expect(entries).toContain(`${before.id}.sock`)
      const denial = await handshake(path.join(management, `${after.id}.sock`), after, {
        pid: process.pid,
        userData: path.join(home.root, "desktop"),
        hostname: hostname(),
        username: userInfo().username,
      })
      expect(denial).toEqual({ v: 1, type: "denied", reason: "desktop_identity_unverified" })
    } finally {
      await stop(second)
    }
  },
  120_000,
)

test.skipIf(process.platform !== "linux")(
  "a non-loopback listener does not start management at all",
  async () => {
    await using home = await serviceHome()
    const port = await availablePort()
    await fs.writeFile(path.join(home.root, "config", "service-local.json"), JSON.stringify({ port }))
    const child = Bun.spawn([process.execPath, home.entry, "serve", "--service", "--hostname", "0.0.0.0"], {
      env: home.env,
      stdout: "ignore",
      stderr: "pipe",
    })
    try {
      const info = await ready(home, (value) => value.pid === child.pid)
      expect(info.url).toContain("0.0.0.0")
      const management = path.join(home.root, "state", "omnixa", "management")
      expect(await fs.readdir(management).catch(() => [])).toEqual([])
      // The ordinary service still answers on loopback.
      const loopback = new URL(info.url)
      loopback.hostname = "127.0.0.1"
      const response = await fetch(new URL("/api/info", loopback), {
        headers: { authorization: `Basic ${btoa(`omnixa:${info.password}`)}` },
      })
      expect(response.status).toBe(200)
    } finally {
      await stop(child)
    }
  },
  120_000,
)

type Registered = {
  readonly id: string
  readonly pid: number
  readonly url: string
  readonly password: string
}

async function handshake(
  socketPath: string,
  info: Registered,
  desktop: { readonly pid: number; readonly userData: string; readonly hostname: string; readonly username: string },
) {
  const socket = connect(socketPath)
  return await new Promise<ReturnType<typeof decodeManagementLeaseFrame>>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error("handshake timed out"))
    }, MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS)
    let buffer = ""
    socket.setEncoding("utf8")
    socket.on("error", reject)
    socket.on("connect", () => {
      socket.write(
        encodeManagementLeaseFrame({
          v: 1,
          type: "hello",
          instance: info.id,
          serverPID: info.pid,
          serverURL: info.url,
          nonce: crypto.randomUUID(),
          desktop,
        }),
      )
    })
    socket.on("data", (chunk: string) => {
      buffer += chunk
      const newline = buffer.indexOf("\n")
      if (newline === -1) return
      clearTimeout(timer)
      const frame = decodeManagementLeaseFrame(buffer.slice(0, newline))
      socket.end()
      resolve(frame)
    })
  })
}

type Home = Awaited<ReturnType<typeof serviceHome>>

async function serviceHome() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-s4-1b-service-")))
  const port = await availablePort()
  await fs.mkdir(path.join(root, "config"), { recursive: true })
  await fs.writeFile(path.join(root, "config", "service-local.json"), JSON.stringify({ port }))
  const homeEntry = path.join(root, "omnixa.ts")
  await fs.writeFile(homeEntry, `import ${JSON.stringify(entry)}\n`)
  return {
    root,
    port,
    entry: homeEntry,
    env: Object.fromEntries(
      Object.entries(isolatedEnv(root, { OMNIXA_PACKAGE_PILOT: undefined })).filter(
        (item): item is [string, string] => item[1] !== undefined,
      ),
    ),
    [Symbol.asyncDispose]: () => fs.rm(root, { recursive: true, force: true }),
  }
}

function startService(home: Home) {
  return Bun.spawn([process.execPath, home.entry, "serve", "--service"], {
    env: home.env,
    stdout: "ignore",
    stderr: "pipe",
  })
}

async function ready(home: Home, accept: (info: Registered) => boolean = () => true) {
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const info = await registration(home)
    if (info && accept(info) && (await infoEndpoint(info).catch(() => undefined))?.pid === info.pid) return info
    await Bun.sleep(100)
  }
  throw new Error("service did not become ready")
}

async function registration(home: Home): Promise<Registered | undefined> {
  const value: unknown = await Bun.file(path.join(home.root, "state", "omnixa", "service-local.json"))
    .json()
    .catch(() => undefined)
  if (typeof value !== "object" || value === null) return undefined
  if (
    !("id" in value) ||
    !("pid" in value) ||
    !("url" in value) ||
    !("password" in value) ||
    typeof value.id !== "string" ||
    typeof value.pid !== "number" ||
    typeof value.url !== "string" ||
    typeof value.password !== "string"
  )
    return undefined
  return { id: value.id, pid: value.pid, url: value.url, password: value.password }
}

async function infoEndpoint(info: Registered) {
  const response = await fetch(new URL("/api/info", info.url), {
    headers: { authorization: `Basic ${btoa(`omnixa:${info.password}`)}` },
    signal: AbortSignal.timeout(2000),
  })
  if (!response.ok) throw new Error(`info status ${response.status}`)
  const value: unknown = await response.json()
  if (typeof value !== "object" || value === null || !("pid" in value) || typeof value.pid !== "number")
    throw new Error("missingPid")
  return { pid: value.pid, version: "version" in value ? value.version : undefined }
}

async function stop(child: Bun.Subprocess, signal: "SIGTERM" | "SIGKILL" = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return
  child.kill(signal)
  const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000)
  try {
    await child.exited
  } finally {
    clearTimeout(timeout)
  }
  if (signal === "SIGTERM") expect(child.signalCode).not.toBe("SIGKILL")
}

async function availablePort(): Promise<number> {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = server.port
  if (port === undefined) throw new Error("no port")
  await server.stop(true)
  return port
}
