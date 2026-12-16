import { Context } from "effect"
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { packageProof } from "@omnixa/plugin/package-grant"
import type { PackageStore } from "@omnixa/plugin/package-store"

export class PackageAuthority extends Context.Service<PackageAuthority, ReturnType<typeof grantPackages> | undefined>()(
  "@omnixa/server/PackageAuthority",
) {}

/** Created for one explicitly approved standalone launch. Never derived from ordinary service authentication. */
export function grantPackages(directories: readonly string[], store: PackageStore) {
  const instance = randomUUID()
  const key = randomBytes(32).toString("base64url")
  const roots = directories.map((directory) => {
    if (
      !statSync(directory).isDirectory() ||
      !path.isAbsolute(directory) ||
      realpathSync(directory) !== directory ||
      path.parse(directory).root === directory
    )
      throw new Error("invalidRoot")
    return directory
  })
  const consumed = new Map<string, number>()
  let closed = false
  const permitted = (value: string) =>
    !closed &&
    path.isAbsolute(value) &&
    roots.some((root) => value === root || value.startsWith(root + path.sep)) &&
    realpathSync(value) === value &&
    statSync(value).isDirectory()
  return {
    handoff: { instance, key, directories: roots },
    store,
    active: () => !closed,
    revoke() {
      closed = true
      consumed.clear()
    },
    permitted,
    check(input: LocalPackage.Request, proof: string | undefined) {
      if (
        closed ||
        input.instance !== instance ||
        !proof ||
        !/^[0-9a-f]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(packageProof(key, input)))
      )
        return false
      const command = input.command
      if (!command) return !input.source
      const now = Date.now()
      if (command.confirmed > now || now - command.confirmed >= 60_000 || consumed.has(command.operation)) return false
      // Reserve before asynchronous validation. Even a refused write needs a new confirmation.
      for (const [id, expires] of consumed) if (expires <= now) consumed.delete(id)
      consumed.set(command.operation, command.confirmed + 60_000)
      return true
    },
    verify(command: LocalPackage.Command) {
      const now = Date.now()
      if (closed || now < command.confirmed || now >= (consumed.get(command.operation) ?? 0)) throw new Error("expired")
    },
  }
}
