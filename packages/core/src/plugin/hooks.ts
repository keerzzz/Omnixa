export * as PluginHooks from "./hooks.js"

import type { AISDKHooks } from "@omnixa/plugin/effect/aisdk"
import type { SessionHooks } from "@omnixa/plugin/effect/session"
import type { ShellHooks } from "@omnixa/plugin/effect/shell"
import type { ToolFailures, ToolHooks } from "@omnixa/plugin/effect/tool"
import type { ModelHookOptions } from "@omnixa/plugin/effect/registration"
import type { PermissionHooks } from "@omnixa/plugin/effect/permission"
import { Context, Effect, Layer, Scope } from "effect"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { CompositionDigest } from "../composition/digest.js"
import { State } from "../state.js"
import { Producer } from "./service.js"

export interface Domains {
  readonly aisdk: AISDKHooks
  readonly session: SessionHooks
  readonly permission: PermissionHooks
  readonly shell: ShellHooks
  readonly tool: ToolHooks
}

type NoFailures<Spec> = { readonly [Name in keyof Spec]: never }

// Failure channel for each hook event. Only tool execute.before may fail: a Tool.Error rejects the call before it runs.
interface Failures extends Record<keyof Domains, unknown> {
  readonly aisdk: NoFailures<AISDKHooks>
  readonly session: NoFailures<SessionHooks>
  readonly permission: NoFailures<PermissionHooks>
  readonly shell: NoFailures<ShellHooks>
  readonly tool: ToolFailures
}

type Callback<Event, Error> = (event: Event) => Effect.Effect<void, Error>
type Entry = { readonly callback: Function; readonly options?: ModelHookOptions; readonly producer?: Producer }

export interface Snapshot {
  /** Identifies the Location registry whose callbacks this capture owns. */
  readonly owner: object
  /** Stable until a registration is added or withdrawn; callbacks retain the same lifetime as tool executors. */
  readonly revision: object
  /** No hook may borrow another registration's implementation evidence. */
  readonly complete: boolean
  readonly producer?: Producer
  readonly hooks: Interface
}

const eventProviderID = (event: unknown) => {
  if (typeof event !== "object" || event === null || !("model" in event)) return undefined
  const model = event.model
  if (typeof model !== "object" || model === null || !("providerID" in model)) return undefined
  return typeof model.providerID === "string" ? model.providerID : undefined
}

export interface Interface {
  readonly has: <Domain extends keyof Domains>(
    domain: Domain,
    name: keyof Domains[Domain] & keyof Failures[Domain],
    providerID?: string,
  ) => Effect.Effect<boolean>
  readonly register: <Domain extends keyof Domains, Name extends keyof Domains[Domain] & keyof Failures[Domain]>(
    domain: Domain,
    name: Name,
    callback: Callback<Domains[Domain][Name], Failures[Domain][Name]>,
    options?: ModelHookOptions,
    producer?: Producer,
  ) => Effect.Effect<State.Registration, never, Scope.Scope>
  readonly snapshot: () => Effect.Effect<Snapshot>
  readonly trigger: <Domain extends keyof Domains, Name extends keyof Domains[Domain] & keyof Failures[Domain]>(
    domain: Domain,
    name: Name,
    event: Domains[Domain][Name],
  ) => Effect.Effect<Domains[Domain][Name], Failures[Domain][Name]>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/PluginHooks") {}

const CurrentSnapshot = Context.Reference<Snapshot | undefined>("@omnixa/PluginHooks/CurrentSnapshot", {
  defaultValue: () => undefined,
})

/** Carries hook dispatch through services captured when the Location layer was constructed. */
export const withSnapshot =
  (snapshot: Snapshot | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    snapshot === undefined ? effect : Effect.provideService(effect, CurrentSnapshot, snapshot)

/** Clears any caller-bound hook snapshot before entering another Session or Location boundary. */
export const withoutSnapshot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, CurrentSnapshot, undefined)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const owner = {}
    let callbacks = new Map<string, Entry[]>()
    let captured: Snapshot | undefined
    const key = (domain: keyof Domains, name: PropertyKey) => `${domain}.${String(name)}`

    const register: Interface["register"] = Effect.fn("PluginHooks.register")(
      function* (domain, name, callback, options, producer) {
        const scope = yield* Scope.Scope
        const id = key(domain, name)
        let active = true
        const entry = Object.freeze({
          callback,
          options: options === undefined ? undefined : Object.freeze({ ...options }),
          producer: producer === undefined ? undefined : Object.freeze(new Producer(producer)),
        })
        callbacks = new Map(callbacks).set(id, [...(callbacks.get(id) ?? []), entry])
        const dispose = Effect.sync(() => {
          if (!active) return
          active = false
          const next = (callbacks.get(id) ?? []).filter((item) => item !== entry)
          callbacks = new Map(callbacks)
          if (next.length === 0) callbacks.delete(id)
          else callbacks.set(id, next)
        })
        yield* Scope.addFinalizer(scope, dispose)
        return { dispose }
      },
    )

    const snapshot = (): Snapshot => {
      if (captured?.revision === callbacks) return captured
      const current = callbacks
      const registrations = Array.from(current)
        .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .flatMap(([name, entries]) =>
          entries.map((entry) => ({ name, producer: entry.producer, options: entry.options })),
        )
      const complete = registrations.every((entry) => entry.producer !== undefined)
      const trigger: Interface["trigger"] = Effect.fnUntraced(
        function* (domain, name, event) {
          for (const entry of current.get(key(domain, name)) ?? []) {
            if (entry.options?.providerID !== undefined && entry.options.providerID !== eventProviderID(event)) continue
            const result: Effect.Effect<void, Failures[typeof domain][typeof name]> = entry.callback(event)
            yield* result
          }
          return event
        },
        (effect) => effect.pipe(withSnapshot(value)),
      )
      const value: Snapshot = {
        owner,
        revision: current,
        complete,
        ...(complete && registrations.length > 0
          ? {
              producer: new Producer({
                id: "omnixa.execution-hooks",
                revision: CompositionDigest.computeDigest(registrations),
              }),
            }
          : {}),
        hooks: Service.of({
          register,
          has: (domain, name, providerID) =>
            Effect.sync(() =>
              (current.get(key(domain, name)) ?? []).some(
                (entry) => entry.options?.providerID === undefined || entry.options.providerID === providerID,
              ),
            ),
          trigger,
          snapshot: () => Effect.succeed(value),
        }),
      }
      captured = value
      return value
    }

    const selected = Effect.gen(function* () {
      const current = yield* CurrentSnapshot
      if (current !== undefined && current.owner !== owner)
        return yield* Effect.die(new Error("Execution hooks belong to a different Location registry"))
      return current ?? snapshot()
    })

    return Service.of({
      register,
      has: (domain, name, providerID) =>
        selected.pipe(Effect.flatMap((value) => value.hooks.has(domain, name, providerID))),
      trigger: (domain, name, event) =>
        selected.pipe(Effect.flatMap((value) => value.hooks.trigger(domain, name, event))),
      snapshot: () => selected,
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [] })
