import { Uint8ArrayReader, ZipReader } from "@zip.js/zip.js"
import { ExtensionError } from "./error"
import { archiveLimit, archivePath, decodeManifest } from "./manifest"
import { mainImportAllowed } from "./module"
import { createHash } from "node:crypto"

export { archiveLimit } from "./manifest"

const entryLimit = 4_096
const manifestByteLimit = 65_536

/** Reads and validates an extension archive before anything replaces a working installation. */
export async function readArchive(data: Uint8Array) {
  if (data.byteLength > archiveLimit) throw new ExtensionError("tooLarge")

  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new ExtensionError("invalidArchive")

  // zip.js expects slice() to copy; Node Buffer.slice() returns a view instead.
  const reader = new ZipReader(new Uint8ArrayReader(Buffer.isBuffer(data) ? new Uint8Array(data) : data), {
    useWebWorkers: false,
  })

  return read(reader)
    .then((archive) => ({ ...archive, contentDigest: createHash("sha256").update(data).digest("hex") }))
    .catch((error: unknown) => {
      if (error instanceof ExtensionError) throw error
      throw new ExtensionError("invalidArchive", { cause: error })
    })
    .finally(() => reader.close())
}

async function read(reader: ZipReader<Uint8Array>) {
  const entries = await reader.getEntries()

  if (entries.length > entryLimit || entries.reduce((total, entry) => total + entry.uncompressedSize, 0) > archiveLimit)
    throw new ExtensionError("tooLarge")

  const paths = entries.map((entry) =>
    archivePath(entry.directory ? entry.filename.replace(/\/$/, "") : entry.filename),
  )

  if (new Set(paths).size !== paths.length) throw new ExtensionError("invalidPath")
  const metadata = entries.find((entry) => entry.filename === "manifest.json" && !entry.directory)

  if (!metadata?.getData || metadata.uncompressedSize > manifestByteLimit) throw new ExtensionError("invalidManifest")
  let manifestBytes = 0
  const manifestData = await readBoundedBytes(metadata, (count) => {
    manifestBytes += count
    if (manifestBytes > manifestByteLimit) throw new ExtensionError("invalidManifest")
  })
  const decoded = decodeManifest(manifestData.toString("utf8"))

  if (decoded._tag === "None") throw new ExtensionError("invalidManifest")
  const manifest = decoded.value
  const entrypoints = [manifest.renderer, manifest.main, manifest.style].filter((path) => path !== undefined)
  entrypoints.forEach(archivePath)

  if (!(manifest.imports.main ?? []).every(mainImportAllowed)) throw new ExtensionError("invalidModule")

  let totalBytes = 0
  const files = await Promise.all(
    entries
      .filter((entry) => !entry.directory)
      .map(async (entry) => ({
        path: entry.filename,
        data: await readBoundedBytes(entry, (count) => {
          totalBytes += count
          if (totalBytes > archiveLimit) throw new ExtensionError("tooLarge")
        }),
      })),
  )

  if (!entrypoints.every((path) => files.some((file) => file.path === path)))
    throw new ExtensionError("invalidManifest")

  // Reject syntax errors before replacing a working installation; evaluation happens in the hosts.
  const broken = [manifest.renderer, manifest.main]
    .flatMap((path) => files.filter((file) => file.path === path))
    .find((file) => !compiles(file.data.toString("utf8")))

  if (broken) throw new ExtensionError("invalidModule", { message: broken.path })

  return { manifest, files }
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

function compiles(source: string) {
  // Compiling is the only syntax check the runtime offers, and it reports failure by throwing.
  try {
    new Function("require", "module", "exports", source)

    return true
  } catch {
    return false
  }
}
