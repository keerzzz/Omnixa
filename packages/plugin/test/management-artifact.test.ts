import { afterEach, expect, test } from "bun:test"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { verifyManagementArtifact } from "../src/management-artifact"

const run = test.skipIf(process.platform !== "linux")
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { force: true, recursive: true })))

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "omnixa-artifact-"))
  roots.push(directory)
  const key = generateKeyPairSync("ed25519")
  const target = { buildID: "build-1", channel: "dev", platform: "linux", arch: "x64" } as const
  const trust = {
    ...target,
    keys: [{ id: "review", publicKey: key.publicKey.export({ type: "spki", format: "pem" }).toString() }],
  }
  mkdirSync(path.join(directory, "resources/app.asar.unpacked"), { recursive: true })
  const files = [
    ["desktop", "ai.omnixa.desktop.dev"],
    ["app", "resources/app.asar"],
    ["cli", "resources/omnixa-cli"],
    ["runtime", "resources/app.asar.unpacked/native.node"],
  ].map(([role, file]) => {
    const bytes = Buffer.alloc(130_000, role)
    writeFileSync(path.join(directory, file), bytes)
    return { role, path: file, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
  })
  const payload = JSON.stringify({ schema: "omnixa.management-build/1", ...target, files })
  const manifest = path.join(directory, "resources/omnixa.management-build.json")
  writeFileSync(
    manifest,
    JSON.stringify({
      schema: "omnixa.management-build-envelope/1",
      keyID: "review",
      payload,
      signature: sign(null, Buffer.from(payload), key.privateKey).toString("base64url"),
    }),
  )
  return { directory, trust, files, manifest }
}

run("checks every signed file and the caller's independent trust before accepting a package", async () => {
  const data = fixture()
  const result = await verifyManagementArtifact(data)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.manifest.files).toEqual(data.files)
  expect(await verifyManagementArtifact({ ...data, trust: { ...data.trust, buildID: "other" } })).toMatchObject({
    ok: false,
    reason: "build_mismatch",
  })
  expect(await verifyManagementArtifact({ ...data, trust: fixture().trust })).toMatchObject({
    ok: false,
    reason: "invalid_signature",
  })
  for (const file of data.files) {
    const filePath = path.join(data.directory, file.path)
    writeFileSync(filePath, Buffer.alloc(file.size, "!"))
    expect(await verifyManagementArtifact(data)).toMatchObject({ ok: false, reason: "artifact_file_mismatch" })
    writeFileSync(filePath, Buffer.alloc(file.size, file.role))
  }
  writeFileSync(data.manifest, "{}")
  expect(await verifyManagementArtifact(data)).toMatchObject({ ok: false, reason: "invalid_envelope" })
})

run("rejects missing files and symlinks at the directory, manifest, resource, and executable boundaries", async () => {
  const data = fixture()
  for (const name of [
    "resources",
    "resources/app.asar.unpacked",
    "resources/omnixa-cli",
    "resources/omnixa.management-build.json",
  ]) {
    const file = path.join(data.directory, name)
    renameSync(file, file + ".saved")
    expect((await verifyManagementArtifact(data)).ok).toBe(false)
    symlinkSync(file + ".saved", file)
    expect((await verifyManagementArtifact(data)).ok).toBe(false)
    rmSync(file)
    renameSync(file + ".saved", file)
  }
  symlinkSync(data.directory, path.join(data.directory, "alias"))
  expect((await verifyManagementArtifact({ ...data, directory: path.join(data.directory, "alias") })).ok).toBe(false)
  expect((await verifyManagementArtifact(data)).ok).toBe(true)
})
