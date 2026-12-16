import { createHash } from "node:crypto"
import { Uint8ArrayReader, ZipReader } from "@zip.js/zip.js"
import { Option, Schema } from "effect"
import { ArchiveError, archivePath } from "@omnixa/plugin/package-archive"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { ExtensionError } from "./error"

const entryLimit = 4_096
const manifestByteLimit = 65_536

const decodeWebPanelManifest = Schema.decodeUnknownOption(Schema.fromJsonString(GuiExtension.WebPanelManifest), {
  onExcessProperty: "error",
})

export type InspectedWebPanelFile = {
  readonly path: string
  readonly sha256: string
  readonly byteLength: number
  readonly data: Buffer
}

export type InspectedWebPanelArchive = {
  readonly manifest: GuiExtension.WebPanelManifest
  readonly contentDigest: string
  readonly files: readonly InspectedWebPanelFile[]
}

/**
 * Inspects local `omnixa.gui-extension/2` archive bytes in a single pass with zero DB writes and zero code execution.
 * Rejects URLs/non-byte inputs, freezes a private byte copy to prevent TOCTOU, rejects `main` and excess fields,
 * and computes the archive digest plus per-file sha256 hashes from the frozen bytes.
 */
export async function inspectWebPanelArchive(source: unknown): Promise<InspectedWebPanelArchive> {
  if (!(source instanceof Uint8Array))
    throw new ExtensionError("unsupportedSource", { message: "Only local archive bytes are accepted." })
  if (source.byteLength > GuiExtension.archiveLimit) throw new ExtensionError("tooLarge")

  const bytes = new Uint8Array(source)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ExtensionError("invalidArchive")

  const contentDigest = createHash("sha256").update(bytes).digest("hex")
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })

  return readWebPanelZip(reader, contentDigest)
    .catch((error: unknown) => {
      if (error instanceof ExtensionError) throw error
      if (error instanceof ArchiveError) throw new ExtensionError(error.code, { message: error.message, cause: error })
      throw new ExtensionError("invalidArchive", { cause: error })
    })
    .finally(() => reader.close())
}

async function readWebPanelZip(
  reader: ZipReader<Uint8Array>,
  contentDigest: string,
): Promise<InspectedWebPanelArchive> {
  const entries = await reader.getEntries()
  if (
    entries.length > entryLimit ||
    entries.reduce((total, entry) => total + entry.uncompressedSize, 0) > GuiExtension.archiveLimit
  )
    throw new ExtensionError("tooLarge")

  const paths = entries.map((entry) =>
    archivePath(entry.directory ? entry.filename.replace(/\/$/, "") : entry.filename),
  )
  if (new Set(paths).size !== paths.length) throw new ExtensionError("invalidPath")
  if (entries.some((entry) => !entry.directory && entry.filename.length > GuiExtension.pathLimit))
    throw new ExtensionError("invalidPath")

  const metadata = entries.find((entry) => entry.filename === "manifest.json" && !entry.directory)
  if (!metadata?.getData || metadata.uncompressedSize > manifestByteLimit) throw new ExtensionError("invalidManifest")

  let manifestBytes = 0
  const manifestData = await readBoundedBytes(metadata, (count) => {
    manifestBytes += count
    if (manifestBytes > manifestByteLimit) throw new ExtensionError("invalidManifest")
  })

  const decoded = decodeWebPanelManifest(manifestData.toString("utf8"))
  if (Option.isNone(decoded)) throw new ExtensionError("invalidManifest")

  const manifest = decoded.value
  const entry = archivePath(manifest.webPanel.entry)
  if (entry === "manifest.json") throw new ExtensionError("invalidManifest")

  let totalBytes = 0
  const files: InspectedWebPanelFile[] = await Promise.all(
    entries
      .filter((item) => !item.directory)
      .map(async (item) => {
        const data = await readBoundedBytes(item, (count) => {
          totalBytes += count
          if (totalBytes > GuiExtension.archiveLimit) throw new ExtensionError("tooLarge")
        })
        return {
          path: item.filename,
          sha256: createHash("sha256").update(data).digest("hex"),
          byteLength: data.byteLength,
          data,
        }
      }),
  )

  if (!files.some((file) => file.path === entry)) throw new ExtensionError("missingEntry", { message: entry })

  return {
    manifest: {
      ...manifest,
      capabilities: [...GuiExtension.normalizeWebPanelCapabilities(manifest.capabilities)],
    },
    contentDigest,
    files,
  }
}

async function readBoundedBytes(
  entry: { getData?: (writer: WritableStream<Uint8Array>) => Promise<unknown> },
  onBytes: (count: number) => void,
) {
  if (!entry.getData) throw new ExtensionError("invalidArchive")
  const chunks: Uint8Array[] = []
  let aborted: ExtensionError | undefined
  await entry
    .getData(
      new WritableStream<Uint8Array>({
        write(chunk) {
          try {
            onBytes(chunk.byteLength)
          } catch (error) {
            if (error instanceof ExtensionError) aborted = error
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
