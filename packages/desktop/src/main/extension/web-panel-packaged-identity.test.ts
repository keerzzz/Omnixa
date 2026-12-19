import { expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"

const require = createRequire(import.meta.url)
const packageDir = path.resolve(import.meta.dirname, "../../..")
const workspaceDir = path.resolve(packageDir, "../..")
const scriptsDir = path.join(packageDir, "scripts")

type SourceFixture = {
  schema: string
  collectedAt: string
  workspace: string
  git: { head: string; branch: string; dirty: boolean; porcelain: string[] }
  files: { path: string; size: number; sha256: string }[]
  fingerprint: string
  buildInputs: {
    fileCount: number
    fingerprint: string
    files: { path: string; size: number; sha256: string }[]
    appDist: { present: boolean; fileCount: number; fingerprint: string; newestMtime: string | null }
  }
  harness: { fileCount: number; fingerprint: string; files: { path: string; size: number; sha256: string }[] }
}
type IdentityContract = {
  SOURCE_SCHEMA: string
  BUILD_SCHEMA: string
  REQUIRED_SOURCE_FILES: string[]
  REQUIRED_BUILD_INPUTS: string[]
  REQUIRED_HARNESS_FILES: string[]
  validateSourceIdentity: (value: unknown) => { ok: boolean; errors: string[] }
  validateBuildReceipt: (value: unknown, options?: Record<string, unknown>) => { ok: boolean; errors: string[] }
  loadSourceIdentity: (file: string) => SourceFixture
  loadBuildReceipt: (file: string, options?: Record<string, unknown>) => unknown
}

const identity: IdentityContract = require(path.join(scriptsDir, "web-panel-packaged-identity.cjs"))
const collector: { collect: (workspace: string) => SourceFixture } = require(
  path.join(scriptsDir, "web-panel-packaged-source-identity.cjs"),
)
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

function fixtureSource(): SourceFixture {
  const files = identity.REQUIRED_SOURCE_FILES.map((relative, index) => ({
    path: relative,
    size: index + 1,
    sha256: sha256(relative),
  }))
  const buildInputFiles = identity.REQUIRED_BUILD_INPUTS.map((relative) => ({
    path: relative,
    size: 10,
    sha256: sha256(relative),
  }))
  return {
    schema: identity.SOURCE_SCHEMA,
    collectedAt: "2026-12-18T00:00:00.000Z",
    workspace: "/workspace",
    git: { head: "a".repeat(40), branch: "test", dirty: false, porcelain: [] },
    files,
    fingerprint: createHash("sha256")
      .update(
        `${files
          .map((file) => `${file.path}\0${file.sha256}`)
          .sort()
          .join("\n")}\n`,
      )
      .digest("hex"),
    buildInputs: {
      fileCount: buildInputFiles.length,
      fingerprint: createHash("sha256")
        .update(
          `${buildInputFiles
            .map((file) => `${file.path}\0${file.sha256}`)
            .sort()
            .join("\n")}\n`,
        )
        .digest("hex"),
      files: buildInputFiles,
      appDist: { present: true, fileCount: 1, fingerprint: "b".repeat(64), newestMtime: null },
    },
    harness: harnessFixture(),
  }
}

function harnessFixture() {
  const files = identity.REQUIRED_HARNESS_FILES.map((relative) => ({
    path: relative,
    size: 12,
    sha256: sha256(relative),
  }))
  return {
    fileCount: files.length,
    fingerprint: createHash("sha256")
      .update(
        `${files
          .map((file) => `${file.path}\0${file.sha256}`)
          .sort()
          .join("\n")}\n`,
      )
      .digest("hex"),
    files,
  }
}

function fixtureBuild(source: ReturnType<typeof fixtureSource>) {
  const artifacts = [
    "ai.omnixa.desktop.dev",
    "chrome-sandbox",
    "resources/app.asar",
    "resources/omnixa-cli",
    "resources/omnixa-cli.version",
  ].map((relative) => ({
    path: relative,
    size: relative === "resources/omnixa-cli.version" ? 6 : 100,
    mode: relative === "chrome-sandbox" ? 0o755 : 0o644,
    uid: 1000,
    gid: 1000,
    mtime: "2026-12-18T00:00:00.000Z",
    sha256: relative === "resources/omnixa-cli" ? "d".repeat(64) : sha256(relative),
    setuid: false,
  }))
  const lockfile = source.buildInputs.files.find((file) => file.path === "bun.lock")
  return {
    schema: identity.BUILD_SCHEMA,
    startedAt: "2026-12-18T00:00:00.000Z",
    finishedAt: "2026-12-18T00:01:00.000Z",
    inputs: {
      gitHead: source.git.head,
      dirty: source.git.dirty,
      porcelain: [],
      patchFile: "/tmp/frozen.patch",
      patchSha256: "1".repeat(64),
      harnessSnapshotDir: "/tmp/frozen-harness",
      untrackedSnapshotDir: "/tmp/frozen-untracked",
      untrackedSnapshotFiles: [],
      lockfileSha256: lockfile?.sha256 ?? "",
      filesFingerprint: source.fingerprint,
      buildInputsFingerprint: source.buildInputs.fingerprint,
      appDistFingerprint: source.buildInputs.appDist.fingerprint,
      harnessFingerprint: source.harness.fingerprint,
    },
    checks: { inputsUnchanged: true, cliBinaryMatchesPackagedCli: true },
    outputs: {
      artifacts,
      cli: { path: "/tmp/out/cli/cli-linux-x64-baseline/bin/omnixa", size: 100, sha256: "d".repeat(64) },
    },
    commands: [
      {
        command: "bun run build --target=omnixa-linux-x64-baseline --skip-install --skip-web-ui --outdir=/tmp/out/cli",
        cwd: "/tmp/ws/packages/cli",
        exitCode: 0,
        durationMs: 10,
        output: "",
      },
      { command: "bun run build", cwd: "/tmp/ws/packages/desktop", exitCode: 0, durationMs: 10, output: "" },
      {
        command: "bun run package --linux dir --publish never",
        cwd: "/tmp/ws/packages/desktop",
        exitCode: 0,
        durationMs: 10,
        output: "",
      },
    ],
    tools: {
      bun: "bun@1.4.2",
      bunVersion: "1.4.2",
      node: "v24.15.0",
      electron: "44.4.5",
      electronBuilder: "26.15.7",
      electronVite: "6.0.0-beta.1",
      platform: "linux-x64",
      kernel: "Linux 7.0.0-44-generic",
    },
  }
}

test("collector CLI writes a validated source identity and rejects a missing workspace", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omnixa-identity-"))
  try {
    const output = path.join(dir, "nested/source-identity.json")
    const stdout = execFileSync(
      process.execPath,
      [path.join(scriptsDir, "web-panel-packaged-source-identity.cjs"), workspaceDir, output],
      {
        encoding: "utf8",
      },
    )
    expect(stdout).toContain(output)
    const written = identity.loadSourceIdentity(output)
    expect(written.schema).toBe(identity.SOURCE_SCHEMA)
    expect(written.files.length).toBeGreaterThan(identity.REQUIRED_SOURCE_FILES.length - 1)
    expect(written.buildInputs.fileCount).toBeGreaterThan(0)
    expect(written.buildInputs.appDist.present).toBe(true)
    expect(identity.validateSourceIdentity(written).ok).toBe(true)

    let failure: unknown
    try {
      execFileSync(
        process.execPath,
        [
          path.join(scriptsDir, "web-panel-packaged-source-identity.cjs"),
          path.join(dir, "missing"),
          path.join(dir, "x.json"),
        ],
        {
          encoding: "utf8",
          stdio: "pipe",
        },
      )
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    expect(readFileSync(path.join(scriptsDir, "web-panel-packaged-source-identity.cjs"), "utf8")).toContain(
      "require.main === module",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("source identity validation rejects missing, partial, and tampered records", () => {
  const valid = fixtureSource()
  expect(identity.validateSourceIdentity(valid).ok).toBe(true)

  const missing = { ...valid, files: valid.files.filter((file) => file.path !== identity.REQUIRED_SOURCE_FILES[0]) }
  expect(identity.validateSourceIdentity(missing).errors.join("\n")).toContain("missing required source path")

  const tampered = { ...valid, fingerprint: "0".repeat(64) }
  expect(identity.validateSourceIdentity(tampered).errors.join("\n")).toContain("fingerprint does not match files")

  const missingInput = {
    ...valid,
    buildInputs: {
      ...valid.buildInputs,
      files: valid.buildInputs.files.filter((file) => file.path !== identity.REQUIRED_BUILD_INPUTS[0]),
      fileCount: valid.buildInputs.fileCount - 1,
    },
  }
  expect(identity.validateSourceIdentity(missingInput).errors.join("\n")).toContain("missing required build input")

  expect(identity.validateSourceIdentity({}).ok).toBe(false)
  expect(identity.validateSourceIdentity({ ...valid, git: { ...valid.git, head: "not-a-commit" } }).ok).toBe(false)
})

test("build receipt validation binds source identity, artifact hashes, and frozen inputs", () => {
  const source = fixtureSource()
  const receipt = fixtureBuild(source)
  const artifactIdentity = {
    files: receipt.outputs.artifacts.map((artifact) => ({ ...artifact })),
  }
  expect(identity.validateBuildReceipt(receipt, { sourceIdentity: source, artifactIdentity }).ok).toBe(true)

  expect(
    identity
      .validateBuildReceipt(
        { ...receipt, inputs: { ...receipt.inputs, gitHead: "e".repeat(40) } },
        { sourceIdentity: source, artifactIdentity },
      )
      .errors.join("\n"),
  ).toContain("gitHead does not match source identity")

  const changed = {
    files: artifactIdentity.files.map((file) =>
      file.path === "resources/app.asar" ? { ...file, sha256: "f".repeat(64) } : file,
    ),
  }
  expect(
    identity.validateBuildReceipt(receipt, { sourceIdentity: source, artifactIdentity: changed }).errors.join("\n"),
  ).toContain("candidate artifact does not match build receipt: resources/app.asar")

  expect(
    identity
      .validateBuildReceipt({ ...receipt, checks: { inputsUnchanged: false, cliBinaryMatchesPackagedCli: true } })
      .errors.join("\n"),
  ).toContain("inputsUnchanged must be true")
})

test("identity and build validation reject missing or mismatched fingerprints, empty commands/tools, and incomplete artifacts", () => {
  const source = fixtureSource()
  const receipt = fixtureBuild(source)
  const artifactIdentity = { files: receipt.outputs.artifacts.map((artifact) => ({ ...artifact })) }
  expect(identity.validateSourceIdentity(source).ok).toBe(true)
  expect(identity.validateBuildReceipt(receipt, { sourceIdentity: source, artifactIdentity }).ok).toBe(true)

  const missingAppDist = {
    ...source,
    buildInputs: {
      ...source.buildInputs,
      appDist: { present: false, fileCount: 0, fingerprint: null, newestMtime: null },
    },
  }
  expect(identity.validateSourceIdentity(missingAppDist).errors.join("\n")).toContain(
    "buildInputs.appDist.present must be true",
  )

  const mismatchedAppDistSource = {
    ...source,
    buildInputs: { ...source.buildInputs, appDist: { ...source.buildInputs.appDist, fingerprint: "9".repeat(64) } },
  }
  expect(
    identity
      .validateBuildReceipt(receipt, { sourceIdentity: mismatchedAppDistSource, artifactIdentity })
      .errors.join("\n"),
  ).toContain("appDistFingerprint does not match source identity")

  const mismatchedHarnessSource = { ...source, harness: { ...source.harness, fingerprint: "8".repeat(64) } }
  expect(
    identity
      .validateBuildReceipt(receipt, { sourceIdentity: mismatchedHarnessSource, artifactIdentity })
      .errors.join("\n"),
  ).toContain("harnessFingerprint does not match source identity")

  const missingReceiptHarness = { ...receipt, inputs: { ...receipt.inputs, harnessFingerprint: undefined } }
  expect(identity.validateBuildReceipt(missingReceiptHarness).errors.join("\n")).toContain(
    "inputs.harnessFingerprint must be a sha256 hex",
  )

  const missingReceiptAppDist = { ...receipt, inputs: { ...receipt.inputs, appDistFingerprint: undefined } }
  expect(identity.validateBuildReceipt(missingReceiptAppDist).errors.join("\n")).toContain(
    "inputs.appDistFingerprint must be a sha256 hex",
  )

  const wrongLockfile = { ...receipt, inputs: { ...receipt.inputs, lockfileSha256: "7".repeat(64) } }
  expect(
    identity.validateBuildReceipt(wrongLockfile, { sourceIdentity: source, artifactIdentity }).errors.join("\n"),
  ).toContain("lockfileSha256 does not match source identity bun.lock")

  const emptyCommands = { ...receipt, commands: [] }
  expect(identity.validateBuildReceipt(emptyCommands).errors.join("\n")).toContain(
    "commands must record the CLI, desktop, and packaging build commands",
  )

  const blankCommand = { ...receipt, commands: receipt.commands.map((command) => ({ ...command, command: "  " })) }
  expect(identity.validateBuildReceipt(blankCommand).errors.join("\n")).toContain("command must be a non-empty string")

  const missingPackaging = { ...receipt, commands: receipt.commands.slice(0, 2) }
  expect(identity.validateBuildReceipt(missingPackaging).errors.join("\n")).toContain(
    "commands must record the CLI, desktop, and packaging build commands",
  )

  const emptyTools = { ...receipt, tools: {} }
  const toolErrors = identity.validateBuildReceipt(emptyTools).errors.join("\n")
  for (const key of [
    "bun",
    "bunVersion",
    "node",
    "electron",
    "electronBuilder",
    "electronVite",
    "platform",
    "kernel",
  ]) {
    expect(toolErrors).toContain(`tools.${key} must be a non-empty string`)
  }

  const missingArtifact = { files: artifactIdentity.files.filter((file) => file.path !== "chrome-sandbox") }
  expect(
    identity
      .validateBuildReceipt(receipt, { sourceIdentity: source, artifactIdentity: missingArtifact })
      .errors.join("\n"),
  ).toContain("build receipt output is missing from candidate: chrome-sandbox")

  const setuidChanged = {
    files: artifactIdentity.files.map((file) => (file.path === "chrome-sandbox" ? { ...file, setuid: true } : file)),
  }
  expect(
    identity
      .validateBuildReceipt(receipt, { sourceIdentity: source, artifactIdentity: setuidChanged })
      .errors.join("\n"),
  ).toContain("candidate artifact setuid flag does not match build receipt: chrome-sandbox")

  const badArtifactField = {
    ...receipt,
    outputs: {
      ...receipt.outputs,
      artifacts: receipt.outputs.artifacts.map((artifact) =>
        artifact.path === "resources/app.asar" ? { ...artifact, mode: -1 } : artifact,
      ),
    },
  }
  expect(identity.validateBuildReceipt(badArtifactField).errors.join("\n")).toContain(
    "outputs.artifacts[2].mode must be a valid permission mode",
  )
})

test("journey refuses missing source identity and missing build receipt before launching", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omnixa-journey-refusal-"))
  try {
    const results = path.join(dir, "results")
    const script = path.join(scriptsDir, "web-panel-packaged-linux.cjs")
    const nodeSyntax = spawnSync("node", ["--check", script], { encoding: "utf8", timeout: 15000 })
    expect(nodeSyntax.status, nodeSyntax.stderr).toBe(0)

    const baseEnv = {
      ...process.env,
      OMNIXA_WEBPANEL_WORKSPACE: workspaceDir,
      OMNIXA_WEBPANEL_RESULTS: results,
      OMNIXA_WEBPANEL_CANDIDATE: path.join(dir, "candidate"),
      OMNIXA_WEBPANEL_PROFILE: path.join(dir, "profile"),
    }
    const missingSource = spawnSync(process.execPath, [script], { env: baseEnv, encoding: "utf8", timeout: 30000 })
    expect(missingSource.status).not.toBe(0)
    expect(missingSource.stderr).toContain("OMNIXA_WEBPANEL_SOURCE_IDENTITY is required")

    const missingBuild = spawnSync(process.execPath, [script], {
      env: { ...baseEnv, OMNIXA_WEBPANEL_SOURCE_IDENTITY: path.join(dir, "source.json") },
      encoding: "utf8",
      timeout: 30000,
    })
    expect(missingBuild.status).not.toBe(0)
    expect(missingBuild.stderr).toContain("source identity is missing or unreadable")

    const invalidSource = path.join(dir, "invalid-source.json")
    writeFileSync(invalidSource, JSON.stringify({ schema: identity.SOURCE_SCHEMA }))
    const invalid = spawnSync(process.execPath, [script], {
      env: { ...baseEnv, OMNIXA_WEBPANEL_SOURCE_IDENTITY: invalidSource },
      encoding: "utf8",
      timeout: 30000,
    })
    expect(invalid.status).not.toBe(0)
    expect(invalid.stderr).toContain("source identity is invalid")

    const validSource = path.join(dir, "valid-source.json")
    writeFileSync(validSource, JSON.stringify(fixtureSource()))
    const missingReceipt = spawnSync(process.execPath, [script], {
      env: { ...baseEnv, OMNIXA_WEBPANEL_SOURCE_IDENTITY: validSource },
      encoding: "utf8",
      timeout: 30000,
    })
    expect(missingReceipt.status).not.toBe(0)
    expect(missingReceipt.stderr).toContain("OMNIXA_WEBPANEL_BUILD_RECEIPT is required")

    const invalidReceipt = path.join(dir, "invalid-build.json")
    writeFileSync(invalidReceipt, JSON.stringify({ schema: identity.BUILD_SCHEMA }))
    const invalidBuild = spawnSync(process.execPath, [script], {
      env: {
        ...baseEnv,
        OMNIXA_WEBPANEL_SOURCE_IDENTITY: validSource,
        OMNIXA_WEBPANEL_BUILD_RECEIPT: invalidReceipt,
      },
      encoding: "utf8",
      timeout: 30000,
    })
    expect(invalidBuild.status).not.toBe(0)
    expect(invalidBuild.stderr).toContain("build receipt is invalid")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("collector on the real tree validates and includes the harness files", () => {
  const identityValue = collector.collect(workspaceDir)
  expect(identity.validateSourceIdentity(identityValue).ok).toBe(true)
  expect(identityValue.files.some((file) => file.path.endsWith("web-panel-manager.ts"))).toBe(true)
  expect(identityValue.harness.files.some((file) => file.path.endsWith("web-panel-packaged-identity.cjs"))).toBe(true)
  expect(identityValue.harness.fileCount).toBeGreaterThanOrEqual(6)
})
