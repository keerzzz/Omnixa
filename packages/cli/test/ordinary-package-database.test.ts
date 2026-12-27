import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import { buildDirectoryArchive } from "@omnixa/plugin/package-source"
import { Location } from "@omnixa/schema/location"
import { Hash } from "@omnixa/util/hash"
import { Schema } from "effect"
import { OMNIXA_VERSION } from "../src/version"
import { isolatedEnv } from "./fixture/environment"

// Real `serve --service` processes with no pilot and no execution grant. Each case verifies the
// ordinary-service package database ownership, management closure and zero backend activation.

const entry = path.join(import.meta.dir, "../src/index.ts")

test.skipIf(process.platform === "win32")(
  "an enabled selection with a matching approval does not itself grant ordinary service execution",
  async () => {
    await using home = await serviceHome()
    const root = path.join(home.root, "project")
    await fs.mkdir(root)
    const marker = path.join(root, "setup.log")
    const location = Schema.decodeUnknownSync(Location.PublicInfo)({
      directory: root,
      project: { id: Hash.fast(`directory:${root}`), directory: root, canonical: root },
    })
    const manifest = {
      schema: "omnixa.local-package/1",
      id: "acme.ordinary",
      name: "Ordinary control",
      version: "1",
      hostVersion: OMNIXA_VERSION,
      assets: [],
      capabilities: ["server.rpc"],
      server: { id: "acme.ordinary.server", entry: "server.mjs", imports: ["node:fs/promises"] },
    }
    await fs.writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest))
    await fs.writeFile(
      path.join(root, "server.mjs"),
      `import { appendFile } from "node:fs/promises"
export default {id: "acme.ordinary.server", async setup(){ await appendFile(${JSON.stringify(marker)}, "setup") }}`,
    )
    const archive = await buildDirectoryArchive(root)
    const data = path.join(home.root, "data", "omnixa")
    const database = PackageDatabase.open({ data, channel: "local", version: OMNIXA_VERSION })
    const item = { id: manifest.id, version: manifest.version, digest: archive.preview.contentDigest }
    try {
      database.confirmRoot({ root, projectID: location.project.id, canonical: root, operation: "root" })
      database.approve({
        target: location,
        ...item,
        capabilities: manifest.capabilities,
        source: "test",
        operation: "approve",
      })
      for (const action of ["install", "enable"] as const) {
        const plan = await database.store.prepare(
          location,
          {
            ...item,
            action,
            location,
            operation: action,
            window: 1,
            port: 2,
            confirmed: Date.now(),
            before: database.store.list(location)[0] ?? null,
          },
          action === "install" ? archive.bytes : undefined,
        )
        plan.commit()
      }
      expect(database.store.enabled(location, item.id, item.digest)).toBe(true)
    } finally {
      database.close()
    }
    const child = startService(home)
    try {
      const info = await ready(home)
      expect(info.pid).toBe(child.pid)
      expect(await Bun.file(marker).exists()).toBe(false)
      expect(await fs.readdir(path.join(home.root, "cache", "omnixa", "managed-packages")).catch(() => [])).toEqual([])
    } finally {
      await stop(child)
    }
  },
  120_000,
)

test("ordinary service stays available with management closed and only creates a verifiably private database", async () => {
  await using home = await serviceHome()
  const server = startService(home)
  const database = path.join(home.root, "data", "omnixa", "packages", "local", "packages.sqlite")
  try {
    const info = await ready(home)
    expect(info.pid).toBe(server.pid)
    expect(await infoEndpoint(info)).toMatchObject({ pid: server.pid })
    if (process.platform !== "win32") {
      expect((await fs.stat(database)).mode & 0o777).toBe(0o600)
      expect((await fs.stat(path.dirname(database))).mode & 0o777).toBe(0o700)
    }
    // Management writes and reads stay closed for ordinary sessions without a grant.
    for (const route of ["/api/local-package", "/api/local-package-binding"]) {
      const response = await fetch(new URL(route, info.url), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Basic ${btoa(`omnixa:${info.password}`)}` },
        body: JSON.stringify({ directory: home.root, instance: "ordinary", command: undefined }),
      })
      expect(response.status).toBe(401)
    }
    // Zero backend activation: no managed package cache and no setup output.
    expect(await fs.readdir(path.join(home.root, "cache", "omnixa", "managed-packages")).catch(() => [])).toEqual([])
  } finally {
    await stop(server)
  }
  if (process.platform === "win32") {
    await expect(fs.stat(database)).rejects.toMatchObject({ code: "ENOENT" })
    return
  }
  // Ordinary startup creates storage without registering a target or recording a user action.
  const check = new DatabaseSync(database, { readOnly: true })
  try {
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 })
    expect(check.prepare("SELECT count(*) AS count FROM package_target").get()).toEqual({ count: 0 })
    expect(check.prepare("SELECT count(*) AS count FROM package_audit").get()).toEqual({ count: 0 })
    expect(check.prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
    expect(check.prepare("SELECT count(*) AS count FROM package_approval").get()).toEqual({ count: 0 })
    expect(check.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 0 })
    expect(check.prepare("SELECT count(*) AS count FROM package_pending").get()).toEqual({ count: 0 })
  } finally {
    check.close()
  }
}, 120_000)

test.skipIf(process.platform === "win32")(
  "SIGKILL handoff: a second real service takes the same channel database with a new identity and stays closed",
  async () => {
    await using home = await serviceHome()
    const first = startService(home)
    const database = path.join(home.root, "data", "omnixa", "packages", "local", "packages.sqlite")
    const before = await ready(home).finally(() => stop(first, "SIGKILL"))
    expect(first.signalCode).toBe("SIGKILL")
    // The killed process leaves the registration stale until the replacement takes over.
    const second = startService(home)
    try {
      const after = await ready(home, (info) => info.pid === second.pid)
      expect(after.id).not.toBe(before.id)
      expect(after.pid).not.toBe(before.pid)
      expect(await infoEndpoint(after)).toMatchObject({ pid: second.pid })
      expect((await fs.stat(database)).mode & 0o777).toBe(0o600)
      const response = await fetch(new URL("/api/local-package-binding", after.url), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Basic ${btoa(`omnixa:${after.password}`)}`,
        },
        body: JSON.stringify({ directory: home.root, instance: "ordinary" }),
      })
      expect(response.status).toBe(401)
      expect(await fs.readdir(path.join(home.root, "cache", "omnixa", "managed-packages")).catch(() => [])).toEqual([])
    } finally {
      await stop(second)
    }
    const check = new DatabaseSync(database, { readOnly: true })
    try {
      expect(check.prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
      expect(check.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 0 })
    } finally {
      check.close()
    }
  },
  120_000,
)

test.skipIf(process.platform === "win32")(
  "two real services sharing a channel data directory: the later one loses the lock but keeps ordinary service",
  async () => {
    await using firstHome = await serviceHome()
    const first = startService(firstHome)
    const database = path.join(firstHome.root, "data", "omnixa", "packages", "local", "packages.sqlite")
    try {
      const firstInfo = await ready(firstHome)
      await using secondHome = await serviceHome(path.join(firstHome.root, "data"))
      const second = startService(secondHome)
      try {
        const secondInfo = await ready(secondHome, (info) => info.pid === second.pid)
        expect(secondInfo.pid).toBe(second.pid)
        expect(await infoEndpoint(secondInfo)).toMatchObject({ pid: second.pid })
        // The loser still answers ordinary authenticated requests.
        const plugin = await fetch(new URL("/api/plugin", secondInfo.url), {
          headers: { authorization: `Basic ${btoa(`omnixa:${secondInfo.password}`)}` },
        })
        expect(plugin.status).toBe(200)
        // Both registrations are independent identities; only the first owns the package database.
        expect(firstInfo.id).not.toBe(secondInfo.id)
        expect(await infoEndpoint(firstInfo)).toMatchObject({ pid: first.pid })
        const input = { data: path.join(firstHome.root, "data", "omnixa"), channel: "local", version: OMNIXA_VERSION }
        expect(() => PackageDatabase.open(input)).toThrow("busy")
        await stop(first)
        // The losing ordinary service is still live but did not acquire the released lock.
        const next = PackageDatabase.open(input)
        try {
          expect(next.lockHeld()).toBe(true)
          expect(await infoEndpoint(secondInfo)).toMatchObject({ pid: second.pid })
        } finally {
          next.close()
        }
        expect((await fs.stat(database)).mode & 0o777).toBe(0o600)
        expect((await fs.stat(path.dirname(database))).mode & 0o777).toBe(0o700)
      } finally {
        await stop(second)
      }
    } finally {
      await stop(first)
    }
    const check = new DatabaseSync(database, { readOnly: true })
    try {
      expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 })
      expect(check.prepare("SELECT count(*) AS count FROM package_root").get()).toEqual({ count: 0 })
      expect(check.prepare("SELECT count(*) AS count FROM package_approval").get()).toEqual({ count: 0 })
      expect(check.prepare("SELECT count(*) AS count FROM package_selection").get()).toEqual({ count: 0 })
    } finally {
      check.close()
    }
  },
  120_000,
)

test.skipIf(process.platform === "win32")(
  "a different channel gets an independent database",
  async () => {
    await using home = await serviceHome()
    // `dev` uses service.json, not service-local.json, for both config and registration.
    await fs.writeFile(path.join(home.root, "config", "service.json"), JSON.stringify({ port: home.port }))
    const child = Bun.spawn([process.execPath, "--define", 'OMNIXA_CHANNEL:"dev"', home.entry, "serve", "--service"], {
      env: home.env,
      stdout: "ignore",
      stderr: "pipe",
    })
    try {
      const info = await ready(home, (value) => value.pid === child.pid, "service.json")
      expect(info.pid).toBe(child.pid)
      const devDatabase = path.join(home.root, "data", "omnixa", "packages", "dev", "packages.sqlite")
      const localDatabase = path.join(home.root, "data", "omnixa", "packages", "local", "packages.sqlite")
      expect((await fs.stat(devDatabase)).mode & 0o777).toBe(0o600)
      expect(await fs.stat(localDatabase).catch(() => undefined)).toBeUndefined()
    } finally {
      await stop(child)
    }
  },
  120_000,
)

type Home = Awaited<ReturnType<typeof serviceHome>>

async function serviceHome(dataHome?: string) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "omnixa-s4-1a-service-")))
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
      Object.entries(
        isolatedEnv(root, { OMNIXA_PACKAGE_PILOT: undefined, ...(dataHome ? { XDG_DATA_HOME: dataHome } : {}) }),
      ).filter((item): item is [string, string] => item[1] !== undefined),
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

async function ready(home: Home, accept: (info: Registered) => boolean = () => true, filename = "service-local.json") {
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const info = await registration(home, filename)
    if (info && accept(info) && (await infoEndpoint(info).catch(() => undefined))?.pid === info.pid) return info
    await Bun.sleep(100)
  }
  throw new Error("service did not become ready")
}

type Registered = {
  readonly id: string
  readonly pid: number
  readonly url: string
  readonly password: string
}

async function registration(home: Home, filename = "service-local.json"): Promise<Registered | undefined> {
  const value: unknown = await Bun.file(path.join(home.root, "state", "omnixa", filename))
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
  return { pid: value.pid }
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
