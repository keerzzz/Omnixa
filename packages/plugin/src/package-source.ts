import { createHash } from "node:crypto"
import { compileFunction } from "node:vm"
import { spawn } from "node:child_process"
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Option, Schema, Struct } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { ArchiveError, archivePath, inspectArchive, scanBareSpecifiers } from "./package-archive.js"

const decodeSourceManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.SourcePackage), {
  onExcessProperty: "error",
})
const decodeLegacyManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.Manifest))
const hash = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex")
const fixedDate = new Date(0)

export class SourceError extends Error {
  constructor(
    readonly code:
      | "invalidSource"
      | "invalidUrl"
      | "unsupportedSource"
      | "gitFailed"
      | "gitRefNotFound"
      | "aborted"
      | "contentChanged"
      | ArchiveError["code"],
    message?: string,
    options?: ErrorOptions,
  ) {
    super(message ?? code, options)
  }
}

export function isGitCommitOid(value: string): boolean {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value.trim())
}

export function validateGitRepository(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.startsWith("-") || /[\s\u0000-\u001f]/.test(trimmed)) {
    throw new SourceError("invalidUrl", "Invalid Git repository URL")
  }
  const allowedScheme =
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("file://") ||
    trimmed.startsWith("ssh://") ||
    /^git@[a-zA-Z0-9._-]+:/.test(trimmed)
  if (!allowedScheme) {
    throw new SourceError("invalidUrl", "Unsupported Git repository scheme")
  }
  return trimmed
}

export function validateGitRef(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.startsWith("-") || /[\s\u0000-\u001f~^:?*[\\]/.test(trimmed) || trimmed.includes("..")) {
    throw new SourceError("invalidUrl", "Invalid Git ref")
  }
  return trimmed
}

export interface BuiltSourceArchive {
  readonly bytes: Uint8Array
  readonly preview: GuiExtension.Preview
  readonly sourceDigest: string
  readonly builtFromSource: boolean
}

export async function buildDirectoryArchive(
  directory: string,
  options?: { readonly signal?: AbortSignal; readonly hostVersion?: string },
): Promise<BuiltSourceArchive> {
  throwIfAborted(options?.signal)
  const rootInfo = await stat(directory).catch(() => undefined)
  if (!rootInfo?.isDirectory()) throw new SourceError("invalidSource", "Directory not found")
  const root = await realpath(directory)

  const descriptor = await readSourceDescriptor(root)
  const sourceEntries = new Map<string, Uint8Array>()
  const outputFiles = new Map<string, Uint8Array>()
  sourceEntries.set(descriptor.filename, descriptor.raw)

  if (descriptor.legacy) {
    const manifest = descriptor.legacy
    const declared = [manifest.renderer, manifest.main, manifest.style].filter((item): item is string => !!item)
    outputFiles.set("manifest.json", descriptor.raw)
    for (const rel of declared) {
      const data = await readSafeFile(root, rel)
      sourceEntries.set(rel, data)
      outputFiles.set(rel, data)
    }
    const bytes = await writeCanonicalZip(outputFiles)
    const sourceDigest = digestMap(sourceEntries)
    const inspected = await inspectAndDecorate(bytes, {
      origin: { kind: "directory", directory: root, builtFromSource: false },
      sourceDigest,
      hostVersion: options?.hostVersion,
    })
    return { bytes, preview: inspected, sourceDigest, builtFromSource: false }
  }

  const spec = descriptor.local
  if (!spec) throw new SourceError("invalidManifest")
  const hasSourceBuild = Boolean(spec.source?.renderer || spec.source?.server || spec.source?.style)
  const manifestOut: Record<string, unknown> = {
    schema: spec.schema,
    id: spec.id,
    name: spec.name,
    version: spec.version,
    hostVersion: spec.hostVersion,
    capabilities: [...spec.capabilities],
    assets: spec.assets.map((asset) => ({ kind: asset.kind, path: asset.path })),
    ...(spec.renderer ? { renderer: spec.renderer } : {}),
    ...(spec.style ? { style: spec.style } : {}),
    ...(spec.main ? { main: spec.main } : {}),
    ...(spec.imports ? { imports: { renderer: [...spec.imports.renderer] } } : {}),
    ...(spec.server
      ? {
          server: {
            id: spec.server.id,
            entry: spec.server.entry,
            ...(spec.server.protocol ? { protocol: spec.server.protocol } : {}),
            imports: [...spec.server.imports],
            ...(spec.server.files ? { files: [...spec.server.files] } : {}),
          },
        }
      : {}),
    ...(spec.management
      ? {
          management: {
            rpc: spec.management.rpc,
            ...(spec.management.page !== undefined ? { page: spec.management.page } : {}),
          },
        }
      : {}),
  }

  for (const asset of spec.assets) {
    throwIfAborted(options?.signal)
    const safePath = archivePath(asset.path)
    const data = await readSafeFile(root, safePath)
    sourceEntries.set(safePath, data)
    outputFiles.set(safePath, data)
  }

  if (spec.main) {
    const safePath = archivePath(spec.main)
    const data = await readSafeFile(root, safePath)
    sourceEntries.set(safePath, data)
    outputFiles.set(safePath, data)
  }

  if (spec.source?.style) {
    const styleSrc = archivePath(spec.source.style)
    const styleOut = archivePath(spec.style ?? "style.css")
    const data = await readSafeFile(root, styleSrc)
    sourceEntries.set(styleSrc, data)
    outputFiles.set(styleOut, data)
    manifestOut.style = styleOut
  }
  if (!spec.source?.style && spec.style) {
    const stylePath = archivePath(spec.style)
    const data = await readSafeFile(root, stylePath)
    sourceEntries.set(stylePath, data)
    outputFiles.set(stylePath, data)
  }

  if (spec.source?.renderer) {
    throwIfAborted(options?.signal)
    const rendererOut = archivePath(spec.renderer ?? "renderer.cjs")
    const allowed = new Set(spec.imports?.renderer ?? [])
    const compiled = await compileRendererSource(root, spec.source.renderer, allowed, sourceEntries)
    outputFiles.set(rendererOut, new TextEncoder().encode(compiled))
    manifestOut.renderer = rendererOut
  }
  if (!spec.source?.renderer && spec.renderer) {
    const rendererPath = archivePath(spec.renderer)
    const data = await readSafeFile(root, rendererPath)
    sourceEntries.set(rendererPath, data)
    outputFiles.set(rendererPath, data)
  }

  if (spec.source?.server) {
    throwIfAborted(options?.signal)
    if (!spec.server) throw new SourceError("invalidManifest", "source.server requires manifest.server declaration")
    const allowed = new Set(spec.server.imports)
    const built = await compileServerSource(root, spec.source.server, allowed, sourceEntries)
    for (const [outPath, content] of built.files) {
      outputFiles.set(outPath, new TextEncoder().encode(content))
    }
    const extraFiles = [...built.files.keys()].filter((file) => file !== built.entry).sort()
    manifestOut.server = {
      id: spec.server.id,
      entry: built.entry,
      ...(spec.server.protocol ? { protocol: spec.server.protocol } : {}),
      imports: [...spec.server.imports],
      ...(extraFiles.length > 0 ? { files: extraFiles } : {}),
    }
  }
  if (!spec.source?.server && spec.server) {
    const serverPaths = [spec.server.entry, ...(spec.server.files ?? [])]
    for (const rel of serverPaths) {
      const safePath = archivePath(rel)
      const data = await readSafeFile(root, safePath)
      sourceEntries.set(safePath, data)
      outputFiles.set(safePath, data)
    }
  }

  outputFiles.set("manifest.json", new TextEncoder().encode(`${JSON.stringify(manifestOut, null, 2)}\n`))
  const bytes = await writeCanonicalZip(outputFiles)
  const sourceDigest = digestMap(sourceEntries)
  const preview = await inspectAndDecorate(bytes, {
    origin: { kind: "directory", directory: root, builtFromSource: hasSourceBuild },
    sourceDigest,
    hostVersion: options?.hostVersion,
  })
  return { bytes, preview, sourceDigest, builtFromSource: hasSourceBuild }
}

export async function verifyDirectorySnapshot(directory: string, expectedSourceDigest: string): Promise<boolean> {
  try {
    const current = await buildDirectoryArchive(directory)
    return current.sourceDigest === expectedSourceDigest
  } catch {
    return false
  }
}

export async function resolveGitReference(
  repository: string,
  ref: string,
  options?: { readonly signal?: AbortSignal },
): Promise<{ readonly commit: string; readonly resolvedRef: string; readonly objectFormat: "sha1" | "sha256" }> {
  const repo = validateGitRepository(repository)
  const targetRef = validateGitRef(ref)
  const formatOf = (oid: string): "sha1" | "sha256" => (oid.length === 64 ? "sha256" : "sha1")
  if (isGitCommitOid(targetRef)) {
    const commit = targetRef.toLowerCase()
    return { commit, resolvedRef: commit, objectFormat: formatOf(commit) }
  }
  const parseLines = (output: string) =>
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [oid, name] = line.split(/\s+/)
        return { oid: oid?.toLowerCase() ?? "", name: name ?? "" }
      })
      .filter((row) => isGitCommitOid(row.oid))

  const stripPeel = (name: string) => (name.endsWith("^{}") ? name.slice(0, -3) : name)

  // Omit `--refs` and include `${targetRef}^{}` so annotated tags return their peeled commit entry.
  const output = await runGit(["ls-remote", "--tags", "--heads", repo, targetRef, `${targetRef}^{}`], {
    signal: options?.signal,
  })
  const lines = parseLines(output)
  const exact =
    lines.find((row) => row.name === `refs/tags/${targetRef}^{}`) ??
    lines.find((row) => row.name === `${targetRef}^{}`) ??
    lines.find((row) => row.name === `refs/tags/${targetRef}`) ??
    lines.find((row) => row.name === `refs/heads/${targetRef}`) ??
    lines.find((row) => row.name === targetRef)
  if (exact) {
    return {
      commit: exact.oid,
      resolvedRef: stripPeel(exact.name),
      objectFormat: formatOf(exact.oid),
    }
  }

  // Fallback for HEAD or non-branch/tag refs supported by ls-remote.
  const raw = await runGit(["ls-remote", repo, targetRef], { signal: options?.signal })
  const fallbackLines = parseLines(raw)
  const fallback =
    fallbackLines.find((row) => row.name === `${targetRef}^{}` || row.name.endsWith(`/${targetRef}^{}`)) ??
    fallbackLines.find((row) => row.name === targetRef || row.name.endsWith(`/${targetRef}`))
  if (!fallback) throw new SourceError("gitRefNotFound", `Git ref not found: ${targetRef}`)
  return {
    commit: fallback.oid,
    resolvedRef: stripPeel(fallback.name),
    objectFormat: formatOf(fallback.oid),
  }
}

export async function fetchGitArchive(
  repository: string,
  ref: string,
  options?: { readonly signal?: AbortSignal; readonly hostVersion?: string },
): Promise<BuiltSourceArchive & { readonly commit: string; readonly objectFormat: "sha1" | "sha256" }> {
  const repo = validateGitRepository(repository)
  const targetRef = validateGitRef(ref)
  const resolved = await resolveGitReference(repo, targetRef, { signal: options?.signal })
  const staging = await mkdtemp(path.join(tmpdir(), "omnixa-git-source-"))

  try {
    throwIfAborted(options?.signal)
    const repoDir = path.join(staging, "repo.git")
    const treeDir = path.join(staging, "tree")
    await mkdir(repoDir, { recursive: true })
    await mkdir(treeDir, { recursive: true })
    await runGit(["init", "--bare", "--quiet", "--template=", `--object-format=${resolved.objectFormat}`], {
      cwd: repoDir,
      signal: options?.signal,
    })
    const verifyCommit = async (missingAsNotFound: boolean) => {
      try {
        const verified = (
          await runGit(["rev-parse", "--verify", `${resolved.commit}^{commit}`], {
            cwd: repoDir,
            signal: options?.signal,
          })
        )
          .trim()
          .toLowerCase()
        if (verified !== resolved.commit) {
          throw new SourceError("contentChanged", `Git commit mismatch: expected ${resolved.commit}, got ${verified}`)
        }
      } catch (error) {
        if (error instanceof SourceError && (error.code === "aborted" || error.code === "contentChanged")) throw error
        if (missingAsNotFound) {
          throw new SourceError("gitRefNotFound", `Git commit not found: ${resolved.commit}`, { cause: error })
        }
        throw error
      }
    }
    try {
      await runGit(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", repo, resolved.commit], {
        cwd: repoDir,
        signal: options?.signal,
      })
      await verifyCommit(false)
    } catch (error) {
      if (error instanceof SourceError && (error.code === "aborted" || error.code === "contentChanged")) throw error
      // Fallback for dumb HTTP servers or remotes that disallow direct SHA fetches.
      if (isGitCommitOid(targetRef)) {
        await runGit(
          [
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            repo,
            "+refs/heads/*:refs/remotes/origin/*",
            "+refs/tags/*:refs/tags/*",
          ],
          { cwd: repoDir, signal: options?.signal },
        )
        await verifyCommit(true)
      } else {
        const fetchTarget = resolved.resolvedRef.startsWith("refs/") ? resolved.resolvedRef : targetRef
        await runGit(["fetch", "--no-tags", "--no-recurse-submodules", repo, fetchTarget], {
          cwd: repoDir,
          signal: options?.signal,
        })
        await verifyCommit(false)
      }
    }
    await extractGitTree(repoDir, resolved.commit, treeDir, options?.signal)
    const built = await buildDirectoryArchive(treeDir, {
      signal: options?.signal,
      hostVersion: options?.hostVersion,
    })
    const preview: GuiExtension.Preview = Struct.assign(built.preview, {
      origin: {
        kind: "git" as const,
        repository: repo,
        ref: targetRef,
        commit: resolved.commit,
        objectFormat: resolved.objectFormat,
        builtFromSource: built.builtFromSource,
      },
    })
    return {
      bytes: built.bytes,
      preview,
      sourceDigest: built.sourceDigest,
      builtFromSource: built.builtFromSource,
      commit: resolved.commit,
      objectFormat: resolved.objectFormat,
    }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function readSourceDescriptor(root: string): Promise<{
  filename: string
  raw: Uint8Array
  local?: GuiExtension.SourcePackage
  legacy?: GuiExtension.Manifest
}> {
  for (const candidate of ["omnixa.package.json", "manifest.json"]) {
    const filePath = path.join(root, candidate)
    const info = await lstat(filePath).catch(() => undefined)
    if (!info) continue
    const raw = await readSafeFile(root, candidate)
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw)
    const local = decodeSourceManifest(text)
    if (Option.isSome(local)) return { filename: candidate, raw, local: local.value }
    const legacy = candidate === "manifest.json" ? decodeLegacyManifest(text) : Option.none()
    if (Option.isSome(legacy)) return { filename: candidate, raw, legacy: legacy.value }
    throw new SourceError("invalidManifest", `Invalid manifest in ${candidate}`)
  }
  throw new SourceError("invalidManifest", "Missing omnixa.package.json or manifest.json")
}

async function readSafeFile(root: string, relativePath: string): Promise<Uint8Array> {
  const safe = archivePath(relativePath)
  const full = path.resolve(root, safe)
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) {
    throw new SourceError("invalidPath", safe)
  }
  const info = await lstat(full).catch(() => undefined)
  if (!info) throw new SourceError("missingEntry", safe)
  const resolved = await realpath(full)
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new SourceError("invalidPath", `Symlink escapes root: ${safe}`)
  }
  if (!info.isFile() && !(await stat(resolved)).isFile()) {
    throw new SourceError("invalidPath", safe)
  }
  return new Uint8Array(await readFile(resolved))
}

async function compileServerSource(
  root: string,
  entryRel: string,
  allowedImports: ReadonlySet<string>,
  sourceEntries: Map<string, Uint8Array>,
): Promise<{ entry: string; files: Map<string, string> }> {
  const entry = archivePath(entryRel)
  const graph = await collectModuleGraph(root, entry, allowedImports, sourceEntries, "server")
  const files = new Map<string, string>()
  const mapping = new Map<string, string>()

  for (const rel of graph.order) {
    const outPath = serverOutputPath(rel)
    mapping.set(rel, outPath)
  }

  for (const rel of graph.order) {
    const mod = graph.modules.get(rel)!
    const outPath = mapping.get(rel)!
    const js = transpileTypeScript(mod.code, rel)
    const rewritten = rewriteRelativeImports(js, mod.relativeTargets, (targetRel) => {
      const targetOut = mapping.get(targetRel)!
      const relative = path.posix.relative(path.posix.dirname(outPath), targetOut)
      return relative.startsWith(".") ? relative : `./${relative}`
    })
    files.set(outPath, rewritten)
  }

  return { entry: mapping.get(entry)!, files }
}

async function compileRendererSource(
  root: string,
  entryRel: string,
  allowedImports: ReadonlySet<string>,
  sourceEntries: Map<string, Uint8Array>,
): Promise<string> {
  const entry = archivePath(entryRel)
  const graph = await collectModuleGraph(root, entry, allowedImports, sourceEntries, "renderer")
  const factories: string[] = []
  const moduleKey = (rel: string) => `./${rel}`

  for (const rel of graph.order) {
    const mod = graph.modules.get(rel)!
    const js = transpileTypeScript(mod.code, rel)
    const keyedTargets = new Map(
      [...mod.relativeTargets.entries()].map(([spec, target]) => [spec, moduleKey(target)] as const),
    )
    const cjs = esmToCjs(js, keyedTargets)
    factories.push(`  ${JSON.stringify(moduleKey(rel))}: function(require, module, exports) {\n${cjs}\n  }`)
  }

  const bundle = [
    `"use strict";`,
    `const __hostRequire = require;`,
    `const __modules = {`,
    factories.join(",\n"),
    `};`,
    `const __cache = Object.create(null);`,
    `function __load(id) {`,
    `  if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id].exports;`,
    `  if (!Object.prototype.hasOwnProperty.call(__modules, id)) return __hostRequire(id);`,
    `  const mod = { exports: {} };`,
    `  __cache[id] = mod;`,
    `  __modules[id](__load, mod, mod.exports);`,
    `  return mod.exports;`,
    `}`,
    `module.exports = __load(${JSON.stringify(moduleKey(entry))});`,
    ``,
  ].join("\n")

  // Validate syntax without executing module body.
  try {
    compileFunction(bundle, ["require", "module", "exports"])
  } catch (error) {
    throw new SourceError("invalidModule", `Compiled renderer syntax invalid: ${entry}`, { cause: error })
  }
  return bundle
}

interface ModuleNode {
  readonly code: string
  readonly relativeTargets: ReadonlyMap<string, string>
}

async function collectModuleGraph(
  root: string,
  entry: string,
  allowedImports: ReadonlySet<string>,
  sourceEntries: Map<string, Uint8Array>,
  kind: "renderer" | "server",
): Promise<{ order: string[]; modules: Map<string, ModuleNode> }> {
  const modules = new Map<string, ModuleNode>()
  const order: string[] = []

  async function visit(rel: string) {
    if (modules.has(rel)) return
    if (/\.(?:tsx|jsx)$/i.test(rel)) {
      throw new SourceError(
        "unsupportedSource",
        `Controlled source build does not support JSX/TSX (${rel}); use pure TypeScript or import a prebuilt archive.`,
      )
    }
    if (!/\.(?:[cm]?ts|[cm]?js)$/i.test(rel)) {
      throw new SourceError("unsupportedSource", `Unsupported source file extension: ${rel}`)
    }
    const raw = await readSafeFile(root, rel)
    sourceEntries.set(rel, raw)
    const code = new TextDecoder("utf-8", { fatal: true }).decode(raw)
    const strippedCode = stripComments(code)
    const dynamicImportPattern = /\bimport\s*\(([^)]*)\)/g
    let dyn = dynamicImportPattern.exec(strippedCode)
    while (dyn) {
      const arg = dyn[1]?.trim() ?? ""
      const literal = /^["']([^"']+)["']$/.exec(arg)?.[1]
      if (!literal || kind !== "server" || literal.startsWith(".") || !allowedImports.has(literal)) {
        throw new SourceError(
          "unsupportedSource",
          `Dynamic import(${arg}) is not supported in controlled source build: ${rel}`,
        )
      }
      dyn = dynamicImportPattern.exec(strippedCode)
    }

    const bare = scanBareSpecifiers(code)
    for (const specifier of bare) {
      if (!allowedImports.has(specifier)) {
        throw new SourceError(
          "invalidModule",
          `Undeclared ${kind} import "${specifier}" in ${rel}; declare it in manifest imports.`,
        )
      }
    }

    const relativeSpecifiers = scanRelativeSpecifiers(code)
    const relativeTargets = new Map<string, string>()
    const resolvedChildren: string[] = []
    for (const specifier of relativeSpecifiers) {
      const target = await resolveRelativeModule(root, rel, specifier)
      relativeTargets.set(specifier, target)
      resolvedChildren.push(target)
    }

    modules.set(rel, { code, relativeTargets })
    for (const child of resolvedChildren) {
      await visit(child)
    }
    order.push(rel)
  }

  await visit(entry)
  return { order, modules }
}

async function resolveRelativeModule(root: string, fromRel: string, specifier: string): Promise<string> {
  const baseDir = path.posix.dirname(fromRel)
  const joined = path.posix.normalize(path.posix.join(baseDir, specifier))
  if (joined.startsWith("../") || joined === "..") {
    throw new SourceError("invalidPath", `Relative import escapes package root: ${specifier} from ${fromRel}`)
  }
  const stem = joined.replace(/\.(?:[cm]?js|[cm]?ts)$/i, "")
  const candidates = [
    joined,
    `${stem}.ts`,
    `${stem}.mts`,
    `${stem}.js`,
    `${stem}.mjs`,
    `${joined}/index.ts`,
    `${joined}/index.js`,
  ]
  for (const candidate of candidates) {
    const safe = archivePath(candidate)
    const full = path.resolve(root, safe)
    const info = await stat(full).catch(() => undefined)
    if (info?.isFile()) return safe
  }
  throw new SourceError("missingEntry", `Missing imported module "${specifier}" from ${fromRel}`)
}

function serverOutputPath(rel: string): string {
  const normalized = rel.replace(/^src\//, "").replace(/\.(?:mts|ts)$/i, ".js")
  return archivePath(`server/${normalized}`)
}

interface StripTypeScriptModule {
  stripTypeScriptTypes: (source: string, options?: { mode?: "strip" | "transform" }) => string
}

interface TypeScriptTranspileModule {
  ScriptTarget: { ESNext: number }
  ModuleKind: { ESNext: number }
  transpileModule: (
    input: string,
    options: { compilerOptions: { target: number; module: number } },
  ) => { outputText: string }
}

interface BunTranspilerGlobal {
  Bun: {
    Transpiler: new (options: { loader: "ts" }) => { transformSync: (source: string) => string }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isStripTypeScriptModule(value: unknown): value is StripTypeScriptModule {
  return isPlainObject(value) && typeof value.stripTypeScriptTypes === "function"
}

function isTypeScriptTranspileModule(value: unknown): value is TypeScriptTranspileModule {
  return (
    isPlainObject(value) &&
    typeof value.transpileModule === "function" &&
    isPlainObject(value.ScriptTarget) &&
    typeof value.ScriptTarget.ESNext === "number" &&
    isPlainObject(value.ModuleKind) &&
    typeof value.ModuleKind.ESNext === "number"
  )
}

function isBunTranspilerGlobal(value: unknown): value is BunTranspilerGlobal {
  return isPlainObject(value) && isPlainObject(value.Bun) && typeof value.Bun.Transpiler === "function"
}

function transpileTypeScript(code: string, filename: string): string {
  if (!/\.(?:mts|ts)$/i.test(filename)) return code
  const req = createRequire(import.meta.url)
  const nodeModule: unknown = req("node:module")
  if (isStripTypeScriptModule(nodeModule)) {
    return nodeModule.stripTypeScriptTypes(code, { mode: "transform" })
  }
  try {
    const ts: unknown = req("typescript")
    if (isTypeScriptTranspileModule(ts)) {
      return ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
      }).outputText
    }
  } catch {
    // Fall back to Bun.Transpiler when neither Node stripTypeScriptTypes nor TypeScript is present.
  }
  const runtimeGlobal: unknown = globalThis
  if (isBunTranspilerGlobal(runtimeGlobal)) {
    return new runtimeGlobal.Bun.Transpiler({ loader: "ts" }).transformSync(code)
  }
  throw new SourceError("unsupportedSource", "No built-in TypeScript transpiler available in this runtime")
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1 ")
}

function scanRelativeSpecifiers(code: string): string[] {
  const stripped = stripComments(code)
  const found = new Set<string>()
  const patterns = [
    /\bimport\s*(?:type\s+)?(?:[\s\S]*?\bfrom\s*)?["'](\.[^"']+)["']/g,
    /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["'](\.[^"']+)["']/g,
    /\brequire\s*\(\s*["'](\.[^"']+)["']\s*\)/g,
  ]
  for (const pattern of patterns) {
    let match = pattern.exec(stripped)
    while (match) {
      if (match[1]) found.add(match[1])
      match = pattern.exec(stripped)
    }
  }
  return [...found]
}

function rewriteRelativeImports(
  code: string,
  relativeTargets: ReadonlyMap<string, string>,
  mapTarget: (resolvedRel: string) => string,
): string {
  let out = code
  for (const [specifier, resolvedRel] of relativeTargets) {
    const replacement = mapTarget(resolvedRel)
    out = out
      .replaceAll(`"${specifier}"`, JSON.stringify(replacement))
      .replaceAll(`'${specifier}'`, JSON.stringify(replacement))
  }
  return out
}

function esmToCjs(code: string, relativeTargets: ReadonlyMap<string, string>): string {
  let out = code
  let tempIdx = 0
  const resolveId = (specifier: string) => relativeTargets.get(specifier) ?? specifier

  // Side-effect imports: import "x"
  out = out.replace(/^\s*import\s+["']([^"']+)["']\s*;?/gm, (_, spec: string) => {
    return `require(${JSON.stringify(resolveId(spec))});`
  })
  // Default + named imports: import def, { a, b as c } from "x"
  out = out.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?/gm,
    (_, defName: string, named: string, spec: string) => {
      const tmp = `__imp_${++tempIdx}`
      const bindings = parseNamedBindings(named)
      return `const ${tmp} = require(${JSON.stringify(resolveId(spec))}); const ${defName} = ${tmp} && ${tmp}.default !== undefined ? ${tmp}.default : ${tmp}; const { ${bindings} } = ${tmp};`
    },
  )
  // Namespace imports: import * as ns from "x"
  out = out.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["']\s*;?/gm,
    (_, ns: string, spec: string) => {
      return `const ${ns} = require(${JSON.stringify(resolveId(spec))});`
    },
  )
  // Named imports: import { a, b as c } from "x"
  out = out.replace(/^\s*import\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?/gm, (_, named: string, spec: string) => {
    const bindings = parseNamedBindings(named)
    return `const { ${bindings} } = require(${JSON.stringify(resolveId(spec))});`
  })
  // Default imports: import def from "x"
  out = out.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["']\s*;?/gm,
    (_, defName: string, spec: string) => {
      const tmp = `__imp_${++tempIdx}`
      return `const ${tmp} = require(${JSON.stringify(resolveId(spec))}); const ${defName} = ${tmp} && ${tmp}.default !== undefined ? ${tmp}.default : ${tmp};`
    },
  )
  // Re-export named: export { a, b as c } from "x"
  out = out.replace(/^\s*export\s+\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?/gm, (_, named: string, spec: string) => {
    const tmp = `__re_${++tempIdx}`
    const lines = named
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [from, to] = part.split(/\s+as\s+/).map((item) => item.trim())
        return `exports[${JSON.stringify(to ?? from)}] = ${tmp}[${JSON.stringify(from)}];`
      })
    return `const ${tmp} = require(${JSON.stringify(resolveId(spec))}); ${lines.join(" ")}`
  })
  // Export default function/class/expression
  out = out.replace(
    /^\s*export\s+default\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
    (_, asyncKw = "", name: string) => {
      return `${asyncKw}function ${name}`
    },
  )
  const defaultNamedFn = code.match(/^\s*export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/m)?.[1]
  out = out.replace(/^\s*export\s+default\s+/gm, "exports.default = ")
  if (defaultNamedFn) {
    out += `\nexports.default = ${defaultNamedFn};\n`
  }
  // Export const/let/var/function/class
  const exportedNames: string[] = []
  out = out.replace(
    /^\s*export\s+(const|let|var|async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/gm,
    (_, kind: string, name: string) => {
      exportedNames.push(name)
      return `${kind} ${name}`
    },
  )
  // Export { a, b as c }
  out = out.replace(/^\s*export\s+\{([^}]+)\}\s*;?/gm, (_, named: string) => {
    return named
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [from, to] = part.split(/\s+as\s+/).map((item) => item.trim())
        return `exports[${JSON.stringify(to ?? from)}] = ${from};`
      })
      .join(" ")
  })
  if (exportedNames.length > 0) {
    out += `\n${exportedNames.map((name) => `exports[${JSON.stringify(name)}] = ${name};`).join("\n")}\n`
  }
  return out
}

function parseNamedBindings(raw: string): string {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [from, to] = part.split(/\s+as\s+/).map((item) => item.trim())
      return to ? `${from}: ${to}` : from
    })
    .join(", ")
}

async function writeCanonicalZip(files: ReadonlyMap<string, Uint8Array>): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { zip64: false })
  const sorted = [...files.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  for (const [filePath, data] of sorted) {
    await writer.add(filePath, new Uint8ArrayReader(data), {
      lastModDate: fixedDate,
      level: 0,
    })
  }
  return writer.close()
}

function digestMap(files: ReadonlyMap<string, Uint8Array>): string {
  const sorted = [...files.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  const digest = createHash("sha256")
  for (const [filePath, data] of sorted) {
    digest.update(filePath)
    digest.update("\0")
    digest.update(hash(data))
    digest.update("\n")
  }
  return digest.digest("hex")
}

async function inspectAndDecorate(
  bytes: Uint8Array,
  meta: {
    origin: GuiExtension.SourceOrigin
    sourceDigest: string
    hostVersion?: string
  },
): Promise<GuiExtension.Preview> {
  const inspected = await inspectArchive(bytes, "preview")
  const issues = [...inspected.issues]
  if (
    meta.hostVersion &&
    inspected.manifest.schema === "omnixa.local-package/1" &&
    inspected.manifest.hostVersion !== meta.hostVersion &&
    !issues.includes("hostMismatch")
  ) {
    issues.push("hostMismatch")
  }
  return {
    manifest: inspected.manifest,
    origin: meta.origin,
    sourceDigest: meta.sourceDigest,
    issues,
    ...(inspected.unclassified.length ? { unclassified: inspected.unclassified } : {}),
    contentDigest: inspected.contentDigest,
    files: inspected.files.map((file) => ({
      path: file.path,
      byteLength: file.data.byteLength,
      digest: hash(file.data),
    })),
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new SourceError("aborted", "Operation canceled")
}

const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null"

function isolatedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    // Preserve read-only TLS CA bundle paths for corporate/proxy HTTPS while isolating all other GIT_* hooks/config.
    if (key.startsWith("GIT_") && key !== "GIT_SSL_CAINFO" && key !== "GIT_SSL_CAPATH") continue
    env[key] = value
  }
  env.GIT_CONFIG_NOSYSTEM = "1"
  env.GIT_CONFIG_SYSTEM = nullDevice
  env.GIT_CONFIG_GLOBAL = nullDevice
  env.GIT_ATTR_NOSYSTEM = "1"
  env.GIT_TERMINAL_PROMPT = "0"
  env.GIT_ASKPASS = ""
  env.SSH_ASKPASS = ""
  return env
}

/** Reads committed blobs directly from Git objects without checkout so .gitattributes smudge/process filters never run. */
async function extractGitTree(repoDir: string, commit: string, treeDir: string, signal?: AbortSignal): Promise<void> {
  const raw = await runGitBuffer(["ls-tree", "-r", "-z", commit], { cwd: repoDir, signal })
  const entries: Array<{ oid: string; relPath: string }> = []
  let start = 0
  while (start < raw.length) {
    const nul = raw.indexOf(0, start)
    const end = nul === -1 ? raw.length : nul
    if (end > start) {
      const record = raw.subarray(start, end).toString("utf8")
      const tab = record.indexOf("\t")
      if (tab !== -1) {
        const [mode, type, oid] = record.slice(0, tab).split(" ")
        const rel = record.slice(tab + 1)
        if (type === "blob" && (mode === "100644" || mode === "100755") && oid) {
          entries.push({ oid, relPath: archivePath(rel) })
        }
      }
    }
    if (nul === -1) break
    start = nul + 1
  }
  if (entries.length === 0) return

  const stdin = entries.map((entry) => entry.oid).join("\n") + "\n"
  const batch = await runGitBuffer(["cat-file", "--batch"], { cwd: repoDir, signal, stdin })
  let offset = 0
  for (const entry of entries) {
    throwIfAborted(signal)
    const nl = batch.indexOf(0x0a, offset)
    if (nl === -1) throw new SourceError("gitFailed", `Truncated git cat-file header for ${entry.relPath}`)
    const header = batch.subarray(offset, nl).toString("utf8").split(" ")
    const size = Number(header[2])
    if (header[1] !== "blob" || !Number.isInteger(size) || size < 0 || nl + 1 + size > batch.length) {
      throw new SourceError("gitFailed", `Invalid git blob header for ${entry.relPath}`)
    }
    const content = batch.subarray(nl + 1, nl + 1 + size)
    offset = nl + 1 + size + 1
    const dest = path.join(treeDir, entry.relPath)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, content)
  }
}

async function runGit(
  args: readonly string[],
  options?: { readonly cwd?: string; readonly signal?: AbortSignal },
): Promise<string> {
  return (await runGitBuffer(args, options)).toString("utf8")
}

async function runGitBuffer(
  args: readonly string[],
  options?: { readonly cwd?: string; readonly signal?: AbortSignal; readonly stdin?: string },
): Promise<Buffer> {
  throwIfAborted(options?.signal)
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      "git",
      [
        "-c",
        `core.hooksPath=${nullDevice}`,
        "-c",
        `core.attributesfile=${nullDevice}`,
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.symlinks=false",
        "-c",
        "submodule.recurse=false",
        "-c",
        "credential.helper=",
        "-c",
        "protocol.ext.allow=never",
        ...args,
      ],
      {
        cwd: options?.cwd,
        stdio:
          options?.stdin !== undefined ? (["pipe", "pipe", "pipe"] as const) : (["ignore", "pipe", "pipe"] as const),
        env: isolatedGitEnv(),
      },
    )
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk))
    if (options?.stdin !== undefined && child.stdin) {
      child.stdin.on("error", () => {})
      child.stdin.end(options.stdin)
    }

    const onAbort = () => {
      child.kill("SIGTERM")
      reject(new SourceError("aborted", "Git fetch canceled"))
    }
    options?.signal?.addEventListener("abort", onAbort, { once: true })

    child.on("error", (error) => {
      options?.signal?.removeEventListener("abort", onAbort)
      reject(new SourceError("gitFailed", error.message, { cause: error }))
    })
    child.on("close", (code) => {
      options?.signal?.removeEventListener("abort", onAbort)
      if (options?.signal?.aborted) return
      if (code !== 0) {
        const msg = Buffer.concat(stderr).toString("utf8").trim() || `git exited with code ${code}`
        reject(new SourceError("gitFailed", msg))
        return
      }
      resolve(Buffer.concat(stdout))
    })
  })
}
