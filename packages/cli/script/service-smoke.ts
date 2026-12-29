#!/usr/bin/env bun

import { NodeFileSystem } from "@effect/platform-node"
import { Service, type Info } from "@omnixa/client/effect/service"
import { Omnixa } from "@omnixa/client/promise"
import { ensure } from "@omnixa/client/service"
import {
  decodeManagementLeaseFrame,
  encodeManagementLeaseFrame,
  MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS,
} from "@omnixa/plugin/management-lease"
import { ServerInfo } from "@omnixa/protocol/groups/server"
import { Effect, Schema } from "effect"
import fs from "node:fs/promises"
import { connect } from "node:net"
import os from "node:os"
import path from "node:path"
import { stripVTControlCharacters } from "node:util"

const nodeBuild = process.argv.includes("--node")
const explicitBinary = process.argv.find((arg) => arg.startsWith("--binary="))?.slice("--binary=".length)
if (explicitBinary !== undefined && (!path.isAbsolute(explicitBinary) || nodeBuild))
  throw new Error("Pass an absolute --binary path without --node")
const target = `cli${nodeBuild ? "-node" : ""}-${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`
const directory = path.join(import.meta.dir, "..", "dist", ...(nodeBuild ? ["node"] : []), target, "bin")
const selected =
  explicitBinary ??
  path.join(directory, `${nodeBuild ? "omnixa2-node" : "omnixa"}${process.platform === "win32" ? ".exe" : ""}`)
if (!(await Bun.file(selected).exists())) throw new Error(`Missing compiled executable at ${selected}`)
const binary = await fs.realpath(selected)
const command = [binary, "serve", "--service"]

const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-service-smoke-")))
const env = {
  ...process.env,
  HOME: root,
  USERPROFILE: root,
  OMNIXA_CONFIG_DIR: path.join(root, "config", "omnixa"),
  OMNIXA_DB: path.join(root, "omnixa.db"),
  OMNIXA_TEST_HOME: root,
  XDG_CACHE_HOME: path.join(root, "cache"),
  XDG_CONFIG_HOME: path.join(root, "config"),
  XDG_DATA_HOME: path.join(root, "data"),
  XDG_STATE_HOME: path.join(root, "state"),
}
const processes: Array<ReturnType<typeof Bun.spawn>> = []
const errors: Array<Promise<string>> = []
const secrets = new Set<string>()
let failure: unknown
try {
  await fs.mkdir(path.join(root, ".omnixa", "plugins"), { recursive: true })
  spawnService()
  spawnService()
  const registration = await waitForRegistration()
  const info = await Schema.decodeUnknownPromise(Service.Info)(await Bun.file(registration).json())
  if (info.id === undefined || info.password === undefined) throw new Error("Registration is missing service identity")
  const credential = btoa(`omnixa:${info.password}`)
  const headers = { authorization: "Basic " + credential }
  const token = encodeURIComponent(credential)
  secrets.add(info.password)
  secrets.add(credential)
  secrets.add(token)
  const serverInfo = await waitForReady(info.url, headers)
  if (serverInfo.pid !== info.pid) throw new Error("Server info does not match registration")
  const tokenInfo = await fetch(new URL(`/api/info?auth_token=${token}`, info.url), {
    signal: AbortSignal.timeout(5_000),
  })
  if (tokenInfo.status !== 200) throw new Error("Compiled service rejected query authentication")
  const tokenOpenApi = await fetch(new URL(`/openapi.json?auth_token=${token}`, info.url), {
    signal: AbortSignal.timeout(5_000),
  })
  if (tokenOpenApi.status !== 200) throw new Error("Compiled application rejected query authentication")
  await verifyWebUi(info.url)
  if ((await pluginIDs(info.url, headers)).includes("smoke")) throw new Error("Smoke plugin existed before creation")
  const plugin = path.join(root, ".omnixa", "plugins", "smoke.ts")
  await fs.writeFile(plugin, pluginSource())
  await waitForPlugin(info.url, headers, plugin)

  const unauthorizedInfo = await fetch(new URL("/api/info", info.url), {
    signal: AbortSignal.timeout(5_000),
  })
  if (unauthorizedInfo.status !== 401) throw new Error("Compiled service exposed info without authentication")
  const unauthorizedOpenApi = await fetch(new URL("/openapi.json", info.url), {
    signal: AbortSignal.timeout(5_000),
  })
  if (unauthorizedOpenApi.status !== 401)
    throw new Error("Compiled service exposed application routes without authentication")
  const stopRoute = await fetch(new URL("/api/service/stop", info.url), {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ instanceID: info.id }),
    signal: AbortSignal.timeout(5_000),
  })
  if (stopRoute.status !== 404) throw new Error("Compiled service exposed the removed HTTP stop route")

  const winner = processes.find((process) => process.pid === info.pid)
  const loser = processes.find((process) => process.pid !== info.pid)
  if (!winner || !loser) throw new Error("Compiled contenders did not elect one registered owner")
  if (!(await exitsWithin(loser, 10_000))) throw new Error("Losing compiled contender did not exit")

  if (explicitBinary !== undefined) {
    if (loser.exitCode !== 0) throw new Error("Losing compiled contender did not exit cleanly")
    const versionCommand = Bun.spawn([binary, "--version"], { env, stdout: "pipe", stderr: "pipe" })
    processes.push(versionCommand)
    errors.push(new Response(versionCommand.stderr).text())
    const banner = stripVTControlCharacters(await new Response(versionCommand.stdout).text()).trimEnd()
    const version = /^omnixa(?:-service)? v(\S+)$/.exec(banner)?.[1]
    if ((await versionCommand.exited) !== 0 || !version || version !== info.version || version !== serverInfo.version)
      throw new Error("Executable, registration and authenticated server version do not agree")
    const sha256 = await verifyImage(winner.pid)
    await verifyOrdinaryClients(registration, info, version)
    await verifyManagementDenied({ url: info.url, id: info.id, pid: info.pid }, headers)
    if (process.platform === "linux" || process.platform === "darwin") {
      if (!serverInfo.capabilities?.persistentPty) throw new Error("Compiled service did not expose persistent PTY")
      await verifyPty(info.url, headers)
    }
    console.log(
      JSON.stringify({
        version,
        pid: winner.pid,
        argv: command.slice(1),
        sha256,
        linuxImageChecked: process.platform === "linux",
      }),
    )
  }

  await Effect.runPromise(Service.stop({ file: registration }).pipe(Effect.provide(NodeFileSystem.layer)))
  if (!(await exitsWithin(winner, 10_000))) throw new Error("Compiled service did not stop")
  for (let attempt = 0; attempt < 200 && (await Bun.file(registration).exists()); attempt++) await Bun.sleep(25)
  if (await Bun.file(registration).exists()) throw new Error("Compiled service registration was not removed")
  if (explicitBinary !== undefined) {
    const successor = spawnService()
    const next = await Schema.decodeUnknownPromise(Service.Info)(await Bun.file(await waitForRegistration()).json())
    if (next.password === undefined || next.id === undefined) throw new Error("Successor is missing service identity")
    const nextCredential = btoa(`omnixa:${next.password}`)
    secrets.add(next.password)
    secrets.add(nextCredential)
    if (next.pid !== successor.pid || next.id === info.id || next.version !== serverInfo.version)
      throw new Error("Successor did not publish a new identity for the same build")
    await verifyImage(next.pid)
    await verifyOrdinaryClients(registration, next, serverInfo.version)
    await Effect.runPromise(Service.stop({ file: registration }).pipe(Effect.provide(NodeFileSystem.layer)))
    if (!(await exitsWithin(successor, 10_000)) || (await Bun.file(registration).exists()))
      throw new Error("Compiled successor did not stop and remove its registration")
    await verifyStdio()
    console.log("Service reuse, successor discovery, management denial, and stdio checks passed")
  }
} catch (cause) {
  failure = cause
} finally {
  processes
    .filter((process) => process.exitCode === null && process.signalCode === null)
    .forEach((process) => process.kill())
  await Promise.all(processes.map((process) => process.exited))
  if (failure) errors.push(fs.readFile(path.join(root, "data", "omnixa", "log", "omnixa.log"), "utf8").catch(() => ""))
}

const output = await Promise.all(errors)
// Windows can retain directory handles briefly after the service processes exit.
await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch((cause: unknown) => {
  console.error("Failed to remove service smoke-test directory", cause)
  failure ??= cause
})
if (failure) {
  const diagnostic = [String(failure), ...output.filter(Boolean)].join("\n")
  const redacted = [root, ...secrets]
    .sort((a, b) => b.length - a.length)
    .reduce((value, secret) => value.replaceAll(secret, "[redacted]"), diagnostic)
  throw new Error(redacted)
}

function spawnService() {
  const process = Bun.spawn(command, { env, stdout: "ignore", stderr: "pipe" })
  processes.push(process)
  errors.push(new Response(process.stderr).text())
  return process
}

async function verifyImage(pid: number) {
  const digest = async (file: string) => {
    const hash = new Bun.CryptoHasher("sha256")
    for await (const chunk of Bun.file(file).stream()) hash.update(chunk)
    return hash.digest("hex")
  }
  const sha256 = await digest(binary)
  if (process.platform !== "linux") return sha256
  const image = `/proc/${pid}/exe`
  if ((await fs.readlink(image)) !== binary || (await digest(image)) !== sha256)
    throw new Error("Registered service is not running the selected executable")
  const argv = (await fs.readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").slice(0, -1)
  if (JSON.stringify(argv) !== JSON.stringify(command)) throw new Error("Registered service argv differs from launch")
  return sha256
}

async function verifyOrdinaryClients(registration: string, info: Info, version: string) {
  const options = {
    file: registration,
    version,
    command,
    onStart: () => {
      throw new Error("A ready service should be reused without starting a contender")
    },
  }
  const endpoints = await Promise.all([
    Effect.runPromise(Service.ensure(options).pipe(Effect.provide(NodeFileSystem.layer))),
    ensure(options),
  ])
  for (const endpoint of endpoints) {
    if (endpoint.url !== info.url || endpoint.auth?.password !== info.password)
      throw new Error("An ordinary client did not reuse the current registration")
    if ((await waitForReady(endpoint.url, Service.headers(endpoint) ?? {})).pid !== info.pid)
      throw new Error("An ordinary client connected to a different process")
  }
}

async function verifyManagementDenied(
  info: { readonly url: string; readonly id: string; readonly pid: number },
  headers: Readonly<Record<string, string>>,
) {
  for (const proof of [undefined, "0".repeat(64)]) {
    const response = await fetch(new URL("/api/local-package-binding", info.url), {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        ...(proof === undefined ? {} : { "x-omnixa-management-proof": proof }),
      },
      body: JSON.stringify({ instance: info.id, directory: root }),
      signal: AbortSignal.timeout(5_000),
    })
    if (response.status !== 401) throw new Error("Ordinary credentials must not grant management")
  }
  if (process.platform !== "linux") return
  const socketPath = path.join(root, "state", "omnixa", "management", info.id + ".sock")
  const stat = await fs.stat(socketPath)
  if (!stat.isSocket() || (stat.mode & 0o777) !== 0o600) throw new Error("Management socket must be private")
  const socket = connect(socketPath)
  try {
    const reply = await new Promise<ReturnType<typeof decodeManagementLeaseFrame>>((resolve, reject) => {
      let buffer = ""
      socket.setTimeout(MANAGEMENT_LEASE_HANDSHAKE_TIMEOUT_MS)
      socket.once("timeout", () => reject(new Error("Management denial timed out")))
      socket.once("error", reject)
      socket.once("end", () => resolve(undefined))
      socket.once("connect", () => {
        socket.write(
          encodeManagementLeaseFrame({
            v: 1,
            type: "hello",
            instance: info.id,
            serverPID: info.pid,
            serverURL: info.url,
            nonce: crypto.randomUUID(),
            desktop: { pid: process.pid, userData: root, hostname: os.hostname(), username: os.userInfo().username },
          }),
        )
      })
      socket.setEncoding("utf8")
      socket.on("data", (chunk: string) => {
        buffer += chunk
        const newline = buffer.indexOf("\n")
        if (newline !== -1) resolve(decodeManagementLeaseFrame(buffer.slice(0, newline)))
      })
    })
    if (reply?.type !== "denied" || reply.reason !== "desktop_identity_unverified")
      throw new Error("Management socket did not reject the unverified desktop identity")
  } finally {
    socket.destroy()
  }
}

async function verifyPty(url: string, headers: HeadersInit) {
  const terminal = Omnixa.make({ baseUrl: url, headers }).experimental.persistentPty
  const pty = await terminal.create({
    sessionID: "ses_service_smoke",
    command: "/bin/sh",
    args: ["-c", "printf service-pty-smoke; exec cat"],
    cwd: root,
    title: "Service smoke",
    env: {},
  })
  try {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      if ((await terminal.snapshot({ ptyID: pty.id })).text.includes("service-pty-smoke")) return
      await Bun.sleep(25)
    }
    throw new Error("Compiled service PTY did not produce the expected terminal output")
  } finally {
    await terminal.remove({ ptyID: pty.id })
  }
}

async function verifyStdio() {
  const password = crypto.randomUUID()
  const credential = btoa(`omnixa:${password}`)
  secrets.add(password)
  secrets.add(credential)
  const child = Bun.spawn([binary, "serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"], {
    env: { ...env, OMNIXA_PASSWORD: password },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    signal: AbortSignal.timeout(30_000),
  })
  processes.push(child)
  errors.push(new Response(child.stderr).text())
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let first = ""
    while (!first.includes("\n")) {
      const chunk = await reader.read()
      if (chunk.done) throw new Error("Stdio process exited before its first line")
      first += chunk.value
    }
    const newline = first.indexOf("\n")
    const ready = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ url: Schema.String })))(
      first.slice(0, newline),
    )
    if ((await waitForReady(ready.url, { authorization: "Basic " + credential })).pid !== child.pid)
      throw new Error("Stdio handshake did not name the authenticated process")
    await child.stdin.end()
    if (!(await exitsWithin(child, 10_000)) || child.exitCode !== 0)
      throw new Error("Compiled stdio service did not exit cleanly on EOF")
    if (first.slice(newline + 1) || !(await reader.read()).done)
      throw new Error("Compiled stdio service wrote unexpected data to stdout")
  } finally {
    reader.releaseLock()
  }
}

async function waitForRegistration() {
  const directory = path.join(root, "state", "omnixa")
  for (let attempt = 0; attempt < 400; attempt++) {
    const files = await fs.readdir(directory).catch(() => [])
    const file = files.find(
      (file) => file === "service.json" || (file.startsWith("service-") && file.endsWith(".json")),
    )
    if (file) return path.join(directory, file)
    await Bun.sleep(25)
  }
  throw new Error("Compiled service did not publish registration")
}

// Reads the web UI from the binary's embedded archive: the shell, and the entry script it names.
async function verifyWebUi(url: string) {
  const shell = await fetch(url, { signal: AbortSignal.timeout(5_000) })
  const html = await shell.text()
  if (shell.status !== 200 || !html.includes("<html")) throw new Error("Compiled service did not serve the web UI")
  const script = html.match(/<script[^>]*\bsrc="(\/_assets\/[^"]+\.js)"/)?.[1]
  if (!script) throw new Error("Compiled web UI names no entry script")
  const entry = await fetch(new URL(script, url), { signal: AbortSignal.timeout(5_000) })
  if (entry.status !== 200 || (await entry.text()).length === 0)
    throw new Error(`Compiled service did not serve ${script}`)
}

async function waitForReady(url: string, headers: HeadersInit) {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const response = await fetch(new URL("/api/info", url), {
      headers,
      signal: AbortSignal.timeout(1_000),
    }).catch(() => undefined)
    if (response?.ok) return Schema.decodeUnknownPromise(ServerInfo)(await response.json())
    await Bun.sleep(25)
  }
  throw new Error("Compiled service did not become ready")
}

function exitsWithin(process: Bun.Subprocess, milliseconds: number) {
  return new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => resolve(false), milliseconds)
    process.exited.then(() => {
      clearTimeout(timeout)
      resolve(true)
    })
  })
}

function pluginSource() {
  return 'export default { id: "smoke", setup: async () => {} }\n'
}

async function pluginIDs(url: string, headers: HeadersInit) {
  const endpoint = new URL("/api/plugin", url)
  endpoint.searchParams.set("location[directory]", root)
  const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(5_000) })
  const body: unknown = await response.json()
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) {
    throw new Error("Compiled service returned an invalid plugin list")
  }
  return body.data.flatMap((plugin) =>
    typeof plugin === "object" && plugin !== null && "id" in plugin && typeof plugin.id === "string" ? [plugin.id] : [],
  )
}

async function waitForPlugin(url: string, headers: HeadersInit, plugin: string) {
  const deadline = Date.now() + 10_000
  let attempt = 0
  while (Date.now() < deadline) {
    if ((await pluginIDs(url, headers)).includes("smoke")) return
    await Bun.sleep(25)
    // Native watchers may coalesce a single creation edge. Keep changing valid source so
    // the smoke proves that a later native event is delivered.
    if (++attempt % 10 === 0) await fs.writeFile(plugin, `${pluginSource()}// watcher retry ${attempt}\n`)
  }
  throw new Error("Compiled service did not discover the created plugin")
}
