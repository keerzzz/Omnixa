import { AgentAsset } from "@omnixa/core/agent-asset"
import type { Database } from "@omnixa/core/database/database"
import { Location } from "@omnixa/core/location"
import type { LocationServiceMap } from "@omnixa/core/location-service-map"
import { Plugin } from "@omnixa/core/plugin/service"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { LocalPackageRuntime } from "@omnixa/core/plugin/local-package"
import { Project } from "@omnixa/core/project"
import { Skill } from "@omnixa/core/skill"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
import type { LifecycleCommand, LifecycleResult } from "@omnixa/plugin/package-lifecycle"
import { MANAGEMENT_LEASE_MAX_FRAME_BYTES } from "@omnixa/plugin/management-lease"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { targetKey } from "@omnixa/plugin/package-store"
import { FSUtil } from "@omnixa/util/fs-util"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { AppProcess } from "@omnixa/util/process"
import { Context, Effect, Option } from "effect"
import { isDeepStrictEqual } from "node:util"
import type { ManagementLeaseOptions } from "./management-lease"
import type { PackageGrant } from "./package-grant"
import { createStorageControl } from "./package-storage"

const discovery = LayerNode.compile(LayerNode.group([FSUtil.node, AppProcess.node]))

/** Bind the private transport to the already booted server. No Location is created by registration. */
export function createPackageControl(input: {
  readonly database: PackageDatabase
  readonly storage: Database.Interface
  readonly instance: string
  readonly locations: LocationServiceMap.Service["Service"]
  readonly grant: NonNullable<PackageGrant["lifecycle"]>
}): NonNullable<ManagementLeaseOptions["control"]> {
  const database = input.database
  const storage = createStorageControl(input)
  const inspect = async (directory: Extract<LifecycleCommand, { action: "inspect" }>["directory"]) => {
    const actual = await Effect.runPromise(Project.discover(directory).pipe(Effect.provide(discovery)))
    const project = { id: actual.id, directory: actual.directory, canonical: actual.canonical }
    const target = { directory, project }
    return { target, identities: database.targetIdentities(target) }
  }
  const targets = (): Extract<LifecycleResult, { action: "targets" }>["targets"] => {
    const entries = database.registeredTargets({ includeRevoked: true })
    const registered = new Set(entries.map((row) => targetKey(row.target)))
    return [
      ...entries
        .filter((row) => row.revokedAt === null)
        .map((row) => ({
          target: row.target,
          active: row.active,
          registration: row.operation,
          identities: row.identities,
        })),
      ...database
        .targets()
        .filter((target) => !registered.has(targetKey(target)))
        .map((target) => ({
          target,
          active: false,
          registration: "",
        })),
    ]
  }
  const release = async (target: LocalPackage.Command["location"], removed: readonly LocalPackage.Selection[]) => {
    // Do not create a new graph for a vanished root. A replacement Location at the same
    // path is a different object and must never lose its contributions.
    if (removed.length)
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const existing = yield* input.locations.contextEffectOption(
              Location.Ref.make({ directory: target.directory }),
            )
            if (Option.isNone(existing)) return
            const local = existing.value
            const actual = Context.get(local, Location.Service)
            if (actual.workspaceID || targetKey(actual) !== targetKey(target)) return
            const skills = Context.get(local, Skill.Service)
            const agents = Context.get(local, AgentAsset.Service)
            const managed = Context.get(local, ManagedPackages.Service)
            for (const row of removed) {
              const id = row.selected.id
              if (skills.hasPackage(id))
                yield* skills.selectPackage(
                  id,
                  undefined,
                  [],
                  () => {},
                  () => false,
                )
              agents.selectPackage(id, undefined)
              yield* managed.select(id, undefined)
              LocalPackageRuntime.setActiveMaterializedPackage(target.directory, id)
            }
            yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
          }),
        ),
      )
  }
  const reserved = new Map<string, number>()
  return async (command, assertCurrent, retire): Promise<LifecycleResult> => {
    assertCurrent()
    if (command.action === "targets") return { action: command.action, targets: targets() }
    if (command.action === "operation")
      return { action: command.action, committed: database.operation(command.operation)?.result === "committed" }
    if (command.action === "inspect") return { action: command.action, ...(await inspect(command.directory)) }
    if (command.action === "storagePart") return storage.part(command, assertCurrent)
    if (command.action === "storageList" || command.action === "storagePreview" || command.action === "storageImport")
      return storage.preview(command, assertCurrent)
    const now = Date.now()
    for (const [operation, expires] of reserved) if (expires <= now) reserved.delete(operation)
    if (
      command.confirmed > now ||
      now - command.confirmed >= 60_000 ||
      reserved.has(command.operation) ||
      database.operation(command.operation)
    )
      throw new Error("staleConfirmation")
    reserved.set(command.operation, command.confirmed + 60_000)
    if (command.action === "storageCommit") return storage.commit(command, assertCurrent)
    const owner = { instance: input.instance, assertCurrent }
    const target = command.target
    if (command.action === "register") {
      const current = await inspect(target.directory)
      if (!isDeepStrictEqual(current.target, target) || !isDeepStrictEqual(current.identities, command.identities))
        throw new Error("wrongTarget")
      const before = database.registeredTargets()
      const remaining = new Map<string, typeof command.identities>()
      database.confirmTarget({
        ...command,
        ...owner,
        assertRepresentable() {
          const rows = targets()
          // Keep withdrawal reachable on the next lease, even when directories later go missing.
          const result = { action: "targets", targets: rows.map((row) => ({ ...row, active: false })) }
          const frame = { v: 2, type: "result", id: "x".repeat(64), leaseID: "x".repeat(64), result }
          if (Buffer.byteLength(JSON.stringify(frame)) + 1 > MANAGEMENT_LEASE_MAX_FRAME_BYTES)
            throw new Error("targetListTooLarge")
          for (const row of rows) if (row.identities) remaining.set(targetKey(row.target), row.identities)
        },
      })
      retire()
      const replaced = before.filter((row) => !isDeepStrictEqual(remaining.get(targetKey(row.target)), row.identities))
      for (const row of replaced) input.grant.fence(row.target)
      for (const row of replaced) await release(row.target, database.store.list(row.target))
      return { action: command.action, operation: command.operation }
    }
    const stored = targets().find((row) => targetKey(row.target) === targetKey(target))
    if (!stored) throw new Error("wrongTarget")
    const selections = database.store.list(target)
    if (command.action === "withdraw") {
      if (command.registration !== stored.registration) throw new Error("wrongTarget")
      input.grant.fence(target)
      database.revokeTarget({ ...command, ...owner })
      retire()
    } else {
      const before = selections.find((row) => row.selected.id === command.id)
      if (
        !before ||
        !isDeepStrictEqual(before, command.before) ||
        ![before.selected, before.candidate, before.recovery].some((item) => item?.digest === command.digest)
      )
        throw new Error("staleSelection")
      input.grant.fence(target, command.id, command.digest)
      database.revokeApproval({ ...command, ...owner })
    }
    const removed = selections.filter(
      (row) =>
        command.action === "withdraw" || (row.selected.id === command.id && row.selected.digest === command.digest),
    )
    await release(target, removed)
    return { action: command.action, operation: command.operation }
  }
}
