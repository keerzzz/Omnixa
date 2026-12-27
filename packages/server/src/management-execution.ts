import { Context, Effect } from "effect"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { Rpc } from "@omnixa/core/rpc"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
import {
  MANAGEMENT_EXECUTION_HEADER,
  MANAGEMENT_WRITE_TTL_MS,
  managementInputDigest,
  managementMethod,
  verifyManagementExecutionToken,
  verifyManagementWriteToken,
  type ManagementExecutionClaims,
  type ManagementMethodPolicy,
  type ManagementWriteClaims,
} from "@omnixa/plugin/package-grant"

/** Structural snapshot type shared with any lease provider, including test doubles. */
export type ManagementExecutionLease = {
  readonly active: boolean
  readonly lease?: {
    readonly instance: string
    readonly leaseID: string
    readonly readKey: string
    readonly executionKey: string
    readonly directories: readonly string[]
    readonly expiresAt: number
  }
}

export { MANAGEMENT_EXECUTION_HEADER }

type Claims = ManagementExecutionClaims | ManagementWriteClaims
export type ManagementExecutionPolicyEntry = ManagementMethodPolicy

export type ManagementExecutionPolicy = readonly ManagementExecutionPolicyEntry[]

/** The minimal Location view a management RPC is bound to. */
export type ManagementExecutionLocation = {
  readonly directory: string
  readonly workspaceID?: string
  readonly project: { readonly id?: string; readonly directory: string; readonly canonical: string }
}

/** The only Rpc capability execution authorization reads: the live registration ownership snapshot. */
export type ManagementExecutionRpc = Pick<Rpc.Interface, "managedOwnership">

export type ManagementExecutionGrant = {
  readonly token: string
  readonly claims: Claims
  readonly input: unknown
  readonly guard: Rpc.ManagedGuard
  readonly location: ManagementExecutionLocation
  readonly rpc: ManagementExecutionRpc
}

export type ManagementExecutionEntryInput = {
  readonly token: string | undefined
  readonly input?: unknown
  readonly rpcID: string
  readonly method: string
  readonly guard: Rpc.ManagedGuard | undefined
  readonly location: ManagementExecutionLocation
  readonly rpc: ManagementExecutionRpc
}

export type ManagementExecutionAuthority = {
  readonly active: () => boolean
  readonly revoke: () => void
  readonly entry: (input: ManagementExecutionEntryInput) => Effect.Effect<ManagementExecutionGrant, Rpc.Failure>
  readonly finish: (grant: ManagementExecutionGrant, success: boolean) => Effect.Effect<void, Rpc.Failure>
  readonly beforeDispatch: (grant: ManagementExecutionGrant) => Effect.Effect<void, Rpc.Failure>
}

export class ManagementExecution extends Context.Service<
  ManagementExecution,
  ManagementExecutionAuthority | undefined
>()("@omnixa/server/ManagementExecution") {}

const MAX_NONCES = 4096

function unauthorized(message: string): Rpc.Failure {
  return { type: "rpc.management_unauthorized", message }
}

function authorizationRequired(message: string): Rpc.Failure {
  return { type: "rpc.management_authorization_required", message }
}

function forbidden(message: string): Rpc.Failure {
  return { type: "rpc.management_forbidden", message }
}

function validRoot(value: string): boolean {
  try {
    return (
      path.isAbsolute(value) &&
      path.parse(value).root !== value &&
      realpathSync(value) === value &&
      statSync(value).isDirectory()
    )
  } catch {
    return false
  }
}

function permitted(roots: readonly string[], value: string): boolean {
  if (!validRoot(value)) return false
  return roots.some((root) => value === root || value.startsWith(root + path.sep))
}

function decodeAuthorization(key: string, token: string) {
  return verifyManagementWriteToken(key, token) ?? verifyManagementExecutionToken(key, token)
}

/**
 * Independent execution authorization for managed management RPCs on an ordinary service.
 * Never derived from ordinary login or the read-only management binding credential. The policy is an
 * exact allowlist; an empty policy denies every dispatch.
 */
export function grantManagementExecution(input: {
  readonly source: () => ManagementExecutionLease | undefined
  readonly policy: ManagementExecutionPolicy
  readonly database?: PackageDatabase
  readonly clock?: () => number
}) {
  const now = input.clock ?? Date.now
  const writes = new WeakMap<ManagementExecutionGrant, ReturnType<PackageDatabase["beginManagementWrite"]>>()
  const nonces = new Map<string, number>()
  let closed = false

  const lease = (): ManagementExecutionLease => input.source() ?? { active: false }

  const consumeNonce = (nonce: string, expiresAt: number): boolean => {
    const current = now()
    for (const [key, expires] of nonces) if (expires <= current) nonces.delete(key)
    if (nonces.has(nonce)) return false
    if (nonces.size >= MAX_NONCES) return false
    nonces.set(nonce, expiresAt)
    return true
  }

  const registeredTarget = (location: ManagementExecutionLocation) =>
    input.database
      ?.registeredTargets()
      .find(
        (row) =>
          row.active &&
          row.target.directory === location.directory &&
          row.target.project.id === location.project.id &&
          row.target.project.directory === location.project.directory &&
          row.target.project.canonical === location.project.canonical,
      )?.target

  const targetValid = (roots: readonly string[], directory: string, location: ManagementExecutionLocation): boolean => {
    if (location.workspaceID !== undefined || location.directory !== directory) return false
    if (input.database) {
      try {
        return roots.includes(directory) && registeredTarget(location) !== undefined
      } catch {
        return false
      }
    }
    return (
      permitted(roots, directory) &&
      permitted(roots, location.project.directory) &&
      permitted(roots, location.project.canonical)
    )
  }

  const registrationMatches = (ownership: Rpc.ManagedRpcOwnership, claims: Claims) =>
    ownership.active &&
    ownership.managementRpc === claims.rpcID &&
    ownership.packageID === claims.packageID &&
    ownership.digest === claims.digest &&
    ownership.pluginID === claims.pluginID &&
    ownership.activationGeneration === claims.activationGeneration &&
    ownership.registrationID === claims.registrationID &&
    ownership.methods !== undefined &&
    ownership.methods.includes(claims.method)

  const verify = (grant: ManagementExecutionGrant, consume: boolean): Effect.Effect<void, Rpc.Failure> =>
    Effect.gen(function* () {
      if (closed) return yield* Effect.fail(authorizationRequired("Management execution authorization is closed."))
      const snapshot = lease()
      if (!snapshot.active || !snapshot.lease) {
        return yield* Effect.fail(authorizationRequired("Management execution lease is not active."))
      }
      const current = snapshot.lease
      const claims = grant.claims
      if (
        claims.instance !== current.instance ||
        claims.leaseID !== current.leaseID ||
        claims.expiresAt <= now() ||
        claims.expiresAt > current.expiresAt
      ) {
        return yield* Effect.fail(unauthorized("Management execution lease no longer matches this call."))
      }
      if (!isDeepStrictEqual(decodeAuthorization(current.executionKey, grant.token), claims)) {
        return yield* Effect.fail(unauthorized("Management execution authorization is invalid."))
      }
      if (!targetValid(current.directories, claims.directory, grant.location)) {
        return yield* Effect.fail(unauthorized("Management execution target is not permitted."))
      }
      if (managementMethod(input.policy, claims) !== (claims.v === 2 ? "write" : "read")) {
        return yield* Effect.fail(forbidden("Management RPC method is not admitted for execution."))
      }
      if (
        claims.v === 2 &&
        (!input.database ||
          claims.confirmedAt > now() ||
          claims.expiresAt <= claims.confirmedAt ||
          claims.expiresAt > claims.confirmedAt + MANAGEMENT_WRITE_TTL_MS ||
          !isDeepStrictEqual(claims.project, grant.location.project) ||
          claims.inputDigest !== managementInputDigest(grant.input))
      ) {
        return yield* Effect.fail(unauthorized("Management write does not match its confirmation."))
      }
      const ownership = yield* grant.rpc.managedOwnership(claims.rpcID)
      if (ownership === undefined || !registrationMatches(ownership, claims)) {
        return yield* Effect.fail(unauthorized("Management RPC registration no longer matches this call."))
      }
      if (
        !grant.guard ||
        grant.guard.packageID !== claims.packageID ||
        grant.guard.digest !== claims.digest ||
        grant.guard.pluginID !== claims.pluginID ||
        grant.guard.activationGeneration !== claims.activationGeneration
      ) {
        return yield* Effect.fail(unauthorized("Management RPC guard does not match this call."))
      }
      // Registration lookup may suspend. A lease or physical target changed while waiting cannot dispatch.
      const latest = lease()
      if (
        closed ||
        !latest.active ||
        !latest.lease ||
        latest.lease.leaseID !== current.leaseID ||
        latest.lease.instance !== current.instance ||
        latest.lease.executionKey !== current.executionKey ||
        latest.lease.expiresAt <= now() ||
        claims.expiresAt <= now() ||
        claims.expiresAt > latest.lease.expiresAt ||
        !targetValid(latest.lease.directories, claims.directory, grant.location)
      ) {
        return yield* Effect.fail(unauthorized("Management execution target or lease changed before dispatch."))
      }
      if (consume && claims.v === 1 && !consumeNonce(claims.nonce, claims.expiresAt)) {
        return yield* Effect.fail(unauthorized("Management execution authorization was already used."))
      }
      return yield* Effect.void
    })

  return {
    active: () => !closed && (!input.database || input.database.owns()) && lease().active,
    revoke() {
      closed = true
      nonces.clear()
    },
    entry: (request: ManagementExecutionEntryInput): Effect.Effect<ManagementExecutionGrant, Rpc.Failure> =>
      Effect.gen(function* () {
        if (closed) return yield* Effect.fail(authorizationRequired("Management execution authorization is closed."))
        const snapshot = lease()
        if (!snapshot.active || !snapshot.lease) {
          return yield* Effect.fail(authorizationRequired("Management execution lease is not active."))
        }
        const current = snapshot.lease
        if (!request.token) {
          return yield* Effect.fail(authorizationRequired("Management execution authorization is required."))
        }
        if (!request.guard) {
          return yield* Effect.fail(authorizationRequired("Managed RPC requires a managed guard."))
        }
        const claims = decodeAuthorization(current.executionKey, request.token)
        if (claims === undefined) {
          return yield* Effect.fail(unauthorized("Management execution authorization is invalid."))
        }
        if (claims.v === 2 && !consumeNonce(claims.nonce, claims.expiresAt)) {
          return yield* Effect.fail(unauthorized("Management write authorization was already used."))
        }
        if (claims.rpcID !== request.rpcID || claims.method !== request.method) {
          return yield* Effect.fail(unauthorized("Management execution authorization does not match this RPC."))
        }
        const grant: ManagementExecutionGrant = {
          token: request.token,
          input: request.input,
          claims,
          guard: request.guard,
          location: request.location,
          rpc: request.rpc,
        }
        yield* verify(grant, true)
        return grant
      }).pipe(Effect.tapError(() => Effect.logWarning("Management RPC rejected", { reason: "authorization_failed" }))),
    beforeDispatch: (grant: ManagementExecutionGrant): Effect.Effect<void, Rpc.Failure> =>
      Effect.gen(function* () {
        yield* verify(grant, false)
        const claims = grant.claims
        if (claims.v === 1) return undefined
        const database = input.database
        if (!database) return yield* Effect.fail(forbidden("Management write audit is unavailable."))
        const audit = yield* Effect.try({
          try: () => {
            const target = registeredTarget(grant.location)
            if (!target) throw new Error("invalidTarget")
            return database.beginManagementWrite({
              target,
              instance: claims.instance,
              nonce: claims.nonce,
              id: claims.packageID,
              digest: claims.digest,
              rpcID: claims.rpcID,
            })
          },
          catch: () => unauthorized("Management write admission is unavailable."),
        })
        writes.set(grant, audit)
        return undefined
      }).pipe(Effect.tapError(() => Effect.logWarning("Management RPC rejected", { reason: "dispatch_denied" }))),
    finish: (grant: ManagementExecutionGrant, success: boolean): Effect.Effect<void, Rpc.Failure> =>
      Effect.gen(function* () {
        const audit = writes.get(grant)
        if (!audit) return
        const current = yield* Effect.isSuccess(verify(grant, false))
        writes.delete(grant)
        yield* Effect.try({
          try: () => audit.finish(!current ? "withdrawn" : success ? "succeeded" : "failed"),
          catch: () => unauthorized("Management write outcome is unavailable."),
        }).pipe(Effect.tapError(() => Effect.logWarning("Management write audit unavailable")))
        if (!current) yield* Effect.fail(unauthorized("Management write authorization changed during the call."))
      }),
  } satisfies ManagementExecutionAuthority
}
