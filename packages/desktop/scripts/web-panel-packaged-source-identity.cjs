// Source-side fingerprint for the packaged Web Panel journey. Computed on the host (bwrap wrapper
// or direct fallback) so the journey can embed it without reading the source tree inside the sandbox.
const { createHash } = require("node:crypto")

const { execFileSync } = require("node:child_process")

const { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } = require("node:fs")

const path = require("node:path")

const { SOURCE_SCHEMA, fingerprintFiles, validateSourceIdentity } = require("./web-panel-packaged-identity.cjs")

const EXPLICIT_FILES = [
  "packages/desktop/src/main/extension/manager.ts",
  "packages/desktop/src/main/extension/server-endpoint.ts",
  "packages/desktop/src/main/extension/web-panel-host.ts",
  "packages/desktop/src/main/extension/web-panel-windows.ts",
  "packages/desktop/src/main/ipc-handlers/extensions.ts",
  "packages/desktop/src/main/windows/protocol.ts",
  "packages/desktop/src/main/windows/security.ts",
  "packages/desktop/src/preload/index.ts",
  "packages/desktop/src/shared/ipc-transport.ts",
  "packages/desktop/src/shared/ipc-rpc/extensions.ts",
  "packages/desktop/src/renderer/extensions.ts",
  "packages/app/src/runtime/extension/panels.tsx",
  "packages/app/src/runtime/extension/side-region.tsx",
  "packages/app/src/runtime/extension/server-shell.tsx",
  "packages/app/src/runtime/extension/root.tsx",
  "packages/app/src/runtime/extension/mounted-session.ts",
  "packages/gui-extensions/src/sdk/bridge.ts",
  "packages/schema/src/gui-extension.ts",
]

/** @type {Array<[string, (name: string) => boolean]>} */
const PREFIX_DIRECTORIES = [
  ["packages/desktop/src/main/extension", (name) => name.startsWith("web-panel-") && name.endsWith(".ts")],
  ["packages/app/src/runtime/extension", (name) => name.startsWith("web-panel-") && /\.(ts|tsx)$/.test(name)],
]

// Frozen build inputs: tracked plus untracked non-ignored candidate sources and dependency lock that can
// affect the CLI, Desktop, or packaging output. Generated build output (out/, dist/, icons, bundled CLI)
// is ignored by git and recorded as build outputs instead; packages/app/dist is embedded into the CLI and
// is fingerprinted separately in buildInputs.appDist.
const BUILD_INPUT_PREFIXES = ["packages/", "script/", "patches/"]

const BUILD_INPUT_ROOT_FILES = new Set([
  "package.json",
  "bun.lock",
  "turbo.json",
  "tsconfig.json",
  "bunfig.toml",
  "sst.config.ts",
  "sst-env.d.ts",
])

const HARNESS_PATTERN =
  /^packages\/desktop\/scripts\/(?:web-panel-packaged-|test-web-panel-packaged-|build-web-panel-packaged-)/

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")

function git(workspaceDir, args) {
  try {
    return execFileSync("git", ["-C", workspaceDir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
  } catch (error) {
    return `error:${error instanceof Error ? error.message : String(error)}`
  }
}

function listWorkspaceFiles(workspaceDir) {
  const output = execFileSync(
    "git",
    ["-C", workspaceDir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
  )

  return [...new Set(output.split("\0").filter(Boolean))].sort()
}

function walkBuildInputs(workspaceDir) {
  const files = []

  for (const relative of listWorkspaceFiles(workspaceDir)) {
    if (HARNESS_PATTERN.test(relative)) continue
    const isRootFile = !relative.includes("/") && BUILD_INPUT_ROOT_FILES.has(relative)
    const isBuildSource = BUILD_INPUT_PREFIXES.some((prefix) => relative.startsWith(prefix))

    if (!isRootFile && !isBuildSource) continue
    const absolute = path.join(workspaceDir, relative)
    let info

    try {
      info = statSync(absolute)
    } catch {
      continue
    }

    if (!info.isFile()) continue
    files.push({ path: relative, size: info.size, sha256: sha256(absolute) })
  }

  files.sort((left, right) => left.path.localeCompare(right.path))

  return { fileCount: files.length, fingerprint: fingerprintFiles(files), files }
}

function appDistFingerprint(workspaceDir) {
  const root = path.join(workspaceDir, "packages/app/dist")
  let count = 0
  let info

  try {
    info = statSync(root)
  } catch {
    return { present: false, fileCount: 0, fingerprint: null, newestMtime: null }
  }

  if (!info.isDirectory()) return { present: false, fileCount: 0, fingerprint: null, newestMtime: null }
  const files = []
  let newest = 0

  const visit = (directory, relative) => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = path.join(directory, name)
      const rel = relative ? `${relative}/${name}` : name
      const item = statSync(absolute)

      if (item.isDirectory()) {
        visit(absolute, rel)
        continue
      }

      if (!item.isFile()) continue
      files.push({ path: rel, size: item.size, sha256: sha256(absolute) })
      newest = Math.max(newest, item.mtimeMs)
    }
  }

  visit(root, "")
  count = files.length

  return {
    present: true,
    fileCount: count,
    fingerprint: fingerprintFiles(files),
    newestMtime: newest ? new Date(newest).toISOString() : null,
  }
}

function harnessFingerprint(workspaceDir) {
  const files = []

  for (const directory of ["packages/desktop/scripts"]) {
    for (const name of readdirSync(path.join(workspaceDir, directory)).sort()) {
      const relative = `${directory}/${name}`

      if (!HARNESS_PATTERN.test(relative)) continue
      files.push({
        path: relative,
        size: statSync(path.join(workspaceDir, relative)).size,
        sha256: sha256(path.join(workspaceDir, relative)),
      })
    }
  }

  return { fileCount: files.length, fingerprint: fingerprintFiles(files), files }
}

function collect(workspaceDir) {
  const paths = new Set(EXPLICIT_FILES)

  for (const [directory, match] of PREFIX_DIRECTORIES) {
    for (const name of readdirSync(path.join(workspaceDir, directory))) {
      if (match(name)) paths.add(`${directory}/${name}`)
    }
  }

  const files = [...paths].sort().map((relative) => {
    const absolute = path.join(workspaceDir, relative)
    const info = statSync(absolute)

    return { path: relative, size: info.size, mtime: info.mtime.toISOString(), sha256: sha256(absolute) }
  })

  const porcelain = git(workspaceDir, ["status", "--porcelain"])
  const buildInputs = walkBuildInputs(workspaceDir)

  return {
    schema: SOURCE_SCHEMA,
    collectedAt: new Date().toISOString(),
    workspace: workspaceDir,
    git: {
      head: git(workspaceDir, ["rev-parse", "HEAD"]),
      branch: git(workspaceDir, ["rev-parse", "--abbrev-ref", "HEAD"]),
      dirty: porcelain !== "" && !porcelain.startsWith("error:"),
      porcelain: porcelain === "" ? [] : porcelain.split("\n"),
    },
    fingerprint: fingerprintFiles(files),
    files,
    buildInputs: {
      ...buildInputs,
      appDist: appDistFingerprint(workspaceDir),
    },
    harness: harnessFingerprint(workspaceDir),
  }
}

function write(workspaceDir, output) {
  const identity = collect(workspaceDir)
  const validation = validateSourceIdentity(identity)

  if (!validation.ok) throw new Error(`collected source identity is invalid:\n- ${validation.errors.join("\n- ")}`)
  mkdirSync(path.dirname(path.resolve(output)), { recursive: true })
  writeFileSync(output, `${JSON.stringify(identity, null, 2)}\n`)

  return identity
}

if (require.main === module) {
  const [workspaceDir, output] = process.argv.slice(2)

  if (!workspaceDir || !output) {
    process.stderr.write("Usage: node web-panel-packaged-source-identity.cjs WORKSPACE OUTPUT_JSON\n")
    process.exit(64)
  }

  try {
    const identity = write(workspaceDir, output)
    process.stdout.write(
      `${output}\nfiles=${identity.files.length} buildInputs=${identity.buildInputs.fileCount} fingerprint=${identity.fingerprint}\n`,
    )
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}

module.exports = { collect, write }
