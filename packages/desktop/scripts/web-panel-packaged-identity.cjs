// Shared identity contracts for the packaged Web Panel journey. Kept free of Electron/Playwright so the
// collector, build runner, journey, wrappers, and deterministic tests all validate the same shape.
const { createHash, createPublicKey, verify } = require("node:crypto")

const { readFileSync } = require("node:fs")

const { isAbsolute } = require("node:path")

const { isBoolean, isObject, isString } = require("effect/Predicate")

const SOURCE_SCHEMA = "omnixa.web-panel.source-identity/1"

const BUILD_SCHEMA = "omnixa.web-panel.build-receipt/1"

const HARNESS_PATTERN =
  /^packages\/desktop\/scripts\/(?:web-panel-packaged-|test-web-panel-packaged-|build-web-panel-packaged-)/

const REQUIRED_SOURCE_FILES = [
  "packages/desktop/src/main/extension/web-panel-bridge.ts",
  "packages/desktop/src/main/extension/web-panel-manager.ts",
  "packages/desktop/src/main/extension/web-panel-protocol.ts",
  "packages/desktop/src/main/extension/web-panel-service.ts",
  "packages/schema/src/gui-extension.ts",
]

const REQUIRED_HARNESS_FILES = [
  "packages/desktop/scripts/web-panel-packaged-identity.cjs",
  "packages/desktop/scripts/web-panel-packaged-source-identity.cjs",
  "packages/desktop/scripts/web-panel-packaged-linux.cjs",
  "packages/desktop/scripts/test-web-panel-packaged-linux.sh",
  "packages/desktop/scripts/test-web-panel-packaged-direct-linux.sh",
  "packages/desktop/scripts/build-web-panel-packaged-linux.cjs",
]

const REQUIRED_BUILD_INPUTS = [
  "package.json",
  "bun.lock",
  "packages/app/package.json",
  "packages/cli/package.json",
  "packages/desktop/package.json",
  "packages/desktop/electron-builder.config.ts",
  "packages/desktop/electron.vite.config.ts",
  "packages/desktop/src/main/extension/web-panel-manager.ts",
  "packages/desktop/src/main/extension/web-panel-service.ts",
  "packages/schema/src/gui-extension.ts",
]

const sha256Pattern = /^[a-f0-9]{64}$/

const gitHeadPattern = /^[a-f0-9]{40,64}$/

// Preserve the existing UTF-16 fingerprint ordering regardless of the host locale.
function comparePaths(a, b) {
  if (a === b) return 0

  return a < b ? -1 : 1
}

function fingerprintFiles(files) {
  const lines = files.map((file) => `${file.path}\0${file.sha256}`).sort(comparePaths)

  return createHash("sha256")
    .update(`${lines.join("\n")}\n`)
    .digest("hex")
}

function validateFileEntries(files, label, errors) {
  if (!Array.isArray(files) || files.length === 0) {
    errors.push(`${label} must be a non-empty array`)

    return false
  }

  let valid = true

  for (const [index, file] of files.entries()) {
    if (!isObject(file)) {
      errors.push(`${label}[${index}] must be an object`)
      valid = false
      continue
    }

    if (!isString(file.path) || !file.path || file.path.startsWith("/") || file.path.includes("..")) {
      errors.push(`${label}[${index}].path must be a safe relative path`)
      valid = false
    }

    if (!isString(file.sha256) || !sha256Pattern.test(file.sha256)) {
      errors.push(`${label}[${index}].sha256 must be a sha256 hex digest`)
      valid = false
    }

    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      errors.push(`${label}[${index}].size must be a non-negative integer`)
      valid = false
    }
  }

  return valid
}

function validateSourceIdentity(value) {
  const errors = []

  if (!isObject(value)) return { ok: false, errors: ["source identity must be an object"] }

  if (value.schema !== SOURCE_SCHEMA) errors.push(`schema must be ${SOURCE_SCHEMA}`)

  if (!isString(value.workspace) || !isAbsolute(value.workspace)) {
    errors.push("workspace must be an absolute path")
  }

  if (!isString(value.collectedAt) || Number.isNaN(Date.parse(value.collectedAt))) {
    errors.push("collectedAt must be an ISO timestamp")
  }

  if (!isObject(value.git)) {
    errors.push("git must be an object")
  } else {
    if (!isString(value.git.head) || !gitHeadPattern.test(value.git.head)) {
      errors.push("git.head must be a 40 or 64 hex commit")
    }

    if (!isString(value.git.branch) || !value.git.branch) errors.push("git.branch must be a non-empty string")

    if (!isBoolean(value.git.dirty)) errors.push("git.dirty must be a boolean")

    if (!Array.isArray(value.git.porcelain) || value.git.porcelain.some((line) => !isString(line))) {
      errors.push("git.porcelain must be an array of strings")
    }
  }

  const filesValid = validateFileEntries(value.files, "files", errors)

  if (filesValid) {
    const present = new Set(value.files.map((file) => file.path))

    for (const required of REQUIRED_SOURCE_FILES) {
      if (!present.has(required)) errors.push(`files is missing required source path: ${required}`)
    }

    if (value.fingerprint !== fingerprintFiles(value.files)) {
      errors.push("fingerprint does not match files")
    }
  }

  if (!isObject(value.buildInputs)) {
    errors.push("buildInputs must be an object")
  } else {
    if (!Number.isSafeInteger(value.buildInputs.fileCount) || value.buildInputs.fileCount < 1) {
      errors.push("buildInputs.fileCount must be a positive integer")
    }

    if (!Array.isArray(value.buildInputs.files) || value.buildInputs.files.length === 0) {
      errors.push("buildInputs.files must be a non-empty array")
    } else {
      if (value.buildInputs.fileCount !== value.buildInputs.files.length) {
        errors.push("buildInputs.fileCount does not match buildInputs.files length")
      }

      const entriesValid = validateFileEntries(value.buildInputs.files, "buildInputs.files", errors)

      if (entriesValid) {
        const present = new Set(value.buildInputs.files.map((file) => file.path))

        for (const required of REQUIRED_BUILD_INPUTS) {
          if (!present.has(required)) errors.push(`buildInputs.files is missing required build input: ${required}`)
        }

        const harness = value.buildInputs.files.filter((file) => HARNESS_PATTERN.test(file.path))

        if (harness.length > 0) errors.push("buildInputs.files must not contain journey harness scripts")

        if (value.buildInputs.fingerprint !== fingerprintFiles(value.buildInputs.files)) {
          errors.push("buildInputs.fingerprint does not match buildInputs.files")
        }
      }
    }

    const appDist = value.buildInputs.appDist

    if (!isObject(appDist)) {
      errors.push("buildInputs.appDist must be an object")
    } else {
      if (appDist.present !== true) errors.push("buildInputs.appDist.present must be true")

      if (!Number.isSafeInteger(appDist.fileCount) || appDist.fileCount < 1) {
        errors.push("buildInputs.appDist.fileCount must be a positive integer")
      }

      if (!sha256Pattern.test(appDist.fingerprint ?? "")) {
        errors.push("buildInputs.appDist.fingerprint must be a sha256 hex")
      }

      if (
        appDist.newestMtime !== null &&
        (!isString(appDist.newestMtime) || Number.isNaN(Date.parse(appDist.newestMtime)))
      ) {
        errors.push("buildInputs.appDist.newestMtime must be an ISO timestamp or null")
      }
    }
  }

  if (!isObject(value.harness)) {
    errors.push("harness must be an object")
  } else {
    if (!sha256Pattern.test(value.harness.fingerprint ?? "")) errors.push("harness.fingerprint must be a sha256 hex")

    if (validateFileEntries(value.harness.files, "harness.files", errors)) {
      const present = new Set(value.harness.files.map((file) => file.path))

      for (const required of REQUIRED_HARNESS_FILES) {
        if (!present.has(required)) errors.push(`harness.files is missing required harness path: ${required}`)
      }

      if (value.harness.fileCount !== value.harness.files.length) {
        errors.push("harness.fileCount does not match harness.files length")
      }

      if (value.harness.fingerprint !== fingerprintFiles(value.harness.files)) {
        errors.push("harness.fingerprint does not match harness.files")
      }
    }
  }

  return { ok: errors.length === 0, errors }
}

function validateBuildReceipt(value, options = {}) {
  const errors = []

  if (!isObject(value)) return { ok: false, errors: ["build receipt must be an object"] }

  if (value.schema !== BUILD_SCHEMA) errors.push(`schema must be ${BUILD_SCHEMA}`)

  if (!isString(value.startedAt) || Number.isNaN(Date.parse(value.startedAt))) {
    errors.push("startedAt must be an ISO timestamp")
  }

  if (!isString(value.finishedAt) || Number.isNaN(Date.parse(value.finishedAt))) {
    errors.push("finishedAt must be an ISO timestamp")
  }

  if (!isObject(value.inputs)) {
    errors.push("inputs must be an object")
  } else {
    if (!isString(value.inputs.gitHead) || !gitHeadPattern.test(value.inputs.gitHead)) {
      errors.push("inputs.gitHead must be a 40 or 64 hex commit")
    }

    if (!isBoolean(value.inputs.dirty)) errors.push("inputs.dirty must be a boolean")

    if (!Array.isArray(value.inputs.porcelain) || value.inputs.porcelain.some((line) => !isString(line))) {
      errors.push("inputs.porcelain must be an array of strings")
    }

    if (!sha256Pattern.test(value.inputs.patchSha256 ?? "")) errors.push("inputs.patchSha256 must be a sha256 hex")

    if (!sha256Pattern.test(value.inputs.lockfileSha256 ?? ""))
      errors.push("inputs.lockfileSha256 must be a sha256 hex")

    if (!isString(value.inputs.patchFile) || !value.inputs.patchFile.startsWith("/")) {
      errors.push("inputs.patchFile must be an absolute path")
    }

    if (!isString(value.inputs.untrackedSnapshotDir) || !value.inputs.untrackedSnapshotDir.startsWith("/")) {
      errors.push("inputs.untrackedSnapshotDir must be an absolute path")
    }

    if (!isString(value.inputs.harnessSnapshotDir) || !value.inputs.harnessSnapshotDir.startsWith("/")) {
      errors.push("inputs.harnessSnapshotDir must be an absolute path")
    }

    if (
      !Array.isArray(value.inputs.untrackedSnapshotFiles) ||
      value.inputs.untrackedSnapshotFiles.some((file) => !isString(file) || file.startsWith("/") || file.includes(".."))
    ) {
      errors.push("inputs.untrackedSnapshotFiles must be an array of safe relative paths")
    }

    if (!sha256Pattern.test(value.inputs.filesFingerprint ?? "")) {
      errors.push("inputs.filesFingerprint must be a sha256 hex")
    }

    if (!sha256Pattern.test(value.inputs.buildInputsFingerprint ?? "")) {
      errors.push("inputs.buildInputsFingerprint must be a sha256 hex")
    }

    if (!sha256Pattern.test(value.inputs.appDistFingerprint ?? "")) {
      errors.push("inputs.appDistFingerprint must be a sha256 hex")
    }

    if (!sha256Pattern.test(value.inputs.harnessFingerprint ?? "")) {
      errors.push("inputs.harnessFingerprint must be a sha256 hex")
    }
  }

  if (!isObject(value.checks)) {
    errors.push("checks must be an object")
  } else {
    for (const key of ["inputsUnchanged", "cliBinaryMatchesPackagedCli"]) {
      if (value.checks[key] !== true) errors.push(`checks.${key} must be true`)
    }
  }

  if (!isObject(value.outputs)) {
    errors.push("outputs must be an object")
  } else {
    if (!Array.isArray(value.outputs.artifacts) || value.outputs.artifacts.length === 0) {
      errors.push("outputs.artifacts must be a non-empty array")
    } else {
      const seenPaths = new Set()

      for (const artifact of value.outputs.artifacts) {
        if (isObject(artifact) && isString(artifact.path)) {
          if (seenPaths.has(artifact.path)) errors.push(`outputs.artifacts contains duplicate path: ${artifact.path}`)
          seenPaths.add(artifact.path)
        }
      }

      for (const required of [
        "ai.omnixa.desktop.dev",
        "chrome-sandbox",
        "resources/app.asar",
        "resources/omnixa-cli",
        "resources/omnixa-cli.version",
      ]) {
        if (!seenPaths.has(required)) errors.push(`build receipt is missing required output: ${required}`)
      }

      for (const [index, artifact] of value.outputs.artifacts.entries()) {
        const label = `outputs.artifacts[${index}]`

        if (!isObject(artifact)) {
          errors.push(`${label} must be an object`)
          continue
        }

        if (
          !isString(artifact.path) ||
          !artifact.path ||
          artifact.path.startsWith("/") ||
          artifact.path.includes("..")
        ) {
          errors.push(`${label}.path must be a safe relative path`)
        }

        if (!Number.isSafeInteger(artifact.size) || artifact.size < 0)
          errors.push(`${label}.size must be a non-negative integer`)

        if (!sha256Pattern.test(artifact.sha256 ?? "")) errors.push(`${label}.sha256 must be a sha256 hex`)

        if (!Number.isSafeInteger(artifact.mode) || artifact.mode < 0 || artifact.mode > 0o7777) {
          errors.push(`${label}.mode must be a valid permission mode`)
        }

        if (!Number.isSafeInteger(artifact.uid) || artifact.uid < 0)
          errors.push(`${label}.uid must be a non-negative integer`)

        if (!Number.isSafeInteger(artifact.gid) || artifact.gid < 0)
          errors.push(`${label}.gid must be a non-negative integer`)

        if (!isString(artifact.mtime) || Number.isNaN(Date.parse(artifact.mtime))) {
          errors.push(`${label}.mtime must be an ISO timestamp`)
        }

        if (!isBoolean(artifact.setuid)) errors.push(`${label}.setuid must be a boolean`)
      }
    }

    if (!isObject(value.outputs.cli)) {
      errors.push("outputs.cli must be an object")
    } else {
      if (!isString(value.outputs.cli.path) || !value.outputs.cli.path.startsWith("/")) {
        errors.push("outputs.cli.path must be an absolute path")
      }

      if (!Number.isSafeInteger(value.outputs.cli.size) || value.outputs.cli.size < 1) {
        errors.push("outputs.cli.size must be a positive integer")
      }

      if (!sha256Pattern.test(value.outputs.cli.sha256 ?? "")) {
        errors.push("outputs.cli.sha256 must be a sha256 hex")
      }
    }
  }

  if (!Array.isArray(value.commands) || value.commands.length < 3) {
    errors.push("commands must record the CLI, desktop, and packaging build commands")
  } else {
    for (const [index, command] of value.commands.entries()) {
      const label = `commands[${index}]`

      if (!isObject(command)) {
        errors.push(`${label} must be an object`)
        continue
      }

      if (!isString(command.command) || !command.command.trim()) {
        errors.push(`${label}.command must be a non-empty string`)
      }

      if (!isString(command.cwd) || !command.cwd.startsWith("/")) {
        errors.push(`${label}.cwd must be an absolute path`)
      }

      if (command.exitCode !== 0) errors.push(`${label}.exitCode must be 0`)

      if (!Number.isSafeInteger(command.durationMs) || command.durationMs < 0) {
        errors.push(`${label}.durationMs must be a non-negative integer`)
      }

      if (!isString(command.output)) errors.push(`${label}.output must be a string`)
    }

    const commands = value.commands.map((command) => (isString(command?.command) ? command.command : ""))

    if (!commands.some((command) => command.includes("--target=omnixa-linux-x64-baseline"))) {
      errors.push("commands must include the Linux CLI build")
    }

    if (!commands.some((command) => command.includes(" run build") && !command.includes("--target="))) {
      errors.push("commands must include the Desktop build")
    }

    if (
      !commands.some(
        (command) =>
          command.includes(" run package") && command.includes("--linux") && command.includes("--publish never"),
      )
    ) {
      errors.push("commands must include the Linux packaging build")
    }
  }

  if (!isObject(value.tools)) {
    errors.push("tools must be an object")
  } else {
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
      if (!isString(value.tools[key]) || !value.tools[key].trim()) {
        errors.push(`tools.${key} must be a non-empty string`)
      }
    }
  }

  validateManagementBuild(value, options, errors)

  if (options.sourceIdentity) {
    const source = options.sourceIdentity

    if (value.inputs?.gitHead !== source.git?.head) errors.push("build receipt gitHead does not match source identity")

    if (value.inputs?.dirty !== source.git?.dirty)
      errors.push("build receipt dirty flag does not match source identity")

    if (value.inputs?.filesFingerprint !== source.fingerprint) {
      errors.push("build receipt filesFingerprint does not match source identity")
    }

    if (value.inputs?.buildInputsFingerprint !== source.buildInputs?.fingerprint) {
      errors.push("build receipt buildInputsFingerprint does not match source identity")
    }

    if (value.inputs?.appDistFingerprint !== source.buildInputs?.appDist?.fingerprint) {
      errors.push("build receipt appDistFingerprint does not match source identity")
    }

    if (value.inputs?.harnessFingerprint !== source.harness?.fingerprint) {
      errors.push("build receipt harnessFingerprint does not match source identity")
    }

    const lockfile = Array.isArray(source.buildInputs?.files)
      ? source.buildInputs.files.find((file) => file.path === "bun.lock")
      : undefined

    if (!lockfile || value.inputs?.lockfileSha256 !== lockfile.sha256) {
      errors.push("build receipt lockfileSha256 does not match source identity bun.lock")
    }
  }

  if (options.artifactIdentity) {
    const artifacts = options.artifactIdentity.files ?? []

    if (!Array.isArray(artifacts) || artifacts.length === 0) {
      errors.push("candidate artifact identity has no files")
    }

    const byPath = new Map(artifacts.map((file) => [file.path, file]))

    for (const built of value.outputs?.artifacts ?? []) {
      const actual = byPath.get(built.path)

      if (!actual) {
        errors.push(`build receipt output is missing from candidate: ${built.path}`)
        continue
      }

      if (actual.sha256 !== built.sha256 || actual.size !== built.size) {
        errors.push(`candidate artifact does not match build receipt: ${built.path}`)
      }

      if (built.mode !== undefined && actual.mode !== built.mode) {
        errors.push(`candidate artifact mode does not match build receipt: ${built.path}`)
      }

      if (built.setuid !== undefined && actual.setuid !== built.setuid) {
        errors.push(`candidate artifact setuid flag does not match build receipt: ${built.path}`)
      }
    }

    for (const required of [
      "ai.omnixa.desktop.dev",
      "chrome-sandbox",
      "resources/app.asar",
      "resources/omnixa-cli",
      "resources/omnixa-cli.version",
    ]) {
      if (!(value.outputs?.artifacts ?? []).some((file) => file.path === required)) {
        errors.push(`build receipt is missing required output: ${required}`)
      }
    }

    const packagedCli = byPath.get("resources/omnixa-cli")

    if (packagedCli && value.outputs?.cli?.sha256 !== packagedCli.sha256) {
      errors.push("packaged omnixa-cli does not match the CLI build output")
    }

    const candidatePaths = [...byPath.keys()].sort(comparePaths)
    const recordedPaths = (value.outputs?.artifacts ?? []).map((file) => file.path).sort(comparePaths)

    if (candidatePaths.length > 0 && JSON.stringify(candidatePaths) !== JSON.stringify(recordedPaths)) {
      errors.push("candidate artifact list does not match the build receipt output list")
    }
  }

  return { ok: errors.length === 0, errors }
}

// This validates the frozen build evidence. Runtime admission still uses the Plugin verifier and
// independently embedded trust; a receipt or its public configuration never grants runtime trust.
function validateManagementBuild(receipt, options, errors) {
  const value = receipt.managementIdentity
  const artifacts = Array.isArray(receipt.outputs?.artifacts) ? receipt.outputs.artifacts : []
  const commands = Array.isArray(receipt.commands) ? receipt.commands : []
  const identityPath = "resources/omnixa.management-build.json"

  if (value === undefined) {
    if (
      artifacts.some((file) => file?.path === identityPath) ||
      commands.some((command) => command?.managementConfig !== undefined)
    ) {
      errors.push("managementIdentity is required for a signed build")
    }

    return
  }

  if (
    !isObject(value) ||
    !isString(value.config) ||
    Buffer.byteLength(value.config) > 64 * 1024 ||
    !isString(value.envelope) ||
    Buffer.byteLength(value.envelope) > 256 * 1024
  ) {
    errors.push("managementIdentity requires bounded config and envelope contents")

    return
  }

  if (!isString(value.configPath) || !value.configPath.startsWith("/"))
    errors.push("managementIdentity.configPath must be absolute")

  if (
    !sha256Pattern.test(value.configSha256 ?? "") ||
    createHash("sha256").update(value.config).digest("hex") !== value.configSha256
  )
    errors.push("managementIdentity.configSha256 does not match config contents")

  if (
    !sha256Pattern.test(value.sha256 ?? "") ||
    createHash("sha256").update(value.envelope).digest("hex") !== value.sha256
  )
    errors.push("managementIdentity.sha256 does not match envelope contents")
  let config
  let envelope
  let manifest

  try {
    config = JSON.parse(value.config)
    envelope = JSON.parse(value.envelope)

    if (!isString(envelope?.payload) || Buffer.byteLength(envelope.payload) > 128 * 1024)
      throw new Error("Invalid payload")
    manifest = JSON.parse(envelope.payload)
  } catch {
    errors.push("managementIdentity contains invalid config, envelope, or payload JSON")

    return
  }

  const identifier = (entry) =>
    isString(entry) &&
    entry.length > 0 &&
    entry.length <= 256 &&
    entry.trim().length > 0 &&
    !/[\u0000-\u001f\u007f]/.test(entry)

  if (
    !config ||
    !identifier(config.buildID) ||
    config.buildID !== value.buildID ||
    config.channel !== receipt.channel ||
    config.channel !== "dev" ||
    config.platform !== "linux" ||
    config.arch !== "x64" ||
    !Array.isArray(config.keys) ||
    config.keys.length < 1 ||
    config.keys.length > 16 ||
    new Set(config.keys.map((key) => key?.id)).size !== config.keys.length ||
    !config.keys.every((key) => identifier(key?.id) && isString(key.publicKey) && key.publicKey.length <= 4096)
  ) {
    errors.push("managementIdentity config does not match the Linux dev build target")

    return
  }

  if (
    envelope.schema !== "omnixa.management-build-envelope/1" ||
    envelope.keyID !== value.keyID ||
    !identifier(value.keyID) ||
    !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature ?? "")
  ) {
    errors.push("managementIdentity envelope does not match the recorded signer")

    return
  }

  const trusted = config.keys.find((key) => key.id === envelope.keyID)

  try {
    if (
      !trusted ||
      !/^-----BEGIN PUBLIC KEY-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END PUBLIC KEY-----(?:\r?\n)?$/.test(
        trusted.publicKey,
      )
    )
      throw new Error("Unknown signer")
    const key = createPublicKey({ key: trusted.publicKey, format: "pem", type: "spki" })
    const signature = Buffer.from(envelope.signature, "base64url")

    if (
      key.asymmetricKeyType !== "ed25519" ||
      signature.length !== 64 ||
      signature.toString("base64url") !== envelope.signature ||
      !verify(null, Buffer.from(envelope.payload), key, signature)
    )
      throw new Error("Invalid signature")
  } catch {
    errors.push("managementIdentity signature is not valid for the compiled config")
  }

  if (
    !manifest ||
    manifest.schema !== "omnixa.management-build/1" ||
    ["buildID", "channel", "platform", "arch"].some((key) => manifest[key] !== config[key]) ||
    !Array.isArray(manifest.files) ||
    manifest.files.length < 3 ||
    manifest.files.length > 256 ||
    manifest.files.length !== value.files ||
    !validateFileEntries(manifest.files, "managementIdentity manifest.files", errors)
  ) {
    errors.push("managementIdentity manifest does not match the compiled config")

    return
  }

  const manifestPaths = manifest.files.map((file) => file.path)

  if (
    new Set(manifestPaths).size !== manifestPaths.length ||
    manifest.files.some(
      (file) =>
        /[\\\u0000-\u001f\u007f]/.test(file.path) ||
        file.path.split("/").some((part) => !part || part === "." || part === "..") ||
        !["desktop", "app", "cli", "runtime"].includes(file.role),
    ) ||
    !["desktop", "app", "cli"].every((role) => manifest.files.filter((file) => file.role === role).length === 1) ||
    manifest.files.find((file) => file.role === "desktop")?.path !== "ai.omnixa.desktop.dev" ||
    manifest.files.find((file) => file.role === "app")?.path !== "resources/app.asar" ||
    manifest.files.find((file) => file.role === "cli")?.path !== "resources/omnixa-cli"
  ) {
    errors.push("managementIdentity manifest must bind unique safe artifact paths and roles")
  }

  // Electron fuse v1 stores enabled/disabled as the ASCII bytes 1/0. These indexes are its wire contract.
  if (value.fuses?.version !== "1" || [0, 2, 3].some((index) => value.fuses[index] !== 48) || value.fuses[5] !== 49)
    errors.push("managementIdentity fuses do not enforce the recorded startup restrictions")
  const byPath = new Map(artifacts.map((file) => [file?.path, file]))

  for (const file of manifest.files) {
    const actual = byPath.get(file.path)

    if (!actual || actual.size !== file.size || actual.sha256 !== file.sha256)
      errors.push(`managementIdentity signed artifact mismatch: ${file.path}`)
  }

  const identityFile = byPath.get(identityPath)

  if (!identityFile || identityFile.sha256 !== value.sha256 || identityFile.size !== Buffer.byteLength(value.envelope))
    errors.push("managementIdentity envelope output is missing or mismatched")

  if (
    JSON.stringify([...byPath.keys()].sort(comparePaths)) !==
    JSON.stringify([...manifestPaths, identityPath].sort(comparePaths))
  )
    errors.push("managementIdentity output list must exactly match its signed files and envelope")

  const cli = commands.find(
    (command) => isString(command?.command) && command.command.includes("--target=omnixa-linux-x64-baseline"),
  )

  const desktop = commands.find(
    (command) =>
      isString(command?.command) && command.command.includes(" run build") && !command.command.includes("--target="),
  )

  const packaged = commands.find(
    (command) =>
      isString(command?.command) &&
      command.command.includes(" run package") &&
      command.command.includes("--linux") &&
      command.command.includes("--publish never"),
  )

  const finalized = commands.find(
    (command) => isString(command?.command) && command.command.includes("scripts/finalize-management-identity.ts"),
  )

  if (
    ![cli, desktop, packaged, finalized].every(
      (command) =>
        command &&
        command.managementConfig?.path === value.configPath &&
        command.managementConfig?.sha256 === value.configSha256,
    ) ||
    !finalized?.command.includes(value.configPath) ||
    !finalized?.command.includes(value.keyID) ||
    commands.indexOf(finalized) <= commands.indexOf(packaged)
  )
    errors.push("managementIdentity must bind the same config to compilation, packaging, and finalization commands")

  try {
    const result = JSON.parse(finalized?.output ?? "")

    if (
      ["buildID", "keyID", "files", "sha256"].some((key) => result[key] !== value[key]) ||
      JSON.stringify(result.fuses) !== JSON.stringify(value.fuses)
    )
      throw new Error("Different finalizer result")
  } catch {
    errors.push("managementIdentity does not match the finalizer command result")
  }

  if (options.artifactIdentity && options.artifactIdentity.managementEnvelope !== value.envelope)
    errors.push("candidate management identity does not match the frozen envelope")
}

function readJson(file, label) {
  let text

  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    throw new Error(
      `${label} is missing or unreadable: ${file} (${error instanceof Error ? error.message : String(error)})`,
      { cause: error },
    )
  }

  try {
    return { text, value: JSON.parse(text) }
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${file} (${error instanceof Error ? error.message : String(error)})`, {
      cause: error,
    })
  }
}

function assertValid(result, label, file) {
  if (!result.ok) {
    throw new Error(`${label} is invalid: ${file}\n- ${result.errors.join("\n- ")}`)
  }
}

function loadSourceIdentity(file) {
  const { value } = readJson(file, "source identity")
  assertValid(validateSourceIdentity(value), "source identity", file)

  return value
}

function loadBuildReceipt(file, options = {}) {
  const { value } = readJson(file, "build receipt")
  assertValid(validateBuildReceipt(value, options), "build receipt", file)

  return value
}

module.exports = {
  BUILD_SCHEMA,
  HARNESS_PATTERN,
  REQUIRED_BUILD_INPUTS,
  REQUIRED_HARNESS_FILES,
  REQUIRED_SOURCE_FILES,
  SOURCE_SCHEMA,
  assertValid,
  fingerprintFiles,
  loadBuildReceipt,
  loadSourceIdentity,
  readJson,
  validateBuildReceipt,
  validateSourceIdentity,
}
