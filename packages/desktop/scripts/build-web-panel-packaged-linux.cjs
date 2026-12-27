// Deterministic build runner for the packaged Web Panel journey. It freezes source/build inputs,
// rebuilds the Linux dev-channel candidate into a new output directory, checks the inputs did not
// change, and binds the output hashes to the build record so the journey can run against the same
// candidate with a verifiable provenance chain. It does not commit, push, or modify tracked files.
const assert = require("node:assert/strict")

const { execFileSync } = require("node:child_process")

const { createHash, generateKeyPairSync, randomUUID } = require("node:crypto")

const {
  copyFileSync,
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} = require("node:fs")

const path = require("node:path")

const { BUILD_SCHEMA, validateBuildReceipt } = require("./web-panel-packaged-identity.cjs")

const args = process.argv.slice(2)

const isolatedIdentity = args.includes("--isolated-management-identity")

const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)

  return index >= 0 && index + 1 < args.length ? args[index + 1] : fallback
}

const workspaceDir = path.resolve(option("workspace", process.cwd()))

const policyFile = option("isolated-policy")

if (args.includes("--isolated-policy") && (!isolatedIdentity || !policyFile || !path.isAbsolute(policyFile)))
  throw new Error("An absolute --isolated-policy requires --isolated-management-identity")

const outputDir = path.resolve(option("output", ""))

if (!outputDir || outputDir === workspaceDir) {
  process.stderr.write("Usage: node build-web-panel-packaged-linux.cjs --output DIR [--workspace DIR]\n")
  process.exit(64)
}

const resultsDir = path.join(outputDir, "evidence")

const cliDist = path.join(outputDir, "cli")

const desktopDist = path.join(outputDir, "desktop")

const candidateDir = path.join(desktopDist, "linux-unpacked")

const sourceIdentityFile = path.join(resultsDir, "source-identity.json")

const buildReceiptFile = path.join(resultsDir, "build-receipt.json")

const projectBun = path.join(workspaceDir, "script", "bun")

const HARNESS_EXCLUDED =
  /^packages\/desktop\/scripts\/(?:web-panel-packaged-|test-web-panel-packaged-|build-web-panel-packaged-)/

const bunVersion = JSON.parse(readFileSync(path.join(workspaceDir, "package.json"), "utf8")).packageManager

const version = JSON.parse(readFileSync(path.join(workspaceDir, "packages/desktop/package.json"), "utf8")).version

/** @returns {Promise<string>} */
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256")
    const stream = createReadStream(file)
    stream.on("error", reject)
    stream.on("data", (chunk) => hash.update(chunk))
    stream.on("end", () => resolve(hash.digest("hex")))
  })
}

function run(command, commandArgs, cwd, env = {}, input) {
  const configPath = env.OMNIXA_MANAGEMENT_BUILD_CONFIG
  const configText = configPath ? readFileSync(configPath, "utf8") : undefined

  const managementConfig =
    configText === undefined
      ? undefined
      : { path: configPath, sha256: createHash("sha256").update(configText).digest("hex") }

  const started = Date.now()

  const result = execFileSync(command, commandArgs, {
    cwd,
    env: { ...process.env, OMNIXA_MANAGEMENT_BUILD_CONFIG: undefined, ...env },
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
  })

  if (configPath)
    assert.equal(readFileSync(configPath, "utf8"), configText, "Management build configuration changed during command")

  return {
    command: [command, ...commandArgs].join(" "),
    cwd,
    exitCode: 0,
    durationMs: Date.now() - started,
    output: result.slice(-4000),
    managementConfig,
  }
}

function requireTool(name, probeArgs) {
  try {
    return execFileSync(name, probeArgs, { encoding: "utf8" }).trim()
  } catch (error) {
    throw new Error(
      `Required build tool unavailable: ${name} (${error instanceof Error ? error.message : String(error)})`,
      { cause: error },
    )
  }
}

async function main() {
  assert.ok(!existsSync(outputDir), "Use a new output directory for each candidate")
  mkdirSync(resultsDir, { recursive: true })
  const startedAt = new Date().toISOString()
  const collector = require("./web-panel-packaged-source-identity.cjs")
  const before = collector.collect(workspaceDir)
  writeFileSync(sourceIdentityFile, `${JSON.stringify(before, null, 2)}\n`)
  assert.equal(before.git.head.length >= 40, true)
  assert.ok(before.files.length > 0)
  assert.ok(before.buildInputs.fileCount > 0)

  // Freeze the candidate source: tracked base = git HEAD + frozen.patch; untracked candidate files are
  // copied under frozen-untracked/. bun.lock is part of buildInputs and hashed explicitly.
  const patchFile = path.join(resultsDir, "frozen.patch")
  writeFileSync(
    patchFile,
    execFileSync("git", ["-C", workspaceDir, "diff", "--binary", "HEAD", "--"], {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  )
  // The build harness itself is not part of the candidate; copy it so the journey code that produced
  // this record is frozen alongside the candidate patch.
  const harnessSnapshotDir = path.join(resultsDir, "frozen-harness")

  for (const relative of [
    "packages/desktop/scripts/web-panel-packaged-identity.cjs",
    "packages/desktop/scripts/web-panel-packaged-source-identity.cjs",
    "packages/desktop/scripts/web-panel-packaged-linux.cjs",
    "packages/desktop/scripts/test-web-panel-packaged-linux.sh",
    "packages/desktop/scripts/test-web-panel-packaged-direct-linux.sh",
    "packages/desktop/scripts/build-web-panel-packaged-linux.cjs",
  ]) {
    const destination = path.join(harnessSnapshotDir, relative)
    mkdirSync(path.dirname(destination), { recursive: true })
    copyFileSync(path.join(workspaceDir, relative), destination)
  }

  const untrackedSnapshotDir = path.join(resultsDir, "frozen-untracked")

  const untrackedCandidateFiles = before.git.porcelain
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter((relative) => relative.startsWith("packages/"))
    .flatMap((relative) => {
      const absolute = path.join(workspaceDir, relative)
      const info = statSync(absolute)

      if (!info.isDirectory()) return [relative]
      const collected = []

      const visit = (directory, prefix) => {
        for (const name of require("node:fs").readdirSync(directory).sort()) {
          const child = path.join(directory, name)
          const childRelative = `${prefix}/${name}`
          const childInfo = statSync(child)

          if (childInfo.isDirectory()) visit(child, childRelative)
          else if (childInfo.isFile()) collected.push(childRelative)
        }
      }

      visit(absolute, relative)

      return collected
    })
    .filter((relative) => !HARNESS_EXCLUDED.test(relative))

  for (const relative of untrackedCandidateFiles) {
    const destination = path.join(untrackedSnapshotDir, relative)
    mkdirSync(path.dirname(destination), { recursive: true })
    copyFileSync(path.join(workspaceDir, relative), destination)
  }

  const lockfileSha256 = await sha256File(path.join(workspaceDir, "bun.lock"))
  const patchSha256 = await sha256File(patchFile)
  // The test signer exists only for this isolated build. Only its public half is frozen or embedded.
  const signer = isolatedIdentity ? generateKeyPairSync("ed25519") : undefined
  const config = path.join(resultsDir, "management-trust.json")
  const keyID = "isolated-" + randomUUID()
  const buildID = before.buildInputs.fingerprint + "." + randomUUID()
  const environment = { OMNIXA_CHANNEL: "dev", OMNIXA_VERSION: version, OMNIXA_CLI_DIST: cliDist }

  if (signer) {
    const keys = [{ id: keyID, publicKey: signer.publicKey.export({ type: "spki", format: "pem" }) }]
    const isolated = policyFile ? JSON.parse(readFileSync(policyFile, "utf8")) : undefined
    writeFileSync(config, JSON.stringify({ buildID, channel: "dev", platform: "linux", arch: "x64", keys, isolated }))
    environment.OMNIXA_MANAGEMENT_BUILD_CONFIG = config
  }

  const configSha256 = signer ? await sha256File(config) : undefined

  const tools = {
    bun: bunVersion,
    bunVersion: requireTool(projectBun, ["--version"]),
    node: process.version,
    electron: JSON.parse(
      readFileSync(path.join(workspaceDir, "packages/desktop/node_modules/electron/package.json"), "utf8"),
    ).version,
    electronBuilder: JSON.parse(
      readFileSync(path.join(workspaceDir, "packages/desktop/node_modules/electron-builder/package.json"), "utf8"),
    ).version,
    electronVite: JSON.parse(
      readFileSync(path.join(workspaceDir, "packages/desktop/node_modules/electron-vite/package.json"), "utf8"),
    ).version,
    platform: `${process.platform}-${process.arch}`,
    kernel: requireTool("uname", ["-sr"]),
  }

  const commands = []
  commands.push(
    run(
      projectBun,
      ["run", "build", "--target=omnixa-linux-x64-baseline", "--skip-install", "--skip-web-ui", `--outdir=${cliDist}`],
      path.join(workspaceDir, "packages/cli"),
      environment,
    ),
  )
  const cliBinary = path.join(cliDist, "cli-linux-x64-baseline/bin/omnixa")
  assert.equal(existsSync(cliBinary), true, `CLI build did not produce ${cliBinary}`)
  commands.push(run(projectBun, ["run", "build"], path.join(workspaceDir, "packages/desktop"), environment))
  // A development fixture may have left an app in the installed Electron resources.
  const runtime = path.join(workspaceDir, "packages/desktop/node_modules/electron/dist")
  const electronDist = path.join(outputDir, "electron")
  cpSync(runtime, electronDist, {
    recursive: true,
    filter: (file) =>
      !["resources/app", "resources/app.asar", "resources/app.asar.unpacked"].includes(path.relative(runtime, file)),
  })
  commands.push(
    run(
      projectBun,
      [
        "run",
        "package",
        "--linux",
        "dir",
        "--publish",
        "never",
        `--config.electronDist=${electronDist}`,
        `--config.directories.output=${desktopDist}`,
      ],
      path.join(workspaceDir, "packages/desktop"),
      environment,
    ),
  )

  let managementIdentity

  if (signer) {
    assert.equal(await sha256File(config), configSha256)
    const secret = Buffer.from(signer.privateKey.export({ type: "pkcs8", format: "pem" }))

    try {
      const finalized = run(
        projectBun,
        ["scripts/finalize-management-identity.ts", candidateDir, config, "dev", "x64", keyID],
        path.join(workspaceDir, "packages/desktop"),
        environment,
        secret,
      )

      commands.push(finalized)
      managementIdentity = {
        ...JSON.parse(finalized.output),
        configSha256,
        configPath: config,
        config: readFileSync(config, "utf8"),
        envelope: readFileSync(path.join(candidateDir, "resources/omnixa.management-build.json"), "utf8"),
      }
      assert.equal(managementIdentity.buildID, buildID)
      assert.equal(managementIdentity.keyID, keyID)
    } finally {
      secret.fill(0)
    }
  }

  const after = collector.collect(workspaceDir)

  const inputsUnchanged =
    after.git.head === before.git.head &&
    after.git.dirty === before.git.dirty &&
    after.fingerprint === before.fingerprint &&
    after.buildInputs.fingerprint === before.buildInputs.fingerprint &&
    after.buildInputs.appDist.fingerprint === before.buildInputs.appDist.fingerprint &&
    after.harness.fingerprint === before.harness.fingerprint

  const artifactPaths = managementIdentity
    ? [
        ...JSON.parse(JSON.parse(managementIdentity.envelope).payload).files.map((entry) => entry.path),
        "resources/omnixa.management-build.json",
      ]
    : [
        "ai.omnixa.desktop.dev",
        "chrome-sandbox",
        "resources/app.asar",
        "resources/omnixa-cli",
        "resources/omnixa-cli.version",
      ]

  const artifacts = []

  for (const relative of artifactPaths) {
    const absolute = path.join(candidateDir, relative)
    const info = statSync(absolute)
    artifacts.push({
      path: relative,
      size: info.size,
      mode: info.mode & 0o7777,
      uid: info.uid,
      gid: info.gid,
      mtime: info.mtime.toISOString(),
      sha256: await sha256File(absolute),
      setuid: (info.mode & 0o4000) !== 0,
    })
  }

  const cliSha256 = await sha256File(cliBinary)
  const packagedCli = artifacts.find((item) => item.path === "resources/omnixa-cli")

  const receipt = {
    schema: BUILD_SCHEMA,
    startedAt,
    finishedAt: new Date().toISOString(),
    workspace: workspaceDir,
    version,
    channel: "dev",
    tools,
    commands,
    managementIdentity,
    inputs: {
      gitHead: before.git.head,
      branch: before.git.branch,
      dirty: before.git.dirty,
      porcelain: before.git.porcelain,
      filesFingerprint: before.fingerprint,
      buildInputsFingerprint: before.buildInputs.fingerprint,
      appDistFingerprint: before.buildInputs.appDist.fingerprint,
      harnessFingerprint: before.harness.fingerprint,
      sourceIdentity: sourceIdentityFile,
      patchFile,
      patchSha256,
      harnessSnapshotDir,
      untrackedSnapshotDir,
      untrackedSnapshotFiles: untrackedCandidateFiles,
      lockfileSha256,
      note: "source-identity.json lists every frozen candidate source and build input file with size and sha256; frozen.patch is git diff HEAD; frozen-untracked/ copies untracked candidate files; porcelain lists tracked modifications and untracked files at build start. No commit or push is required or performed.",
    },
    checks: {
      inputsUnchanged,
      cliBinaryMatchesPackagedCli: packagedCli?.sha256 === cliSha256,
    },
    outputs: {
      candidateDir,
      cliBinary,
      cli: { path: cliBinary, size: statSync(cliBinary).size, sha256: cliSha256 },
      artifacts,
    },
  }

  writeFileSync(buildReceiptFile, `${JSON.stringify(receipt, null, 2)}\n`)
  const validation = validateBuildReceipt(receipt)

  if (!validation.ok) throw new Error(`build receipt is invalid:\n- ${validation.errors.join("\n- ")}`)

  if (!inputsUnchanged)
    throw new Error("Source/build inputs changed during the build; the candidate is not bound to a frozen input set")

  if (!receipt.checks.cliBinaryMatchesPackagedCli)
    throw new Error("Packaged omnixa-cli does not match the CLI build output")
  process.stdout.write(
    `candidate=${candidateDir}\nbuildReceipt=${buildReceiptFile}\nsourceIdentity=${sourceIdentityFile}\napp.asar=${artifacts.find((item) => item.path === "resources/app.asar").sha256}\n`,
  )
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  process.exit(1)
})
