#!/usr/bin/env bun

import { $ } from "bun"
import { mkdir, rm } from "fs/promises"
import path from "path"
import { Script } from "@omnixa/script"
import type { BunPlugin } from "bun"
import pkg from "../package.json"
import { discoverPluginRuntimeSpecifiers, pluginRuntimeLoaderCode } from "@omnixa/plugin/runtime-modules"
import { readManagementBuildTrust } from "@omnixa/plugin/management-build"
import { buildAppArchive } from "./app-assets"
import { buildPluginHost } from "./plugin-host"
import { verifyArtifact, verifyServiceGraph, verifySimulationGraph } from "./verify-artifact"
import { resolveOpencodePty } from "./omnixa-pty"

const dir = path.resolve(import.meta.dirname, "..")
const binary = "omnixa"
const serviceOnly = process.argv.includes("--service-only")
const output = process.argv.find((arg) => arg.startsWith("--outdir="))?.slice("--outdir=".length)
if (serviceOnly && !output) throw new Error("--service-only requires a new --outdir")
const outdir = path.resolve(dir, output ?? "dist")
if (outdir === dir) throw new Error("--outdir must not be the package directory")
process.chdir(dir)

if (serviceOnly) {
  await mkdir(path.dirname(outdir), { recursive: true })
  await mkdir(outdir)
}
if (!serviceOnly) await rm(outdir, { recursive: true, force: true })

const singleFlag = process.argv.includes("--single")
const baselineFlag = process.argv.includes("--baseline")
const requestedTarget = process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length)
const skipInstall = process.argv.includes("--skip-install")
const skipWebUi = process.argv.includes("--skip-web-ui")
const solidPlugin = serviceOnly ? [] : [(await import("@opentui/solid/bun-plugin")).createSolidTransformPlugin()]
const releaseAssets = new Map<string, Promise<Map<string, string>>>()

const allTargets: {
  os: string
  arch: "arm64" | "x64"
  abi?: "musl"
  avx2?: false
}[] = [
  { os: "linux", arch: "arm64" },
  { os: "linux", arch: "x64" },
  { os: "linux", arch: "x64", avx2: false },
  { os: "linux", arch: "arm64", abi: "musl" },
  { os: "linux", arch: "x64", abi: "musl" },
  { os: "linux", arch: "x64", abi: "musl", avx2: false },
  { os: "darwin", arch: "arm64" },
  { os: "darwin", arch: "x64" },
  { os: "darwin", arch: "x64", avx2: false },
  { os: "win32", arch: "arm64" },
  { os: "win32", arch: "x64" },
  { os: "win32", arch: "x64", avx2: false },
]

const targets =
  requestedTarget !== undefined
    ? allTargets.filter((item) => targetName(item) === requestedTarget)
    : singleFlag
      ? allTargets.filter((item) => {
          if (item.os !== process.platform || item.arch !== process.arch) return false
          if (item.avx2 === false) return baselineFlag
          return item.abi === undefined
        })
      : allTargets
if (!targets.length) throw new Error(`Unknown build target: ${requestedTarget}`)

if (!skipInstall) {
  const pty = "@opencode-ai/pty@" + pkg.dependencies["@opencode-ai/pty"]
  const tui = serviceOnly ? [] : ["@opentui/core@" + pkg.dependencies["@opentui/core"]]
  await $`bun install --os="*" --cpu="*" ${tui} ${pty}`
}
const appArchive = path.join(serviceOnly ? outdir : path.join(dir, ".cache"), "bun-app-archive.bin")
await Bun.write(appArchive, await buildAppArchive(Script.channel, { skipBuild: skipWebUi }))
const appAssetsPlugin: BunPlugin = {
  name: "omnixa-app-assets",
  setup(build) {
    build.onResolve({ filter: /^virtual:omnixa-app-assets$/ }, () => ({
      path: "omnixa-app-assets",
      namespace: "omnixa",
    }))
    build.onLoad({ filter: /^omnixa-app-assets$/, namespace: "omnixa" }, () => ({
      loader: "js",
      // Embedded as a file, not a string: its bytes go into the executable once and unencoded.
      contents: `import { readFileSync } from "node:fs"
import archive from ${JSON.stringify(appArchive.replaceAll("\\", "/"))} with { type: "file" }
export default () => readFileSync(archive)`,
    }))
  },
}
const pluginRuntimeEntries = discoverPluginRuntimeSpecifiers()
const pluginRuntimeModulesSource = [
  "export const resolveHostPackageRoots = () => []",
  "const modules = {",
  ...[...pluginRuntimeEntries.keys()]
    .filter((specifier) => !serviceOnly || !/^@omnixa\/plugin\/tui(?:\/|$)/.test(specifier))
    .map((specifier) => `  ${JSON.stringify(specifier)}: ${pluginRuntimeLoaderCode(specifier, pluginRuntimeEntries)},`),
  "}",
  "export const loadRuntimeModules = () => modules",
].join("\n")
const pluginRuntimePlugin: BunPlugin = {
  name: "omnixa-plugin-runtime",
  setup(build) {
    build.onLoad({ filter: /plugin[/\\]src[/\\]runtime-modules\.ts$/ }, () => ({
      contents: pluginRuntimeModulesSource,
      loader: "ts",
    }))
    build.onLoad({ filter: /[/\\]internal[/\\]httpApi(?:Scalar|Swagger)\.js$/ }, () => ({
      contents:
        'export const css = ""; export const javascript = \'document.body.textContent = "Scalar/Swagger UI assets are not bundled in Omnixa"\'',
      loader: "js",
    }))
  },
}

for (const item of targets) {
  const omnixaPty = await resolveOpencodePty({
    platform: item.os,
    arch: item.arch,
    ...(item.os === "linux" ? { libc: item.abi ?? "glibc" } : {}),
  })
  const omnixaPtyPlugin: BunPlugin = {
    name: "omnixa-pty-binary",
    setup(build) {
      build.onLoad({ filter: /persistent-pty[/\\]pty-binding\.ts$/ }, () => ({
        loader: "js",
        contents: omnixaPty
          ? `import file from ${JSON.stringify(omnixaPty.source)} with { type: "file" }
export default { path: file, version: ${JSON.stringify(omnixaPty.version)}, sha256: ${JSON.stringify(omnixaPty.sha256)} }`
          : "export default undefined",
      }))
    },
  }
  const simulationInputs = new Set<string>()
  const simulationGraphPlugin: BunPlugin = {
    name: "omnixa-simulation-graph",
    setup(build) {
      build.onLoad(
        { filter: /packages[/\\]simulation[/\\]src[/\\](frontend[/\\](simulation|server)|control-server)\.ts$/ },
        (args) => void simulationInputs.add(args.path),
      )
    },
  }
  const parcelWatcherPackage = `@parcel/watcher-${item.os}-${item.arch}${item.os === "linux" ? `-${item.abi ?? "glibc"}` : ""}`
  const parcelWatcherPlugin: BunPlugin = {
    name: "parcel-watcher-binding",
    setup(build) {
      build.onLoad({ filter: /filesystem[/\\]watcher-binding\.ts$/ }, () => ({
        contents: `export default () => require(${JSON.stringify(parcelWatcherPackage)})`,
        loader: "js",
      }))
    },
  }
  const target = targetName(item)
  const name = target.replace(binary, serviceOnly ? "service" : "cli")
  const executablePath = await compileExecutable(item)
  const trust = readManagementBuildTrust(process.env.OMNIXA_MANAGEMENT_BUILD_CONFIG, {
    channel: Script.channel === "latest" ? "prod" : Script.channel === "local" ? "dev" : Script.channel,
    platform: item.os,
    arch: item.arch,
  })
  if (trust?.isolated && item.abi) throw new Error("The isolated runtime requires Linux x64 glibc")
  console.log(`building ${name}`)
  const result = await Bun.build({
    entrypoints: [serviceOnly ? "./src/service-entry.ts" : "./src/index.ts"],
    tsconfig: "./tsconfig.json",
    plugins: [
      appAssetsPlugin,
      ...(trust?.isolated ? [await buildPluginHost(outdir)] : []),
      ...solidPlugin,
      parcelWatcherPlugin,
      omnixaPtyPlugin,
      pluginRuntimePlugin,
      ...(serviceOnly ? [] : [simulationGraphPlugin]),
    ],
    external: ["node-gyp"],
    format: "esm",
    minify: true,
    bytecode: true,
    sourcemap: Script.channel === "dev" || Script.channel === "local" ? "inline" : "none",
    splitting: true,
    metafile: serviceOnly,
    compile: {
      autoloadBunfig: false,
      autoloadDotenv: false,
      autoloadTsconfig: true,
      autoloadPackageJson: true,
      target: target.replace(binary, "bun") as Bun.Build.CompileTarget,
      ...(executablePath ? { executablePath } : {}),
      outfile: path.join(outdir, name, "bin", serviceOnly ? "omnixa-service" : binary),
      execArgv: [
        "--smol",
        `--user-agent=omnixa/${Script.channel}/${Script.version}/cli`,
        "--use-system-ca",
        "--no-warnings",
        "--",
      ],
      windows: {},
    },
    define: {
      OMNIXA_VERSION: `'${Script.version}'`,
      OMNIXA_CLI_NAME: "'omnixa'",
      OMNIXA_CHANNEL: `'${Script.channel}'`,
      OMNIXA_ARTIFACT: `'cli'`,
      OMNIXA_LIBC: item.os === "linux" ? `'${item.abi ?? "glibc"}'` : "undefined",
      OMNIXA_MANAGEMENT_BUILD_TRUST: JSON.stringify(trust),
      // FFF_LIBC selects the fff native lib variant: "musl" or "gnu".
      FFF_LIBC: item.os === "linux" ? `'${item.abi ?? "gnu"}'` : "undefined",
      ...(item.os === "linux" ? { "process.env.OPENTUI_LIBC": JSON.stringify(item.abi ?? "glibc") } : {}),
    },
  })

  if (!result.success) {
    for (const log of result.logs) console.error(log)
    process.exit(1)
  }
  if (serviceOnly) {
    if (!result.metafile) throw new Error("Service compilation did not report its build graph")
    await Bun.write(path.join(outdir, name + ".inputs.json"), JSON.stringify(result.metafile, null, 2))
    verifyServiceGraph(result.metafile, dir, { isolated: Boolean(trust?.isolated), pty: Boolean(omnixaPty) })
  }
  if (!serviceOnly) verifySimulationGraph(simulationInputs)

  await Bun.write(
    path.join(outdir, name, "package.json"),
    JSON.stringify(
      {
        name: `@omnixa/${name}`,
        version: Script.version,
        license: "MIT",
        repository: { type: "git", url: "git+https://github.com/keerzzz/Omnixa.git" },
        os: [item.os],
        cpu: [item.arch],
      },
      null,
      2,
    ),
  )
  await verifyArtifact(path.join(outdir, name))
}

async function compileExecutable(item: (typeof allTargets)[number]) {
  const release = process.env.BUN_COMPILE_RELEASE
  if (!release) return

  const platform = item.os === "win32" ? "windows" : item.os
  const name = [
    "bun",
    platform,
    item.arch === "arm64" ? "aarch64" : item.arch,
    item.abi,
    item.avx2 === false ? "baseline" : undefined,
  ]
    .filter(Boolean)
    .join("-")
  const cache = path.join(outdir, ".bun", release)
  const executable = path.join(cache, name, item.os === "win32" ? "bun.exe" : "bun")
  if (await Bun.file(executable).exists()) return executable

  await mkdir(cache, { recursive: true })
  const archive = path.join(cache, `${name}.zip`)
  const assets = await compileReleaseAssets(release)
  const url = assets.get(`${name}.zip`)
  if (!url) throw new Error(`Bun release ${release} does not include ${name}.zip`)
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  const response = await fetch(url, {
    headers: { Accept: "application/octet-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })
  if (!response.ok) throw new Error(`Failed to download ${name} from Bun release ${release}: ${response.status}`)
  // Stream to disk instead of `Bun.write(archive, response)`: passing the Response object
  // hangs forever if it gets GC'd mid-download (https://github.com/oven-sh/bun/issues/40278).
  const sink = Bun.file(archive).writer()
  for await (const chunk of response.body!) await sink.write(chunk)
  await sink.end()
  await $`unzip -oq ${archive} -d ${cache}`
  await rm(archive)
  return executable
}

function compileReleaseAssets(release: string) {
  const existing = releaseAssets.get(release)
  if (existing) return existing
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  const pending = fetch(`https://api.github.com/repos/oven-sh/bun/releases/tags/${release}?cache=${Date.now()}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Failed to resolve Bun release ${release}: ${response.status}`)
      const data: unknown = await response.json()
      if (typeof data !== "object" || data === null || !("assets" in data) || !Array.isArray(data.assets)) {
        throw new Error(`Bun release ${release} returned invalid metadata`)
      }
      return new Map(
        data.assets
          .filter(
            (asset): asset is { name: string; url: string } =>
              typeof asset === "object" &&
              asset !== null &&
              "name" in asset &&
              typeof asset.name === "string" &&
              "url" in asset &&
              typeof asset.url === "string",
          )
          .map((asset) => [asset.name, asset.url]),
      )
    })
    .catch((error) => {
      releaseAssets.delete(release)
      throw error
    })
  releaseAssets.set(release, pending)
  return pending
}

function targetName(item: (typeof allTargets)[number]) {
  return [
    binary,
    item.os === "win32" ? "windows" : item.os,
    item.arch,
    item.avx2 === false ? "baseline" : undefined,
    item.abi,
  ]
    .filter(Boolean)
    .join("-")
}
