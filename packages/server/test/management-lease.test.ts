import { expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  watch,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { connect } from "node:net"
import { decodeManagementLeaseFrame } from "@omnixa/plugin/management-lease"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import { createManagementLease, type ManagementLeaseOptions } from "../src/management-lease"

for (const change of ["registration replaced", "root revoked", "database replaced"] as const) {
  test.skipIf(process.platform !== "linux")(`revokes the lease before returning a snapshot: ${change}`, async () => {
    await using fixture = await leaseFixture()
    expect(fixture.source.snapshot()).toMatchObject({ active: true })

    // No event-loop yield between the authoritative change and its first use. An idle poll cannot
    // provide the dispatch boundary: this read must detect the change in the same tick.
    if (change === "registration replaced")
      writeFileSync(fixture.registrationFile, JSON.stringify({ ...fixture.registration, id: randomUUID() }))
    if (change === "root revoked") fixture.database.revokeRoot({ root: fixture.project, operation: "revoke" })
    if (change === "database replaced") {
      renameSync(fixture.database.file, fixture.database.file + ".old")
      writeFileSync(fixture.database.file, "", { mode: 0o600 })
    }
    expect(fixture.source.snapshot().active).toBe(false)
    expect(fixture.source.snapshot().lease).toBeUndefined()
  })
}

test.skipIf(process.platform !== "linux")("keeps the handshake slot while Desktop admission is pending", async () => {
  let admissions = 0
  await using fixture = await leaseFixture({
    admitDesktop: async (peer, pending) => {
      admissions += 1
      expect(peer.userData).toEndWith("/config/ai.omnixa.desktop.dev")
      expect(peer.startTime).toMatch(/^proc:\d+$/)
      expect(pending.source.snapshot().active).toBe(false)
      const denied = await new Promise<string>((resolve, reject) => {
        const socket = connect(pending.source.socketPath)
        let buffer = ""
        socket.setEncoding("utf8")
        socket.on("error", reject)
        socket.on("data", (chunk: string) => {
          buffer += chunk
          const newline = buffer.indexOf("\n")
          if (newline === -1) return
          socket.destroy()
          resolve(buffer.slice(0, newline))
        })
      })
      expect(decodeManagementLeaseFrame(denied)).toEqual({ v: 1, type: "denied", reason: "lease_active" })
      return true
    },
  })
  expect(admissions).toBe(1)
  expect(fixture.source.snapshot().active).toBe(true)
  expect(fixture.issued).toHaveLength(1)
})

for (const rejection of ["false", "throw", "reject"] as const) {
  test.skipIf(process.platform !== "linux")("denies Desktop admission without issuing keys: " + rejection, async () => {
    await using fixture = await leaseFixture({
      admitDesktop: () => {
        if (rejection === "throw") throw new Error("fixture admission failed")
        if (rejection === "reject") return Promise.reject(new Error("fixture admission failed"))
        return false
      },
      expected: "denied:desktop_identity_unverified\n",
    })
    expect(fixture.source.snapshot().active).toBe(false)
    expect(fixture.issued).toHaveLength(0)
  })
}

test.skipIf(process.platform !== "linux")(
  "times out pending admission and ignores its late successful result",
  async () => {
    const admission = Promise.withResolvers<boolean>()
    await using fixture = await leaseFixture({
      admitDesktop: () => admission.promise,
      expected: "denied:handshake_timeout\n",
    })
    admission.resolve(true)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(fixture.source.snapshot().active).toBe(false)
    expect(fixture.issued).toHaveLength(0)
  },
  10_000,
)

for (const cancellation of ["extra", "end", "close", "stop"] as const) {
  test.skipIf(process.platform !== "linux")(
    "cancels pending admission before a late result: " + cancellation,
    async () => {
      await using fixture = await leaseFixture({
        admitDesktop: async (_peer, pending) => {
          if (cancellation === "stop") pending.source.stop()
          if (cancellation !== "stop") await pending.send(cancellation + "\n")
          await pending.exited
          return true
        },
        expected: "closed",
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(fixture.source.snapshot().active).toBe(false)
      expect(fixture.issued).toHaveLength(0)
    },
  )
}

for (const change of [
  "registration removed",
  "root revoked",
  "database replaced",
  "lock replaced",
  "socket replaced",
] as const) {
  test.skipIf(process.platform !== "linux")("rechecks authority after asynchronous admission: " + change, async () => {
    await using fixture = await leaseFixture({
      admitDesktop: async (peer, pending) => {
        if (change === "registration removed") rmSync(pending.registrationFile)
        if (change === "root revoked") pending.database.revokeRoot({ root: pending.project, operation: "revoke" })
        if (change === "database replaced") {
          renameSync(pending.database.file, pending.database.file + ".old")
          writeFileSync(pending.database.file, "", { mode: 0o600 })
        }
        if (change === "lock replaced") {
          rmSync(path.join(peer.userData, "SingletonLock"))
          symlinkSync("other-0", path.join(peer.userData, "SingletonLock"))
        }
        if (change === "socket replaced") {
          rmSync(pending.source.socketPath)
          writeFileSync(pending.source.socketPath, "replacement", { mode: 0o600 })
        }
        return true
      },
      expected:
        change === "registration removed"
          ? "denied:registration_invalid\n"
          : change === "root revoked"
            ? "denied:server_rejected\n"
            : change === "database replaced"
              ? "denied:database_lost\n"
              : change === "lock replaced"
                ? "denied:desktop_identity_unverified\n"
                : "denied:socket_unsafe\n",
    })
    expect(fixture.source.snapshot().active).toBe(false)
    expect(fixture.issued).toHaveLength(0)
  })
}

type AdmissionPeer = Parameters<NonNullable<ManagementLeaseOptions["admitDesktop"]>>[0]
type AdmissionFixture = {
  readonly source: ReturnType<typeof createManagementLease>
  readonly database: PackageDatabase
  readonly project: string
  readonly registrationFile: string
  readonly send: (data: string) => Promise<void>
  readonly exited: Promise<number>
}

async function leaseFixture(
  options: {
    readonly admitDesktop?: (peer: AdmissionPeer, fixture: AdmissionFixture) => boolean | Promise<boolean>
    readonly control?: ManagementLeaseOptions["control"]
    readonly version?: 1 | 2
    readonly expected?: string
  } = {},
) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "ml-")))
  const previousConfig = process.env.XDG_CONFIG_HOME
  const config = path.join(root, "config")
  process.env.XDG_CONFIG_HOME = config
  const project = path.join(root, "project")
  const management = path.join(root, "management")
  mkdirSync(project)
  mkdirSync(management, { mode: 0o700 })
  const database = PackageDatabase.open({ data: path.join(root, "data"), channel: "local", version: "test" })
  database.confirmRoot({ root: project, canonical: project, projectID: "project", operation: "confirm" })
  const registrationFile = path.join(root, "service.json")
  const registration = {
    id: randomUUID(),
    version: "test",
    url: "http://127.0.0.1:1",
    pid: process.pid,
    password: randomUUID(),
  }
  writeFileSync(registrationFile, JSON.stringify(registration), { mode: 0o600 })
  const admitted: { pid?: number } = {}
  const watcher = watch(management)
  const issued: string[] = []
  const source = createManagementLease({
    registrationFile,
    password: registration.password,
    instance: registration.id,
    version: registration.version,
    serverURL: registration.url,
    database,
    control: options.control,
    // The controller explicitly authorizes its own child, independently of the child's hello,
    // executable basename, or the existence of a Chromium-style singleton lock.
    admitDesktop: (peer) => {
      if (peer.pid !== admitted.pid || peer.executable !== realpathSync(process.execPath)) return false
      return (
        options.admitDesktop?.(peer, {
          source,
          database,
          project,
          registrationFile,
          send: async (data) => {
            await child.stdin.write(data)
          },
          exited: child.exited,
        }) ?? true
      )
    },
    log: (message) => {
      if (message === "management lease issued") issued.push(message)
    },
  })
  const cleanup = () => {
    try {
      watcher.close()
      source.stop()
      database.close()
    } finally {
      if (previousConfig === undefined) delete process.env.XDG_CONFIG_HOME
      if (previousConfig !== undefined) process.env.XDG_CONFIG_HOME = previousConfig
      rmSync(root, { recursive: true, force: true })
    }
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        const stat = lstatSync(source.socketPath, { throwIfNoEntry: false })
        if (stat?.isSocket() && (stat.mode & 0o777) === 0o600) resolve()
      }
      watcher.on("change", ready)
      watcher.on("error", reject)
      ready()
    })
  } catch (error) {
    cleanup()
    throw error
  }
  watcher.close()
  const entry = path.join(root, "client.ts")
  writeFileSync(
    entry,
    `import { connect } from "node:net"
import { mkdirSync, symlinkSync } from "node:fs"
import { hostname, userInfo } from "node:os"
import { decodeManagementLeaseFrame, encodeManagementLeaseFrame } from ${JSON.stringify(path.resolve(import.meta.dir, "../../plugin/src/management-lease.ts"))}
const userData = ${JSON.stringify(path.join(config, "ai.omnixa.desktop.dev"))}
mkdirSync(userData, { recursive: true })
symlinkSync(hostname() + "-" + process.pid, userData + "/SingletonLock")
const socket = connect(${JSON.stringify(source.socketPath)})
socket.setEncoding("utf8")
socket.on("connect", () => socket.write(encodeManagementLeaseFrame({
  v: ${options.version ?? 1}, type: "hello", instance: ${JSON.stringify(registration.id)}, serverPID: ${registration.pid},
  serverURL: ${JSON.stringify(registration.url)}, nonce: "fixture",
  desktop: { pid: process.pid, userData, hostname: hostname(), username: userInfo().username },
})))
let buffer = ""
let leaseID
socket.on("data", (chunk) => {
  buffer += chunk
  const newline = buffer.indexOf("\\n")
  if (newline !== -1) {
    const line = buffer.slice(0,newline)
    buffer = buffer.slice(newline+1)
    if (leaseID) {
      const reply=JSON.parse(line)
      if (reply.leaseID!==leaseID || reply.id!=="call" || reply.v!==2) process.exit(2)
      process.stdout.write((reply.type==="refused" ? "refused" : reply.result.action) + "\\n")
      return
    }
    const frame = decodeManagementLeaseFrame(line)
    if(frame?.type==="lease")leaseID=frame.leaseID
    process.stdout.write(frame?.type === "lease" ? "leased\\n" : "denied:" + (frame?.type === "denied" ? frame.reason : "invalid") + "\\n")
  }
})
socket.on("error", (error) => { console.error(error); process.exit(1) })
socket.on("close", () => process.exit(0))
process.stdin.resume()
process.stdin.on("end", () => socket.destroy())
process.stdin.on("data", (data) => {
  if (data.toString().startsWith("{")) {
    const command=JSON.parse(data.toString())
    socket.write(JSON.stringify({v:2,type:"control",id:"call",leaseID,command})+"\\n")
  }
  if (data.toString().trim() === "extra") socket.write("extra")
  if (data.toString().trim() === "end") socket.end()
  if (data.toString().trim() === "close") socket.destroy()
})
`,
  )
  const child = Bun.spawn([process.execPath, entry], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
  const stderr = new Response(child.stderr).text()
  admitted.pid = child.pid
  try {
    const reader = child.stdout.getReader()
    let output = ""
    while (!output.includes("\n")) {
      const chunk = await reader.read()
      if (chunk.done) {
        if (options.expected === "closed") {
          output = "closed"
          break
        }
        throw new Error("Lease client closed without a handshake: " + (await stderr))
      }
      output += new TextDecoder().decode(chunk.value)
    }
    reader.releaseLock()
    expect(output).toBe(options.expected ?? "leased\n")
  } catch (error) {
    child.kill()
    await child.exited
    cleanup()
    throw error
  }
  return {
    source,
    database,
    project,
    registrationFile,
    registration,
    issued,
    async send(command: unknown) {
      const reader = child.stdout.getReader()
      try {
        await child.stdin.write(JSON.stringify(command) + "\n")
        await child.stdin.flush()
        let line = ""
        while (!line.includes("\n")) {
          const result = await reader.read()
          if (result.done) return "closed"
          line += new TextDecoder().decode(result.value)
        }
        return line.trim()
      } finally {
        reader.releaseLock()
      }
    },
    async [Symbol.asyncDispose]() {
      source.stop()
      if (child.exitCode === null) await child.stdin.end()
      await child.exited
      cleanup()
    },
  }
}

test.skipIf(process.platform !== "linux")(
  "v2 separates lifecycle keys, rejects an invalid operation and retires before final acknowledgement",
  async () => {
    const calls: string[] = []
    await using f = await leaseFixture({
      version: 2,
      control: async (command, assertCurrent, retire) => {
        assertCurrent()
        calls.push(command.action)
        if (command.action === "targets") return { action: "targets", targets: [] }
        if (command.action !== "withdraw") throw new Error("unsupported")
        retire()
        expect(() => assertCurrent()).toThrow("connectionChanged")
        return { action: command.action, operation: command.operation }
      },
    })
    const lease = f.source.snapshot().lease
    if (!lease?.lifecycleKey) throw new Error("missing lifecycle authority")
    expect(new Set([lease.readKey, lease.executionKey, lease.lifecycleKey]).size).toBe(3)
    expect(await f.send({ action: "operation", operation: randomUUID() })).toBe("refused")
    expect(await f.send({ action: "targets" })).toBe("targets")
    expect(
      await f.send({
        action: "withdraw",
        target: f.database.registeredTargets()[0].target,
        registration: "confirm",
        operation: randomUUID(),
        confirmed: Date.now(),
        window: 1,
        port: 2,
      }),
    ).toBe("withdraw")
    expect(f.source.snapshot().active).toBe(false)
    expect(calls).toEqual(["operation", "targets", "withdraw"])
  },
)
