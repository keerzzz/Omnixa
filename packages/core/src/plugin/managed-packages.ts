export * as ManagedPackages from "./managed-packages.js"

import type { LocalPackage } from "@omnixa/schema/local-package"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Context, Effect, Layer, PubSub, Stream } from "effect"
import type { IsolatedRuntime } from "./isolated-runtime.js"

export interface ManagedServerEntry {
  readonly id: string
  readonly version: string
  readonly digest: string
  readonly serverID: string
  readonly entryPath: string
  readonly isolated?: IsolatedRuntime.Installation
  readonly activationNonce: string
  readonly managementRpc?: string
  readonly managementPage?: string
  readonly current: () => boolean
}

export type Status = LocalPackage.ServerPackageState & { readonly unavailable?: () => string | undefined }

export interface Interface {
  readonly select: (packageID: string, entry: ManagedServerEntry | undefined) => Effect.Effect<void>
  readonly list: () => readonly ManagedServerEntry[]
  readonly setStatuses: (next: readonly Status[], selected?: readonly ManagedServerEntry[]) => void
  readonly statuses: () => readonly LocalPackage.ServerPackageState[]
  readonly changes: () => Stream.Stream<void>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/ManagedPackages") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const entries = new Map<string, { entry: ManagedServerEntry; owner: AbortController }>()
    let states: readonly Status[] = []
    const pubsub = yield* PubSub.unbounded<void>()

    const select: Interface["select"] = (packageID, entry) =>
      Effect.gen(function* () {
        const previous = entries.get(packageID)
        if (
          entry &&
          previous &&
          previous.entry.activationNonce === entry.activationNonce &&
          previous.entry.digest === entry.digest &&
          previous.entry.serverID === entry.serverID
        )
          return
        // Selection can also be withdrawn by recovery cleanup, without a store transaction.
        previous?.owner.abort(entry ? "switch" : "disable")
        if (!entry) entries.delete(packageID)
        states = states.filter((state) => state.id !== packageID)
        if (entry) {
          const owner = new AbortController()
          const signal = entry.isolated?.signal
          if (signal?.aborted) owner.abort(signal.reason)
          if (signal && !signal.aborted)
            signal.addEventListener(
              "abort",
              () => {
                owner.abort(signal.reason)
                PubSub.publishUnsafe(pubsub, undefined)
              },
              { once: true, signal: owner.signal },
            )
          entries.set(packageID, {
            owner,
            entry: {
              ...entry,
              ...(entry.isolated ? { isolated: { ...entry.isolated, signal: owner.signal } } : {}),
              current: () => !owner.signal.aborted && entry.current(),
            },
          })
        }
        yield* PubSub.publish(pubsub, undefined)
      })

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const item of entries.values()) item.owner.abort("hard")
      }),
    )

    return Service.of({
      select,
      list: () => Array.from(entries.values(), (item) => item.entry),
      setStatuses: (next, selected) => {
        // Resolving modules is asynchronous. An older pass cannot put a removed or replaced entry back.
        if (
          selected &&
          (selected.length !== entries.size || selected.some((entry) => entries.get(entry.id)?.entry !== entry))
        )
          return
        states = [...next]
      },
      // A process can fail without ever registering an RPC. Never advertise a dead generation
      // while waiting for a supervisor refresh, or expose its registration and method snapshot.
      statuses: () =>
        states.map<LocalPackage.ServerPackageState>(({ unavailable, ...state }) => {
          const error = unavailable?.()
          if (error === undefined) return state
          return { id: state.id, serverID: state.serverID, digest: state.digest, status: "failed", error }
        }),
      changes: () => Stream.fromPubSub(pubsub),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [] })
