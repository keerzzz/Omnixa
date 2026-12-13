export * as SandboxOS from "./os.js"

import fs from "fs"
import path from "path"
import { SandboxPolicy } from "./policy.js"
import { SandboxProxy } from "./proxy.js"

export type Backend =
  | { readonly available: true; readonly kind: "bwrap" | "seatbelt"; readonly binary: string }
  | { readonly available: false; readonly reason: string }

export interface WrapInput {
  readonly backend: Extract<Backend, { readonly available: true }>
  readonly policy: SandboxPolicy.Effective
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Record<string, string>
  readonly workspaceRoots: readonly string[]
  readonly home: string
  readonly proxySocketPath?: string
  readonly proxyPort?: number
}

export interface WrappedCommand {
  readonly command: string
  readonly args: readonly string[]
  readonly env: Record<string, string>
  readonly warnings: readonly SandboxPolicy.LinuxGlobWarning[]
}

const SYSTEM_RO_MOUNTS = ["/usr", "/lib", "/lib64", "/lib32", "/bin", "/sbin", "/etc", "/opt"] as const
const MAX_MASK_ENTRIES = 4_096

export class MaskEnforcementError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SandboxMaskEnforcementError"
  }
}

function isExecutable(filepath: string) {
  try {
    fs.accessSync(filepath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function safeRealpath(target: string) {
  try {
    return fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

function safeStat(target: string) {
  try {
    // Directory identities must stay exact: rounded 64-bit inodes can silently skip masks.
    return fs.statSync(target, { bigint: true })
  } catch {
    return undefined
  }
}

const probeCache = new Map<string, { readonly ok: boolean; readonly reason?: string }>()

function probeLinuxBwrap(binary: string) {
  const cached = probeCache.get(binary)
  if (cached) return cached
  const check = Bun.spawnSync([binary, "--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "--", "/bin/true"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const result =
    check.exitCode === 0
      ? { ok: true as const }
      : {
          ok: false as const,
          reason: `Linux bubblewrap probe failed (exit ${check.exitCode}): ${new TextDecoder().decode(check.stderr).trim() || "user/network namespace creation rejected by host kernel or AppArmor"}`,
        }
  probeCache.set(binary, result)
  return result
}

export function detectBackend(policy: SandboxPolicy.Effective, platform: NodeJS.Platform = process.platform): Backend {
  if (platform === "linux") {
    const binary = policy.bwrapPath ?? Bun.which("bwrap")
    if (!binary || !isExecutable(binary)) {
      return {
        available: false,
        reason: policy.bwrapPath
          ? `Configured bwrapPath is not executable: ${policy.bwrapPath}`
          : "Linux bubblewrap (bwrap) binary was not found on PATH or trusted sandbox.bwrapPath",
      }
    }
    const probe = probeLinuxBwrap(binary)
    if (!probe.ok) {
      return { available: false, reason: probe.reason ?? "Linux bubblewrap runtime probe failed" }
    }
    return { available: true, kind: "bwrap", binary }
  }

  if (platform === "darwin") {
    const binary = "/usr/bin/sandbox-exec"
    if (isExecutable(binary)) return { available: true, kind: "seatbelt", binary }
    return { available: false, reason: "macOS sandbox-exec binary is unavailable" }
  }

  return {
    available: false,
    reason: `OS kernel sandbox is not supported on platform '${platform}' in Phase 1a`,
  }
}

function collectWorkspaceMasks(
  root: string,
  workspaceRoots: readonly string[],
  policy: SandboxPolicy.Effective,
  home: string,
) {
  const deniedRead: Array<{ readonly path: string; readonly isDir: boolean }> = []
  const deniedWrite: Array<{ readonly path: string; readonly isDir: boolean }> = []
  const visitedDirs = new Set<string>()
  const hasAnyDenyRules =
    policy.filesystem.denyRead.length > 0 ||
    (policy.mode === "workspace-write" && policy.filesystem.denyWrite.length > 0)

  if (!hasAnyDenyRules) return { deniedRead, deniedWrite }

  const walk = (dir: string) => {
    const dirStat = safeStat(dir)
    if (dirStat) {
      const dirKey = `${dirStat.dev}:${dirStat.ino}`
      if (visitedDirs.has(dirKey)) return
      visitedDirs.add(dirKey)
    }
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      throw new MaskEnforcementError(
        `Cannot scan workspace directory '${dir}' to enforce sandbox denyRead/denyWrite masks: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    for (const entry of entries) {
      if (deniedRead.length + deniedWrite.length >= MAX_MASK_ENTRIES) {
        throw new MaskEnforcementError(
          `Workspace '${root}' exceeds ${MAX_MASK_ENTRIES} sandbox denyRead/denyWrite mask entries; refusing to launch with incomplete masks.`,
        )
      }
      const full = path.join(dir, entry.name)
      const isSymlink = entry.isSymbolicLink()
      const resolved = isSymlink ? safeRealpath(full) : full
      const stat = isSymlink ? safeStat(resolved) : undefined
      const isDir = isSymlink ? (stat?.isDirectory() ?? false) : entry.isDirectory()
      if (
        SandboxPolicy.isReadDenied(full, workspaceRoots, policy, home) ||
        (isSymlink && SandboxPolicy.isReadDenied(resolved, workspaceRoots, policy, home))
      ) {
        deniedRead.push({ path: full, isDir })
        continue
      }
      if (
        policy.mode === "workspace-write" &&
        policy.filesystem.denyWrite.some(
          (pattern) =>
            SandboxPolicy.matchesPathPattern(full, pattern, workspaceRoots, home) ||
            (isSymlink && SandboxPolicy.matchesPathPattern(resolved, pattern, workspaceRoots, home)),
        )
      ) {
        deniedWrite.push({ path: full, isDir })
      }
      if (!isSymlink && isDir) walk(full)
    }
  }

  walk(root)
  return { deniedRead, deniedWrite }
}

function resolveConcretePaths(patterns: readonly string[], workspaceRoots: readonly string[], home: string) {
  const out = new Set<string>()
  for (const raw of patterns) {
    const expanded = SandboxPolicy.expandHome(raw, home)
    if (expanded.includes("*") || expanded.includes("?")) continue
    const candidates = path.isAbsolute(expanded)
      ? [expanded]
      : workspaceRoots.map((root) => path.resolve(root, expanded))
    for (const candidate of candidates) {
      const stat = safeStat(candidate)
      if (!stat) continue
      out.add(safeRealpath(candidate))
    }
  }
  return Array.from(out)
}

function isUnderAnyPrefix(target: string, prefixes: readonly string[]) {
  const normalized = SandboxPolicy.slash(target)
  return prefixes.some((prefix) => {
    const clean = SandboxPolicy.slash(prefix).replace(/\/+$/, "")
    return normalized === clean || normalized.startsWith(`${clean}/`)
  })
}

function runtimeBinaryMounts(executables: readonly string[], workspaceRoots: readonly string[]) {
  const coveredPrefixes = [...SYSTEM_RO_MOUNTS, ...workspaceRoots]
  const mounts = new Set<string>()
  for (const exe of executables) {
    if (!exe || !path.isAbsolute(exe)) continue
    const candidates = [path.resolve(exe), safeRealpath(exe)]
    for (const candidate of candidates) {
      if (!safeStat(candidate)) continue
      if (isUnderAnyPrefix(candidate, coveredPrefixes)) continue
      // Mount only the exact runtime executable file read-only so isolated $HOME or worktree caches
      // (such as .cache/bun/bin/bun) stay executable without exposing sibling files.
      mounts.add(candidate)
    }
  }
  return Array.from(mounts)
}

function buildLinuxBwrapCommand(input: WrapInput): WrappedCommand {
  const realHome = safeRealpath(input.home)
  const realCwd = safeRealpath(input.cwd)
  const realRoots = Array.from(new Set(input.workspaceRoots.map(safeRealpath)))
  const bwrapArgs: string[] = [
    "--die-with-parent",
    "--unshare-user",
    "--unshare-net",
    "--new-session",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
  ]

  // Mount standard system directories read-only.
  for (const dir of SYSTEM_RO_MOUNTS) {
    if (safeStat(dir)) bwrapArgs.push("--ro-bind", dir, dir)
  }

  // Mask $HOME with an empty tmpfs so non-workspace user credentials (~/.ssh, ~/.aws, etc.) are absent.
  bwrapArgs.push("--tmpfs", realHome)
  if (input.home !== realHome) bwrapArgs.push("--tmpfs", input.home)

  // Mount required runtime executables read-only (e.g. bun in .cache/bun/bin or ~/.nvm/.../bin)
  // when outside standard system mounts and workspace roots, only if not matched by denyRead.
  for (const runtimePath of runtimeBinaryMounts([process.execPath, input.command], realRoots)) {
    if (!SandboxPolicy.isReadDenied(runtimePath, realRoots, input.policy, realHome)) {
      bwrapArgs.push("--ro-bind", runtimePath, runtimePath)
    }
  }

  // Mount additional allowRead concrete paths (read-only, skipped if denyRead).
  for (const allowed of resolveConcretePaths(input.policy.filesystem.allowRead, realRoots, realHome)) {
    if (!SandboxPolicy.isReadDenied(allowed, realRoots, input.policy, realHome)) {
      bwrapArgs.push("--ro-bind", allowed, allowed)
    }
  }

  // Mount workspace roots (read-write in workspace-write mode, read-only in read-only mode).
  const rootBindFlag = input.policy.mode === "workspace-write" ? "--bind" : "--ro-bind"
  for (const root of realRoots) {
    if (safeStat(root)) bwrapArgs.push(rootBindFlag, root, root)
  }

  // Mount explicit allowWrite concrete paths in workspace-write mode.
  if (input.policy.mode === "workspace-write") {
    for (const allowed of resolveConcretePaths(input.policy.filesystem.allowWrite, realRoots, realHome)) {
      if (
        !SandboxPolicy.isReadDenied(allowed, realRoots, input.policy, realHome) &&
        !input.policy.filesystem.denyWrite.some((pattern) =>
          SandboxPolicy.matchesPathPattern(allowed, pattern, realRoots, realHome),
        )
      ) {
        bwrapArgs.push("--bind", allowed, allowed)
      }
    }
  }

  // Ensure cwd is mounted if outside workspaceRoots (read-only unless allowed for write).
  const cwdInRoots = realRoots.some((root) => realCwd === root || realCwd.startsWith(`${root}${path.sep}`))
  if (!cwdInRoots && safeStat(realCwd) && !SandboxPolicy.isReadDenied(realCwd, realRoots, input.policy, realHome)) {
    const cwdFlag = SandboxPolicy.isWriteAllowed(realCwd, realRoots, input.policy, realHome) ? "--bind" : "--ro-bind"
    bwrapArgs.push(cwdFlag, realCwd, realCwd)
  }

  // Overlay concrete denyRead & denyWrite masks inside mounted workspace roots.
  for (const root of realRoots) {
    const { deniedRead, deniedWrite } = collectWorkspaceMasks(root, realRoots, input.policy, realHome)
    for (const item of deniedRead) {
      if (item.isDir) {
        bwrapArgs.push("--tmpfs", item.path)
      } else {
        bwrapArgs.push("--ro-bind", "/dev/null", item.path)
      }
    }
    for (const item of deniedWrite) {
      bwrapArgs.push("--ro-bind", item.path, item.path)
    }
  }

  // Overlay explicit non-glob denyRead paths that exist outside workspace mounts.
  for (const denied of resolveConcretePaths(input.policy.filesystem.denyRead, realRoots, realHome)) {
    const stat = safeStat(denied)
    if (!stat) continue
    const underMounted = realRoots.some((root) => denied === root || denied.startsWith(`${root}${path.sep}`))
    if (underMounted) continue
    if (stat.isDirectory()) {
      bwrapArgs.push("--tmpfs", denied)
    } else {
      bwrapArgs.push("--ro-bind", "/dev/null", denied)
    }
  }

  const nextEnv: Record<string, string> = { ...input.env }
  bwrapArgs.push("--chdir", realCwd)

  if (input.proxySocketPath) {
    const bridgeRuntime = safeRealpath(process.execPath)
    bwrapArgs.push("--bind", input.proxySocketPath, SandboxProxy.SANDBOX_PROXY_SOCKET_PATH)
    nextEnv.OMNIXA_SANDBOX_PROXY_SOCK = SandboxProxy.SANDBOX_PROXY_SOCKET_PATH
    nextEnv.OMNIXA_SANDBOX_BRIDGE_CMD = JSON.stringify([input.command, ...input.args])
    bwrapArgs.push("--", bridgeRuntime, "-e", SandboxProxy.IN_SANDBOX_BRIDGE_SCRIPT)
  } else {
    bwrapArgs.push("--", input.command, ...input.args)
  }

  return {
    command: input.backend.binary,
    args: bwrapArgs,
    env: nextEnv,
    warnings: SandboxPolicy.linuxGlobWarnings(input.policy, realHome),
  }
}

function escapeSeatbelt(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')
}

function buildDarwinSeatbeltCommand(input: WrapInput): WrappedCommand {
  const realHome = safeRealpath(input.home)
  const realRoots = Array.from(new Set(input.workspaceRoots.map(safeRealpath)))
  const lines: string[] = [
    "(version 1)",
    "(deny default)",
    "(allow process*)",
    "(allow sysctl-read)",
    "(allow mach-lookup)",
    "(allow file-read*)",
  ]

  // Deny reads to explicit sensitive paths under $HOME or workspace.
  for (const denied of resolveConcretePaths(input.policy.filesystem.denyRead, realRoots, realHome)) {
    lines.push(`(deny file-read* (subpath "${escapeSeatbelt(denied)}"))`)
  }

  // Write rules: allow temp dirs and workspace roots only in workspace-write mode.
  lines.push('(allow file-write* (subpath "/tmp") (subpath "/private/tmp"))')
  if (input.policy.mode === "workspace-write") {
    for (const root of realRoots) {
      lines.push(`(allow file-write* (subpath "${escapeSeatbelt(root)}"))`)
    }
    for (const allowed of resolveConcretePaths(input.policy.filesystem.allowWrite, realRoots, realHome)) {
      lines.push(`(allow file-write* (subpath "${escapeSeatbelt(allowed)}"))`)
    }
    for (const denied of resolveConcretePaths(input.policy.filesystem.denyWrite, realRoots, realHome)) {
      lines.push(`(deny file-write* (subpath "${escapeSeatbelt(denied)}"))`)
    }
  }

  const nextEnv: Record<string, string> = { ...input.env }
  if (input.proxyPort !== undefined) {
    lines.push(`(allow network-outbound (remote ip "localhost:${input.proxyPort}"))`)
    const proxyUrl = `http://127.0.0.1:${input.proxyPort}`
    nextEnv.HTTP_PROXY = proxyUrl
    nextEnv.HTTPS_PROXY = proxyUrl
    nextEnv.ALL_PROXY = proxyUrl
    nextEnv.http_proxy = proxyUrl
    nextEnv.https_proxy = proxyUrl
    nextEnv.all_proxy = proxyUrl
  }

  return {
    command: input.backend.binary,
    args: ["-p", lines.join("\n"), "--", input.command, ...input.args],
    env: nextEnv,
    warnings: [],
  }
}

export function wrapCommand(input: WrapInput): WrappedCommand {
  if (input.backend.kind === "bwrap") return buildLinuxBwrapCommand(input)
  return buildDarwinSeatbeltCommand(input)
}
