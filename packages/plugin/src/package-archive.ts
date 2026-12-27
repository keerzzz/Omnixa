import { Uint8ArrayReader, ZipReader } from "@zip.js/zip.js"
import { Option, Schema } from "effect"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { SkillAsset } from "@omnixa/schema/skill-asset"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { parseDocument } from "yaml"
import { createHash } from "node:crypto"
import { compileFunction } from "node:vm"

const archiveLimit = GuiExtension.archiveLimit
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.Manifest))

export class ArchiveError extends Error {
  constructor(
    readonly code: "tooLarge" | "invalidArchive" | "invalidManifest" | "invalidPath" | "missingEntry" | "invalidModule",
    options?: ErrorOptions & { message?: string },
  ) {
    super(options?.message ?? code, options)
  }
}

const decodeLocal = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.LocalPackage), {
  onExcessProperty: "error",
})
const entryLimit = 4_096
const manifestByteLimit = 65_536

/** Reads and validates an extension archive before anything replaces a working installation. */
export async function inspectArchive(
  data: Uint8Array,
  mode: "preview" | "legacyInstall" | "documents" = "documents",
  mainImportAllowed?: (name: string) => boolean,
  approvedDigest?: string | readonly string[],
) {
  if (data.byteLength > archiveLimit) throw new ArchiveError("tooLarge")

  const bytes = new Uint8Array(data)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ArchiveError("invalidArchive")
  const contentDigest = createHash("sha256").update(bytes).digest("hex")

  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })

  return read(reader, mode, mainImportAllowed, GuiExtension.isApprovedDigest(contentDigest, approvedDigest))
    .then((archive) => ({ ...archive, contentDigest }))
    .catch((error: unknown) => {
      if (error instanceof ArchiveError) throw error
      throw new ArchiveError("invalidArchive", { cause: error })
    })
    .finally(() => reader.close())
}

async function read(
  reader: ZipReader<Uint8Array>,
  mode: "preview" | "legacyInstall" | "documents",
  mainImportAllowed: ((name: string) => boolean) | undefined,
  approved: boolean,
) {
  const entries = await reader.getEntries()

  if (entries.length > entryLimit || entries.reduce((total, entry) => total + entry.uncompressedSize, 0) > archiveLimit)
    throw new ArchiveError("tooLarge")

  const paths = entries.map((entry) =>
    archivePath(entry.directory ? entry.filename.replace(/\/$/, "") : entry.filename),
  )

  if (new Set(paths).size !== paths.length) throw new ArchiveError("invalidPath")
  // Only the preview IPC lists every path. Existing GUI installs may contain longer ancillary names.
  if (
    mode !== "legacyInstall" &&
    entries.some((entry) => !entry.directory && entry.filename.length > GuiExtension.pathLimit)
  )
    throw new ArchiveError("invalidPath")
  const metadata = entries.find((entry) => entry.filename === "manifest.json" && !entry.directory)

  if (!metadata?.getData || metadata.uncompressedSize > manifestByteLimit) throw new ArchiveError("invalidManifest")
  let manifestBytes = 0
  const manifestData = await readBoundedBytes(metadata, (count) => {
    manifestBytes += count
    if (manifestBytes > manifestByteLimit) throw new ArchiveError("invalidManifest")
  })
  const json = manifestData.toString("utf8")
  const gui = decodeManifest(json)
  const decoded = mode === "legacyInstall" ? gui : Option.orElse(gui, () => decodeLocal(json))

  if (decoded._tag === "None") throw new ArchiveError("invalidManifest")
  const manifest = decoded.value
  const local = manifest.schema === "omnixa.local-package/1" ? manifest : undefined
  if (
    mode === "documents" &&
    (!local ||
      local.main ||
      ((local.renderer || local.imports || local.server || local.style || local.management) &&
        !(approved && GuiExtension.executableKind(local))))
  )
    throw new ArchiveError("invalidManifest")
  const entrypoints = [
    manifest.renderer,
    manifest.main,
    manifest.style,
    local?.server?.entry,
    ...(local?.server?.files ?? []),
    ...(local?.assets.map((asset) => asset.path) ?? []),
  ]
    .filter((path) => path !== undefined)
    .map(archivePath)
  if (
    local &&
    (!entrypoints.length ||
      new Set(entrypoints).size !== entrypoints.length ||
      entrypoints.includes("manifest.json") ||
      !!local.renderer !== !!local.imports ||
      (local.style && !local.renderer) ||
      (local.management && (!local.server || (local.management.page !== undefined && !local.renderer))))
  )
    throw new ArchiveError("invalidManifest")
  if (
    manifest.schema === "omnixa.gui-extension/1" &&
    (!mainImportAllowed || !(manifest.imports.main ?? []).every(mainImportAllowed))
  )
    throw new ArchiveError("invalidModule")

  let totalBytes = 0
  const files = await Promise.all(
    entries
      .filter((entry) => !entry.directory)
      .map(async (entry) => ({
        path: entry.filename,
        data: await readBoundedBytes(entry, (count) => {
          totalBytes += count
          if (totalBytes > archiveLimit) throw new ArchiveError("tooLarge")
        }),
      })),
  )

  const contents = new Map(files.map((file) => [file.path, file.data]))
  const missing = entrypoints.find((path) => !contents.has(path))
  if (missing && mode === "legacyInstall") throw new ArchiveError("invalidManifest")
  if (missing) throw new ArchiveError("missingEntry", { message: missing })

  // Approved code is syntax-checked and statically audited for declared imports, never evaluated, during inspection.
  const broken = [manifest.renderer, manifest.main]
    .flatMap((path) => files.filter((file) => file.path === path))
    .find((file) => !compiles(file.data.toString("utf8")))

  if (broken) throw new ArchiveError("invalidModule", { message: broken.path })

  if (local?.renderer && local.imports) {
    const rendererFile = contents.get(local.renderer)
    const declared = new Set(local.imports.renderer)
    if (rendererFile) {
      const undeclared = scanBareSpecifiers(rendererFile.toString("utf8")).find((name) => !declared.has(name))
      if (undeclared) throw new ArchiveError("invalidModule", { message: `${local.renderer}: ${undeclared}` })
    }
  }

  if (local?.server) {
    const declared = new Set(local.server.imports)
    const serverPaths = [local.server.entry, ...(local.server.files ?? [])]
    for (const serverPath of serverPaths) {
      if (!/\.(?:[cm]?js|[cm]?ts)$/.test(serverPath)) continue
      const serverFile = contents.get(serverPath)
      if (!serverFile) continue
      const code = serverFile.toString("utf8")
      const undeclared = scanBareSpecifiers(code).find((name) => !declared.has(name))
      if (undeclared) throw new ArchiveError("invalidModule", { message: `${serverPath}: ${undeclared}` })
    }
  }

  const declared = new Set(["manifest.json", ...entrypoints])
  const unclassified = files.map((file) => file.path).filter((path) => !declared.has(path))
  const issues: NonNullable<GuiExtension.Preview["issues"]>[number][] = []
  if (!local) issues.push("legacy")
  if (manifest.main) issues.push("mainBlocked")
  if (local?.renderer || local?.server) issues.push("executable")
  if (unclassified.length) issues.push("unclassifiedFiles")
  if (local?.assets.some((asset) => !validAsset(asset, contents.get(asset.path)))) issues.push("invalidAsset")
  return { manifest, files, unclassified, issues }
}

// Only data is read here. The asset owner still resolves references and policy at the selected Location.
function validAsset(asset: GuiExtension.LocalPackage["assets"][number], data: Uint8Array | undefined) {
  if (!data) return false
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data)
    if (text.includes("\0")) return false
    const profile = asset.kind === "profile"
    const markdown = profile ? undefined : /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text)
    if (!profile && !markdown?.[2].trim()) return false
    const document = parseDocument(markdown?.[1] ?? text)
    if (document.errors.length || document.warnings.length) return false
    const fields: unknown = document.toJS({ maxAliasCount: 0 })
    if (profile)
      return (
        asset.path.endsWith(".yaml") &&
        Option.isSome(Schema.decodeUnknownOption(CustomProfile.Profile, { onExcessProperty: "error" })(fields))
      )
    if (asset.kind === "agent")
      return (
        asset.path.endsWith(".md") &&
        Option.isSome(Schema.decodeUnknownOption(AgentAsset.Frontmatter, { onExcessProperty: "error" })(fields))
      )
    return (
      /(^|\/)SKILL\.md$/.test(asset.path) &&
      Option.isSome(Schema.decodeUnknownOption(SkillAsset.Frontmatter, { onExcessProperty: "error" })(fields))
    )
  } catch {
    return false
  }
}

async function readBoundedBytes(
  entry: { getData?: (writer: WritableStream<Uint8Array>) => Promise<unknown> },
  onBytes: (count: number) => void,
) {
  if (!entry.getData) throw new ArchiveError("invalidArchive")
  const chunks: Uint8Array[] = []
  let aborted: ArchiveError | undefined
  await entry
    .getData(
      new WritableStream<Uint8Array>({
        write(chunk) {
          try {
            onBytes(chunk.byteLength)
          } catch (error) {
            if (error instanceof ArchiveError) aborted = error
            throw error
          }
          chunks.push(chunk)
        },
      }),
    )
    .catch((cause: unknown) => {
      if (aborted) throw aborted
      throw cause
    })

  return Buffer.concat(chunks)
}

function compiles(source: string) {
  // Compiling is the only syntax check the runtime offers, and it reports failure by throwing.
  try {
    compileFunction(source, ["require", "module", "exports"])

    return true
  } catch {
    return false
  }
}

/** Extracts bare module specifiers from static import/export/require syntax without executing code. */
export function scanBareSpecifiers(source: string): string[] {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1 ")
  const found = new Set<string>()
  const patterns = [
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s*(?:type\s+)?(?:[\s\S]*?\bfrom\s*)?["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g,
  ]
  for (const pattern of patterns) {
    let match = pattern.exec(stripped)
    while (match) {
      const specifier = match[1]
      if (specifier && !specifier.startsWith(".") && !specifier.startsWith("/")) {
        found.add(specifier)
      }
      match = pattern.exec(stripped)
    }
  }
  return [...found]
}

/** Archive paths are relative, slash-separated, and never climb out of the archive. */
export function archivePath(value: string) {
  if (
    !value ||
    value.includes("\\") ||
    value.includes(":") ||
    /[\u0000-\u001f]/.test(value) ||
    value.startsWith("/") ||
    value.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new ArchiveError("invalidPath")

  return value
}
