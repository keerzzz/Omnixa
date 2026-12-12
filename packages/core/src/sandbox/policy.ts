export * as SandboxPolicy from "./policy.js"

import path from "path"
import { Document, type DocumentOrigin, type Entry } from "@omnixa/schema/config"
import type { ConfigSandbox } from "@omnixa/schema/config/sandbox"
import type { ManagedPolicy } from "../managed-policy.js"
import { Wildcard } from "../util/wildcard.js"

export const DEFAULT_DENY_READ = [
  "~/.ssh",
  "~/.ssh/**",
  "~/.aws",
  "~/.aws/**",
  "~/.gnupg",
  "~/.gnupg/**",
  "~/.config/gh",
  "~/.config/gh/**",
  "**/.env",
  "**/.env.*",
  "**/*.pem",
] as const

export const DEFAULT_ENV_DENY_PATTERNS = [
  "*_API_KEY",
  "*_TOKEN",
  "*_SECRET",
  "*_PASSWORD",
  "*_CREDENTIAL",
  "*_CREDENTIALS",
  "AWS_*",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "NPM_TOKEN",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
] as const

const MINIMAL_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TZ",
  "AGENT",
  "AI_AGENT",
  "OMNIXA",
  "OMNIXA_TERMINAL",
  "OMNIXA_SESSION_ID",
])

export interface Effective {
  readonly mode: ConfigSandbox.Mode
  readonly bwrapPath?: string
  readonly allowHostFallback: boolean
  readonly managedLocked: boolean
  readonly filesystem: {
    readonly denyRead: readonly string[]
    readonly allowRead: readonly string[]
    readonly allowWrite: readonly string[]
    readonly denyWrite: readonly string[]
  }
  readonly network: {
    readonly mode: ConfigSandbox.NetworkMode
    readonly allowedDomains: readonly string[]
    readonly deniedDomains: readonly string[]
    readonly strictAllowlist: boolean
  }
  readonly env: {
    readonly inherit: ConfigSandbox.EnvInherit
    readonly allowNames: readonly string[]
    readonly denyPatterns: readonly string[]
  }
}

export interface LinuxGlobWarning {
  readonly pattern: string
  readonly reason: string
}

const MODE_RANK: Record<ConfigSandbox.Mode, number> = {
  off: 0,
  "workspace-write": 1,
  "read-only": 2,
}

const NETWORK_RANK: Record<ConfigSandbox.NetworkMode, number> = {
  unrestricted: 0,
  allowlist: 1,
  none: 2,
}

const ENV_RANK: Record<ConfigSandbox.EnvInherit, number> = {
  all: 0,
  filtered: 1,
  minimal: 2,
}

const OFF_POLICY: Effective = {
  mode: "off",
  allowHostFallback: true,
  managedLocked: false,
  filesystem: {
    denyRead: [],
    allowRead: [],
    allowWrite: [],
    denyWrite: [],
  },
  network: {
    mode: "unrestricted",
    allowedDomains: [],
    deniedDomains: [],
    strictAllowlist: false,
  },
  env: {
    inherit: "all",
    allowNames: [],
    denyPatterns: [],
  },
}

const ENABLED_DEFAULTS: Effective = {
  mode: "workspace-write",
  allowHostFallback: false,
  managedLocked: false,
  filesystem: {
    denyRead: [...DEFAULT_DENY_READ],
    allowRead: [],
    allowWrite: [],
    denyWrite: [],
  },
  network: {
    mode: "allowlist",
    allowedDomains: [],
    deniedDomains: [],
    strictAllowlist: false,
  },
  env: {
    inherit: "filtered",
    allowNames: [],
    denyPatterns: [...DEFAULT_ENV_DENY_PATTERNS],
  },
}

const TRUSTED_ORIGINS = new Set<DocumentOrigin>(["wellknown", "global", "explicit", "content"])

function dedupe(items: readonly string[]) {
  return Array.from(new Set(items.filter((item) => item.length > 0)))
}

function intersect(base: readonly string[], candidate: readonly string[]) {
  const allowed = new Set(candidate.map((item) => item.toLowerCase()))
  return base.filter((item) => allowed.has(item.toLowerCase()))
}

function isTrustedDocument(entry: Document, globalConfigDir?: string) {
  if (entry.origin !== undefined) return TRUSTED_ORIGINS.has(entry.origin)
  if (!entry.path) return true
  if (!globalConfigDir) return false
  const normalizedPath = slash(path.resolve(entry.path))
  const normalizedGlobal = slash(path.resolve(globalConfigDir)).replace(/\/+$/, "")
  return normalizedPath === normalizedGlobal || normalizedPath.startsWith(`${normalizedGlobal}/`)
}

function applyTrusted(base: Effective | undefined, incoming: ConfigSandbox.Info, managedLocked: boolean): Effective {
  const mode = incoming.mode ?? base?.mode ?? "workspace-write"
  if (mode === "off" && !base) {
    return {
      ...OFF_POLICY,
      bwrapPath: incoming.bwrapPath,
      allowHostFallback: incoming.allowHostFallback ?? true,
      managedLocked,
      filesystem: {
        denyRead: dedupe(incoming.filesystem?.denyRead ?? []),
        allowRead: dedupe(incoming.filesystem?.allowRead ?? []),
        allowWrite: dedupe(incoming.filesystem?.allowWrite ?? []),
        denyWrite: dedupe(incoming.filesystem?.denyWrite ?? []),
      },
      network: {
        mode: incoming.network?.mode ?? "unrestricted",
        allowedDomains: dedupe(incoming.network?.allowedDomains ?? []),
        deniedDomains: dedupe(incoming.network?.deniedDomains ?? []),
        strictAllowlist: incoming.network?.strictAllowlist ?? false,
      },
      env: {
        inherit: incoming.env?.inherit ?? "all",
        allowNames: dedupe(incoming.env?.allowNames ?? []),
        denyPatterns: dedupe(incoming.env?.denyPatterns ?? []),
      },
    }
  }
  const seed = base && base.mode !== "off" ? base : ENABLED_DEFAULTS
  return {
    mode,
    bwrapPath: incoming.bwrapPath ?? base?.bwrapPath,
    allowHostFallback: incoming.allowHostFallback ?? seed.allowHostFallback,
    managedLocked: base?.managedLocked === true || managedLocked,
    filesystem: {
      denyRead: dedupe([...seed.filesystem.denyRead, ...(incoming.filesystem?.denyRead ?? [])]),
      allowRead: dedupe(incoming.filesystem?.allowRead ?? seed.filesystem.allowRead),
      allowWrite: dedupe(incoming.filesystem?.allowWrite ?? seed.filesystem.allowWrite),
      denyWrite: dedupe([...seed.filesystem.denyWrite, ...(incoming.filesystem?.denyWrite ?? [])]),
    },
    network: {
      mode: incoming.network?.mode ?? seed.network.mode,
      allowedDomains: dedupe(incoming.network?.allowedDomains ?? seed.network.allowedDomains),
      deniedDomains: dedupe([...seed.network.deniedDomains, ...(incoming.network?.deniedDomains ?? [])]),
      strictAllowlist: incoming.network?.strictAllowlist ?? seed.network.strictAllowlist,
    },
    env: {
      inherit: incoming.env?.inherit ?? seed.env.inherit,
      allowNames: dedupe(incoming.env?.allowNames ?? seed.env.allowNames),
      denyPatterns: dedupe([...seed.env.denyPatterns, ...(incoming.env?.denyPatterns ?? [])]),
    },
  }
}

/** Monotonic tightening: repository config can only restrict a base policy, never loosen it. */
function tighten(base: Effective, incoming: ConfigSandbox.Info): Effective {
  const incomingMode = incoming.mode ?? base.mode
  const nextMode = MODE_RANK[incomingMode] >= MODE_RANK[base.mode] ? incomingMode : base.mode
  const seed = base.mode === "off" && nextMode !== "off" ? ENABLED_DEFAULTS : base

  const incomingNetworkMode = incoming.network?.mode ?? seed.network.mode
  const nextNetworkMode =
    NETWORK_RANK[incomingNetworkMode] >= NETWORK_RANK[seed.network.mode] ? incomingNetworkMode : seed.network.mode

  const incomingEnvInherit = incoming.env?.inherit ?? seed.env.inherit
  const nextEnvInherit =
    ENV_RANK[incomingEnvInherit] >= ENV_RANK[seed.env.inherit] ? incomingEnvInherit : seed.env.inherit

  const nextAllowRead =
    incoming.filesystem?.allowRead !== undefined && seed.filesystem.allowRead.length > 0
      ? intersect(seed.filesystem.allowRead, incoming.filesystem.allowRead)
      : seed.filesystem.allowRead

  const nextAllowWrite =
    incoming.filesystem?.allowWrite !== undefined && seed.filesystem.allowWrite.length > 0
      ? intersect(seed.filesystem.allowWrite, incoming.filesystem.allowWrite)
      : seed.filesystem.allowWrite

  const nextAllowedDomains =
    incoming.network?.allowedDomains !== undefined && seed.network.allowedDomains.length > 0
      ? intersect(seed.network.allowedDomains, incoming.network.allowedDomains)
      : seed.network.allowedDomains

  const nextEnvAllowNames =
    incoming.env?.allowNames !== undefined && seed.env.allowNames.length > 0
      ? intersect(seed.env.allowNames, incoming.env.allowNames)
      : seed.env.allowNames

  return {
    mode: nextMode,
    // Never honor repository-supplied bwrapPath.
    bwrapPath: base.bwrapPath,
    allowHostFallback: incoming.allowHostFallback === false ? false : seed.allowHostFallback && base.allowHostFallback,
    managedLocked: base.managedLocked,
    filesystem: {
      denyRead: dedupe([...seed.filesystem.denyRead, ...(incoming.filesystem?.denyRead ?? [])]),
      allowRead: nextAllowRead,
      allowWrite: nextAllowWrite,
      denyWrite: dedupe([...seed.filesystem.denyWrite, ...(incoming.filesystem?.denyWrite ?? [])]),
    },
    network: {
      mode: nextNetworkMode,
      allowedDomains: nextAllowedDomains,
      deniedDomains: dedupe([...seed.network.deniedDomains, ...(incoming.network?.deniedDomains ?? [])]),
      strictAllowlist: seed.network.strictAllowlist || incoming.network?.strictAllowlist === true,
    },
    env: {
      inherit: nextEnvInherit,
      allowNames: nextEnvAllowNames,
      denyPatterns: dedupe([...seed.env.denyPatterns, ...(incoming.env?.denyPatterns ?? [])]),
    },
  }
}

/**
 * Resolve effective sandbox policy with strict trust precedence:
 * Organization (ManagedPolicy) > User global/explicit/wellknown/content > Repository (monotonic tightening only).
 */
export function resolve(
  entries: readonly Entry[],
  managed?: ManagedPolicy.State,
  options?: { readonly globalConfigDir?: string },
): Effective {
  const docs = entries.filter(
    (entry): entry is Document => entry.type === "document" && entry.info.sandbox !== undefined,
  )
  const trustedDocs = docs.filter((entry) => isTrustedDocument(entry, options?.globalConfigDir))
  const projectDocs = docs.filter((entry) => !isTrustedDocument(entry, options?.globalConfigDir))

  let current: Effective | undefined
  for (const doc of trustedDocs) {
    if (!doc.info.sandbox) continue
    current = applyTrusted(current, doc.info.sandbox, false)
  }

  // Managed organization policy always outranks user and repository configuration.
  if (managed?.sandbox) {
    current = current
      ? tighten({ ...current, managedLocked: true }, managed.sandbox)
      : applyTrusted(undefined, managed.sandbox, true)
    // If managed explicitly sets a mode, bwrapPath, or allowHostFallback, enforce it as ceiling.
    if (managed.sandbox.bwrapPath !== undefined) current = { ...current, bwrapPath: managed.sandbox.bwrapPath }
    if (managed.sandbox.allowHostFallback === false) current = { ...current, allowHostFallback: false }
    current = { ...current, managedLocked: true }
  }

  let effective = current ?? OFF_POLICY
  for (const doc of projectDocs) {
    if (!doc.info.sandbox) continue
    effective = tighten(effective, doc.info.sandbox)
  }

  return effective
}

export function shouldSandboxProcess(policy: Effective) {
  return policy.mode !== "off" || policy.env.inherit !== "all" || policy.env.denyPatterns.length > 0
}

export function hasNetworkPolicy(policy: Effective) {
  return policy.network.mode !== "unrestricted" || policy.network.deniedDomains.length > 0
}

export function slash(value: string) {
  return value.replaceAll("\\", "/")
}

export function expandHome(pattern: string, home: string) {
  const normalizedHome = slash(path.resolve(home)).replace(/\/+$/, "")
  if (pattern === "~") return normalizedHome
  if (pattern.startsWith("~/") || pattern.startsWith("~\\")) return `${normalizedHome}/${slash(pattern.slice(2))}`
  return slash(pattern)
}

function normalizePath(target: string) {
  return slash(path.resolve(target)).replace(/\/+$/, "") || "/"
}

function globToRegex(pattern: string) {
  let out = "^"
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?"
          i += 2
          continue
        }
        out += ".*"
        i++
        continue
      }
      out += "[^/]*"
      continue
    }
    if (ch === "?") {
      out += "[^/]"
      continue
    }
    if ("\\^$+?.()|[]{}".includes(ch)) {
      out += `\\${ch}`
      continue
    }
    out += ch
  }
  out += "$"
  return new RegExp(out)
}

export function matchesPathPattern(
  absolutePath: string,
  pattern: string,
  workspaceRoots: readonly string[],
  home: string,
) {
  const target = normalizePath(absolutePath)
  const expanded = expandHome(pattern, home).replace(/\/+$/, "")
  if (!expanded) return false

  // Exact prefix match when pattern has no wildcard characters.
  if (!expanded.includes("*") && !expanded.includes("?")) {
    const candidates = path.isAbsolute(expanded)
      ? [normalizePath(expanded)]
      : workspaceRoots.map((root) => normalizePath(path.resolve(root, expanded)))
    return candidates.some((candidate) => target === candidate || target.startsWith(`${candidate}/`))
  }

  if (path.isAbsolute(expanded)) {
    return globToRegex(expanded).test(target)
  }

  // Relative glob pattern matches either workspace-relative path or any subpath anywhere.
  const regex = globToRegex(expanded)
  if (regex.test(target.replace(/^\/+/, ""))) return true
  return workspaceRoots.some((root) => {
    const normalizedRoot = normalizePath(root)
    if (target !== normalizedRoot && !target.startsWith(`${normalizedRoot}/`)) return false
    const relative = target.slice(normalizedRoot.length).replace(/^\/+/, "")
    return regex.test(relative)
  })
}

export function isReadDenied(absolutePath: string, workspaceRoots: readonly string[], policy: Effective, home: string) {
  if (policy.filesystem.denyRead.length === 0) return false
  return policy.filesystem.denyRead.some((pattern) => matchesPathPattern(absolutePath, pattern, workspaceRoots, home))
}

export function isWriteAllowed(
  absolutePath: string,
  workspaceRoots: readonly string[],
  policy: Effective,
  home: string,
) {
  if (policy.mode === "off") {
    return !policy.filesystem.denyWrite.some((pattern) =>
      matchesPathPattern(absolutePath, pattern, workspaceRoots, home),
    )
  }
  if (policy.mode === "read-only") return false
  if (isReadDenied(absolutePath, workspaceRoots, policy, home)) return false
  if (policy.filesystem.denyWrite.some((pattern) => matchesPathPattern(absolutePath, pattern, workspaceRoots, home))) {
    return false
  }
  const target = normalizePath(absolutePath)
  const inWorkspace = workspaceRoots.some((root) => {
    const normalizedRoot = normalizePath(root)
    return target === normalizedRoot || target.startsWith(`${normalizedRoot}/`)
  })
  if (inWorkspace) return true
  return policy.filesystem.allowWrite.some((pattern) => matchesPathPattern(absolutePath, pattern, workspaceRoots, home))
}

export function normalizeHostname(hostname: string) {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "")
}

export function matchesDomainPattern(hostname: string, pattern: string) {
  const host = normalizeHostname(hostname)
  const rule = normalizeHostname(pattern)
  if (!host || !rule) return false
  if (rule.startsWith("*.")) {
    const suffix = rule.slice(2)
    return host === suffix || host.endsWith(`.${suffix}`)
  }
  return Wildcard.match(host, rule)
}

export type DomainDecision = {
  readonly effect: "allow" | "ask" | "deny"
  readonly reason?: string
}

export function evaluateDomain(hostname: string, policy: Effective): DomainDecision {
  const host = normalizeHostname(hostname)
  if (!host) return { effect: "deny", reason: "Invalid target hostname" }
  if (policy.network.deniedDomains.some((pattern) => matchesDomainPattern(host, pattern))) {
    return { effect: "deny", reason: `Domain '${host}' is denied by sandbox network policy` }
  }
  if (policy.network.mode === "unrestricted") return { effect: "allow" }
  if (policy.network.mode === "none") {
    return { effect: "deny", reason: "Outbound network access is disabled by sandbox policy" }
  }
  if (policy.network.allowedDomains.some((pattern) => matchesDomainPattern(host, pattern))) {
    return { effect: "allow" }
  }
  if (policy.network.strictAllowlist) {
    return { effect: "deny", reason: `Domain '${host}' is not in sandbox strictAllowlist` }
  }
  return { effect: "ask", reason: `Domain '${host}' requires sandbox network approval` }
}

export function scrubEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  policy: Effective,
): Record<string, string> {
  const allowSet = new Set(policy.env.allowNames)
  const denyPatterns = policy.env.denyPatterns
  const matchesDeny = (key: string) => denyPatterns.some((pattern) => Wildcard.match(key, pattern))

  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (policy.env.inherit === "all") {
      if (matchesDeny(key)) continue
      result[key] = value
      continue
    }
    if (policy.env.inherit === "minimal") {
      if (!MINIMAL_ENV_KEYS.has(key) && !allowSet.has(key)) continue
      if (matchesDeny(key)) continue
      result[key] = value
      continue
    }
    // filtered mode: keep everything except denied patterns, unless explicitly allowlisted
    if (!allowSet.has(key) && matchesDeny(key)) continue
    result[key] = value
  }
  return result
}

/**
 * Identify denyRead glob patterns whose leading segment contains a wildcard,
 * which Linux bubblewrap cannot deterministically mask across arbitrary directories at spawn time.
 */
export function linuxGlobWarnings(policy: Effective, home: string): readonly LinuxGlobWarning[] {
  const warnings: LinuxGlobWarning[] = []
  for (const raw of policy.filesystem.denyRead) {
    const expanded = expandHome(raw, home)
    const stripped = expanded.replace(/^\/+/, "")
    const firstSegment = stripped.split("/")[0] ?? ""
    if (firstSegment.includes("*") || firstSegment.includes("?")) {
      warnings.push({
        pattern: raw,
        reason:
          "Leading-segment wildcard cannot be bound globally by Linux bwrap at spawn time; masked inside workspace and enforced in FileAccess/ripgrep",
      })
    }
  }
  return warnings
}

/** Convert denyRead rules into ripgrep `--glob=!<pattern>` arguments relative to `cwd`. */
export function ripgrepExcludes(policy: Effective, cwd: string, home: string): readonly string[] {
  if (policy.filesystem.denyRead.length === 0) return []
  const normalizedCwd = normalizePath(cwd)
  const globs: string[] = []
  for (const raw of policy.filesystem.denyRead) {
    const expanded = expandHome(raw, home).replace(/\/+$/, "")
    if (!expanded) continue
    if (!path.isAbsolute(expanded)) {
      globs.push(`!${expanded}`)
      continue
    }
    if (expanded === normalizedCwd || expanded.startsWith(`${normalizedCwd}/`)) {
      const rel = expanded.slice(normalizedCwd.length).replace(/^\/+/, "")
      if (rel) {
        globs.push(`!${rel}`)
        if (!rel.endsWith("/**") && !rel.includes("*")) globs.push(`!${rel}/**`)
      }
    }
  }
  return dedupe(globs)
}
