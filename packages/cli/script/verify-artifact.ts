import { stat } from "node:fs/promises"
import { realpathSync } from "node:fs"
import path from "node:path"
import { collectFiles } from "./files"

const forbidden = [
  "@napi-rs/canvas",
  "@fontsource/commit-mono",
  "@fontsource/noto-sans",
  "SimulationPng",
  "frontend/png",
  "Failed to register screenshot font",
  "commit-mono-latin-400-normal",
  "noto-sans-symbols-symbols-400-normal",
  "noto-sans-math-math-400-normal",
  "CommitMono-400-Regular.otf",
  "NotoSansSymbols.ttf",
  "src/frontend/png.ts",
  "skia.darwin-",
  "skia.linux-",
  "skia.win32-",
]
const overlap = Math.max(...forbidden.map((value) => value.length)) - 1

export async function verifyArtifact(target: string) {
  const files = await artifactFiles(target)
  if (files.length === 0) throw new Error(`Artifact contains no published files: ${target}`)
  for (const file of files) await scan(file)
}

export function verifySimulationGraph(inputs: Iterable<string>) {
  const modules = Array.from(inputs, (input) => input.replaceAll("\\", "/"))
  const required = [
    "/packages/simulation/src/frontend/simulation.ts",
    "/packages/simulation/src/frontend/server.ts",
    "/packages/simulation/src/control-server.ts",
  ]
  const missing = required.filter((input) => !modules.some((module) => module.endsWith(input)))
  if (missing.length > 0) throw new Error(`Build graph is missing simulation bridge inputs: ${missing.join(", ")}`)
  const leaked = modules.find((module) => module.includes("/packages/simulation/src/frontend/png."))
  if (leaked) throw new Error(`Build graph contains Drive-only rendering input: ${leaked}`)
}

export function verifyServiceGraph(graph: Bun.BuildMetafile, cwd: string, assets: { isolated: boolean; pty: boolean }) {
  const inputs = Object.entries(graph.inputs)
  const modules = inputs.flatMap(([file, input]) => [file, ...input.imports.map((item) => item.path)])
  const paths = modules.flatMap((file) => {
    const absolute = path.resolve(cwd, file.replaceAll("\\", "/"))
    const original = absolute.replaceAll("\\", "/")
    try {
      return [original, realpathSync(absolute).replaceAll("\\", "/")]
    } catch {
      return [original]
    }
  })
  const forbiddenPaths = [
    /\/packages\/tui\//,
    /\/(?:packages\/plugin\/src|@omnixa\/plugin)\/tui(?:\/|$)/,
    /\/@opentui\//,
    /\/packages\/cli\/src\/(?:index\.ts$|framework\/runtime\.ts$|commands\/(?!(?:handlers\/)?serve\.ts$))/,
    /\/packages\/simulation\/src\/frontend\//,
  ]
  const leaked = paths.find((file) => forbiddenPaths.some((pattern) => pattern.test(file)))
  if (leaked) throw new Error(`Service build graph contains a CLI or TUI input: ${leaked}`)
  const required = [
    /\/src\/service-entry\.ts$/,
    /\/src\/server-process\.ts$/,
    /\/src\/management-identity\.ts$/,
    /\/packages\/server\/src\/process\.ts$/,
    /\/packages\/simulation\/src\/backend\/index\.ts$/,
    /\/packages\/simulation\/src\/control-server\.ts$/,
    /\/filesystem\/watcher-binding\.ts$/,
    /\/bun-app-archive\.bin$/,
    ...(assets.pty ? [/\/pty-binding\.ts$/, /\/opencode-pty$/] : []),
    ...(assets.isolated ? [/\/plugin-host-assets\.ts$/, /\/\.plugin-host-[^/]+\/carrier\/launcher$/] : []),
  ]
  const missing = required.filter((pattern) => !paths.some((file) => pattern.test(file)))
  if (missing.length > 0) throw new Error(`Service build graph is missing required inputs: ${missing.join(", ")}`)
}

async function artifactFiles(target: string): Promise<string[]> {
  if ((await stat(target)).isFile()) return [target]
  return (await collectFiles(target)).map((file) => path.join(target, file))
}

async function scan(file: string) {
  let trailing = ""
  const reader = Bun.file(file).stream().getReader()
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) return
    const text = trailing + Buffer.from(chunk.value).toString("latin1")
    const leaked = forbidden.find((marker) => text.includes(marker))
    if (leaked) throw new Error(`Artifact file ${file} contains forbidden simulation payload: ${leaked}`)
    trailing = text.slice(-overlap)
  }
}

if (import.meta.main) {
  const target = process.argv[2]
  if (!target) throw new Error("Usage: bun run script/verify-artifact.ts <file-or-directory>")
  await verifyArtifact(target)
}
