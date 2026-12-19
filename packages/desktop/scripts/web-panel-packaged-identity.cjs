// Shared identity contracts for the packaged Web Panel journey. Kept free of Electron/Playwright so the
// collector, build runner, journey, wrappers, and deterministic tests all validate the same shape.
const { createHash } = require("node:crypto")
const { readFileSync } = require("node:fs")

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

function fingerprintFiles(files) {
  const lines = files.map((file) => `${file.path}\0${file.sha256}`).sort()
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
    if (!file || typeof file !== "object") {
      errors.push(`${label}[${index}] must be an object`)
      valid = false
      continue
    }
    if (typeof file.path !== "string" || !file.path || file.path.startsWith("/") || file.path.includes("..")) {
      errors.push(`${label}[${index}].path must be a safe relative path`)
      valid = false
    }
    if (typeof file.sha256 !== "string" || !sha256Pattern.test(file.sha256)) {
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
  if (!value || typeof value !== "object") return { ok: false, errors: ["source identity must be an object"] }
  if (value.schema !== SOURCE_SCHEMA) errors.push(`schema must be ${SOURCE_SCHEMA}`)
  if (typeof value.workspace !== "string" || !value.workspace.startsWith("/")) {
    errors.push("workspace must be an absolute path")
  }
  if (typeof value.collectedAt !== "string" || Number.isNaN(Date.parse(value.collectedAt))) {
    errors.push("collectedAt must be an ISO timestamp")
  }
  if (!value.git || typeof value.git !== "object") {
    errors.push("git must be an object")
  } else {
    if (typeof value.git.head !== "string" || !gitHeadPattern.test(value.git.head)) {
      errors.push("git.head must be a 40 or 64 hex commit")
    }
    if (typeof value.git.branch !== "string" || !value.git.branch) errors.push("git.branch must be a non-empty string")
    if (typeof value.git.dirty !== "boolean") errors.push("git.dirty must be a boolean")
    if (!Array.isArray(value.git.porcelain) || value.git.porcelain.some((line) => typeof line !== "string")) {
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
  if (!value.buildInputs || typeof value.buildInputs !== "object") {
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
    if (!appDist || typeof appDist !== "object") {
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
        (typeof appDist.newestMtime !== "string" || Number.isNaN(Date.parse(appDist.newestMtime)))
      ) {
        errors.push("buildInputs.appDist.newestMtime must be an ISO timestamp or null")
      }
    }
  }
  if (!value.harness || typeof value.harness !== "object") {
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
  if (!value || typeof value !== "object") return { ok: false, errors: ["build receipt must be an object"] }
  if (value.schema !== BUILD_SCHEMA) errors.push(`schema must be ${BUILD_SCHEMA}`)
  if (typeof value.startedAt !== "string" || Number.isNaN(Date.parse(value.startedAt))) {
    errors.push("startedAt must be an ISO timestamp")
  }
  if (typeof value.finishedAt !== "string" || Number.isNaN(Date.parse(value.finishedAt))) {
    errors.push("finishedAt must be an ISO timestamp")
  }
  if (!value.inputs || typeof value.inputs !== "object") {
    errors.push("inputs must be an object")
  } else {
    if (typeof value.inputs.gitHead !== "string" || !gitHeadPattern.test(value.inputs.gitHead)) {
      errors.push("inputs.gitHead must be a 40 or 64 hex commit")
    }
    if (typeof value.inputs.dirty !== "boolean") errors.push("inputs.dirty must be a boolean")
    if (!Array.isArray(value.inputs.porcelain) || value.inputs.porcelain.some((line) => typeof line !== "string")) {
      errors.push("inputs.porcelain must be an array of strings")
    }
    if (!sha256Pattern.test(value.inputs.patchSha256 ?? "")) errors.push("inputs.patchSha256 must be a sha256 hex")
    if (!sha256Pattern.test(value.inputs.lockfileSha256 ?? ""))
      errors.push("inputs.lockfileSha256 must be a sha256 hex")
    if (typeof value.inputs.patchFile !== "string" || !value.inputs.patchFile.startsWith("/")) {
      errors.push("inputs.patchFile must be an absolute path")
    }
    if (typeof value.inputs.untrackedSnapshotDir !== "string" || !value.inputs.untrackedSnapshotDir.startsWith("/")) {
      errors.push("inputs.untrackedSnapshotDir must be an absolute path")
    }
    if (typeof value.inputs.harnessSnapshotDir !== "string" || !value.inputs.harnessSnapshotDir.startsWith("/")) {
      errors.push("inputs.harnessSnapshotDir must be an absolute path")
    }
    if (
      !Array.isArray(value.inputs.untrackedSnapshotFiles) ||
      value.inputs.untrackedSnapshotFiles.some(
        (file) => typeof file !== "string" || file.startsWith("/") || file.includes(".."),
      )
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
  if (!value.checks || typeof value.checks !== "object") {
    errors.push("checks must be an object")
  } else {
    for (const key of ["inputsUnchanged", "cliBinaryMatchesPackagedCli"]) {
      if (value.checks[key] !== true) errors.push(`checks.${key} must be true`)
    }
  }
  if (!value.outputs || typeof value.outputs !== "object") {
    errors.push("outputs must be an object")
  } else {
    if (!Array.isArray(value.outputs.artifacts) || value.outputs.artifacts.length === 0) {
      errors.push("outputs.artifacts must be a non-empty array")
    } else {
      const seenPaths = new Set()
      for (const artifact of value.outputs.artifacts) {
        if (artifact && typeof artifact === "object" && typeof artifact.path === "string") {
          if (seenPaths.has(artifact.path)) errors.push(`outputs.artifacts contains duplicate path: ${artifact.path}`)
          seenPaths.add(artifact.path)
        }
      }
      for (const [index, artifact] of value.outputs.artifacts.entries()) {
        const label = `outputs.artifacts[${index}]`
        if (!artifact || typeof artifact !== "object") {
          errors.push(`${label} must be an object`)
          continue
        }
        if (
          typeof artifact.path !== "string" ||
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
        if (typeof artifact.mtime !== "string" || Number.isNaN(Date.parse(artifact.mtime))) {
          errors.push(`${label}.mtime must be an ISO timestamp`)
        }
        if (typeof artifact.setuid !== "boolean") errors.push(`${label}.setuid must be a boolean`)
      }
    }
    if (!value.outputs.cli || typeof value.outputs.cli !== "object") {
      errors.push("outputs.cli must be an object")
    } else {
      if (typeof value.outputs.cli.path !== "string" || !value.outputs.cli.path.startsWith("/")) {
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
      if (!command || typeof command !== "object") {
        errors.push(`${label} must be an object`)
        continue
      }
      if (typeof command.command !== "string" || !command.command.trim()) {
        errors.push(`${label}.command must be a non-empty string`)
      }
      if (typeof command.cwd !== "string" || !command.cwd.startsWith("/")) {
        errors.push(`${label}.cwd must be an absolute path`)
      }
      if (command.exitCode !== 0) errors.push(`${label}.exitCode must be 0`)
      if (!Number.isSafeInteger(command.durationMs) || command.durationMs < 0) {
        errors.push(`${label}.durationMs must be a non-negative integer`)
      }
      if (typeof command.output !== "string") errors.push(`${label}.output must be a string`)
    }
    const commands = value.commands.map((command) => (typeof command?.command === "string" ? command.command : ""))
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
  if (!value.tools || typeof value.tools !== "object") {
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
      if (typeof value.tools[key] !== "string" || !value.tools[key].trim()) {
        errors.push(`tools.${key} must be a non-empty string`)
      }
    }
  }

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
    const candidatePaths = [...byPath.keys()].sort()
    const recordedPaths = (value.outputs?.artifacts ?? []).map((file) => file.path).sort()
    if (candidatePaths.length > 0 && JSON.stringify(candidatePaths) !== JSON.stringify(recordedPaths)) {
      errors.push("candidate artifact list does not match the build receipt output list")
    }
  }
  return { ok: errors.length === 0, errors }
}

function readJson(file, label) {
  let text
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    throw new Error(
      `${label} is missing or unreadable: ${file} (${error instanceof Error ? error.message : String(error)})`,
    )
  }
  try {
    return { text, value: JSON.parse(text) }
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${file} (${error instanceof Error ? error.message : String(error)})`)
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
