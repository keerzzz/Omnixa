import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { IsolatedHost } from "@omnixa/server/package-grant"
import { pluginHostAssets } from "./plugin-host-assets"

/** The executable is self-contained, including when the bundled CLI has been staged or restarted. */
export function isolatedHost(cache: string, policy: IsolatedHost["policy"]) {
  const assets = pluginHostAssets()
  if (!assets || process.platform !== "linux" || process.arch !== "x64") return undefined
  const launcher = assets.files.find((file) => file.path === "launcher")
  if (!launcher) return undefined
  const files = assets.files
    .filter((file) => file.path.startsWith("image/"))
    .map((file) => ({ path: file.path.slice("image/".length), sha256: file.sha256 }))
  const extract = async () => {
    await mkdir(cache, { recursive: true, mode: 0o700 })
    const root = await mkdtemp(path.join(await realpath(cache), "plugin-host-"))
    const directories = assets.directories.map((name) => path.join(root, name))
    const remove = async () => {
      for (const directory of directories) await chmod(directory, 0o700).catch(() => undefined)
      await rm(root, { force: true, recursive: true })
    }
    try {
      for (const directory of directories) await mkdir(directory, { mode: 0o700 })
      for (const file of assets.files) {
        const bytes = file.embedded === null ? new Uint8Array() : await readFile(file.embedded)
        await writeFile(path.join(root, file.path), bytes, { flag: "wx", mode: file.executable ? 0o500 : 0o400 })
      }
      for (const directory of directories) await chmod(directory, 0o500)
      return {
        remove,
        resources: {
          ...assets.programs,
          launcher: { path: path.join(root, launcher.path), sha256: launcher.sha256 },
          image: { directory: path.join(root, "image"), files },
        },
      }
    } catch (error) {
      await remove()
      throw error
    }
  }
  // Lazy, single-flight per service. Core checks the complete inventory and hashes on each launch.
  let image: ReturnType<typeof extract> | undefined
  return {
    policy,
    async resources() {
      image ??= extract()
      return (await image).resources
    },
    async close() {
      const staged = await image?.catch(() => undefined)
      await staged?.remove()
    },
  } satisfies IsolatedHost & { close(): Promise<void> }
}
