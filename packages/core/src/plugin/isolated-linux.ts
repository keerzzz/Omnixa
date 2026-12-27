export * as IsolatedLinux from "./isolated-linux.js"

import { spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat, readFile, readdir, readlink, realpath, stat } from "node:fs/promises"
import path from "node:path"

const marker = Buffer.from("OMNIXA_S01_SEALED_V1\n")
const controllers = { "memory.max": "536870912", "memory.swap.max": "0", "pids.max": "64", "cpu.max": "100000 100000" }
const namespaces = ["user", "mnt", "pid", "net", "ipc", "uts", "cgroup"] as const

export interface TrustedProgram {
  readonly path: string
  readonly sha256: string
}

/** Exact host-frozen inventory. Neither this inventory nor a runtime path comes from a plugin. */
export interface ReadonlyTree {
  readonly directory: string
  readonly files: readonly { readonly path: string; readonly sha256: string }[]
}

export interface Input {
  readonly systemdRun: TrustedProgram
  readonly systemctl: TrustedProgram
  readonly bubblewrap: TrustedProgram
  readonly launcher: TrustedProgram
  readonly image: ReadonlyTree
  readonly installation: ReadonlyTree
  readonly entry: string
  /** Rechecks the owning package/activation authority. Exceptions trigger immediate teardown. */
  readonly assertCurrent: () => void
}

export interface Transport {
  readonly stdin: { readonly write: (bytes: Uint8Array) => Promise<void> }
  readonly stdout: AsyncIterable<Uint8Array>
  readonly exited: Promise<{ readonly code: number | null; readonly signal: string | null }>
  readonly terminate: (reason: string) => Promise<void>
  readonly evidence: {
    readonly unit: string
    readonly pid: number
    readonly cgroup: string
    readonly limits: typeof controllers
  }
}

export class IsolationUnavailable extends Error {
  constructor(readonly reason: "platform" | "resources" | "scope" | "startup" | "runtime" | "revoked" | "io") {
    super("server_isolation_unavailable")
  }
}

/** Builds a fixed deny-by-default filesystem/process invocation without starting any process. */
export async function prepareLinuxSandbox(input: Input) {
  if (process.platform !== "linux" || process.arch !== "x64" || !process.getuid || process.getuid() === 0)
    throw new IsolationUnavailable("platform")
  input.assertCurrent()
  await Promise.all([
    requireProgram(input.systemdRun),
    requireProgram(input.systemctl),
    requireProgram(input.bubblewrap),
    requireProgram(input.launcher),
    requireTree(input.image),
    requireTree(input.installation),
  ]).catch(() => {
    throw new IsolationUnavailable("resources")
  })
  requireRelative(input.entry)
  if (
    !input.installation.files.some((file) => file.path === input.entry) ||
    !["runtime/bun", "runtime/bootstrap.mjs", "runtime/seal.so"].every((file) =>
      input.image.files.some((entry) => entry.path === file),
    ) ||
    input.image.files.some(
      (file) => !/^(runtime|lib|lib64)\//.test(file.path) && !/^dev\/(null|zero|random|urandom)$/.test(file.path),
    ) ||
    input.installation.directory === input.image.directory
  )
    throw new IsolationUnavailable("resources")
  const unit = `omnixa-plugin-${randomUUID()}.scope`
  const environment = {
    PATH: "/usr/bin:/bin",
    XDG_RUNTIME_DIR: `/run/user/${process.getuid()}`,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${process.getuid()}/bus`,
  }
  const bubblewrap = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-pid",
    "--unshare-net",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup",
    "--disable-userns",
    "--assert-userns-disabled",
    "--hostname",
    "omnixa-plugin",
    "--cap-drop",
    "ALL",
    "--ro-bind",
    input.image.directory,
    "/",
    "--ro-bind",
    input.installation.directory,
    "/install",
    "--proc",
    "/proc",
    "--remount-ro",
    "/proc",
    ...["null", "zero", "random", "urandom"].flatMap((device) => ["--dev-bind", `/dev/${device}`, `/dev/${device}`]),
    "--perms",
    "0700",
    "--size",
    "67108864",
    "--tmpfs",
    "/tmp",
    "--clearenv",
    "--setenv",
    "HOME",
    "/home",
    "--setenv",
    "TMPDIR",
    "/tmp",
    "--setenv",
    "PATH",
    "/runtime",
    "--setenv",
    "LANG",
    "C",
    "--setenv",
    "PWD",
    "/install",
    "--chdir",
    "/install",
    "--seccomp",
    "3",
    "--",
    "/runtime/bun",
    "--no-env-file",
    "--no-macros",
    "/runtime/bootstrap.mjs",
    `/install/${input.entry}`,
  ]
  input.assertCurrent()
  return {
    unit,
    environment,
    args: [
      "--user",
      "--scope",
      "--quiet",
      "--collect",
      `--unit=${unit}`,
      "-p",
      "MemoryMax=512M",
      "-p",
      "MemorySwapMax=0",
      "-p",
      "TasksMax=64",
      "-p",
      "CPUQuota=100%",
      "-p",
      "CPUQuotaPeriodSec=100ms",
      "--",
      input.launcher.path,
      unit,
      input.bubblewrap.path,
      ...bubblewrap,
    ],
  }
}

/** Linux x64 candidate carrier. No plugin receives a gate until concrete kernel state passes. */
export async function launch(input: Input): Promise<Transport> {
  const plan = await prepareLinuxSandbox(input)
  const child = spawn(input.systemdRun.path, plan.args, {
    cwd: input.image.directory,
    env: plan.environment,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  })
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.once("error", () => resolve({ code: 78, signal: null }))
    child.once("close", (code, signal) => resolve({ code, signal }))
  })
  const initial = child.pid ? await startTime(child.pid).catch(() => undefined) : undefined
  let cgroup: string | undefined
  let stop: Promise<void> | undefined
  const terminate = (_reason: string) => {
    stop ??= (async () => {
      // The random unit is unique to this launch; systemd targets the entire cgroup, including threads.
      await command(
        input.systemctl.path,
        ["--user", "kill", "--kill-whom=all", "--signal=SIGKILL", plan.unit],
        plan.environment,
      ).catch(() => undefined)
      if (child.pid && initial && (await startTime(child.pid).catch(() => undefined)) === initial) child.kill("SIGKILL")
      await deadline(exited, 2_000, "runtime")
      if (cgroup) await waitForEmptyScope(cgroup)
    })()
    return stop
  }
  let stderrBytes = 0
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBytes += chunk.byteLength
    if (stderrBytes > 65_536) void terminate("stderr_limit").catch(() => undefined)
  })
  child.stdin.on("error", () => {
    void terminate("stdin_closed").catch(() => undefined)
  })
  const write = (bytes: Uint8Array) =>
    new Promise<void>((resolve, reject) => {
      if (stop || child.stdin.destroyed || !child.stdin.writable) return reject(new IsolationUnavailable("io"))
      child.stdin.write(bytes, (error) => (error ? reject(new IsolationUnavailable("io")) : resolve()))
    })
  try {
    const output = child.stdout[Symbol.asyncIterator]()
    const prefix = await deadline(readMarker(output), 10_000, "startup")
    const group = (
      await command(
        input.systemctl.path,
        ["--user", "show", plan.unit, "--property=ControlGroup", "--value"],
        plan.environment,
      )
    ).trim()
    if (!group.startsWith("/") || !group.endsWith(`/${plan.unit}`) || group.includes(".."))
      throw new IsolationUnavailable("scope")
    const directory = path.join("/sys/fs/cgroup", group)
    cgroup = directory
    const runtime = await verifyRuntime(directory, input.image.directory)
    input.assertCurrent()
    // Recheck the frozen content after namespace creation and before the bootstrap may import the entry.
    await Promise.all([requireTree(input.image), requireTree(input.installation)])
    input.assertCurrent()
    await write(Uint8Array.of(1))
    const monitor = setInterval(() => {
      void (async () => {
        input.assertCurrent()
        if ((await startTime(runtime.pid)) !== runtime.startTime) throw new IsolationUnavailable("runtime")
        await requireControllers(directory)
      })().catch(() => terminate("revoked").catch(() => undefined))
    }, 250)
    monitor.unref()
    void exited.finally(() => clearInterval(monitor))
    return {
      stdin: { write },
      stdout: {
        async *[Symbol.asyncIterator]() {
          if (prefix.byteLength) yield prefix
          for (;;) {
            const next = await output.next()
            if (next.done) return
            yield Buffer.from(next.value)
          }
        },
      },
      exited,
      terminate,
      evidence: { unit: plan.unit, pid: runtime.pid, cgroup: directory, limits: controllers },
    }
  } catch (error) {
    await terminate("startup_failed").catch(() => undefined)
    if (error instanceof IsolationUnavailable) throw error
    throw new IsolationUnavailable("startup")
  }
}

function requireRelative(file: string) {
  if (
    !file ||
    file.includes("\\") ||
    file.includes("\0") ||
    path.posix.isAbsolute(file) ||
    file.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new IsolationUnavailable("resources")
}

async function digest(file: string) {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest("hex")
}

async function requireProgram(program: TrustedProgram) {
  const info = await lstat(program.path)
  if (
    !path.isAbsolute(program.path) ||
    (await realpath(program.path)) !== program.path ||
    !info.isFile() ||
    !(info.mode & 0o111) ||
    info.mode & 0o6022 ||
    !/^[a-f0-9]{64}$/.test(program.sha256) ||
    (await digest(program.path)) !== program.sha256
  )
    throw new IsolationUnavailable("resources")
}

async function requireTree(tree: ReadonlyTree) {
  if (
    !path.isAbsolute(tree.directory) ||
    (await realpath(tree.directory)) !== tree.directory ||
    tree.directory === "/" ||
    new Set(tree.files.map((file) => file.path)).size !== tree.files.length
  )
    throw new IsolationUnavailable("resources")
  tree.files.forEach((file) => {
    requireRelative(file.path)
    if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw new IsolationUnavailable("resources")
  })
  const found: string[] = []
  async function visit(directory: string) {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.mode & 0o222) throw new IsolationUnavailable("resources")
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await visit(file)
        continue
      }
      const info = await lstat(file)
      const relative = path.relative(tree.directory, file).split(path.sep).join("/")
      const expected = tree.files.find((item) => item.path === relative)
      if (!info.isFile() || info.mode & 0o6222 || !expected || (await digest(file)) !== expected.sha256)
        throw new IsolationUnavailable("resources")
      found.push(relative)
    }
  }
  await visit(tree.directory)
  if (found.length !== tree.files.length) throw new IsolationUnavailable("resources")
}

async function readMarker(output: AsyncIterator<unknown>) {
  const chunks: Buffer[] = []
  let length = 0
  while (length < marker.byteLength) {
    const item = await output.next()
    if (item.done || !(item.value instanceof Uint8Array)) throw new IsolationUnavailable("startup")
    const value = Buffer.from(item.value)
    chunks.push(value)
    length += value.byteLength
    if (length > marker.byteLength + 262_144) throw new IsolationUnavailable("startup")
  }
  const value = Buffer.concat(chunks)
  if (!value.subarray(0, marker.byteLength).equals(marker)) throw new IsolationUnavailable("startup")
  return value.subarray(marker.byteLength)
}

async function requireControllers(directory: string) {
  for (const [file, expected] of Object.entries(controllers))
    if ((await readFile(path.join(directory, file), "utf8")).trim() !== expected)
      throw new IsolationUnavailable("scope")
}

async function waitForEmptyScope(directory: string) {
  const end = Date.now() + 2_000
  for (;;) {
    const events = await readFile(path.join(directory, "cgroup.events"), "utf8").catch((error: unknown) => {
      // A cgroup containing live processes cannot be removed; systemd may collect an empty scope.
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return "populated 0\n"
      throw new IsolationUnavailable("runtime")
    })
    if (/^populated 0$/m.test(events)) return
    if (Date.now() >= end) throw new IsolationUnavailable("runtime")
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function verifyRuntime(directory: string, image: string) {
  await requireControllers(directory)
  const binary = await stat(path.join(image, "runtime/bun"), { bigint: true })
  const pids = (await readFile(path.join(directory, "cgroup.procs"), "utf8")).trim().split(/\s+/).map(Number)
  const candidates = (
    await Promise.all(
      pids.map(async (pid) => {
        if (!Number.isSafeInteger(pid) || pid <= 1) return undefined
        const current = await stat(`/proc/${pid}/exe`, { bigint: true }).catch(() => undefined)
        return current?.dev === binary.dev && current.ino === binary.ino ? pid : undefined
      }),
    )
  ).filter((pid) => pid !== undefined)
  if (candidates.length !== 1) throw new IsolationUnavailable("runtime")
  const pid = candidates[0]
  const started = await startTime(pid)
  const status = await readFile(`/proc/${pid}/status`, "utf8")
  if (
    !/^NoNewPrivs:\s+1$/m.test(status) ||
    !/^Seccomp:\s+2$/m.test(status) ||
    !/^Seccomp_filters:\s+([2-9]|[1-9][0-9]+)$/m.test(status) ||
    !/^CapEff:\s+0+$/m.test(status)
  )
    throw new IsolationUnavailable("runtime")
  for (const name of namespaces) {
    if ((await readlink(`/proc/${pid}/ns/${name}`)) === (await readlink(`/proc/self/ns/${name}`)))
      throw new IsolationUnavailable("runtime")
  }
  const environment = (await readFile(`/proc/${pid}/environ`)).toString("utf8").split("\0").filter(Boolean).sort()
  if (
    JSON.stringify(environment) !==
      JSON.stringify(["HOME=/home", "LANG=C", "PATH=/runtime", "PWD=/install", "TMPDIR=/tmp"].sort()) ||
    (await startTime(pid)) !== started
  )
    throw new IsolationUnavailable("runtime")
  return { pid, startTime: started }
}

async function startTime(pid: number) {
  const value = await readFile(`/proc/${pid}/stat`, "utf8")
  const fields = value.slice(value.lastIndexOf(")") + 2).split(" ")
  if (!/^[0-9]+$/.test(fields[19] ?? "") || ["Z", "X", "x"].includes(fields[0]))
    throw new IsolationUnavailable("runtime")
  return fields[19]
}

function deadline<A>(promise: Promise<A>, timeout: number, reason: IsolationUnavailable["reason"]): Promise<A> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new IsolationUnavailable(reason)), timeout)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function command(executable: string, args: readonly string[], env: Record<string, string>) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(executable, args, { env, stdio: ["ignore", "pipe", "ignore"] })
    const timer = setTimeout(() => {
      child.kill("SIGKILL")
      reject(new IsolationUnavailable("scope"))
    }, 2_000)
    const chunks: Buffer[] = []
    let length = 0
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.byteLength
      if (length > 8_192) {
        child.kill("SIGKILL")
        return
      }
      chunks.push(chunk)
    })
    child.once("error", () => {
      clearTimeout(timer)
      reject(new IsolationUnavailable("scope"))
    })
    child.once("close", (code) => {
      clearTimeout(timer)
      if (code !== 0 || length > 8_192) return reject(new IsolationUnavailable("scope"))
      resolve(Buffer.concat(chunks).toString("utf8"))
    })
  })
}
