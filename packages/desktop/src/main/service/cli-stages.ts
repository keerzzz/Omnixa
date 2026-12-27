import { createHash } from "node:crypto"
import { createReadStream, existsSync } from "node:fs"
import { Effect, FileSystem, Path } from "effect"

export const stageCli = Effect.fn("DesktopCli.stage")(function* (source: string, destination: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  if (existsSync(destination)) {
    // A version directory can survive a same-version rebuild or a damaged cache. Read the current
    // bundled source before allowing reuse; a missing source must not authorize cached bytes.
    const sourceHash = yield* Effect.tryPromise(() => hashFile(source))
    const cachedHash = yield* Effect.tryPromise(() => hashFile(destination)).pipe(Effect.orElseSucceed(() => undefined))

    if (sourceHash === cachedHash) {
      yield* Effect.logInfo("v2 CLI staged executable reused", { path: destination })

      return destination
    }
  }

  const temp = destination + `.${process.pid}.tmp`
  yield* fs.makeDirectory(path.dirname(destination), { recursive: true })
  yield* fs.copyFile(source, temp)

  if (process.platform !== "win32") yield* fs.chmod(temp, 0o755)
  yield* fs
    .rename(temp, destination)
    .pipe(Effect.catch((error) => fs.remove(temp, { force: true }).pipe(Effect.andThen(Effect.fail(error)))))
  yield* Effect.logInfo("v2 CLI executable staged", { source, path: destination })

  return destination
})

async function hashFile(file: string) {
  const hash = createHash("sha256")

  for await (const chunk of createReadStream(file)) hash.update(chunk)

  return hash.digest("hex")
}

// Each version stages its own copy of the CLI, and only the current one is ever started again: a
// downgrade stages its copy anew. Windows refuses to delete an executable that has not exited yet,
// so a failed removal is logged and retried on the next launch.
export const cleanStages = Effect.fn("DesktopCli.cleanStages")(function* (binary: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const current = path.dirname(binary)
  const root = path.dirname(current)
  const entries = yield* fs.readDirectory(root)
  yield* Effect.forEach(
    entries,
    Effect.fnUntraced(function* (entry) {
      const target = path.join(root, entry)

      if (target === current) return
      const stat = yield* fs.stat(target).pipe(Effect.orElseSucceed(() => undefined))

      if (stat?.type !== "Directory") return
      yield* fs
        .remove(target, { recursive: true, force: true })
        .pipe(Effect.catch((error) => Effect.logError("failed to clean staged v2 CLI", { path: target, error })))
    }),
    { concurrency: "unbounded" },
  )
})
