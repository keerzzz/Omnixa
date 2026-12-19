import { Context } from "effect"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { managementReadProof } from "@omnixa/plugin/package-grant"
import type { PackageStore } from "@omnixa/plugin/package-store"

export class ManagementRead extends Context.Service<
  ManagementRead,
  ReturnType<typeof grantManagementRead> | undefined
>()("@omnixa/server/ManagementRead") {}

/**
 * Independent read-only management authorization for one explicitly approved launch.
 * Never derived from ordinary login, the write `PackageAuthority`, or its proof key.
 */
export function grantManagementRead(
  launch: Pick<LocalPackage.Connection, "instance" | "directories">,
  store: PackageStore,
) {
  const instance = launch.instance
  const key = randomBytes(32).toString("base64url")
  const roots = launch.directories.map((directory) => {
    if (
      !statSync(directory).isDirectory() ||
      !path.isAbsolute(directory) ||
      realpathSync(directory) !== directory ||
      path.parse(directory).root === directory
    )
      throw new Error("invalidRoot")
    return directory
  })
  let closed = false
  const permitted = (value: string) =>
    !closed &&
    path.isAbsolute(value) &&
    roots.some((root) => value === root || value.startsWith(root + path.sep)) &&
    path.parse(value).root !== value &&
    realpathSync(value) === value &&
    statSync(value).isDirectory()
  return {
    handoff: { instance, key, directories: roots },
    store,
    active: () => !closed,
    revoke() {
      closed = true
    },
    permitted,
    check(input: LocalPackage.BindingRequest, proof: string | undefined) {
      if (
        closed ||
        input.instance !== instance ||
        !proof ||
        !/^[0-9a-f]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(managementReadProof(key, input)))
      )
        return false
      return true
    },
  }
}
