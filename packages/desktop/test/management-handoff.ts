import { expect } from "bun:test"
import { spawn, type ChildProcess } from "node:child_process"
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { Option, Schema } from "effect"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { isolatedEnv } from "../../cli/test/fixture/environment"

// S4-1b real-Electron handoff evidence. Starts the real CLI ordinary service (and the first-party
// offline host in lease mode), then a real Electron main process that performs the private handshake.

const require = createRequire(import.meta.url)

const desktopDir = path.resolve(import.meta.dir, "..")

const repoRoot = path.resolve(desktopDir, "../..")

const electronDist = path.dirname(String(require("electron")))

const fixtureEntry = path.join(desktopDir, "src/main/service/management-handoff.electron.ts")

const cliEntry = path.join(repoRoot, "packages/cli/src/index.ts")

const hostFixture = path.join(repoRoot, "packages/server/test/fixture/s4-1b-host.ts")

const MARKER = "ELECTRON_S4_1B_EVIDENCE="

const EVIDENCE_MARKER = "S4_1B_EVIDENCE="

const EvidenceSchema = Schema.Struct({
  lock: Schema.Boolean,
  userData: Schema.String,
  pid: Schema.Number,
  mode: Schema.String,
  handshake: Schema.Struct({
    ok: Schema.Boolean,
    reason: Schema.optional(Schema.String),
    leaseID: Schema.optional(Schema.String),
  }),
  secondHandshake: Schema.Struct({ ok: Schema.Boolean, reason: Schema.optional(Schema.String) }),
  forgedIdentity: Schema.optional(Schema.Struct({ ok: Schema.Boolean, reason: Schema.optional(Schema.String) })),
  serverIdentity: Schema.optional(Schema.Struct({ ok: Schema.Boolean, reason: Schema.optional(Schema.String) })),
  bindingStatus: Schema.Number,
  bindingPackages: Schema.Number,
  bindingActive: Schema.Array(Schema.String),
  wrongReadProofStatus: Schema.optional(Schema.Number),
  read: Schema.optional(Schema.Unknown),
  wResult: Schema.optional(Schema.Unknown),
  unclassifiedResult: Schema.optional(Schema.Unknown),
  missingToken: Schema.optional(Schema.Unknown),
  readKeyAsExecution: Schema.optional(Schema.Unknown),
  secondCall: Schema.optional(Schema.Unknown),
  revokedBindingStatus: Schema.optional(Schema.Number),
  revokedExecution: Schema.optional(Schema.Unknown),
  closedAfterClose: Schema.Boolean,
  rehandshakeAfterClose: Schema.Struct({
    ok: Schema.Boolean,
    reason: Schema.optional(Schema.String),
    newLease: Schema.optional(Schema.Boolean),
  }),
  cliAdopt: Schema.optional(
    Schema.Struct({
      readStatus: Schema.Number,
      afterRestart: Schema.Struct({
        ok: Schema.Boolean,
        reason: Schema.optional(Schema.String),
        newInstance: Schema.optional(Schema.Boolean),
      }),
    }),
  ),
})

function decodeEvidence(text: string) {
  const line = text.split("\n").find((entry) => entry.startsWith(MARKER))

  if (!line) throw new Error("missing evidence marker:\n" + text)

  return Schema.decodeUnknownSync(Schema.fromJsonString(EvidenceSchema))(line.slice(MARKER.length))
}

function buildElectronLayout(root: string) {
  const binary = path.join(root, "electron")
  cpSync(path.join(electronDist, "electron"), binary)
  chmodSync(binary, 0o755)

  for (const entry of readdirSync(electronDist)) {
    if (entry === "electron" || entry === "resources") continue
    symlinkSync(path.join(electronDist, entry), path.join(root, entry))
  }

  const resources = path.join(root, "resources")
  mkdirSync(resources)
  cpSync(path.join(electronDist, "resources", "default_app.asar"), path.join(resources, "default_app.asar"))

  return binary
}

async function buildFixture(dir: string) {
  const built = await Bun.build({
    entrypoints: [fixtureEntry],
    outdir: dir,
    target: "node",
    format: "esm",
    naming: "fixture.mjs",
    external: ["electron"],
  })

  if (!built.success) throw new Error(built.logs.map((log) => log.message).join("\n"))

  return path.join(dir, "fixture.mjs")
}

function startElectron(input: {
  readonly binary: string
  readonly script: string
  readonly env: Record<string, string | undefined>
}) {
  const allowUnsandboxedDev = process.env.OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV === "1"
  const args = [...(allowUnsandboxedDev ? ["--no-sandbox"] : []), "--disable-gpu", input.script]
  const needsXvfb = process.platform === "linux" && !process.env.DISPLAY && Bun.which("xvfb-run") !== null
  const cmd = needsXvfb ? ["xvfb-run", "-a", input.binary, ...args] : [input.binary, ...args]
  const env = { ...input.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(cmd[0], cmd.slice(1), { cwd: desktopDir, env })
  let stdout = ""
  let stderr = ""
  child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")))
  child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")))
  const exited = new Promise<number>((resolve) => child.once("close", (code) => resolve(code ?? 1)))

  return {
    child,
    exited,
    stdout: () => stdout,
    stderr: () => stderr,
  }
}

async function availablePort(): Promise<number> {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const port = server.port

  if (port === undefined) throw new Error("no port")
  await server.stop(true)

  return port
}

/** The fixture controller grants the child it launched, using kernel identity rather than a hello. */
async function admitElectron(
  host: ChildProcess,
  launched: ChildProcess,
  binary: string,
  script: string,
  handoff: string,
) {
  const peer = await waitFor(
    async () => {
      const descendants = (pid: number): number[] => {
        const children = readFileSync("/proc/" + pid + "/task/" + pid + "/children", "utf8")
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map(Number)

        return [pid, ...children.flatMap(descendants)]
      }

      if (launched.pid === undefined) throw new Error("missing Electron PID")

      for (const pid of descendants(launched.pid)) {
        const base = "/proc/" + pid

        if (readlinkSync(base + "/exe") !== realpathSync(binary)) continue

        const argv = readFileSync(base + "/cmdline", "utf8")
          .split("\0")
          .filter(Boolean)

        if (!argv.includes(script) || argv.some((arg) => arg.startsWith("--type="))) continue
        const stat = readFileSync(base + "/stat", "utf8")

        const startTime =
          "proc:" +
          stat
            .slice(stat.lastIndexOf(")") + 2)
            .trim()
            .split(/\s+/)[19]

        return { pid, uid: process.getuid?.(), executable: realpathSync(binary), argv, startTime }
      }

      return undefined
    },
    10_000,
    "launched Electron identity",
  )

  host.stdin?.write("admit " + JSON.stringify(peer) + "\n")
  await waitFor(
    async () =>
      (await Bun.file(handoff + ".admitted")
        .text()
        .catch(() => "")) === String(peer.pid)
        ? true
        : undefined,
    10_000,
    "host admission",
  )
  launched.stdin?.write("admitted\n")
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs: number, label: string): Promise<T> {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    const value = await read().catch(() => undefined)

    if (value !== undefined) return value
    await Bun.sleep(100)
  }

  throw new Error("timed out waiting for " + label)
}

const RegistrationSchema = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  url: Schema.String,
  pid: Schema.Number,
  password: Schema.String,
})

type Registration = typeof RegistrationSchema.Type

const parseRegistration = Schema.decodeUnknownOption(Schema.fromJsonString(RegistrationSchema))

const HostHandoffSchema = Schema.Struct({
  pid: Schema.Number,
  url: Schema.String,
  password: Schema.String,
  instance: Schema.String,
  now: Schema.optional(Schema.Number),
  lease: Schema.optional(
    Schema.Struct({
      instance: Schema.String,
      leaseID: Schema.String,
      readKey: Schema.String,
      executionKey: Schema.String,
      directories: Schema.Array(Schema.String),
      expiresAt: Schema.Number,
    }),
  ),
  recovery: Schema.NullOr(
    Schema.Struct({
      targets: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
  registrationFile: Schema.String,
  project: Schema.String,
  digest: Schema.String,
  grants: Schema.Array(Schema.String),
})

type HostHandoff = typeof HostHandoffSchema.Type

const parseHostHandoff = Schema.decodeUnknownOption(Schema.fromJsonString(HostHandoffSchema))

async function waitReady(serviceFile: string, pid: number): Promise<Registration> {
  return await waitFor(
    async () => {
      const text = await Bun.file(serviceFile)
        .text()
        .catch(() => undefined)

      const decoded = text === undefined ? undefined : parseRegistration(text)
      const value = decoded?._tag === "Some" ? decoded.value : undefined

      if (!value || value.pid !== pid) return undefined

      const response = await fetch(new URL("/api/info", value.url), {
        headers: { authorization: "Basic " + Buffer.from(`omnixa:${value.password}`).toString("base64") },
      }).catch(() => undefined)

      return response?.ok ? value : undefined
    },
    45_000,
    "service ready",
  )
}

function killAndWait(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))
  child.kill(signal)
  const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000)

  return exited.finally(() => clearTimeout(timeout))
}

async function seedHost(root: string, data: string) {
  const project = path.join(root, "project")
  await Bun.write(path.join(project, "manifest.json"), JSON.stringify(hostManifest))
  await Bun.write(path.join(project, "server/index.mjs"), hostServerEntry(path.join(project, "calls")))
  const { buildDirectoryArchive } = await import("@omnixa/plugin/package-source")
  const { PackageDatabase } = await import("@omnixa/plugin/package-database")
  const { targetKey } = await import("@omnixa/plugin/package-store")
  const { Location } = await import("@omnixa/schema/location")
  const { createHash } = await import("node:crypto")
  const projectID = createHash("sha1").update(`directory:${project}`).digest("hex")
  const archive = await buildDirectoryArchive(project)
  const digest = archive.preview.contentDigest
  const database = PackageDatabase.open({ data, channel: "local", version: "test" })

  try {
    const location = Schema.decodeUnknownSync(Location.PublicInfo)({
      directory: project,
      project: { id: projectID, directory: project, canonical: project },
    })

    database.confirmRoot({ root: project, projectID: location.project.id, canonical: project, operation: "op-root" })
    database.approve({
      target: location,
      id: hostManifest.id,
      version: hostManifest.version,
      digest,
      capabilities: hostManifest.capabilities,
      source: "test",
      operation: "op-approve",
    })

    const command = (action: "install" | "enable", before: LocalPackage.Selection | null): LocalPackage.Command => ({
      id: hostManifest.id,
      version: hostManifest.version,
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

    return { digest, project, targetKey: targetKey(location) }
  } finally {
    database.close()
  }
}

const hostManifest = {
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

function hostServerEntry(log: string) {
  return `import { appendFile } from "node:fs/promises"
import { Option, Schema } from "effect"
export default {
  id: "acme.pool.server",
  async setup(ctx) {
    const method = { input: Schema.Unknown, output: Schema.Number }
    const definition = { id: "acme.pool.rpc", methods: { read: method, increment: method, other: method }, events: {} }
    let count = 0
    const handlers = {
      read: async () => { await appendFile(${JSON.stringify(log)}, "read\\n"); return count },
      increment: async () => { await appendFile(${JSON.stringify(log)}, "increment\\n"); return ++count },
      other: async () => { await appendFile(${JSON.stringify(log)}, "other\\n"); return 0 },
    }
    const registration = await ctx.rpc.register(definition, handlers)
    return async () => { if (registration) await registration.dispose() }
  },
}
`
}

export async function verifyManagementHandoff() {
  expect(existsSync(electronDist)).toBe(true)
  expect(existsSync(fixtureEntry)).toBe(true)
  const buildDir = mkdtempSync(path.join(os.tmpdir(), "omnixa-s4-1b-electron-"))

  try {
    const script = await buildFixture(path.join(buildDir, "build"))
    const binary = buildElectronLayout(path.join(buildDir, "electron"))

    const electronEnv = (root: string, extra: Record<string, string>) => ({
      ...process.env,
      FIXTURE_BUN: process.execPath,
      HOME: root,
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_STATE_HOME: path.join(root, "state"),
      ...extra,
    })

    // ---- Part 1: real CLI ordinary service ----
    const cliRoot = path.join(buildDir, "cli")
    const project = path.join(cliRoot, "project")
    mkdirSync(project, { recursive: true })
    mkdirSync(path.join(cliRoot, "config"), { recursive: true })
    const port = await availablePort()
    writeFileSync(path.join(cliRoot, "config", "service-local.json"), JSON.stringify({ port }))
    const entry = path.join(cliRoot, "omnixa.ts")
    writeFileSync(entry, `import ${JSON.stringify(cliEntry)}\n`)
    // Seed one confirmed root so the ordinary service's lease has a readable binding target. No package is
    // selected or approved, so recovery activates nothing and execution policy stays empty.
    {
      const { PackageDatabase } = await import("@omnixa/plugin/package-database")

      const database = PackageDatabase.open({
        data: path.join(cliRoot, "data", "omnixa"),
        channel: "local",
        version: "local",
      })

      try {
        database.confirmRoot({
          root: project,
          projectID: `project:${project}`,
          canonical: project,
          operation: "root",
        })
      } finally {
        database.close()
      }
    }

    const cliEnv = Object.fromEntries(
      Object.entries(
        isolatedEnv(cliRoot, {
          OMNIXA_PACKAGE_PILOT: undefined,
          OMNIXA_TEST_HOME: cliRoot,
          // Mirrors a real Desktop test-root launch: the CLI inherits the Desktop root so the service can
          // derive the same userData path the Desktop singleton lock lives in.
          OMNIXA_DESKTOP_TEST_ROOT: cliRoot,
          HOME: cliRoot,
          XDG_STATE_HOME: path.join(cliRoot, "state"),
          XDG_DATA_HOME: path.join(cliRoot, "data"),
          XDG_CONFIG_HOME: path.join(cliRoot, "xdg-config"),
          XDG_CACHE_HOME: path.join(cliRoot, "cache"),
        }),
      ).filter((item): item is [string, string] => item[1] !== undefined),
    )

    const spawnCli = () =>
      spawn(process.execPath, [entry, "serve", "--service"], { env: cliEnv, stdio: ["ignore", "ignore", "pipe"] })

    const serviceFile = path.join(cliRoot, "state", "omnixa", "service-local.json")
    const restartRequest = path.join(buildDir, "restart-request")
    const restartFile = path.join(buildDir, "restart.json")
    const first = spawnCli()
    const firstPID = first.pid

    if (firstPID === undefined) throw new Error("first service did not start")
    let second: ChildProcess | undefined
    let cliRun: ReturnType<typeof startElectron> | undefined

    try {
      await waitReady(serviceFile, firstPID)
      cliRun = startElectron({
        binary,
        script,
        env: electronEnv(cliRoot, {
          S4_ROOT: cliRoot,
          S4_MODE: "cli",
          S4_SERVICE_FILE: serviceFile,
          S4_RESTART_FILE: restartFile,
          S4_RESTART_REQUEST: restartRequest,
          S4_PROJECT_ROOT: project,
        }),
      })
      // Wait until the first handshake and denial checks finished, then replace the service process.
      await waitFor(
        async () => {
          if (cliRun?.child.exitCode !== null && cliRun?.child.exitCode !== undefined)
            throw new Error("electron exited early: " + cliRun.stderr() + "\nSTDOUT: " + cliRun.stdout())

          return (await Bun.file(restartRequest).exists()) ? true : undefined
        },
        25_000,
        "restart request",
      ).catch((cause: unknown) => {
        throw new Error(
          String(cause) + "\nELECTRON STDERR: " + cliRun?.stderr() + "\nELECTRON STDOUT: " + cliRun?.stdout(),
          { cause },
        )
      })
      await killAndWait(first, "SIGKILL")
      // The replacement binds the same loopback URL: same URL, different service instance and lease.
      writeFileSync(path.join(cliRoot, "config", "service-local.json"), JSON.stringify({ port }))
      second = spawnCli()
      const secondPID = second.pid

      if (secondPID === undefined) throw new Error("replacement service did not start")
      const secondInfo = await waitReady(serviceFile, secondPID)
      writeFileSync(restartFile, JSON.stringify(secondInfo))
      const code = await cliRun.exited
      const stdout = cliRun.stdout()
      const stderr = cliRun.stderr()
      expect(code, "CLI Electron fixture exited " + code + "\n" + stderr).toBe(0)
      const evidence = decodeEvidence(stdout)
      expect(evidence.mode).toBe("cli")
      expect(evidence.lock).toBe(true)
      expect(evidence.handshake).toEqual({ ok: false, reason: "desktop_identity_unverified" })
      expect(evidence.secondHandshake).toEqual({ ok: false, reason: "desktop_identity_unverified" })
      expect(evidence.bindingStatus).toBe(401)
      expect(evidence.bindingPackages).toBe(-1)
      expect(evidence.closedAfterClose).toBe(false)
      expect(evidence.rehandshakeAfterClose).toEqual({ ok: false, reason: "desktop_identity_unverified" })
      expect(evidence.cliAdopt).toEqual({
        readStatus: 401,
        afterRestart: { ok: false, reason: "desktop_identity_unverified", newInstance: true },
      })
      console.log(EVIDENCE_MARKER + JSON.stringify({ label: "cli", ...evidence }))
    } finally {
      if (cliRun && cliRun.child.exitCode === null) cliRun.child.kill("SIGKILL")
      await killAndWait(first, "SIGKILL")

      if (second) await killAndWait(second, "SIGKILL")
    }

    // ---- Part 2: first-party offline host in real lease mode ----
    const hostRoot = path.join(buildDir, "host")
    mkdirSync(path.join(hostRoot, "project"), { recursive: true })
    const data = path.join(hostRoot, "data")
    const seeded = await seedHost(hostRoot, data)
    const registrationFile = path.join(hostRoot, "state", "omnixa", "service.json")
    mkdirSync(path.dirname(registrationFile), { recursive: true })
    const handoffPath = path.join(hostRoot, "handoff.json")
    const policy = [{ packageID: hostManifest.id, digest: seeded.digest, rpcID: "acme.pool.rpc", methods: ["read"] }]

    const hostEnv = {
      ...process.env,
      OMNIXA_PACKAGE_PILOT: undefined,
      HOME: hostRoot,
      OMNIXA_TEST_HOME: hostRoot,
      OMNIXA_DESKTOP_TEST_ROOT: hostRoot,
      XDG_CACHE_HOME: path.join(hostRoot, "cache"),
      XDG_CONFIG_HOME: path.join(hostRoot, "xdg-config"),
      XDG_DATA_HOME: data,
      XDG_STATE_HOME: path.join(hostRoot, "state"),
      OMNIXA_CONFIG_DIR: path.join(hostRoot, "config"),
      OMNIXA_CONFIG_CONTENT: "{}",
      OMNIXA_DB: path.join(hostRoot, "omnixa.db"),
      OMNIXA_DISABLE_FILEWATCHER: "true",
      OMNIXA_DISABLE_MODELS_FETCH: "true",
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: path.join(hostRoot, "transpiler-cache"),
    }

    const host = spawn(
      process.execPath,
      [
        hostFixture,
        "serve",
        "--service",
        data,
        "local",
        "test",
        handoffPath,
        "lease",
        registrationFile,
        JSON.stringify([JSON.stringify([seeded.targetKey, hostManifest.id, seeded.digest])]),
        JSON.stringify(policy),
        "",
      ],
      { cwd: repoRoot, env: hostEnv, stdio: ["pipe", "ignore", "pipe"] },
    )

    let hostErr = ""
    host.stderr?.on("data", (chunk: Buffer) => (hostErr += chunk.toString("utf8")))
    let hostRun: ReturnType<typeof startElectron> | undefined

    try {
      const handoffText = await waitFor(
        async () => {
          const text = await Bun.file(handoffPath)
            .text()
            .catch(() => undefined)

          return text !== undefined && text.includes("registrationFile") ? text : undefined
        },
        40_000,
        "host handoff",
      )

      const decodedHandoff = parseHostHandoff(handoffText)

      if (Option.isNone(decodedHandoff)) throw new Error("host handoff invalid: " + handoffText + "\n" + hostErr)
      const handoff: HostHandoff = decodedHandoff.value
      expect(handoff.registrationFile).toBe(registrationFile)

      if (!handoff.recovery?.targets.length)
        throw new Error("host recovery missing: " + JSON.stringify(handoff.recovery))
      hostRun = startElectron({
        binary,
        script,
        env: electronEnv(hostRoot, {
          S4_ROOT: hostRoot,
          S4_MODE: "host",
          S4_SERVICE_FILE: handoffPath,
        }),
      })
      await admitElectron(host, hostRun.child, binary, script, handoffPath)
      const code = await hostRun.exited
      const stdout = hostRun.stdout()
      const stderr = hostRun.stderr()
      expect(code, "Host Electron fixture exited " + code + "\n" + stderr + "\n" + hostErr).toBe(0)
      const evidence = decodeEvidence(stdout)
      expect(evidence.mode).toBe("host")
      expect(evidence.lock).toBe(true)
      expect(evidence.handshake.ok).toBe(true)
      expect(evidence.secondHandshake).toEqual({ ok: false, reason: "lease_active" })
      expect(evidence.forgedIdentity).toEqual({ ok: false, reason: "desktop_identity_unverified" })
      expect(evidence.serverIdentity).toEqual({ ok: false, reason: "server_identity_unverified" })
      expect(evidence.bindingStatus).toBe(200)
      expect(evidence.bindingPackages).toBe(1)
      expect(evidence.wrongReadProofStatus).toBe(401)
      expect(evidence.read).toEqual({ status: 200, body: { output: 0 } })
      expect(evidence.secondCall).toMatchObject({ status: 400, body: { type: "rpc.management_unauthorized" } })
      expect(evidence.wResult).toMatchObject({ status: 400, body: { type: "rpc.management_forbidden" } })
      expect(evidence.unclassifiedResult).toMatchObject({ status: 400, body: { type: "rpc.management_forbidden" } })
      expect(evidence.missingToken).toMatchObject({
        status: 400,
        body: { type: "rpc.management_authorization_required" },
      })
      expect(evidence.readKeyAsExecution).toMatchObject({ status: 400, body: { type: "rpc.management_unauthorized" } })
      expect(evidence.revokedBindingStatus).toBe(401)
      expect(evidence.revokedExecution).toMatchObject({
        status: 400,
        body: { type: "rpc.management_authorization_required" },
      })
      expect(evidence.closedAfterClose).toBe(true)
      expect(evidence.rehandshakeAfterClose).toEqual({ ok: true, newLease: true })
      // Handler call log: exactly one read; no increment/other.
      const calls = readFileSync(path.join(seeded.project, "calls"), "utf8").split("\n").filter(Boolean)
      expect(calls).toEqual(["read"])
      // The grant list stays in the handoff file only for the parent; the Electron child never reads it.
      expect(handoff.grants).toEqual([JSON.stringify([seeded.targetKey, hostManifest.id, seeded.digest])])

      // A fresh Electron process (Desktop restart) re-establishes a new lease with the same host.
      hostRun = startElectron({
        binary,
        script,
        env: electronEnv(hostRoot, {
          S4_ROOT: hostRoot,
          S4_MODE: "host",
          S4_SERVICE_FILE: handoffPath,
        }),
      })
      await admitElectron(host, hostRun.child, binary, script, handoffPath)
      const restartCode = await hostRun.exited
      const restartStdout = hostRun.stdout()
      const restartStderr = hostRun.stderr()
      expect(restartCode, "Restarted Electron fixture exited " + restartCode + "\n" + restartStderr).toBe(0)
      const restartEvidence = decodeEvidence(restartStdout)
      expect(restartEvidence.lock).toBe(true)
      expect(restartEvidence.handshake.ok).toBe(true)
      expect(restartEvidence.handshake.leaseID).not.toBe(evidence.handshake.leaseID)
      expect(restartEvidence.read).toEqual({ status: 200, body: { output: 0 } })
      const callsAfterRestart = readFileSync(path.join(seeded.project, "calls"), "utf8").split("\n").filter(Boolean)
      expect(callsAfterRestart).toEqual(["read", "read"])
      console.log(EVIDENCE_MARKER + JSON.stringify({ label: "host", ...evidence }))
      console.log(EVIDENCE_MARKER + JSON.stringify({ label: "host-restart", ...restartEvidence }))
    } finally {
      if (hostRun && hostRun.child.exitCode === null) hostRun.child.kill("SIGKILL")
      await killAndWait(host)
    }
  } finally {
    rmSync(buildDir, { recursive: true, force: true })
  }
}
