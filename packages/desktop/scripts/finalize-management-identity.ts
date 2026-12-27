import { createHash, createPrivateKey, sign } from "node:crypto"
import { createReadStream, readFileSync } from "node:fs"
import { open, readdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { readManagementBuildTrust } from "@omnixa/plugin/management-build"
import { verifyManagementArtifact } from "@omnixa/plugin/management-artifact"
import {
  verifyManagementBuildIdentity,
  type ManagementBuildManifest,
  type ManagementBuildTrust,
} from "@omnixa/plugin/management-identity"

// Read the same fuse library that the locked builder uses to mutate the final executable.
const builder = createRequire(createRequire(import.meta.url).resolve("app-builder-lib"))

const { getCurrentFuseWire, FuseV1Options } = builder("@electron/fuses")

const { FuseState } = builder("@electron/fuses/dist/constants")

async function checkMachine(file: string, arch: ManagementBuildTrust["arch"]) {
  const handle = await open(file, "r")
  const header = Buffer.alloc(20)
  const { bytesRead } = await handle.read(header).finally(() => handle.close())

  if (
    bytesRead !== 20 ||
    header.toString("hex", 0, 6) !== "7f454c460201" ||
    header.readUInt16LE(18) !== (arch === "x64" ? 62 : 183)
  )
    throw new Error("Packaged executable does not match the Linux target")
}

/** Run only after builder has finished writing the Linux executable, resources, and fuses. */
export async function finalizeManagementIdentity(
  directory: string,
  trust: ManagementBuildTrust,
  keyID: string,
  privateKey: Buffer,
) {
  const desktop = trust.channel === "prod" ? "ai.omnixa.desktop" : "ai.omnixa.desktop." + trust.channel
  const executable = path.join(directory, desktop)
  await checkMachine(executable, trust.arch)
  await checkMachine(path.join(directory, "resources/omnixa-cli"), trust.arch)
  const wire = await getCurrentFuseWire(executable)

  if (
    wire.version !== "1" ||
    wire[FuseV1Options.RunAsNode] !== FuseState.DISABLE ||
    wire[FuseV1Options.EnableNodeOptionsEnvironmentVariable] !== FuseState.DISABLE ||
    wire[FuseV1Options.EnableNodeCliInspectArguments] !== FuseState.DISABLE ||
    wire[FuseV1Options.OnlyLoadAppFromAsar] !== FuseState.ENABLE
  )
    throw new Error("Unexpected Electron startup fuses")

  const files: ManagementBuildManifest["files"][number][] = []

  const visit = async (relative: string) => {
    const entries = await readdir(path.join(directory, relative), { withFileTypes: true })

    for (const entry of entries) {
      const file = path.posix.join(relative, entry.name)

      if (entry.isDirectory()) {
        await visit(file)
        continue
      }

      if (!entry.isFile()) throw new Error("Invalid package file: " + file)

      // These are added by the installer targets after the unpacked build is finalized.
      if (["resources/app-update.yml", "resources/package-type", "resources/apparmor-profile"].includes(file)) continue

      const role =
        file === desktop
          ? "desktop"
          : file === "resources/app.asar"
            ? "app"
            : file === "resources/omnixa-cli"
              ? "cli"
              : "runtime"

      const hash = createHash("sha256")
      const stream = createReadStream(path.join(directory, file))

      for await (const buffer of stream) hash.update(buffer)

      if (!stream.bytesRead && role !== "runtime") throw new Error("Missing packaged application bytes")
      files.push({ role, path: file, size: stream.bytesRead, sha256: hash.digest("hex") })
    }
  }

  await visit("")

  if (!files.some((file) => file.path === "resources/omnixa-cli.version" && file.size > 0))
    throw new Error("Missing CLI version")
  files.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))

  const payload = JSON.stringify({
    schema: "omnixa.management-build/1",
    buildID: trust.buildID,
    channel: trust.channel,
    platform: trust.platform,
    arch: trust.arch,
    files,
  } satisfies ManagementBuildManifest)

  const key = createPrivateKey(privateKey)

  if (key.asymmetricKeyType !== "ed25519") throw new Error("Unexpected signing key type")
  const signature = sign(null, Buffer.from(payload), key).toString("base64url")
  const identity = JSON.stringify({ schema: "omnixa.management-build-envelope/1", keyID, payload, signature })
  const result = verifyManagementBuildIdentity(identity, trust)

  if (!result.ok) throw new Error("Invalid signed build: " + result.reason)
  await writeFile(path.join(directory, "resources/omnixa.management-build.json"), identity, { flag: "wx" })
  const actual = await verifyManagementArtifact({ directory, trust })

  if (!actual.ok) throw new Error("Invalid finalized package: " + actual.reason)

  return {
    buildID: trust.buildID,
    keyID,
    files: files.length,
    fuses: wire,
    sha256: createHash("sha256").update(identity).digest("hex"),
  }
}

if (import.meta.main) {
  const [directory, config, channel, arch, keyID] = process.argv.slice(2)
  const trust = readManagementBuildTrust(config, { channel, platform: "linux", arch })

  if (!trust || !keyID || !path.isAbsolute(directory))
    throw new Error("Expected directory, build config, channel, arch, keyID and a signing key on stdin")
  const key = readFileSync(0)

  try {
    console.log(JSON.stringify(await finalizeManagementIdentity(directory, trust, keyID, key)))
  } finally {
    key.fill(0)
  }
}
