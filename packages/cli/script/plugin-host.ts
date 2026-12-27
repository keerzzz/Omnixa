import type { BunPlugin } from "bun"
import { execFileSync } from "node:child_process"
import { chmod, mkdir, mkdtemp, readdir, stat } from "node:fs/promises"
import path from "node:path"

/** Freeze the runtime and its expected hashes together inside the candidate CLI. */
export async function buildPluginHost(outdir: string): Promise<BunPlugin> {
  const core = path.resolve(import.meta.dirname, "../../core")
  await mkdir(outdir, { recursive: true })
  const work = await mkdtemp(path.join(outdir, ".plugin-host-"))
  const directory = path.join(work, "carrier")
  const bootstrap = path.join(work, "bootstrap.mjs")
  const bundle = await Bun.build({
    entrypoints: [path.join(core, "src/plugin/plugin-host-bootstrap.ts")],
    target: "bun",
    format: "esm",
  })
  if (!bundle.success || bundle.outputs.length !== 1) throw new AggregateError(bundle.logs, "Plugin bootstrap failed")
  await Bun.write(bootstrap, bundle.outputs[0])
  execFileSync(
    "node",
    [path.join(core, "resources/plugin-host/linux-x64/build.cjs"), directory, process.execPath, bootstrap],
    { stdio: "inherit" },
  )
  const metadata = await Bun.file(path.join(directory, "resources.json")).json()
  const programs = { systemdRun: metadata.systemdRun, systemctl: metadata.systemctl, bubblewrap: metadata.bubblewrap }
  const directories = ["image"]
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory() && entry.parentPath !== directory)
      directories.push(path.relative(directory, path.join(entry.parentPath, entry.name)))
  }
  directories.sort()
  // The extracted image is frozen again at runtime. Leave the build scratch tree removable.
  for (const name of directories) await chmod(path.join(directory, name), 0o700)
  const imports: string[] = []
  const files: string[] = []
  const image: { path: string; sha256: string }[] = metadata.image.files
  for (const entry of [
    { path: "launcher", sha256: metadata.launcher.sha256 },
    ...image.map((file) => ({ path: "image/" + file.path, sha256: file.sha256 })),
  ]) {
    const absolute = path.join(directory, entry.path)
    const info = await stat(absolute)
    const name = info.size ? "file" + imports.length : "null"
    if (info.size) imports.push(`import ${name} from ${JSON.stringify(absolute)} with { type: "file" }`)
    files.push(`{ ...${JSON.stringify(entry)}, executable: ${!!(info.mode & 0o111)}, embedded: ${name} }`)
  }
  const contents = [
    ...imports,
    `export const pluginHostAssets = () => ({ ...${JSON.stringify({ directories, programs })}, files: [${files.join(",")}] })`,
  ].join("\n")
  return {
    name: "omnixa-isolated-host",
    setup(build) {
      build.onLoad({ filter: /[/\\]cli[/\\]src[/\\]plugin-host-assets\.ts$/ }, () => ({ loader: "js", contents }))
    },
  }
}
