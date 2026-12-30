import { Option, Schema } from "effect"
import path from "node:path"
import semver from "semver"
import { Release } from "./release"

export class File extends Schema.Class<File>("ReleaseMetadata.File")({
  url: Schema.String,
  sha512: Schema.String,
  size: Schema.Number,
  blockMapSize: Schema.optional(Schema.Number),
}) {}

// electron-builder also emits legacy top-level path and sha512 fields. File entries are strict.
const Metadata = Schema.StructWithRest(
  Schema.Struct({ version: Schema.String, files: Schema.Array(File), releaseDate: Schema.String }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)
const decodeMetadata = Schema.decodeUnknownOption(Metadata, { onExcessProperty: "error" })

export const names = ["latest.yml", "latest-linux.yml", "latest-linux-arm64.yml", "latest-mac.yml"] as const
// Each pair of Windows/macOS builds contributes to a single update channel.
const targets = [
  { target: "aarch64-pc-windows-msvc", channel: "latest.yml", files: ["win-arm64.exe"] },
  { target: "x86_64-pc-windows-msvc", channel: "latest.yml", files: ["win-x64.exe"] },
  { target: "aarch64-apple-darwin", channel: "latest-mac.yml", files: ["mac-arm64.zip", "mac-arm64.dmg"] },
  { target: "x86_64-apple-darwin", channel: "latest-mac.yml", files: ["mac-x64.zip", "mac-x64.dmg"] },
  {
    target: "x86_64-unknown-linux-gnu",
    channel: "latest-linux.yml",
    files: ["linux-x86_64.AppImage", "linux-amd64.deb", "linux-x86_64.rpm"],
  },
  {
    target: "aarch64-unknown-linux-gnu",
    channel: "latest-linux-arm64.yml",
    files: ["linux-arm64.AppImage", "linux-arm64.deb", "linux-aarch64.rpm"],
  },
] as const

// electron-builder embeds the AppImage block map, but ships separate maps for NSIS and macOS.
// The workflow also archives each macOS app alongside its updater zip.
const installers = targets.flatMap((target) => target.files.map((file) => `omnixa-desktop-${file}`))
const companions = installers.flatMap((name) => {
  if (name.endsWith(".zip")) return [`${name}.blockmap`, name.replace(/\.zip$/, ".app.tar.gz")]
  return name.endsWith(".exe") || name.endsWith(".dmg") ? [`${name}.blockmap`] : []
})
const artifacts = new Set([...installers, ...companions])
const expected = new Set([...names, ...artifacts])

function requireFiles(metadata: typeof Metadata.Type, version: string, channel: string, files: readonly string[]) {
  if (metadata.version !== version)
    throw new Release.Failure({ reason: `Mixed versions in update metadata: ${channel}` })
  const urls = new Set(metadata.files.map((file) => file.url))
  for (const file of files) {
    if (!urls.has(`omnixa-desktop-${file}`)) throw new Release.Failure({ reason: `${channel} is missing ${file}` })
  }
  if (urls.size !== files.length) throw new Release.Failure({ reason: `Unexpected installer in ${channel}` })
}

export async function merge(input: string, output: string, version: string) {
  Release.version(version)
  for (const name of names) {
    const parts = await Promise.all(
      targets
        .filter((item) => item.channel === name)
        .map(async (item) => {
          const file = Bun.file(path.join(input, `latest-yml-${item.target}`, name))
          if (!(await file.exists())) throw new Release.Failure({ reason: `Missing ${name} for ${item.target}` })
          const data = parse(await file.text())
          requireFiles(data, version, item.target, item.files)
          return data
        }),
    )
    await Bun.write(
      path.join(output, name),
      serialize({ version, files: parts.flatMap((part) => part.files), releaseDate: parts[0].releaseDate }),
    )
  }
}

export function parse(content: string) {
  return validate(Bun.YAML.parse(content))
}

function validate(value: unknown) {
  const decoded = decodeMetadata(value)
  if (Option.isNone(decoded)) throw new Release.Failure({ reason: "Invalid update metadata or file entry" })
  const metadata = decoded.value
  if (semver.valid(metadata.version) !== metadata.version)
    throw new Release.Failure({ reason: "Invalid update metadata version" })
  if (!metadata.files.length || !Number.isFinite(Date.parse(metadata.releaseDate)))
    throw new Release.Failure({ reason: "Update metadata must contain files and a release date" })
  const urls = new Set<string>()
  for (const file of metadata.files) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file.url) || urls.has(file.url))
      throw new Release.Failure({ reason: "Invalid or duplicate update asset name" })
    urls.add(file.url)
    if (!Number.isSafeInteger(file.size) || file.size < 1 || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
      throw new Release.Failure({ reason: "Invalid update asset size or SHA-512" })
    }
    if (file.blockMapSize !== undefined && (!Number.isSafeInteger(file.blockMapSize) || file.blockMapSize < 1))
      throw new Release.Failure({ reason: "Invalid block map size" })
  }
  return metadata
}

export function serialize(value: unknown) {
  const data = validate(value)
  return [
    `version: ${data.version}`,
    "files:",
    ...data.files.flatMap((file) => [
      `  - url: ${file.url}`,
      `    sha512: ${file.sha512}`,
      `    size: ${file.size}`,
      ...(file.blockMapSize ? [`    blockMapSize: ${file.blockMapSize}`] : []),
    ]),
    `releaseDate: '${data.releaseDate}'`,
    "",
  ].join("\n")
}

export async function hashes(file: string) {
  const sha256 = new Bun.CryptoHasher("sha256")
  const sha512 = new Bun.CryptoHasher("sha512")
  for await (const chunk of Bun.file(file).stream()) {
    sha256.update(chunk)
    sha512.update(chunk)
  }
  return { sha256: `sha256:${sha256.digest("hex")}`, sha512: sha512.digest("base64") }
}

function manifest(name: string, version: string, bytes: Uint8Array) {
  const metadata = parse(new TextDecoder().decode(bytes))
  const files = targets.filter((item) => item.channel === name).flatMap((item) => item.files)
  requireFiles(metadata, version, name, files)
  return metadata.files
}

function inventory(assets: readonly Release.Asset[], mode: "partial" | "complete") {
  const remote = new Map(assets.map((asset) => [asset.name, asset]))
  if (remote.size !== assets.length) throw new Release.Failure({ reason: "Duplicate release asset names" })
  for (const name of remote.keys()) {
    if (!expected.has(name)) throw new Release.Failure({ reason: `Unexpected or stale release asset: ${name}` })
  }
  if (mode === "partial") return remote
  for (const name of expected) {
    if (!remote.has(name)) throw new Release.Failure({ reason: `Missing release asset: ${name}` })
  }
  for (const asset of assets) {
    if (asset.state !== "uploaded" || asset.size < 1 || !/^sha256:[0-9a-f]{64}$/.test(asset.digest ?? ""))
      throw new Release.Failure({ reason: `Incomplete release asset: ${asset.name}` })
  }
  return remote
}

export async function prepare(metadataDir: string, artifactDir: string, version: string) {
  Release.version(version)
  const entries = new Map<string, File>()
  for (const name of names) {
    const file = Bun.file(path.join(metadataDir, name))
    if (!(await file.exists())) throw new Release.Failure({ reason: `Missing update manifest: ${name}` })
    for (const entry of manifest(name, version, await file.bytes())) entries.set(entry.url, entry)
  }
  for (const name of new Bun.Glob("*.{exe,blockmap,dmg,zip,AppImage,deb,rpm,app.tar.gz}").scanSync(artifactDir)) {
    if (!artifacts.has(name)) throw new Release.Failure({ reason: `Unexpected release asset: ${name}` })
  }
  const files = []
  for (const name of [...artifacts, ...names]) {
    const file = path.join(artifacts.has(name) ? artifactDir : metadataDir, name)
    const local = Bun.file(file)
    if (!(await local.exists())) throw new Release.Failure({ reason: `Missing release asset: ${name}` })
    const size = local.size
    const entry = entries.get(name)
    if (!size || (entry && size !== entry.size)) throw new Release.Failure({ reason: `Wrong asset size: ${name}` })
    const digest = await hashes(file)
    if (entry && digest.sha512 !== entry.sha512)
      throw new Release.Failure({ reason: `Update SHA-512 mismatch: ${name}` })
    files.push({ name, file, size, digest: digest.sha256 })
  }
  return { version, platforms: targets.length, files }
}

export type Batch = Awaited<ReturnType<typeof prepare>>

export function pendingUploads(batch: Batch, draft: Release.Published) {
  if (!draft.draft || draft.tag_name !== `v${batch.version}`)
    throw new Release.Failure({ reason: "Expected a matching desktop draft for uploads" })
  const remote = inventory(draft.assets, "partial")
  return batch.files.filter((file) => !matches(file, remote.get(file.name)))
}

function matches(file: Batch["files"][number], asset: Release.Asset | undefined) {
  return asset?.state === "uploaded" && asset.size === file.size && asset.digest === file.digest
}

export function verifyRemote(batch: Batch, release: Release.Published) {
  if (release.tag_name !== `v${batch.version}`)
    throw new Release.Failure({ reason: "Release and batch versions differ" })
  const remote = inventory(release.assets, "complete")
  if (remote.size !== batch.files.length)
    throw new Release.Failure({ reason: "Release contains missing or stale assets" })
  for (const file of batch.files) {
    if (!matches(file, remote.get(file.name)))
      throw new Release.Failure({ reason: `Remote release asset does not match this run: ${file.name}` })
  }
  return { id: release.id, batch }
}

export type Verified = ReturnType<typeof verifyRemote>

export async function verifyPublic(
  version: string,
  assets: readonly Release.Asset[],
  read: (name: string) => Promise<Uint8Array>,
) {
  Release.version(version)
  const remote = inventory(assets, "complete")
  for (const name of names) {
    const bytes = await read(name)
    const asset = remote.get(name)
    const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    if (asset?.size !== bytes.byteLength || asset.digest !== `sha256:${digest}`)
      throw new Release.Failure({ reason: `Public manifest does not match GitHub: ${name}` })
    for (const entry of manifest(name, version, bytes)) {
      if (remote.get(entry.url)?.size !== entry.size)
        throw new Release.Failure({ reason: `Public installer missing or wrong size: ${entry.url}` })
    }
  }
}

export * as ReleaseMetadata from "./release-metadata"
