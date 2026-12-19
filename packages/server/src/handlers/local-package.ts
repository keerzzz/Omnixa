import { Effect, Context } from "effect"
import { HttpServerRequest } from "effect/http"
import { isDeepStrictEqual } from "node:util"
import { LocalPackageRuntime } from "@omnixa/core/plugin/local-package"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { Plugin } from "@omnixa/core/plugin/service"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { Rpc } from "@omnixa/core/rpc"
import { Skill } from "@omnixa/core/skill"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { AbsolutePath } from "@omnixa/schema/schema"
import { InvalidRequestError, UnauthorizedError } from "@omnixa/protocol/errors"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { PackageAuthority } from "../package-grant"
import type { ManagementRead } from "../management-read"

const invalid = () => new InvalidRequestError({ message: "localPackage.invalidTargetOrContent" })
const denied = () => new UnauthorizedError({ message: "localPackage.confirmationRequired" })
const managementDenied = () => new UnauthorizedError({ message: "localPackage.managementReadRequired" })

export const handleLocalPackage = Effect.fnUntraced(function* (
  authority: PackageAuthority["Service"],
  input: LocalPackage.Request,
) {
  const request = yield* HttpServerRequest.HttpServerRequest
  if (!authority || !authority.check(input, request.headers["x-omnixa-package-proof"])) return yield* denied()
  const search = new URL(request.url, "http://localhost").searchParams
  if (search.size || request.headers["x-omnixa-directory"] || request.headers.origin) return yield* invalid()
  const allowed = (value: string) => Effect.try({ try: () => authority.permitted(value), catch: invalid })
  if (!(yield* allowed(input.directory))) return yield* invalid()
  const locations = yield* LocationServiceMap.Service
  const local = yield* locations
    .contextEffect(Location.Ref.make({ directory: AbsolutePath.make(input.directory) }))
    .pipe(Effect.mapError(invalid))
  const actual = Context.get(local, Location.Service)
  const location = { directory: actual.directory, project: actual.project }
  if (
    actual.workspaceID ||
    actual.directory !== input.directory ||
    !(yield* allowed(actual.project.directory)) ||
    !(yield* allowed(actual.project.canonical))
  )
    return yield* invalid()
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
  const store = authority.store
  const skills = Context.get(local, Skill.Service)
  const agents = Context.get(local, AgentAsset.Service)
  const managedPackages = Context.get(local, ManagedPackages.Service)
  const command = input.command
  if (command) {
    if (!isDeepStrictEqual(location, command.location)) return yield* invalid()
    const plan = yield* Effect.tryPromise({
      try: () =>
        store.prepare(location, command, input.source === undefined ? undefined : Buffer.from(input.source, "base64")),
      catch: invalid,
    })
    const { id, digest } = command
    // Skill updates must carry the verified Location so open clients refresh only that project.
    yield* LocalPackageRuntime.apply(
      skills,
      agents,
      command,
      plan,
      () => {
        if (![input.directory, location.project.directory, location.project.canonical].every(authority.permitted))
          throw new Error("wrongTarget")
        authority.verify(command)
        plan.commit()
      },
      () => authority.active() && store.enabled(location, id, digest),
      managedPackages,
    ).pipe(Effect.provideContext(local), Effect.mapError(invalid))
    yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
    const activeServerEntry = managedPackages
      .statuses()
      .find((item) => item.id === command.id && item.status === "active")
    LocalPackageRuntime.setActiveMaterializedPackage(location.directory, command.id, activeServerEntry?.digest)
    yield* Effect.promise(() =>
      LocalPackageRuntime.pruneManagedPackageCache(command.id, store.referencedDigests(command.id)),
    )
  }
  const packages = yield* Effect.try({ try: () => store.list(location), catch: invalid })
  const serverPackages = managedPackages.statuses()
  const activeSet = new Set([
    ...skills.activePackages(),
    ...agents.packages().map((item) => item.digest),
    ...serverPackages.filter((item) => item.status === "active").map((item) => item.digest),
  ])
  return {
    instance: input.instance,
    location,
    packages,
    active: [...activeSet],
    ...(serverPackages.length ? { serverPackages: [...serverPackages] } : {}),
  }
})

/** Read-only authoritative binding view: selected backend packages plus active server package snapshots. */
export const handleLocalPackageBinding = Effect.fnUntraced(function* (
  authority: ManagementRead["Service"],
  input: LocalPackage.BindingRequest,
) {
  const request = yield* HttpServerRequest.HttpServerRequest
  if (!authority || !authority.check(input, request.headers["x-omnixa-management-proof"]))
    return yield* managementDenied()
  const search = new URL(request.url, "http://localhost").searchParams
  if (search.size || request.headers["x-omnixa-directory"] || request.headers.origin) return yield* invalid()
  const allowed = (value: string) => Effect.try({ try: () => authority.permitted(value), catch: invalid })
  if (!(yield* allowed(input.directory))) return yield* invalid()
  const locations = yield* LocationServiceMap.Service
  const local = yield* locations
    .contextEffect(Location.Ref.make({ directory: AbsolutePath.make(input.directory) }))
    .pipe(Effect.mapError(invalid))
  const actual = Context.get(local, Location.Service)
  const location = { directory: actual.directory, project: actual.project }
  if (
    actual.workspaceID ||
    actual.directory !== input.directory ||
    !(yield* allowed(actual.project.directory)) ||
    !(yield* allowed(actual.project.canonical))
  )
    return yield* invalid()
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
  const store = authority.store
  const skills = Context.get(local, Skill.Service)
  const agents = Context.get(local, AgentAsset.Service)
  const managedPackages = Context.get(local, ManagedPackages.Service)
  const packages = yield* Effect.try({ try: () => store.list(location), catch: invalid })
  // Registration changes are synchronous, while the supervisor coalesces status refreshes.
  const rpc = Context.get(local, Rpc.Service)
  const serverPackages: LocalPackage.ServerPackageState[] = []
  for (const state of managedPackages.statuses()) {
    if (state.status !== "active" || !state.managementRpc) {
      serverPackages.push(state)
      continue
    }
    const snapshot =
      state.activationGeneration &&
      (yield* rpc.managedRegistration(state.managementRpc, {
        packageID: state.id,
        digest: state.digest,
        pluginID: state.serverID,
        activationGeneration: state.activationGeneration,
      }))
    if (
      snapshot &&
      snapshot.registrationID === state.registrationID &&
      isDeepStrictEqual(snapshot.methods, state.methods)
    ) {
      serverPackages.push(state)
      continue
    }
    serverPackages.push({
      id: state.id,
      serverID: state.serverID,
      digest: state.digest,
      status: "failed",
      error: "management_registration_changed: " + state.managementRpc,
    })
  }
  if (!authority.active()) return yield* managementDenied()
  const activeSet = new Set([
    ...skills.activePackages(),
    ...agents.packages().map((item) => item.digest),
    ...serverPackages.filter((item) => item.status === "active").map((item) => item.digest),
  ])
  return {
    instance: input.instance,
    location,
    packages,
    active: [...activeSet],
    serverPackages,
  }
})
