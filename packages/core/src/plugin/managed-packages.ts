export * as ManagedPackages from "./managed-packages.js"

import type { LocalPackage } from "@omnixa/schema/local-package"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Context, Effect, Layer, PubSub, Stream } from "effect"

export interface ManagedServerEntry {
  readonly id: string
  readonly version: string
  readonly digest: string
  readonly serverID: string
  readonly entryPath: string
  readonly activationNonce: string
  readonly managementRpc?: string
  readonly managementPage?: string
  readonly current: () => boolean
}

export interface Interface {
  readonly select: (packageID: string, entry: ManagedServerEntry | undefined) => Effect.Effect<void>
  readonly list: () => readonly ManagedServerEntry[]
  readonly setStatuses: (next: readonly LocalPackage.ServerPackageState[]) => void
  readonly statuses: () => readonly LocalPackage.ServerPackageState[]
  readonly changes: () => Stream.Stream<void>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/ManagedPackages") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const entries = new Map<string, ManagedServerEntry>()
    let states: readonly LocalPackage.ServerPackageState[] = []
    const pubsub = yield* PubSub.unbounded<void>()

    const select: Interface["select"] = (packageID, entry) =>
      Effect.gen(function* () {
        if (entry) entries.set(packageID, entry)
        if (!entry) entries.delete(packageID)
        yield* PubSub.publish(pubsub, undefined)
      })

    return Service.of({
      select,
      list: () => Array.from(entries.values()),
      setStatuses: (next) => {
        states = [...next]
      },
      statuses: () => states,
      changes: () => Stream.fromPubSub(pubsub),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [] })
