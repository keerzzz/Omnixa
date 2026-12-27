import { Context } from "effect"
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { Location } from "@omnixa/schema/location"
import { packageProof } from "@omnixa/plugin/package-grant"
import { verifyLifecycleProof } from "@omnixa/plugin/package-lifecycle"
import { targetKey, type PackageStore } from "@omnixa/plugin/package-store"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
import type { ManagementLeaseSnapshot } from "./management-lease"
import type { IsolatedRuntime } from "@omnixa/core/plugin/isolated-runtime"

export type PackageGrant = {
  readonly store: PackageStore
  readonly active: () => boolean
  readonly revoke: () => void
  readonly permitted: (directory: string) => boolean
  readonly check: (input: LocalPackage.Request, proof: string | undefined) => boolean
  readonly verify: (command: LocalPackage.Command) => void
  readonly fence?: (target: Location.PublicInfo, id?: string, digest?: string) => void
  readonly lifecycle?: {
    readonly isolation?: IsolatedRuntime.Host
    readonly resolve: (input: LocalPackage.Request) => Location.PublicInfo | undefined
    readonly assertTarget: (target: Location.PublicInfo) => string
    readonly prepare: (input: LocalPackage.Request) => ReturnType<PackageDatabase["prepare"]>
    readonly current: (
      target: Location.PublicInfo,
      release: LocalPackage.Release,
      requiresExecution?: boolean,
    ) => () => boolean
    readonly executable: (target: Location.PublicInfo, release: LocalPackage.Release) => boolean
    readonly fence: (target: Location.PublicInfo, id?: string, digest?: string, reason?: string) => void
  }
}

export class PackageAuthority extends Context.Service<PackageAuthority, PackageGrant | undefined>()(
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

export type IsolatedHost = IsolatedRuntime.Host

/** A lease permits lifecycle requests. Execution still requires the isolated host and target approval. */
export function grantLeasePackages(input: {
  readonly isolation?: IsolatedRuntime.Host
  readonly snapshot: () => ManagementLeaseSnapshot | undefined
  readonly database: PackageDatabase
  readonly instance: string
  readonly canExecute?: (target: Location.PublicInfo, release: LocalPackage.Release) => boolean
}) {
  const database = input.database
  const reserved = new Map<string, { leaseID: string; expires: number; capabilities?: readonly string[] }>()
  let closed = false
  const lease = () => {
    if (closed || !database.owns()) return undefined
    const snapshot = input.snapshot()
    if (
      !snapshot?.active ||
      !snapshot.lease?.lifecycleKey ||
      snapshot.lease.instance !== input.instance ||
      snapshot.lease.expiresAt <= Date.now()
    )
      return undefined
    return snapshot.lease
  }
  const targetLease = (target: Location.PublicInfo) => {
    const current = lease()
    return current?.directories.includes(target.directory) && database.policy.valid(target)
      ? current.leaseID
      : undefined
  }
  const assertTarget = (target: Location.PublicInfo) => {
    const id = targetLease(target)
    if (!id) throw new Error("wrongTarget")
    return id
  }
  const verify = (command: LocalPackage.Command) => {
    const current = lease()
    const operation = reserved.get(command.operation)
    if (
      !current ||
      !operation ||
      operation.leaseID !== current.leaseID ||
      Date.now() < command.confirmed ||
      Date.now() >= operation.expires
    )
      throw new Error("expired")
  }
  const fence = (target: Location.PublicInfo, id?: string, digest?: string, reason?: string) =>
    database.store.fence(target, id, digest, reason)
  const executable = (target: Location.PublicInfo, release: LocalPackage.Release) =>
    input.canExecute?.(target, release) ?? Boolean(input.isolation)
  return {
    store: database.store,
    active: () => lease() !== undefined,
    revoke() {
      closed = true
      reserved.clear()
      database.store.fence(undefined, undefined, undefined, "hard")
    },
    permitted(directory: string) {
      const current = lease()
      return (
        current !== undefined &&
        current.directories.includes(directory) &&
        database.registeredTargets().filter((row) => row.active && row.target.directory === directory).length === 1
      )
    },
    check(request: LocalPackage.Request, proof: string | undefined) {
      const current = lease()
      if (!current?.lifecycleKey || request.instance !== input.instance) return false
      const signed = verifyLifecycleProof(current.lifecycleKey, current.leaseID, request, proof)
      if (!signed) return false
      const command = request.command
      if (!command) return request.source === undefined && signed.capabilities === undefined
      const now = Date.now()
      if (
        command.location.directory !== request.directory ||
        command.confirmed > now ||
        now - command.confirmed >= 60_000 ||
        reserved.has(command.operation) ||
        database.operation(command.operation) ||
        (command.action === "install" ? signed.capabilities === undefined : signed.capabilities !== undefined)
      )
        return false
      // Reserve before archive validation or any other asynchronous work; rejected writes need a new confirmation.
      for (const [operation, value] of reserved) if (value.expires <= now) reserved.delete(operation)
      reserved.set(command.operation, {
        leaseID: current.leaseID,
        expires: command.confirmed + 60_000,
        ...(signed.capabilities === undefined ? {} : { capabilities: signed.capabilities }),
      })
      return true
    },
    verify,
    fence,
    lifecycle: {
      isolation: input.isolation,
      resolve(request: LocalPackage.Request) {
        if (!lease()) return undefined
        const command = request.command
        if (command?.action === "disable" || command?.action === "remove") {
          return database.targets().find((target) => targetKey(target) === targetKey(command.location))
        }
        const targets = database
          .registeredTargets()
          .filter(
            (row) =>
              row.active &&
              row.target.directory === request.directory &&
              targetLease(row.target) &&
              (!command || targetKey(row.target) === targetKey(command.location)),
          )
        return targets.length === 1 ? targets[0]?.target : undefined
      },
      assertTarget,
      prepare(request: LocalPackage.Request) {
        const command = request.command
        if (!command) throw new Error("missingCommand")
        verify(command)
        const operation = reserved.get(command.operation)
        return database.prepare(
          {
            command,
            instance: input.instance,
            assertCurrent: () => verify(command),
            ...(command.action === "install" && operation?.capabilities !== undefined
              ? { approval: { capabilities: operation.capabilities, source: "desktop_confirmation" } }
              : {}),
          },
          request.source === undefined ? undefined : Buffer.from(request.source, "base64"),
        )
      },
      current(target: Location.PublicInfo, release: LocalPackage.Release, requiresExecution = true) {
        const current = database.store.capture(target, release.id, release.digest)
        // Runtime ownership survives the confirming Desktop lease; withdrawal permanently closes this generation.
        return Object.assign(() => !closed && current() && (!requiresExecution || executable(target, release)), {
          signal: current.signal,
        })
      },
      executable,
      fence,
    },
  } satisfies PackageGrant
}
