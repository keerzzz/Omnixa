import { Struct, type Schema } from "effect"
import { expect, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash, generateKeyPairSync, sign } from "node:crypto"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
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
  validateSourceIdentity: (value: Schema.Json) => { ok: boolean; errors: string[] }
  validateBuildReceipt: (
    value: Schema.Json,
    options?: {
      sourceIdentity?: SourceFixture
      artifactIdentity?: { files: ReturnType<typeof fixtureBuild>["outputs"]["artifacts"]; managementEnvelope?: string }
    },
  ) => { ok: boolean; errors: string[] }
  loadSourceIdentity: (file: string) => SourceFixture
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

function fixtureSignedBuild() {
  const receipt = fixtureBuild(fixtureSource())
  const key = generateKeyPairSync("ed25519")
  const configPath = "/tmp/evidence/management-trust.json"

  const config = JSON.stringify({
    buildID: "isolated-build-1",
    channel: "dev",
    platform: "linux",
    arch: "x64",
    keys: [{ id: "review", publicKey: key.publicKey.export({ type: "spki", format: "pem" }) }],
  })

  const roles = new Map([
    ["ai.omnixa.desktop.dev", "desktop"],
    ["resources/app.asar", "app"],
    ["resources/omnixa-cli", "cli"],
  ])

  const files = receipt.outputs.artifacts.map((file) => ({
    path: file.path,
    size: file.size,
    sha256: file.sha256,
    role: roles.get(file.path) ?? "runtime",
  }))

  const runtime = { ...receipt.outputs.artifacts[0], path: "locales/en-US.pak", sha256: sha256("runtime") }
  files.push({ path: runtime.path, size: runtime.size, sha256: runtime.sha256, role: "runtime" })

  const payload = JSON.stringify({
    schema: "omnixa.management-build/1",
    buildID: "isolated-build-1",
    channel: "dev",
    platform: "linux",
    arch: "x64",
    files,
  })

  const envelope = JSON.stringify({
    schema: "omnixa.management-build-envelope/1",
    keyID: "review",
    payload,
    signature: sign(null, Buffer.from(payload), key.privateKey).toString("base64url"),
  })

  const result = {
    buildID: "isolated-build-1",
    keyID: "review",
    files: files.length,
    fuses: { version: "1", 0: 48, 2: 48, 3: 48, 5: 49 },
    sha256: sha256(envelope),
  }

  const managementIdentity = { ...result, configPath, config, configSha256: sha256(config), envelope }
  const managementConfig = { path: configPath, sha256: managementIdentity.configSha256 }

  return {
    ...receipt,
    channel: "dev",
    managementIdentity,
    outputs: {
      ...receipt.outputs,
      artifacts: [
        ...receipt.outputs.artifacts,
        runtime,
        {
          ...receipt.outputs.artifacts[0],
          path: "resources/omnixa.management-build.json",
          size: Buffer.byteLength(envelope),
          sha256: result.sha256,
        },
      ],
    },
    commands: [
      ...receipt.commands.map((command) => ({ ...command, managementConfig })),
      {
        command: `bun scripts/finalize-management-identity.ts /tmp/candidate ${configPath} dev x64 review`,
        cwd: "/tmp/ws/packages/desktop",
        exitCode: 0,
        durationMs: 1,
        output: JSON.stringify(result),
        managementConfig,
      },
    ],
  }
}

test("signed build evidence binds config, signer, every runtime artifact, fuses, and finalization", () => {
  const receipt = fixtureSignedBuild()
  const candidate = { files: receipt.outputs.artifacts, managementEnvelope: receipt.managementIdentity.envelope }
  expect(identity.validateBuildReceipt(receipt, { artifactIdentity: candidate })).toEqual({ ok: true, errors: [] })
  expect(identity.validateBuildReceipt(fixtureBuild(fixtureSource())).ok).toBe(true)

  const cases: { change: (value: ReturnType<typeof fixtureSignedBuild>) => void; error: string }[] = [
    {
      change: (value) => {
        value.managementIdentity.config += "\n"
      },
      error: "configSha256 does not match config contents",
    },
    {
      change: (value) => {
        value.managementIdentity.buildID = "other"
      },
      error: "config does not match the Linux dev build target",
    },
    {
      change: (value) => {
        value.managementIdentity.keyID = "other"
      },
      error: "envelope does not match the recorded signer",
    },
    {
      change: (value) => {
        value.managementIdentity.fuses[0] = 49
      },
      error: "fuses do not enforce",
    },
    {
      change: (value) => {
        value.managementIdentity.files += 1
      },
      error: "manifest does not match the compiled config",
    },
    {
      change: (value) => {
        value.commands[0].managementConfig.sha256 = "0".repeat(64)
      },
      error: "same config to compilation, packaging, and finalization",
    },
    {
      change: (value) => {
        value.commands[1].managementConfig.path = "/other/trust.json"
      },
      error: "same config to compilation, packaging, and finalization",
    },
    {
      change: (value) => {
        value.commands.pop()
      },
      error: "same config to compilation, packaging, and finalization",
    },
    {
      change: (value) => {
        value.commands.unshift(value.commands.pop()!)
      },
      error: "same config to compilation, packaging, and finalization",
    },
    {
      change: (value) => {
        value.commands[3].output = "{}"
      },
      error: "does not match the finalizer command result",
    },
    {
      change: (value) => {
        value.outputs.artifacts.pop()
      },
      error: "envelope output is missing or mismatched",
    },
    {
      change: (value) => {
        value.outputs.artifacts.find((file) => file.path === "locales/en-US.pak")!.sha256 = "f".repeat(64)
      },
      error: "signed artifact mismatch: locales/en-US.pak",
    },
  ]

  for (const entry of cases) {
    const changed = structuredClone(receipt)
    entry.change(changed)
    expect(identity.validateBuildReceipt(changed).errors.join("\n")).toContain(entry.error)
  }

  expect(identity.validateBuildReceipt(Struct.omit(receipt, ["managementIdentity"])).errors.join("\n")).toContain(
    "managementIdentity is required for a signed build",
  )
  expect(
    identity
      .validateBuildReceipt(receipt, { artifactIdentity: { ...candidate, managementEnvelope: "{}" } })
      .errors.join("\n"),
  ).toContain("candidate management identity does not match the frozen envelope")
})

test("signed build evidence rejects a different key and altered payload even when their hashes are updated", () => {
  const original = fixtureSignedBuild()
  const wrongKey = structuredClone(original)
  const config = JSON.parse(wrongKey.managementIdentity.config)
  config.keys[0].publicKey = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" })
  wrongKey.managementIdentity.config = JSON.stringify(config)
  wrongKey.managementIdentity.configSha256 = sha256(wrongKey.managementIdentity.config)
  wrongKey.commands.forEach((command) => {
    command.managementConfig.sha256 = wrongKey.managementIdentity.configSha256
  })
  expect(identity.validateBuildReceipt(wrongKey).errors.join("\n")).toContain(
    "signature is not valid for the compiled config",
  )

  const changed = structuredClone(original)
  const envelope = JSON.parse(changed.managementIdentity.envelope)
  const manifest = JSON.parse(envelope.payload)
  manifest.buildID = "old-build"
  envelope.payload = JSON.stringify(manifest)
  changed.managementIdentity.envelope = JSON.stringify(envelope)
  changed.managementIdentity.sha256 = sha256(changed.managementIdentity.envelope)
  const output = changed.outputs.artifacts.find((file) => file.path === "resources/omnixa.management-build.json")!
  output.size = Buffer.byteLength(changed.managementIdentity.envelope)
  output.sha256 = changed.managementIdentity.sha256
  expect(identity.validateBuildReceipt(changed).errors.join("\n")).toContain(
    "signature is not valid for the compiled config",
  )
  expect(identity.validateBuildReceipt(changed).errors.join("\n")).toContain(
    "manifest does not match the compiled config",
  )
})

// Unit jobs start from a checkout without a built app. Keep fixture output out of the real workspace.
function packagedWorkspace(dir: string) {
  const root = path.join(dir, "workspace")
  execFileSync("git", ["clone", "--quiet", "--shared", "--no-checkout", "--no-tags", workspaceDir, root])
  const source = collector.collect(workspaceDir)
  const paths = new Set([
    ...identity.REQUIRED_BUILD_INPUTS,
    ...source.files.map((file) => file.path),
    ...source.harness.files.map((file) => file.path),
  ])
  for (const relative of paths) {
    const file = path.join(root, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    copyFileSync(path.join(workspaceDir, relative), file)
  }
  mkdirSync(path.join(root, "packages/app/dist"))
  writeFileSync(path.join(root, "packages/app/dist/index.html"), "<title>Packaged fixture</title>")
  return root
}

test("collector CLI requires a built app and writes a validated identity only for an existing workspace", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omnixa-identity-"))

  try {
    const root = packagedWorkspace(dir)
    const output = path.join(dir, "nested/source-identity.json")
    const script = path.join(scriptsDir, "web-panel-packaged-source-identity.cjs")
    const stdout = execFileSync(process.execPath, [script, root, output], { encoding: "utf8" })

    expect(stdout).toContain(output)
    const written = identity.loadSourceIdentity(output)
    expect(written.schema).toBe(identity.SOURCE_SCHEMA)
    expect(written.workspace).toBe(root)
    expect(written.files.length).toBeGreaterThanOrEqual(identity.REQUIRED_SOURCE_FILES.length)
    expect(written.buildInputs.fileCount).toBeGreaterThan(0)
    expect(written.buildInputs.appDist).toMatchObject({ present: true, fileCount: 1 })
    expect(identity.validateSourceIdentity(written).ok).toBe(true)

    rmSync(path.join(root, "packages/app/dist"), { recursive: true })
    const refused = path.join(dir, "refused.json")
    for (const workspace of [root, path.join(dir, "missing")]) {
      const failure = spawnSync(process.execPath, [script, workspace, refused], { encoding: "utf8" })
      expect(failure.status).toBe(1)
      if (workspace === root) expect(failure.stderr).toContain("buildInputs.appDist.present must be true")
      expect(existsSync(refused)).toBe(false)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("source identity validation rejects missing, partial, and tampered records", () => {
  const valid = fixtureSource()
  expect(identity.validateSourceIdentity(valid).ok).toBe(true)
  expect(identity.validateSourceIdentity({ ...valid, workspace: "relative/workspace" }).errors).toContain(
    "workspace must be an absolute path",
  )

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

  const missingReceiptHarness = { ...receipt, inputs: Struct.omit(receipt.inputs, ["harnessFingerprint"]) }
  expect(identity.validateBuildReceipt(missingReceiptHarness).errors.join("\n")).toContain(
    "inputs.harnessFingerprint must be a sha256 hex",
  )

  const missingReceiptAppDist = { ...receipt, inputs: Struct.omit(receipt.inputs, ["appDistFingerprint"]) }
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

test("pilot journey requires matching bwrap evidence before touching the candidate", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "omnixa-pilot-identity-"))

  try {
    const source = fixtureSource()
    const digest = "6f714e19a1b94caff9f4927070db8aa7cb6ea4543305850d2eb94e76833c4a6e"

    const env = {
      PATH: process.env.PATH,
      OMNIXA_WEBPANEL_WORKSPACE: workspaceDir,
      OMNIXA_WEBPANEL_RESULTS: dir,
      OMNIXA_WEBPANEL_TMP: dir,
      OMNIXA_WEBPANEL_CANDIDATE: path.join(dir, "missing"),
      OMNIXA_WEBPANEL_PROFILE: dir,
      OMNIXA_WEBPANEL_PILOT: "1",
      OMNIXA_PACKAGE_PILOT: dir,
      OMNIXA_PACKAGE_PILOT_SHA256: digest,
      OMNIXA_WEBPANEL_SOURCE_IDENTITY: path.join(dir, "source.json"),
      OMNIXA_WEBPANEL_BUILD_RECEIPT: path.join(dir, "build.json"),
    }

    writeFileSync(env.OMNIXA_WEBPANEL_SOURCE_IDENTITY, JSON.stringify(source))
    writeFileSync(env.OMNIXA_WEBPANEL_BUILD_RECEIPT, JSON.stringify(fixtureBuild(source)))

    for (const [runner, enabled] of [
      ["direct", true],
      ["bwrap", false],
    ] as const) {
      writeFileSync(
        path.join(dir, "host-environment.json"),
        JSON.stringify({
          runner,
          bwrap: { available: runner === "bwrap" },
          osSandbox: { enabled },
          pilot: { requested: true, fixtureDigest: digest },
        }),
      )

      const result = spawnSync(process.execPath, [path.join(scriptsDir, "web-panel-packaged-linux.cjs")], {
        env: { ...env, OMNIXA_WEBPANEL_RUNNER: runner },
        encoding: "utf8",
        timeout: 15000,
      })

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("pilot requires the sandboxed bwrap runner")
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test.skipIf(process.platform !== "linux")(
  "packaged wrappers keep direct runs ordinary and require a sandbox for pilot",
  () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "omnixa-wrapper-"))

    try {
      mkdirSync(path.join(dir, "resources"))
      writeFileSync(path.join(dir, "ai.omnixa.desktop.dev"), "placeholder", { mode: 0o700 })
      writeFileSync(path.join(dir, "resources/omnixa-cli"), "placeholder", { mode: 0o700 })
      writeFileSync(path.join(dir, "resources/app.asar"), "placeholder")
      const direct = "scripts/test-web-panel-packaged-direct-linux.sh"
      const sandboxed = "scripts/test-web-panel-packaged-linux.sh"
      const output = path.join(dir, "results")
      const build = path.join(dir, "build.json")
      writeFileSync(build, JSON.stringify(fixtureBuild(fixtureSource())))

      // Leave chrome-sandbox absent so the real journey stops at artifact collection, before Electron.
      if (Bun.which("xvfb-run") && Bun.which("xauth")) {
        const root = packagedWorkspace(dir)
        for (const modules of ["node_modules", "packages/app/node_modules", "packages/desktop/node_modules"]) {
          symlinkSync(path.join(workspaceDir, modules), path.join(root, modules), "dir")
        }
        const ordinary = spawnSync("bash", [direct, dir, output], {
          cwd: path.join(root, "packages/desktop"),
          env: { PATH: process.env.PATH, OMNIXA_WEBPANEL_PILOT: "0", OMNIXA_WEBPANEL_BUILD_RECEIPT: build },
          encoding: "utf8",
          timeout: 20000,
        })

        expect(ordinary.status, ordinary.stderr).toBe(1)
        expect(ordinary.stdout + ordinary.stderr).toContain(path.join(dir, "chrome-sandbox"))
        expect(JSON.parse(readFileSync(path.join(output, "host-environment.json"), "utf8"))).toMatchObject({
          runner: "direct",
          pilot: { requested: false, fixtureDigest: "" },
        })
      }

      for (const [wrapper, mode, expected] of [
        [direct, "1", 69],
        [sandboxed, "1", 69],
        [direct, "invalid", 64],
        [sandboxed, "invalid", 64],
      ] as const) {
        const result = spawnSync("bash", [wrapper, dir, path.join(dir, "refused")], {
          cwd: packageDir,
          env: { PATH: process.env.PATH, OMNIXA_WEBPANEL_PILOT: mode, OMNIXA_ELECTRON_ALLOW_UNSANDBOXED_DEV: "1" },
          encoding: "utf8",
        })

        expect(result.status, wrapper + ": " + result.stderr).toBe(expected)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test("collector covers the real source and harness even before the app build", () => {
  const identityValue = collector.collect(workspaceDir)
  const expected = existsSync(path.join(workspaceDir, "packages/app/dist"))
    ? []
    : [
        "buildInputs.appDist.present must be true",
        "buildInputs.appDist.fileCount must be a positive integer",
        "buildInputs.appDist.fingerprint must be a sha256 hex",
      ]
  expect(identity.validateSourceIdentity(identityValue).errors).toEqual(expected)
  expect(identityValue.files.some((file) => file.path.endsWith("web-panel-manager.ts"))).toBe(true)
  expect(identityValue.harness.files.some((file) => file.path.endsWith("web-panel-packaged-identity.cjs"))).toBe(true)
  expect(identityValue.harness.fileCount).toBeGreaterThanOrEqual(6)
})
