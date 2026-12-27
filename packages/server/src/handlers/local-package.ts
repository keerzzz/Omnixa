import { Effect, Context, Option } from "effect"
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
import { GuiExtension } from "@omnixa/schema/gui-extension"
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
  if (!authority) return yield* denied()
  const confirmed = yield* Effect.try({
    try: () => authority.check(input, request.headers["x-omnixa-package-proof"]),
    catch: denied,
  })
  if (!confirmed) return yield* denied()
  const search = new URL(request.url, "http://localhost").searchParams
  if (search.size || request.headers["x-omnixa-directory"] || request.headers.origin) return yield* invalid()
  const lifecycle = authority.lifecycle
  const command = input.command
  const withdrawing = command?.action === "disable" || command?.action === "remove"
  const target = lifecycle ? yield* Effect.try({ try: () => lifecycle.resolve(input), catch: invalid }) : undefined
  if (lifecycle && !target) return yield* invalid()
  // Stop new use before archive/Location work, including when the target or its archive has disappeared.
  if (lifecycle && target && command && withdrawing) lifecycle.fence(target, command.id, undefined, command.action)
  const prepared =
    lifecycle && command ? yield* Effect.tryPromise({ try: () => lifecycle.prepare(input), catch: invalid }) : undefined
  const manifest = prepared?.archive?.manifest
  const requiresExecution = !!(
    prepared &&
    (GuiExtension.isExecutableCapabilities(prepared.release.capabilities) ||
      (manifest?.schema === "omnixa.local-package/1" && (manifest.server || manifest.renderer || manifest.main)))
  )
  if (
    lifecycle &&
    prepared?.after?.enabled &&
    requiresExecution &&
    command?.action !== "install" &&
    (!lifecycle.isolation || manifest?.schema !== "omnixa.local-package/1" || !manifest.server?.protocol)
  )
    return yield* invalid()
  if (
    requiresExecution &&
    prepared?.after?.enabled &&
    command?.action !== "install" &&
    target &&
    !lifecycle?.executable(target, prepared.after.selected)
  )
    return yield* invalid()
  const allowed = (value: string) => Effect.try({ try: () => authority.permitted(value), catch: invalid })
  if (!lifecycle && !(yield* allowed(input.directory))) return yield* invalid()
  if (lifecycle && target && !withdrawing)
    yield* Effect.try({ try: () => lifecycle.assertTarget(target), catch: invalid })
  const locations = yield* LocationServiceMap.Service
  const ref = Location.Ref.make({ directory: AbsolutePath.make(input.directory) })
  // Listing inventory and static installation must never cause project code to run.
  const local =
    lifecycle && (!command || withdrawing || command.action === "install")
      ? Option.getOrUndefined(yield* locations.contextEffectOption(ref).pipe(Effect.mapError(invalid)))
      : yield* locations.contextEffect(ref).pipe(Effect.mapError(invalid))
  if (!local) {
    if (!lifecycle || !target) return yield* invalid()
    if (!command) {
      if (!authority.check(input, request.headers["x-omnixa-package-proof"])) return yield* denied()
      yield* Effect.try({ try: () => lifecycle.assertTarget(target), catch: invalid })
      return {
        instance: input.instance,
        location: target,
        packages: yield* Effect.try({ try: () => authority.store.list(target), catch: invalid }),
        active: [],
        serverPackages: [],
      }
    }
    if (!prepared) return yield* invalid()
    yield* Effect.try({
      try: () => {
        authority.verify(command)
        if (!withdrawing) lifecycle.assertTarget(target)
        prepared.commit()
      },
      catch: invalid,
    })
    if (withdrawing) {
      LocalPackageRuntime.setActiveMaterializedPackage(target.directory, command.id)
      yield* Effect.promise(() =>
        LocalPackageRuntime.pruneManagedPackageCache(command.id, authority.store.referencedDigests(command.id)),
      )
      yield* Effect.try({ try: () => authority.verify(command), catch: invalid })
    }
    return {
      instance: input.instance,
      location: target,
      packages: yield* Effect.try({ try: () => authority.store.list(target), catch: invalid }),
      active: [],
      serverPackages: [],
    }
  }
  const actual = Context.get(local, Location.Service)
  const location = { directory: actual.directory, project: actual.project }
  if (lifecycle && target && (!isDeepStrictEqual(target, location) || actual.workspaceID)) {
    // A cached graph can belong to a replacement project. Withdrawal only touches the stored old target.
    if (!withdrawing || !command || !prepared) return yield* invalid()
    yield* Effect.try({
      try: () => {
        authority.verify(command)
        prepared.commit()
      },
      catch: invalid,
    })
    return {
      instance: input.instance,
      location: target,
      packages: yield* Effect.try({ try: () => authority.store.list(target), catch: invalid }),
      active: [],
      serverPackages: [],
    }
  }
  if (
    actual.workspaceID ||
    actual.directory !== input.directory ||
    (!lifecycle && (!(yield* allowed(actual.project.directory)) || !(yield* allowed(actual.project.canonical))))
  )
    return yield* invalid()
  if (lifecycle && !withdrawing) yield* Effect.try({ try: () => lifecycle.assertTarget(location), catch: invalid })
  if (!lifecycle || !withdrawing) yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
  const store = authority.store
  const skills = Context.get(local, Skill.Service)
  const agents = Context.get(local, AgentAsset.Service)
  const managedPackages = Context.get(local, ManagedPackages.Service)
  if (command) {
    if (!isDeepStrictEqual(location, command.location)) return yield* invalid()
    const plan =
      prepared ??
      (yield* Effect.tryPromise({
        try: () =>
          store.prepare(
            location,
            command,
            input.source === undefined ? undefined : Buffer.from(input.source, "base64"),
          ),
        catch: invalid,
      }))
    const { id, digest } = command
    // Skill updates must carry the verified Location so open clients refresh only that project.
    yield* LocalPackageRuntime.apply(
      skills,
      agents,
      command,
      plan,
      () => {
        if (lifecycle && !withdrawing) lifecycle.assertTarget(location)
        if (
          !lifecycle &&
          ![input.directory, location.project.directory, location.project.canonical].every(authority.permitted)
        )
          throw new Error("wrongTarget")
        authority.verify(command)
        plan.commit()
      },
      lifecycle
        ? lifecycle.current(location, plan.release, requiresExecution)
        : () => authority.active() && store.enabled(location, id, digest),
      managedPackages,
      lifecycle
        ? () => {
            authority.verify(command)
            if (!withdrawing) lifecycle.assertTarget(location)
            if (requiresExecution && plan.after?.enabled && !lifecycle.executable(location, plan.after.selected))
              throw new Error("notAdmitted")
          }
        : undefined,
      lifecycle?.isolation,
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
  if (lifecycle && !withdrawing) yield* Effect.try({ try: () => lifecycle.assertTarget(location), catch: invalid })
  if (lifecycle && command) yield* Effect.try({ try: () => authority.verify(command), catch: invalid })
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
  const target = authority.target
    ? yield* Effect.try({ try: () => authority.target?.resolve(input.directory), catch: invalid })
    : undefined
  if (authority.target && !target) return yield* invalid()
  const locations = yield* LocationServiceMap.Service
  const ref = Location.Ref.make({ directory: AbsolutePath.make(input.directory) })
  const local = target
    ? Option.getOrUndefined(yield* locations.contextEffectOption(ref).pipe(Effect.mapError(invalid)))
    : yield* locations.contextEffect(ref).pipe(Effect.mapError(invalid))
  if (!local) {
    if (!authority.check(input, request.headers["x-omnixa-management-proof"])) return yield* managementDenied()
    if (!target || !authority.target?.valid(target)) return yield* invalid()
    return {
      instance: input.instance,
      location: target,
      packages: yield* Effect.try({ try: () => authority.store.list(target), catch: invalid }),
      active: [],
      serverPackages: [],
    }
  }
  const actual = Context.get(local, Location.Service)
  const location = { directory: actual.directory, project: actual.project }
  if (
    actual.workspaceID ||
    actual.directory !== input.directory ||
    (target
      ? !isDeepStrictEqual(target, location)
      : !(yield* allowed(actual.project.directory)) || !(yield* allowed(actual.project.canonical)))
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
  // The activation wait may outlive a lease or target. Re-check this request's proof and actual scope.
  if (!authority.check(input, request.headers["x-omnixa-management-proof"])) return yield* managementDenied()
  if (
    authority.target
      ? !authority.target.valid(location)
      : !(yield* allowed(actual.directory)) ||
        !(yield* allowed(actual.project.directory)) ||
        !(yield* allowed(actual.project.canonical))
  )
    return yield* invalid()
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
