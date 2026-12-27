import { expect } from "bun:test"
import { buildDirectoryArchive } from "@omnixa/plugin/package-source"
import { targetKey } from "@omnixa/plugin/package-store"
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PackageDatabase } from "@omnixa/plugin/package-database"
import { Hash } from "@omnixa/util/hash"
import { Location } from "@omnixa/schema/location"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Effect, Schema } from "effect"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"

// Independent-process host: the parent seeds the package database and closes it; each child is a real
// `ServerProcess.start` with real Location/Project/supervisor/RPC that recovers from the same database.

const fixture = path.join(import.meta.dir, "fixture/s4-1a-host.ts")

const manifest = {
  schema: "omnixa.local-package/1",
  id: "acme.pool",
  version: "1",
  hostVersion: "test",
  name: "Acme Pool",
  assets: [],
  capabilities: ["server.rpc"],
  server: { id: "acme.pool.server", entry: "server/index.mjs", imports: ["effect", "node:fs/promises"] },
  management: { rpc: "acme.pool.rpc" },
}

const serverEntry = (log: string) => `import { appendFile } from "node:fs/promises"
import { Schema } from "effect"

export default {
  id: "acme.pool.server",
  async setup(ctx) {
    await appendFile(${JSON.stringify(log + ".setup")}, "1\\n")
    const definition = {
      id: "acme.pool.rpc",
      methods: { ping: { input: Schema.Unknown, output: Schema.String } },
      events: {},
    }
    const handlers = {
      ping: async () => {
        await appendFile(${JSON.stringify(log + ".handler")}, "1\\n")
        return "pong"
      },
    }
    const registration = await ctx.rpc.register(definition, handlers)
    return async () => {
      if (registration) await registration.dispose()
    }
  },
}
`

async function count(file: string) {
  const text = await readFile(file, "utf8").catch(() => "")
  return text.split("\n").filter(Boolean).length
}

/** Seeds the database through the real store and closes it before any child process starts. */
async function seedDatabase(data: string, root: string, log: string): Promise<{ digest: string; target: string }> {
  await Bun.write(path.join(root, "manifest.json"), JSON.stringify(manifest))
  await Bun.write(path.join(root, "server/index.mjs"), serverEntry(log))
  const archive = await buildDirectoryArchive(root)
  const digest = archive.preview.contentDigest
  const database = PackageDatabase.open({ data, channel: "local", version: "test" })
  try {
    const location = Schema.decodeUnknownSync(Location.PublicInfo)({
      directory: root,
      project: { id: Hash.fast(`directory:${root}`), directory: root, canonical: root },
    })
    database.confirmRoot({ root, projectID: location.project.id, canonical: root, operation: "op-root" })
    database.approve({
      target: location,
      id: manifest.id,
      version: manifest.version,
      digest,
      capabilities: manifest.capabilities,
      source: "test",
      operation: "op-approve",
    })
    const command = (action: "install" | "enable", before: LocalPackage.Selection | null) => ({
      id: manifest.id,
      version: manifest.version,
      digest,
      action,
      operation: crypto.randomUUID(),
      window: 1,
      port: 2,
      confirmed: Date.now(),
      location,
      before,
    })
    const install = await database.store.prepare(location, command("install", null), archive.bytes)
    install.commit()
    const enable = await database.store.prepare(
      location,
      command("enable", database.store.list(location)[0] ?? null),
      undefined,
    )
    enable.commit()
    return { digest, target: targetKey(location) }
  } finally {
    database.close()
  }
}

function targetOf(child: Child) {
  const target = child.handoff.recovery?.targets[0]
  if (typeof target?.activationGeneration !== "string" || typeof target.registrationID !== "string")
    throw new Error("missingActivation")
  return { activationGeneration: target.activationGeneration, registrationID: target.registrationID }
}

interface Child {
  readonly pid: number
  readonly url: string
  readonly password: string
  readonly handoff: {
    readonly recovery: {
      readonly targets: ReadonlyArray<Record<string, unknown>>
    } | null
    readonly database: string
  }
  readonly stop: () => Promise<void>
}

async function spawnHost(
  home: string,
  data: string,
  handoffPath: string,
  grant: { target: string; digest: string },
): Promise<Child> {
  const env = {
    ...process.env,
    OMNIXA_PACKAGE_PILOT: undefined,
    HOME: home,
    OMNIXA_TEST_HOME: home,
    XDG_CACHE_HOME: path.join(home, "cache"),
    XDG_CONFIG_HOME: path.join(home, "xdg-config"),
    XDG_DATA_HOME: path.join(home, "data"),
    XDG_STATE_HOME: path.join(home, "state"),
    OMNIXA_CONFIG_DIR: path.join(home, "config"),
    OMNIXA_CONFIG_CONTENT: "{}",
    OMNIXA_DB: path.join(home, "omnixa.db"),
    OMNIXA_DISABLE_FILEWATCHER: "true",
    OMNIXA_DISABLE_MODELS_FETCH: "true",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(home, "transpiler-cache"),
  }
  const child = Bun.spawn(
    [
      process.execPath,
      fixture,
      data,
      "local",
      "test",
      handoffPath,
      JSON.stringify([grant.target, manifest.id, grant.digest]),
    ],
    {
      cwd: path.dirname(path.dirname(import.meta.dir)),
      env,
      stdin: "pipe",
      stdout: "ignore",
      stderr: "pipe",
    },
  )
  const exit = child.exited
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const handoff = await Bun.file(handoffPath)
      .json()
      .catch(() => undefined)
    if (handoff) {
      let stopped = false
      return {
        pid: handoff.pid,
        url: handoff.url,
        password: handoff.password,
        handoff,
        stop: async () => {
          if (stopped) return
          stopped = true
          if (child.exitCode === null) await child.stdin.end()
          const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000)
          try {
            expect(await exit).toBe(0)
          } finally {
            clearTimeout(timeout)
          }
        },
      }
    }
    if (child.exitCode !== null) {
      const stderr = await new Response(child.stderr).text()
      throw new Error(`host exited early: ${child.exitCode}\n${stderr}`)
    }
    await Bun.sleep(50)
  }
  child.kill("SIGKILL")
  await exit
  throw new Error("host did not report a handoff")
}

async function rpc(
  child: Child,
  directory: string,
  guard: { packageID: string; digest: string; pluginID: string; activationGeneration: string },
  input: unknown = {},
) {
  const url = new URL(`${child.url}/api/rpc/acme.pool.rpc/ping`)
  url.searchParams.set("location[directory]", directory)
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`omnixa:${child.password}`)}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ input, managed: guard }),
  })
  return { status: response.status, body: await response.json() }
}

// The real channel database requires private POSIX directory and file modes.
const posix = process.platform === "win32" ? it.live.skip : it.live

posix(
  "restarting the same offline host reactivates once, invalidates old guards and never replays writes",
  () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped("omnixa-s4-1a-host-")
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const data = path.join(work.path, "data")
      const log = path.join(root, "calls")
      const seeded = yield* Effect.promise(() => seedDatabase(data, root, log))
      const start = (name: string) =>
        Effect.acquireRelease(
          Effect.promise(() => spawnHost(work.path, data, path.join(work.path, name), seeded)),
          (child) => Effect.promise(() => child.stop()),
        )
      const first = yield* start("handoff-1.json")
      expect(first.handoff.recovery?.targets).toEqual([
        {
          target: seeded.target,
          id: "acme.pool",
          digest: seeded.digest,
          status: "activated",
          activationGeneration: expect.stringMatching(/^act_/),
          registrationID: expect.stringMatching(/^reg_/),
          methods: ["ping"],
        },
      ])
      const firstTarget = targetOf(first)
      const guard = {
        packageID: "acme.pool",
        digest: seeded.digest,
        pluginID: "acme.pool.server",
        activationGeneration: firstTarget.activationGeneration,
      }
      expect(yield* Effect.promise(() => rpc(first, root, guard))).toEqual({ status: 200, body: { output: "pong" } })
      expect(yield* Effect.promise(() => count(log + ".setup"))).toBe(1)
      expect(yield* Effect.promise(() => count(log + ".handler"))).toBe(1)
      yield* Effect.promise(() => first.stop())

      const second = yield* start("handoff-2.json")
      expect(second.pid).not.toBe(first.pid)
      expect(second.handoff.recovery?.targets).toEqual([
        {
          target: seeded.target,
          id: "acme.pool",
          digest: seeded.digest,
          status: "activated",
          activationGeneration: expect.stringMatching(/^act_/),
          registrationID: expect.stringMatching(/^reg_/),
          methods: ["ping"],
        },
      ])
      const secondTarget = targetOf(second)
      expect(secondTarget.activationGeneration).not.toBe(firstTarget.activationGeneration)
      expect(secondTarget.registrationID).not.toBe(firstTarget.registrationID)
      expect(yield* Effect.promise(() => count(log + ".setup"))).toBe(2)
      // The old generation never dispatches against the restarted process; the new one does.
      const stale = yield* Effect.promise(() => rpc(second, root, guard))
      expect(stale.status).toBe(400)
      expect(stale.body).toMatchObject({ type: "rpc.stale_target" })
      expect(yield* Effect.promise(() => count(log + ".handler"))).toBe(1)
      const fresh = yield* Effect.promise(() =>
        rpc(second, root, { ...guard, activationGeneration: secondTarget.activationGeneration }),
      )
      expect(fresh).toEqual({ status: 200, body: { output: "pong" } })
      expect(yield* Effect.promise(() => count(log + ".handler"))).toBe(2)
      yield* Effect.promise(() => second.stop())

      // No recovery wrote a pending operation or a second enable intent.
      const check = new DatabaseSync(path.join(data, "packages", "local", "packages.sqlite"), { readOnly: true })
      try {
        expect(check.prepare("SELECT count(*) AS count FROM package_pending").get()).toEqual({ count: 0 })
        const row = check.prepare("SELECT value FROM package_selection").get()
        if (typeof row?.value !== "string") throw new Error("missingSelection")
        expect(JSON.parse(row.value)).toMatchObject({ enabled: true })
      } finally {
        check.close()
      }
    }),
  60_000,
)
