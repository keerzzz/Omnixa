import { expect } from "bun:test"
import { DatabaseSync } from "node:sqlite"
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { PackageDatabase, packageDatabasePath } from "@omnixa/plugin/package-database"
import { buildDirectoryArchive } from "@omnixa/plugin/package-source"
import { targetKey } from "@omnixa/plugin/package-store"
import {
  managementExecutionToken,
  managementInputDigest,
  managementReadProof,
  managementWriteToken,
  type ManagementExecutionClaims,
  type ManagementWriteClaims,
} from "@omnixa/plugin/package-grant"
import { Hash } from "@omnixa/util/hash"
import { Location } from "@omnixa/schema/location"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Effect, Schema } from "effect"

const TargetKeyTuple = Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])
const decodeTargetKey = Schema.decodeUnknownSync(Schema.fromJsonString(TargetKeyTuple))
const ResponseBody = Schema.Record(Schema.String, Schema.Unknown)
const decodeResponseBody = Schema.decodeUnknownSync(ResponseBody)
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"

// Offline first-party host: real ServerProcess, real Location/supervisor/RPC and package database.
// The fixture host is the only trusted execution policy; the ordinary CLI service never admits execution.

const fixture = path.join(import.meta.dir, "fixture/s4-1b-host.ts")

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

// Only the separately admitted W test may dispatch increment. "other" remains unclassified.
const serverEntry = (log: string) => `import { appendFile, readFile } from "node:fs/promises"
import { Schema } from "effect"

export default {
  id: "acme.pool.server",
  async setup(ctx) {
    const method = { input: Schema.Unknown, output: Schema.Number }
    const definition = {
      id: "acme.pool.rpc",
      methods: { read: method, increment: method, other: method },
      events: {},
    }
    let count = 0
    const handlers = {
      read: async () => {
        await appendFile(${JSON.stringify(log)}, "read\\n")
        return count
      },
      increment: async (input) => {
        await appendFile(${JSON.stringify(log)}, "increment\\n")
        if (input?.wait) {
          const deadline = Date.now() + 10_000
          const marker = ${JSON.stringify(path.join(path.dirname(path.dirname(log)), "handoff.json.revoked"))}
          while (!(await readFile(marker, "utf8").catch(() => ""))) {
            if (Date.now() >= deadline) throw new Error("revocationTimeout")
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
        }
        return ++count
      },
      other: async () => {
        await appendFile(${JSON.stringify(log)}, "other\\n")
        return 0
      },
    }
    const registration = await ctx.rpc.register(definition, handlers)
    return async () => {
      if (registration) await registration.dispose()
    }
  },
}
`

async function count(file: string, method: string) {
  const text = await readFile(file, "utf8").catch(() => "")
  return text.split("\n").filter((line) => line === method).length
}

async function seedDatabase(data: string, root: string, log: string) {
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
    return { digest, target: targetKey(location), location }
  } finally {
    database.close()
  }
}

interface LeaseInfo {
  readonly instance: string
  readonly leaseID: string
  readonly readKey: string
  readonly executionKey: string
  readonly directories: readonly string[]
  readonly expiresAt: number
}

interface Host {
  readonly pid: number
  readonly url: string
  readonly password: string
  readonly instance: string
  readonly now: number
  readonly lease: LeaseInfo
  readonly recovery: { readonly targets: ReadonlyArray<Record<string, unknown>> } | null
  readonly stop: () => Promise<void>
  readonly revoke: () => void
}

async function spawnHost(
  home: string,
  data: string,
  handoffPath: string,
  grant: { target: string; digest: string },
  policy: readonly Record<string, unknown>[],
  clockMode?: string,
): Promise<Host> {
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
      "serve",
      "--service",
      data,
      "local",
      "test",
      handoffPath,
      "memory",
      "",
      JSON.stringify([JSON.stringify([grant.target, manifest.id, grant.digest])]),
      JSON.stringify(policy),
      clockMode ?? "",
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
        instance: handoff.instance,
        now: handoff.now,
        lease: handoff.lease,
        recovery: handoff.recovery,
        revoke: async () => {
          await child.stdin.write("revoke\n")
        },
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

function claimsFor(
  host: Host,
  target: { target: string; digest: string },
  overrides?: Partial<ManagementExecutionClaims>,
) {
  return {
    v: 1 as const,
    instance: host.instance,
    leaseID: host.lease.leaseID,
    windowID: 1,
    mountID: "mount-1",
    epoch: 1,
    serverAttempt: 1,
    directory: decodeTargetKey(target.target)[0],
    packageID: manifest.id,
    digest: target.digest,
    pluginID: manifest.server.id,
    activationGeneration: "",
    registrationID: "",
    rpcID: "acme.pool.rpc",
    method: "read",
    nonce: crypto.randomUUID(),
    expiresAt: host.now + 30_000,
    ...overrides,
  }
}

async function rpc(
  host: Host,
  input: {
    readonly directory: string
    readonly method: string
    readonly guard?: Record<string, unknown>
    readonly token?: string
    readonly body?: Record<string, unknown>
  },
) {
  const url = new URL(`${host.url}/api/rpc/acme.pool.rpc/${input.method}`)
  url.searchParams.set("location[directory]", input.directory)
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`omnixa:${host.password}`)}`,
      "content-type": "application/json",
      ...(input.token === undefined ? {} : { "x-omnixa-management-execution": input.token }),
    },
    body: JSON.stringify({
      input: {},
      ...(input.guard === undefined ? {} : { managed: input.guard }),
      ...input.body,
    }),
  })
  return { status: response.status, body: decodeResponseBody(await response.json()) }
}

function targetOf(host: Host) {
  const target = host.recovery?.targets[0]
  if (typeof target?.activationGeneration !== "string" || typeof target.registrationID !== "string")
    throw new Error("missingActivation")
  return { activationGeneration: target.activationGeneration, registrationID: target.registrationID }
}

// The real channel database requires private POSIX directory and file modes.
const posix = process.platform === "win32" ? it.live.skip : it.live

posix(
  "admitted R dispatches once; W, unclassified, missing, stale, and mismatched execution authorizations never reach a handler",
  () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped("omnixa-s4-1b-host-")
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const data = path.join(work.path, "data")
      const log = path.join(root, "calls")
      const seeded = yield* Effect.promise(() => seedDatabase(data, root, log))
      const policy = [{ packageID: manifest.id, digest: seeded.digest, rpcID: "acme.pool.rpc", methods: ["read"] }]
      const host = yield* Effect.acquireRelease(
        Effect.promise(() => spawnHost(work.path, data, path.join(work.path, "handoff.json"), seeded, policy)),
        (value) => Effect.promise(() => value.stop()),
      )
      const target = targetOf(host)
      const guard = {
        packageID: manifest.id,
        digest: seeded.digest,
        pluginID: manifest.server.id,
        activationGeneration: target.activationGeneration,
      }
      const claims = claimsFor(host, seeded, {
        activationGeneration: target.activationGeneration,
        registrationID: target.registrationID,
      })
      const token = managementExecutionToken(host.lease.executionKey, claims)
      const directory = claims.directory

      // 1. Positive: an admitted read dispatches exactly once.
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token }))).toEqual({
        status: 200,
        body: { output: 0 },
      })
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(1)

      // 2. Replay of the same nonce is rejected before the handler.
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token }))).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
      })
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(1)

      // 3. W method, unclassified method, and an R method outside the policy never dispatch.
      const wClaims = claimsFor(host, seeded, {
        activationGeneration: target.activationGeneration,
        registrationID: target.registrationID,
        method: "increment",
      })
      const wToken = managementExecutionToken(host.lease.executionKey, wClaims)
      expect(
        yield* Effect.promise(() => rpc(host, { directory, method: "increment", guard, token: wToken })),
      ).toMatchObject({ status: 400, body: { _tag: "RpcError", type: "rpc.management_forbidden" } })
      const otherClaims = { ...wClaims, method: "other", nonce: crypto.randomUUID() }
      expect(
        yield* Effect.promise(() =>
          rpc(host, {
            directory,
            method: "other",
            guard,
            token: managementExecutionToken(host.lease.executionKey, otherClaims),
          }),
        ),
      ).toMatchObject({ status: 400, body: { _tag: "RpcError", type: "rpc.management_forbidden" } })
      // R method not in the policy: the policy lists only `read`, so `read` signed for a different rpcID is invalid.
      const wrongRpc = { ...claims, rpcID: "acme.other", nonce: crypto.randomUUID() }
      expect(
        yield* Effect.promise(() =>
          rpc(host, {
            directory,
            method: "read",
            guard,
            token: managementExecutionToken(host.lease.executionKey, wrongRpc),
          }),
        ),
      ).toMatchObject({ status: 400, body: { _tag: "RpcError", type: "rpc.management_unauthorized" } })
      expect(yield* Effect.promise(() => count(log, "increment"))).toBe(0)
      expect(yield* Effect.promise(() => count(log, "other"))).toBe(0)

      // 4. Missing token, no guard, and a read-only credential used as execution authorization are rejected.
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard }))).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_authorization_required" },
      })
      expect(
        yield* Effect.promise(() => rpc(host, { directory, method: "read", guard: undefined, token })),
      ).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_authorization_required" },
      })
      // The read key must not verify an execution token.
      const forged = managementExecutionToken(host.lease.readKey, { ...claims, nonce: crypto.randomUUID() })
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token: forged }))).toMatchObject(
        {
          status: 400,
          body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
        },
      )
      // An execution token for one method cannot be replayed for another.
      const crossMethod = managementExecutionToken(host.lease.executionKey, {
        ...claims,
        nonce: crypto.randomUUID(),
        method: "increment",
      })
      expect(
        yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token: crossMethod })),
      ).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
      })

      // 5. Wrong lease, instance, target, registration, generation, or guard are rejected.
      const mismatches: Array<[string, ManagementExecutionClaims, Record<string, unknown>]> = [
        ["leaseID", { ...claims, nonce: crypto.randomUUID(), leaseID: "lease-other" }, guard],
        ["instance", { ...claims, nonce: crypto.randomUUID(), instance: "instance-other" }, guard],
        ["target", { ...claims, nonce: crypto.randomUUID(), directory: work.path }, guard],
        ["registrationID", { ...claims, nonce: crypto.randomUUID(), registrationID: "reg_other" }, guard],
        ["generation", { ...claims, nonce: crypto.randomUUID(), activationGeneration: "act_other" }, guard],
        ["digest", { ...claims, nonce: crypto.randomUUID(), digest: "d".repeat(64) }, guard],
        ["guard", { ...claims, nonce: crypto.randomUUID() }, { ...guard, digest: "e".repeat(64) }],
      ]
      for (const [name, wrongClaims, wrongGuard] of mismatches) {
        const response = yield* Effect.promise(() =>
          rpc(host, {
            directory: wrongClaims.directory,
            method: "read",
            guard: wrongGuard,
            token: managementExecutionToken(host.lease.executionKey, wrongClaims),
          }),
        )
        expect(response.status, name).toBe(400)
        expect(response.body._tag, name).toBe("RpcError")
      }
      // A token that is validly signed but expired, or extends beyond the lease, is rejected.
      const expired = managementExecutionToken(host.lease.executionKey, {
        ...claims,
        nonce: crypto.randomUUID(),
        expiresAt: host.now - 1,
      })
      expect(
        yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token: expired })),
      ).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
      })
      const beyond = managementExecutionToken(host.lease.executionKey, {
        ...claims,
        nonce: crypto.randomUUID(),
        expiresAt: host.lease.expiresAt + 1_000,
      })
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token: beyond }))).toMatchObject(
        {
          status: 400,
          body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
        },
      )
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(1)

      // 6. Revoking the lease closes execution: a previously valid token is rejected before dispatch.
      host.revoke()
      yield* Effect.sleep("100 millis")
      const afterRevoke = yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token }))
      expect(afterRevoke).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_authorization_required" },
      })
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(1)

      // 7. The management binding read is unavailable without an active lease and never accepts ordinary auth.
      const binding = yield* Effect.promise(() =>
        fetch(new URL("/api/local-package-binding", host.url), {
          method: "POST",
          headers: {
            authorization: `Basic ${btoa(`omnixa:${host.password}`)}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ instance: host.instance, directory }),
        }),
      )
      expect(binding.status).toBe(401)
    }),
  { timeout: 120_000 },
)

posix(
  "the read binding accepts only the lease read key for the exact instance and permitted root",
  () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped("omnixa-s4-1b-expiry-")
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const data = path.join(work.path, "data")
      const log = path.join(root, "calls")
      const seeded = yield* Effect.promise(() => seedDatabase(data, root, log))
      const policy = [{ packageID: manifest.id, digest: seeded.digest, rpcID: "acme.pool.rpc", methods: ["read"] }]
      const host = yield* Effect.acquireRelease(
        Effect.promise(() => spawnHost(work.path, data, path.join(work.path, "handoff.json"), seeded, policy)),
        (value) => Effect.promise(() => value.stop()),
      )
      const target = targetOf(host)
      const guard = {
        packageID: manifest.id,
        digest: seeded.digest,
        pluginID: manifest.server.id,
        activationGeneration: target.activationGeneration,
      }
      const claims = claimsFor(host, seeded, {
        activationGeneration: target.activationGeneration,
        registrationID: target.registrationID,
      })
      const token = managementExecutionToken(host.lease.executionKey, claims)
      const directory = claims.directory
      // The binding query accepts the current read proof while the lease is active.
      const binding = (proof: string, targetDirectory = directory) =>
        fetch(new URL("/api/local-package-binding", host.url), {
          method: "POST",
          headers: { "content-type": "application/json", "x-omnixa-management-proof": proof },
          body: JSON.stringify({ instance: host.instance, directory: targetDirectory }),
        })
      const validProof = managementReadProof(host.lease.readKey, { instance: host.instance, directory })
      expect((yield* Effect.promise(() => binding(validProof))).status).toBe(200)
      // A proof signed with the execution key is not a read proof.
      const execProof = managementReadProof(host.lease.executionKey, { instance: host.instance, directory })
      expect((yield* Effect.promise(() => binding(execProof))).status).toBe(401)
      // Wrong instance proof is rejected.
      const wrongInstance = managementReadProof(host.lease.readKey, { instance: "other", directory })
      expect((yield* Effect.promise(() => binding(wrongInstance))).status).toBe(401)
      // Valid proof for a directory outside the lease roots is rejected.
      const outsideProof = managementReadProof(host.lease.readKey, { instance: host.instance, directory: work.path })
      expect((yield* Effect.promise(() => binding(outsideProof, work.path))).status).toBe(400)
      expect(yield* Effect.promise(() => rpc(host, { directory, method: "read", guard, token }))).toEqual({
        status: 200,
        body: { output: 0 },
      })
    }),
  { timeout: 120_000 },
)

posix(
  "re-checks the execution authorization immediately before dispatch so an expired claim reaches no handler",
  () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped("omnixa-s4-1b-recheck-")
      const root = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(root, { recursive: true }))
      const data = path.join(work.path, "data")
      const log = path.join(root, "calls")
      const seeded = yield* Effect.promise(() => seedDatabase(data, root, log))
      const policy = [{ packageID: manifest.id, digest: seeded.digest, rpcID: "acme.pool.rpc", methods: ["read"] }]
      // The fixture clock jumps past the claim after entry validation, before the dispatch re-check.
      const host = yield* Effect.acquireRelease(
        Effect.promise(() =>
          spawnHost(work.path, data, path.join(work.path, "handoff.json"), seeded, policy, "jump-after-entry"),
        ),
        (value) => Effect.promise(() => value.stop()),
      )
      const target = targetOf(host)
      const guard = {
        packageID: manifest.id,
        digest: seeded.digest,
        pluginID: manifest.server.id,
        activationGeneration: target.activationGeneration,
      }
      const claims = claimsFor(host, seeded, {
        activationGeneration: target.activationGeneration,
        registrationID: target.registrationID,
        expiresAt: host.now + 5_000,
      })
      const token = managementExecutionToken(host.lease.executionKey, claims)
      const response = yield* Effect.promise(() =>
        rpc(host, { directory: claims.directory, method: "read", guard, token }),
      )
      expect(response).toMatchObject({
        status: 400,
        body: { _tag: "RpcError", type: "rpc.management_unauthorized" },
      })
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(0)
    }),
  { timeout: 120_000 },
)

posix(
  "ordinary W requires a separate single-use confirmation and fences an already running handler on revocation",
  () =>
    Effect.gen(function* () {
      const work = yield* tmpdirScoped("omnixa-management-write-")
      const directory = path.join(work.path, "project")
      yield* Effect.promise(() => mkdir(directory, { recursive: true }))
      const data = path.join(work.path, "data")
      const log = path.join(directory, "calls")
      const seeded = yield* Effect.promise(() => seedDatabase(data, directory, log))
      const policy = [
        {
          packageID: manifest.id,
          digest: seeded.digest,
          rpcID: manifest.management.rpc,
          methods: ["read"],
          writes: ["increment"],
        },
      ]
      const host = yield* Effect.acquireRelease(
        Effect.promise(() => spawnHost(work.path, data, path.join(work.path, "handoff.json"), seeded, policy)),
        (value) => Effect.promise(() => value.stop()),
      )
      const target = targetOf(host)
      const guard = {
        packageID: manifest.id,
        digest: seeded.digest,
        pluginID: manifest.server.id,
        activationGeneration: target.activationGeneration,
      }
      const read = claimsFor(host, seeded, { ...target, method: "increment" })
      const argumentsForWrite = { label: "audit-must-exclude-this-argument", wait: false }
      const proof = (overrides: Partial<ManagementWriteClaims> = {}, key = host.lease.executionKey) => {
        const inputDigest = managementInputDigest(argumentsForWrite)
        if (!inputDigest) throw new Error("expected digest")
        return managementWriteToken(key, {
          ...read,
          v: 2,
          project: seeded.location.project,
          confirmedAt: host.now,
          nonce: crypto.randomUUID(),
          extensionID: "acme.pool.management",
          contentDigest: "a".repeat(64),
          revision: 2,
          inputDigest,
          ...overrides,
        })
      }
      const send = (token: string, input: unknown = argumentsForWrite, method = "increment") =>
        rpc(host, { directory, method, token, guard, body: { input } })

      const changed = proof()
      const accepted = proof()
      const denied = [
        send(managementExecutionToken(host.lease.executionKey, read)),
        send(proof({}, host.lease.readKey)),
        send(proof({ registrationID: "different" })),
        send(proof({ activationGeneration: "new-generation" })),
        send(proof({ confirmedAt: host.now - 1, expiresAt: host.now + 30_000 })),
        send(proof({ expiresAt: host.now - 1 })),
        send(proof({ method: "other" }), argumentsForWrite, "other"),
        send(proof({ method: "read" }), argumentsForWrite, "read"),
        send(
          proof({
            project: Schema.decodeUnknownSync(Location.PublicInfo.fields.project)({
              ...seeded.location.project,
              canonical: seeded.location.directory + "-moved",
            }),
          }),
        ),
        send(changed, { ...argumentsForWrite, label: "substituted" }),
      ]
      const failures = yield* Effect.promise(() => Promise.all(denied))
      expect(failures.every((response) => response.status === 400)).toBe(true)
      expect((yield* Effect.promise(() => send(changed))).status).toBe(400)
      expect(yield* Effect.promise(() => count(log, "increment"))).toBe(0)
      expect(yield* Effect.promise(() => count(log, "other"))).toBe(0)
      expect(yield* Effect.promise(() => count(log, "read"))).toBe(0)
      expect(yield* Effect.promise(() => send(accepted))).toEqual({ status: 200, body: { output: 1 } })
      expect((yield* Effect.promise(() => send(accepted))).status).toBe(400)
      expect(yield* Effect.promise(() => count(log, "increment"))).toBe(1)

      const delayedInput = { ...argumentsForWrite, wait: true }
      const delayedDigest = managementInputDigest(delayedInput)
      if (!delayedDigest) throw new Error("expected digest")
      const delayed = send(proof({ inputDigest: delayedDigest }), delayedInput)
      const deadline = Date.now() + 10_000
      while ((yield* Effect.promise(() => count(log, "increment"))) < 2) {
        if (Date.now() >= deadline) throw new Error("writeNotDispatched")
        yield* Effect.sleep("10 millis")
      }
      host.revoke()
      expect(yield* Effect.promise(() => delayed)).toMatchObject({
        status: 400,
        body: { type: "rpc.management_unauthorized" },
      })
      expect(yield* Effect.promise(() => count(log, "increment"))).toBe(2)
      yield* Effect.promise(() => host.stop())
      const db = new DatabaseSync(packageDatabasePath(data, "local"), { readOnly: true })
      try {
        const rows = db.prepare("SELECT * FROM package_audit WHERE action='management_write' ORDER BY audit_id").all()
        expect(rows.map((row) => row.result)).toEqual(["admitted", "succeeded", "admitted", "withdrawn"])
        expect(JSON.stringify(rows)).not.toContain(argumentsForWrite.label)
        expect(JSON.stringify(rows)).not.toContain(accepted)
        expect(rows.every((row) => row.instance === host.instance && row.digest === seeded.digest)).toBe(true)
      } finally {
        db.close()
      }
    }),
  { timeout: 120_000 },
)
