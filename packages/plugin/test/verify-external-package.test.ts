import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { buildDirectoryArchive } from "../src/package-source.js"

const verifier = path.resolve(import.meta.dir, "../../../script/verify-external-package.ts")
const hostVersion = "0.0.28"
const version = "1.2.3"
const id = "sample.pool"
let scratch: string

beforeEach(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), "omnixa-static-package-"))
})

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true })
})

async function run(args: string[]) {
  const child = spawn(process.execPath, [verifier, ...args], { cwd: scratch, stdio: ["ignore", "pipe", "pipe"] })
  const stdout: Buffer[] = []
  const stderr: Buffer[] = []
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject)
    child.once("close", (code) => resolve(code ?? 1))
  })
  return {
    exitCode,
    stdout: Buffer.concat(stdout).toString("utf8"),
    stderr: Buffer.concat(stderr).toString("utf8"),
  }
}

async function makeArchive() {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  const manifest = {
    schema: "omnixa.local-package/1",
    id,
    name: "Sample Pool",
    version,
    hostVersion,
    capabilities: ["server.storage"],
    assets: [],
    server: { id: "sample.pool.server", entry: "server.js", imports: [] },
  }
  await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
  await writer.add("server.js", new TextReader('throw new Error("static inspection must not execute this file")'))
  const bytes = await writer.close()
  return { bytes, digest: createHash("sha256").update(bytes).digest("hex") }
}

function archiveArgs(file: string, digest: string) {
  return ["--archive", file, "--host-version", hostVersion, "--id", id, "--version", version, "--sha256", digest]
}

test("statically verifies explicit archive identity, host and content digest without evaluating package code", async () => {
  const archive = await makeArchive()
  const file = path.join(scratch, "sample.ocdx")
  await writeFile(file, archive.bytes)

  const result = await run(archiveArgs(file, archive.digest))
  expect(result.exitCode).toBe(0)
  expect(result.stderr).toBe("")
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: true,
    input: "archive",
    identity: { id, version },
    hostVersion,
    category: "managed",
    contentSha256: archive.digest,
    findings: ["executable"],
    executionPerformed: false,
    executableApprovalGranted: false,
  })

  const wrongDigest = await run(archiveArgs(file, "0".repeat(64)))
  expect(wrongDigest.exitCode).toBe(1)
  expect(JSON.parse(wrongDigest.stdout).errors).toContain("contentDigestMismatch")

  const wrongIdentity = await run([
    "--archive",
    file,
    "--host-version",
    hostVersion,
    "--id",
    "different.pool",
    "--version",
    version,
    "--sha256",
    archive.digest,
  ])
  expect(wrongIdentity.exitCode).toBe(1)
  expect(JSON.parse(wrongIdentity.stdout).errors).toContain("idMismatch")

  const wrongVersion = await run([
    "--archive",
    file,
    "--host-version",
    hostVersion,
    "--id",
    id,
    "--version",
    "9.9.9",
    "--sha256",
    archive.digest,
  ])
  expect(wrongVersion.exitCode).toBe(1)
  expect(JSON.parse(wrongVersion.stdout).errors).toContain("versionMismatch")

  const wrongHost = await run([
    "--archive",
    file,
    "--host-version",
    "9.9.9",
    "--id",
    id,
    "--version",
    version,
    "--sha256",
    archive.digest,
  ])
  expect(wrongHost.exitCode).toBe(1)
  expect(JSON.parse(wrongHost.stdout).errors).toContain("hostVersionMismatch")
})

test("directory mode checks both deterministic package and source digests and never runs author code", async () => {
  const directory = path.join(scratch, "source")
  const sentinel = path.join(scratch, "AUTHOR_CODE_RAN")
  await mkdir(path.join(directory, "src"), { recursive: true })
  await writeFile(
    path.join(directory, "omnixa.package.json"),
    JSON.stringify({
      schema: "omnixa.local-package/1",
      id,
      name: "Sample Pool",
      version,
      hostVersion,
      capabilities: ["server.storage"],
      assets: [],
      server: { id: "sample.pool.server", entry: "server.js", imports: ["node:fs"] },
      source: { server: "src/server.ts" },
    }),
  )
  await writeFile(
    path.join(directory, "src/server.ts"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(sentinel)}, "ran")`,
  )
  const built = await buildDirectoryArchive(directory, { hostVersion })
  const args = [
    "--directory",
    directory,
    "--host-version",
    hostVersion,
    "--id",
    id,
    "--version",
    version,
    "--sha256",
    built.preview.contentDigest,
    "--source-sha256",
    built.sourceDigest,
  ]
  const result = await run(args)
  expect(result.exitCode).toBe(0)
  expect(JSON.parse(result.stdout)).toMatchObject({
    ok: true,
    input: "directory",
    contentSha256: built.preview.contentDigest,
    sourceSha256: built.sourceDigest,
    executionPerformed: false,
  })
  await expect(readFile(sentinel)).rejects.toMatchObject({ code: "ENOENT" })

  await writeFile(path.join(directory, "src/server.ts"), "export const changed = true\n")
  const changed = await run(args)
  expect(changed.exitCode).toBe(1)
  expect(JSON.parse(changed.stdout).errors).toContain("sourceDigestMismatch")
}, 15_000)

test("rejects malformed archives and missing or contradictory explicit arguments", async () => {
  const malformed = path.join(scratch, "malformed.ocdx")
  await writeFile(malformed, "not a zip")
  const digest = createHash("sha256").update("not a zip").digest("hex")
  const invalid = await run(archiveArgs(malformed, digest))
  expect(invalid.exitCode).toBe(1)
  expect(JSON.parse(invalid.stdout).ok).toBe(false)

  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add("manifest.json", new TextReader("{ invalid json"))
  const malformedManifestBytes = await writer.close()
  const malformedManifest = path.join(scratch, "malformed-manifest.zip")
  await writeFile(malformedManifest, malformedManifestBytes)
  const malformedManifestDigest = createHash("sha256").update(malformedManifestBytes).digest("hex")
  const invalidManifest = await run(archiveArgs(malformedManifest, malformedManifestDigest))
  expect(invalidManifest.exitCode).toBe(1)
  expect(JSON.parse(invalidManifest.stdout).errors).toContain("invalidManifest")

  const help = await run(["--help"])
  expect(help.exitCode).toBe(0)
  expect(JSON.parse(help.stdout).usage).toContain("--source-sha256")

  const missing = await run([])
  expect(missing.exitCode).toBe(2)
  expect(JSON.parse(missing.stdout).error).toBe("invalidArguments")

  const unknownOption = await run(["--unknown-option"])
  expect(unknownOption.exitCode).toBe(2)
  expect(JSON.parse(unknownOption.stdout).error).toBe("invalidArguments")

  const missingValue = await run([
    "--archive",
    "--host-version",
    hostVersion,
    "--id",
    id,
    "--version",
    version,
    "--sha256",
    digest,
  ])
  expect(missingValue.exitCode).toBe(2)
  expect(JSON.parse(missingValue.stdout).error).toBe("invalidArguments")

  const contradictory = await run([
    "--archive",
    malformed,
    "--directory",
    scratch,
    "--host-version",
    hostVersion,
    "--id",
    id,
    "--version",
    version,
    "--sha256",
    digest,
  ])
  expect(contradictory.exitCode).toBe(2)
  expect(JSON.parse(contradictory.stdout).error).toBe("invalidArguments")
})
