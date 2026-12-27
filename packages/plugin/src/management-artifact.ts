import { createHash } from "node:crypto"
import { constants, statSync, type Stats } from "node:fs"
import { open, type FileHandle } from "node:fs/promises"
import path from "node:path"
import { MANAGEMENT_BUILD_MAX_IDENTITY_BYTES, verifyManagementBuildIdentity } from "./management-identity.js"
import type { ManagementBuildManifest, ManagementBuildTrust } from "./management-identity.js"

type ArtifactFailure =
  | Extract<ReturnType<typeof verifyManagementBuildIdentity>, { readonly ok: false }>
  | {
      readonly ok: false
      readonly reason:
        | "artifact_unsupported"
        | "artifact_path_invalid"
        | "artifact_file_invalid"
        | "artifact_file_changed"
        | "artifact_file_mismatch"
        | "artifact_io"
    }

/** Verifies a filesystem snapshot only; a later caller must separately prove its running process and open files. */
export async function verifyManagementArtifact(options: {
  readonly directory: string
  readonly trust: ManagementBuildTrust
  /** Electron's regular fs treats app.asar as a virtual directory, so main supplies original-fs. */
  readonly raw?: { readonly open: typeof open; readonly statSync: (name: string) => Stats }
}): Promise<
  | {
      readonly ok: true
      readonly manifest: ManagementBuildManifest
      readonly directory: string
      readonly files: readonly (ManagementBuildManifest["files"][number] & {
        readonly absolutePath: string
        readonly stat: Stats
      })[]
      readonly unchanged: () => boolean
    }
  | ArtifactFailure
> {
  if (process.platform !== "linux") return { ok: false, reason: "artifact_unsupported" }
  if (!path.isAbsolute(options.directory) || path.normalize(options.directory) !== options.directory)
    return { ok: false, reason: "artifact_path_invalid" }
  const root = await openDirectory(options.directory)
  if (!root) return { ok: false, reason: "artifact_path_invalid" }
  try {
    const raw = options.raw ?? { open, statSync }
    const envelope = "resources/omnixa.management-build.json"
    const identityFile = await openArtifactFile(root, envelope, raw.open)
    if (!identityFile) return { ok: false, reason: "artifact_file_invalid" }
    const identity = await fingerprintFile(identityFile, MANAGEMENT_BUILD_MAX_IDENTITY_BYTES, true).finally(() =>
      identityFile.close(),
    )
    if (!identity) return { ok: false, reason: "artifact_file_changed" }
    const verified = verifyManagementBuildIdentity(identity.contents.toString("utf8"), options.trust)
    if (!verified.ok) return verified
    const files: (ManagementBuildManifest["files"][number] & { absolutePath: string; stat: Stats })[] = []
    for (const entry of verified.manifest.files) {
      const file = await openArtifactFile(root, entry.path, raw.open)
      if (!file) return { ok: false, reason: "artifact_file_invalid" }
      const actual = await fingerprintFile(file, entry.size, false).finally(() => file.close())
      if (!actual) return { ok: false, reason: "artifact_file_changed" }
      if (actual.size !== entry.size || actual.sha256 !== entry.sha256)
        return { ok: false, reason: "artifact_file_mismatch" }
      files.push({ ...entry, absolutePath: path.join(options.directory, entry.path), stat: actual.stat })
    }
    const unchanged = () => {
      try {
        return (
          sameManagementFile(identity.stat, raw.statSync(path.join(options.directory, envelope))) &&
          files.every((file) => sameManagementFile(file.stat, raw.statSync(file.absolutePath)))
        )
      } catch {
        return false
      }
    }
    if (!unchanged()) return { ok: false, reason: "artifact_file_changed" }
    return { ok: true, manifest: verified.manifest, directory: options.directory, files, unchanged }
  } catch {
    return { ok: false, reason: "artifact_io" }
  } finally {
    await root.close().catch(() => undefined)
  }
}

async function openDirectory(directory: string) {
  const handles: FileHandle[] = []
  try {
    handles.push(await open("/", constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW))
    for (const segment of directory.split("/").filter(Boolean)) {
      handles.push(
        await open(
          `/proc/self/fd/${handles.at(-1)!.fd}/${segment}`,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        ),
      )
    }
    return handles.pop()
  } catch {
    return undefined
  } finally {
    await Promise.all(handles.map((handle) => handle.close().catch(() => undefined)))
  }
}

async function openArtifactFile(root: FileHandle, relativePath: string, rawOpen: typeof open) {
  const handles: FileHandle[] = []
  const segments = relativePath.split("/")
  try {
    for (const segment of segments.slice(0, -1)) {
      handles.push(
        await open(
          `/proc/self/fd/${handles.at(-1)?.fd ?? root.fd}/${segment}`,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        ),
      )
    }
    return await rawOpen(
      `/proc/self/fd/${handles.at(-1)?.fd ?? root.fd}/${segments.at(-1)!}`,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
  } catch {
    return undefined
  } finally {
    await Promise.all(handles.map((handle) => handle.close().catch(() => undefined)))
  }
}

async function fingerprintFile(file: FileHandle, maxBytes: number, capture: boolean) {
  const before = await file.stat()
  if (!before.isFile() || before.size > maxBytes) return undefined
  const hash = createHash("sha256")
  const chunks: Buffer[] = []
  // Packaged Electron and CLI images are hundreds of MiB. Bound memory while avoiding a
  // separate async round trip for every 64 KiB of each executable during the handshake.
  const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, before.size + 1))
  let size = 0
  while (size <= maxBytes) {
    const result = await file.read(buffer, 0, Math.min(buffer.length, maxBytes - size + 1), size)
    if (result.bytesRead === 0) break
    size += result.bytesRead
    if (size > maxBytes) return undefined
    hash.update(buffer.subarray(0, result.bytesRead))
    if (capture) chunks.push(Buffer.from(buffer.subarray(0, result.bytesRead)))
  }
  const after = await file.stat()
  if (
    before.size !== size ||
    after.size !== size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs
  )
    return undefined
  return { size, sha256: hash.digest("hex"), contents: Buffer.concat(chunks), stat: after }
}

export function sameManagementFile(expected: Stats, actual: Stats) {
  return (
    actual.isFile() &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.mtimeMs === actual.mtimeMs &&
    expected.ctimeMs === actual.ctimeMs
  )
}

/** /proc/<pid>/exe dereferences the running image, including a legitimate copy at another inode. */
export async function verifyManagementCli(
  location: { readonly pid: number } | { readonly file: string },
  expected: ManagementBuildManifest["files"][number],
) {
  if (process.platform !== "linux" || expected.role !== "cli") return undefined
  const running = "pid" in location
  const name = running ? "/proc/" + location.pid + "/exe" : location.file
  try {
    const file = await open(name, constants.O_RDONLY | constants.O_NONBLOCK | (running ? 0 : constants.O_NOFOLLOW))
    const result = await fingerprintFile(file, expected.size, false).finally(() => file.close())
    if (!result || result.size !== expected.size || result.sha256 !== expected.sha256) return undefined
    return sameManagementFile(result.stat, statSync(name)) ? result.stat : undefined
  } catch {
    return undefined
  }
}
