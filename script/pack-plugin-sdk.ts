#!/usr/bin/env bun

import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const packages = ["schema", "protocol", "util", "ai", "client", "theme", "plugin", "gui-extensions", "ui"] as const
type SdkPackage = (typeof packages)[number]

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readJsonRecord(raw: unknown, label: string): JsonRecord {
  if (!isRecord(raw)) throw new Error(`Expected JSON object in ${label}`)
  return raw
}

function rewriteExportTarget(target: unknown): unknown {
  if (typeof target === "string") {
    if (!target.startsWith("./src/") || !target.endsWith(".ts")) return target
    const base = target.slice("./src/".length, -".ts".length)
    return {
      types: `./dist/${base}.d.ts`,
      default: `./dist/${base}.js`,
    }
  }
  if (!isRecord(target)) return target
  return Object.fromEntries(
    Object.entries(target).map(([key, value]) => [
      key,
      typeof value === "string" && value.startsWith("./src/") && value.endsWith(".ts")
        ? `./dist/${value.slice("./src/".length, -".ts".length)}.js`
        : rewriteExportTarget(value),
    ]),
  )
}

function rewriteImportsTarget(target: unknown): unknown {
  if (typeof target === "string") {
    if (!target.startsWith("./src/") || !target.endsWith(".ts")) return target
    return `./dist/${target.slice("./src/".length, -".ts".length)}.js`
  }
  if (!isRecord(target)) return target
  return Object.fromEntries(Object.entries(target).map(([key, value]) => [key, rewriteImportsTarget(value)]))
}

// Author-facing SDK tarballs keep runtime dependencies needed by external plugins without pulling
// host-only cloud auth, package-manager internals, or built-in desktop extension dependencies.
const sdkDependencyAllowlist: Partial<Record<SdkPackage, ReadonlySet<string>>> = {
  ai: new Set(["@omnixa/schema", "effect"]),
  util: new Set(["effect"]),
  "gui-extensions": new Set(["@omnixa/client", "@omnixa/schema", "@omnixa/ui", "effect", "solid-js"]),
}

function resolveVersions(
  record: unknown,
  catalog: Record<string, string>,
  version: string,
  allowlist?: ReadonlySet<string>,
) {
  if (!isRecord(record)) return undefined
  const entries = Object.entries(record)
    .filter(([name]) => !allowlist || allowlist.has(name))
    .map(([name, spec]) => {
      if (typeof spec !== "string") return [name, spec] as const
      if (spec === "catalog:") {
        const resolved = catalog[name]
        if (!resolved) throw new Error(`Missing catalog entry for ${name}`)
        return [name, resolved] as const
      }
      if (spec.startsWith("workspace:")) {
        // Never embed machine-local absolute file: paths inside tarballs; keep portable semver.
        return [name, version] as const
      }
      return [name, spec] as const
    })
  return Object.fromEntries(entries)
}

function buildRelocatableInstallerScript() {
  return `#!/usr/bin/env node
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const sdkDir = path.dirname(fileURLToPath(import.meta.url))
const positional = process.argv.slice(2).filter((arg) => arg !== "--configure-overrides")
const targetDir = path.resolve(positional[0] ?? process.cwd())
const mode = process.argv.includes("--configure-overrides") ? "overrides" : "unpack"
const manifest = JSON.parse(readFileSync(path.join(sdkDir, "sdk-manifest.json"), "utf8"))

for (const pkg of manifest.packages) {
  const filePath = path.join(sdkDir, pkg.file)
  const digest = createHash("sha256").update(readFileSync(filePath)).digest("hex")
  if (digest !== pkg.sha256) {
    throw new Error(\`SHA-256 mismatch for \${pkg.file}: expected \${pkg.sha256}, got \${digest}\`)
  }
}

if (mode === "overrides") {
  const pkgJsonPath = path.join(targetDir, "package.json")
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"))
  const relDir = path.relative(targetDir, sdkDir).split(path.sep).join("/")
  const prefix = relDir.startsWith(".") ? relDir : \`./\${relDir}\`
  const overrides = { ...(pkgJson.overrides ?? {}) }
  for (const pkg of manifest.packages) {
    overrides[pkg.name] = \`file:\${prefix}/\${pkg.file}\`
  }
  pkgJson.overrides = overrides
  writeFileSync(pkgJsonPath, \`\${JSON.stringify(pkgJson, null, 2)}\\n\`)
  console.log(\`Configured \${manifest.packages.length} relative SDK overrides in \${pkgJsonPath}\`)
  process.exit(0)
}

for (const pkg of manifest.packages) {
  const dest = path.join(targetDir, "node_modules", ...pkg.name.split("/"))
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  execFileSync("tar", ["-xzf", path.join(sdkDir, pkg.file), "--strip-components=1", "-C", dest])
}
console.log(\`Installed \${manifest.packages.length} verified Omnixa SDK packages into \${path.join(targetDir, "node_modules")}\`)
`
}

async function copySourcePackage(dirName: "gui-extensions" | "ui", pkgRoot: string, stagePkgDir: string) {
  if (dirName === "gui-extensions") {
    await cp(path.join(pkgRoot, "src", "sdk"), path.join(stagePkgDir, "src", "sdk"), {
      recursive: true,
      filter: (src) => !/\.(?:test|typecheck)\.tsx?$/.test(src),
    })
    const regPath = path.join(stagePkgDir, "src", "sdk", "registries.ts")
    const regText = await Bun.file(regPath).text()
    await writeFile(
      regPath,
      regText.replace(
        'import type { ToolComponent } from "@omnixa/session-ui/tool-renderer"',
        "type ToolComponent = (props: Record<string, unknown>) => JSX.Element",
      ),
    )
    return
  }
  await cp(path.join(pkgRoot, "src"), path.join(stagePkgDir, "src"), {
    recursive: true,
    filter: (src) => !/\.(?:test|stories)\.tsx?$/.test(src),
  })
  const license = path.join(pkgRoot, "LICENSE")
  if (await Bun.file(license).exists()) {
    await cp(license, path.join(stagePkgDir, "LICENSE"))
  }
}

async function main() {
  const outArg = Bun.argv[2]
  if (!outArg) throw new Error("Usage: bun script/pack-plugin-sdk.ts <output-dir>")
  const outDir = path.resolve(outArg)
  await mkdir(outDir, { recursive: true })

  const rootPkg = readJsonRecord(await Bun.file(path.join(root, "package.json")).json(), "package.json")
  const workspaces = isRecord(rootPkg.workspaces) ? rootPkg.workspaces : undefined
  const rawCatalog = workspaces && isRecord(workspaces.catalog) ? workspaces.catalog : {}
  const catalog: Record<string, string> = Object.fromEntries(
    Object.entries(rawCatalog).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  )
  const rootVersion = typeof rootPkg.version === "string" ? rootPkg.version : "0.0.0"
  const manifest: Array<{ name: string; version: string; file: string; sha256: string }> = []
  const staging = await mkdtemp(path.join(tmpdir(), "omnixa-sdk-pack-"))

  try {
    for (const dirName of packages) {
      const pkgRoot = path.join(root, "packages", dirName)
      const raw = readJsonRecord(
        await Bun.file(path.join(pkgRoot, "package.json")).json(),
        `packages/${dirName}/package.json`,
      )
      const name = String(raw.name)
      const version = raw.version ?? rootVersion
      if (typeof version !== "string") throw new Error("Invalid package version for " + name)
      const slug = name.replace(/^@/, "").replaceAll("/", "-")
      const tarballName = `${slug}-${version}.tgz`
      const tarballPath = path.join(outDir, tarballName)

      const stagePkgDir = path.join(staging, dirName, "package")
      await mkdir(stagePkgDir, { recursive: true })

      const isSourceSdk = dirName === "gui-extensions" || dirName === "ui"
      if (isSourceSdk) {
        await copySourcePackage(dirName, pkgRoot, stagePkgDir)
      } else {
        const distDir = path.join(pkgRoot, "dist")
        const distInfo = await stat(distDir).catch(() => undefined)
        if (!distInfo?.isDirectory()) {
          throw new Error(`Missing built dist directory for packages/${dirName}; run package build first`)
        }
        await cp(distDir, path.join(stagePkgDir, "dist"), { recursive: true })
      }

      const readme = path.join(pkgRoot, "README.md")
      if (await Bun.file(readme).exists()) {
        await cp(readme, path.join(stagePkgDir, "README.md"))
      }

      const exportsField =
        dirName === "gui-extensions"
          ? {
              "./sdk": "./src/sdk/index.ts",
              "./sdk/bridge": "./src/sdk/bridge.ts",
              "./sdk/web-panel": "./src/sdk/web-panel.ts",
              "./sdk/main": "./src/sdk/main.ts",
            }
          : dirName === "ui"
            ? raw.exports
            : isRecord(raw.exports)
              ? Object.fromEntries(Object.entries(raw.exports).map(([k, v]) => [k, rewriteExportTarget(v)]))
              : raw.exports

      const published: JsonRecord = {
        name,
        version,
        type: raw.type ?? "module",
        license: raw.license ?? "MIT",
        ...(Array.isArray(raw.sideEffects) ? { sideEffects: raw.sideEffects } : {}),
        exports: exportsField,
        ...(!isSourceSdk && isRecord(raw.imports)
          ? {
              imports: Object.fromEntries(Object.entries(raw.imports).map(([k, v]) => [k, rewriteImportsTarget(v)])),
            }
          : {}),
        dependencies: resolveVersions(raw.dependencies, catalog, version, sdkDependencyAllowlist[dirName]),
        ...(raw.peerDependencies ? { peerDependencies: resolveVersions(raw.peerDependencies, catalog, version) } : {}),
        ...(raw.peerDependenciesMeta ? { peerDependenciesMeta: raw.peerDependenciesMeta } : {}),
      }

      await writeFile(path.join(stagePkgDir, "package.json"), `${JSON.stringify(published, null, 2)}\n`)

      const tar = Bun.spawnSync(["tar", "-czf", tarballPath, "-C", path.join(staging, dirName), "package"], {
        stdout: "pipe",
        stderr: "pipe",
      })
      if (tar.exitCode !== 0) {
        throw new Error(`Failed to pack ${name}: ${tar.stderr.toString("utf8")}`)
      }

      const bytes = await Bun.file(tarballPath).bytes()
      const sha256 = createHash("sha256").update(bytes).digest("hex")
      manifest.push({ name, version, file: tarballName, sha256 })
    }

    await writeFile(
      path.join(outDir, "sdk-manifest.json"),
      `${JSON.stringify({ version: rootVersion, packages: manifest }, null, 2)}\n`,
    )
    await writeFile(path.join(outDir, "install-sdk.mjs"), buildRelocatableInstallerScript(), { mode: 0o755 })
    console.log(JSON.stringify({ version: rootVersion, packages: manifest }, null, 2))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

await main()
