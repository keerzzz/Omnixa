import { Context } from "effect"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { Location } from "@omnixa/schema/location"
import { managementReadProof } from "@omnixa/plugin/package-grant"
import type { PackageStore } from "@omnixa/plugin/package-store"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
/** Minimal lease view needed by the read authority; any provider with this shape is accepted. */
export type ManagementReadLease = {
  readonly instance: string
  readonly leaseID: string
  readonly readKey: string
  readonly directories: readonly string[]
  readonly expiresAt: number
}

export type ManagementReadLeaseSnapshot = {
  readonly active: boolean
  readonly lease?: ManagementReadLease
}

export type ManagementReadAuthority = {
  readonly handoff?: { readonly instance: string; readonly key: string; readonly directories: readonly string[] }
  readonly store: PackageStore
  readonly active: () => boolean
  readonly revoke: () => void
  readonly permitted: (value: string) => boolean
  readonly check: (input: LocalPackage.BindingRequest, proof: string | undefined) => boolean
  readonly target?: {
    readonly resolve: (directory: string) => Location.PublicInfo | undefined
    readonly valid: (target: Location.PublicInfo) => boolean
  }
}

export class ManagementRead extends Context.Service<ManagementRead, ManagementReadAuthority | undefined>()(
  "@omnixa/server/ManagementRead",
) {}

/** One explicitly approved root. Symlinks and the filesystem root are never accepted. */
function validRoots(directories: readonly string[]) {
  return directories.map((directory) => {
    if (
      !statSync(directory).isDirectory() ||
      !path.isAbsolute(directory) ||
      realpathSync(directory) !== directory ||
      path.parse(directory).root === directory
    )
      throw new Error("invalidRoot")
    return directory
  })
}

function withinRoot(roots: readonly string[], value: string) {
  return (
    path.isAbsolute(value) &&
    roots.some((root) => value === root || value.startsWith(root + path.sep)) &&
    path.parse(value).root !== value &&
    realpathSync(value) === value &&
    statSync(value).isDirectory()
  )
}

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
  const roots = validRoots(launch.directories)
  let closed = false
  const permitted = (value: string) => !closed && withinRoot(roots, value)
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
  } satisfies ManagementReadAuthority
}

/**
 * Lease-bound read authorization for an ordinary service. A proof is valid only for the exact
 * current lease: closing, expiry, disconnect, or a scope change invalidates every read at once.
 */
export function grantLeaseManagementRead(input: {
  readonly snapshot: () => ManagementReadLeaseSnapshot | undefined
  readonly store: PackageStore
  readonly database?: PackageDatabase
  readonly databaseOwned?: () => boolean
  readonly clock?: () => number
}) {
  const now = input.clock ?? Date.now
  let closed = false
  const current = (): ManagementReadLease | undefined => {
    if (closed) return undefined
    if (input.database && !input.database.owns()) return undefined
    if (input.databaseOwned !== undefined && !input.databaseOwned()) return undefined
    const snapshot = input.snapshot()
    if (!snapshot?.active || snapshot.lease === undefined || snapshot.lease.expiresAt <= now()) return undefined
    return snapshot.lease
  }
  const valid = (target: Location.PublicInfo) => {
    const lease = current()
    return (
      lease !== undefined &&
      lease.directories.includes(target.directory) &&
      input.database?.policy.valid(target) === true
    )
  }
  const resolve = (directory: string) => {
    const targets = input.database
      ?.registeredTargets()
      .filter((row) => row.target.directory === directory && valid(row.target))
    return targets?.length === 1 ? targets[0]?.target : undefined
  }
  return {
    store: input.store,
    active: () => current() !== undefined,
    revoke() {
      closed = true
    },
    permitted(value: string) {
      const lease = current()
      return input.database ? resolve(value) !== undefined : lease !== undefined && withinRoot(lease.directories, value)
    },
    ...(input.database ? { target: { resolve, valid } } : {}),
    check(input_: LocalPackage.BindingRequest, proof: string | undefined) {
      const lease = current()
      if (
        lease === undefined ||
        input_.instance !== lease.instance ||
        !proof ||
        !/^[0-9a-f]{64}$/.test(proof) ||
        !timingSafeEqual(Buffer.from(proof), Buffer.from(managementReadProof(lease.readKey, input_)))
      )
        return false
      return true
    },
  } satisfies ManagementReadAuthority
}
