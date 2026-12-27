export * as PluginHooks from "./hooks.js"

import { randomUUID } from "node:crypto"
import type { ModelSource } from "@omnixa/schema/model-source"
import type { IsolatedSession } from "./isolated-session.js"
import type { IsolatedContributions } from "./isolated-contributions.js"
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
export interface AttemptOwner {
  begin(input: {
    sessionID: string
    attemptID: string
    callbackIDs: readonly string[]
  }): { context: IsolatedSession.Context; close(): void } | undefined
}

interface BoundHook {
  readonly owner: AttemptOwner
  readonly callbackID: string
}

export interface ManagedRoute {
  readonly owner: AttemptOwner
  readonly providerID: string
  readonly integrationID: string
  readonly connectionID: string
  readonly accountID: string
  readonly activationGeneration: string
  readonly baseURL: string
  readonly accounts: IsolatedContributions.Route["accounts"]
  readonly current: () => boolean
}

type Entry = {
  readonly callback?: Function
  readonly options?: ModelHookOptions
  readonly producer?: Producer
  readonly binding?: BoundHook
  readonly route?: ManagedRoute
}

export interface Snapshot {
  /** Identifies the Location registry whose callbacks this capture owns. */
  readonly owner: object
  /** Stable until a registration is added or withdrawn; callbacks retain the same lifetime as tool executors. */
  readonly revision: object
  /** No hook may borrow another registration's implementation evidence. */
  readonly complete: boolean
  readonly producer?: Producer
  readonly hooks: Interface
  readonly isolated?: readonly Entry[]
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
    binding?: BoundHook,
  ) => Effect.Effect<State.Registration, never, Scope.Scope>
  /** Host-owned route admission participates in the same immutable snapshot even if no child hook is declared. */
  readonly registerRoute: (
    route: ManagedRoute,
    producer: Producer,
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

interface Attempt {
  readonly snapshot: Snapshot
  readonly sessionID: string
  readonly grants: ReadonlyMap<AttemptOwner, NonNullable<ReturnType<AttemptOwner["begin"]>>>
  readonly route?: ManagedRoute
}
const CurrentAttempt = Context.Reference<Attempt | undefined>("@omnixa/PluginHooks/CurrentAttempt", {
  defaultValue: () => undefined,
})

/** Acquire once at physical dispatch and release after the stream, tools and retry hooks settle. */
export const withAttempt =
  (
    snapshot: Snapshot | undefined,
    sessionID: string,
    providerID: string,
    connection?: ModelSource.ConnectionRef,
    attemptID?: string,
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    if (!snapshot?.isolated) return effect
    return Effect.acquireUseRelease(
      Effect.sync((): Attempt => {
        const selected = new Map<AttemptOwner, string[]>()
        let route: ManagedRoute | undefined
        for (const entry of snapshot.isolated ?? []) {
          if (entry.options?.providerID !== undefined && entry.options.providerID !== providerID) continue
          if (entry.binding) {
            const ids = selected.get(entry.binding.owner) ?? []
            ids.push(entry.binding.callbackID)
            selected.set(entry.binding.owner, ids)
          }
          if (
            entry.route &&
            entry.route.providerID === providerID &&
            connection?.type === "credential" &&
            entry.route.connectionID === connection.id &&
            entry.route.current()
          ) {
            route = entry.route
            if (!selected.has(route.owner)) selected.set(route.owner, [])
          }
        }
        const id = attemptID ?? randomUUID()
        const grants = new Map<AttemptOwner, NonNullable<ReturnType<AttemptOwner["begin"]>>>()
        for (const [owner, callbackIDs] of selected) {
          const grant = owner.begin({ sessionID, attemptID: id, callbackIDs })
          if (grant) grants.set(owner, grant)
        }
        return { snapshot, sessionID, grants, route }
      }),
      (attempt) => Effect.provideService(effect, CurrentAttempt, attempt),
      (attempt) =>
        Effect.sync(() => {
          for (const grant of attempt.grants.values()) grant.close()
        }),
    )
  }

/** undefined: outside an attempt; null: captured but no longer authorized. */
export const attemptFor = Effect.fnUntraced(function* (owner: AttemptOwner, sessionID: string) {
  const attempt = yield* CurrentAttempt
  if (!attempt) return undefined
  if (attempt.snapshot !== (yield* CurrentSnapshot) || attempt.sessionID !== sessionID) return null
  const context = attempt.grants.get(owner)?.context
  return context && !context.signal.aborted && context.deadline > Date.now() ? context : null
})

export const currentRoute = Effect.fnUntraced(function* (
  snapshot: Snapshot,
  sessionID: string,
  providerID: string,
  connectionID: string | undefined,
) {
  const attempt = yield* CurrentAttempt
  if (!attempt || attempt.snapshot !== snapshot || attempt.sessionID !== sessionID) return undefined
  const route = attempt.route
  if (!route || route.providerID !== providerID || route.connectionID !== connectionID) return undefined
  const context = attempt.grants.get(route.owner)?.context
  if (!context || context.signal.aborted || context.deadline <= Date.now()) return undefined
  return { ...route, context }
})

/** Carries hook dispatch through services captured when the Location layer was constructed. */
export const withSnapshot =
  (snapshot: Snapshot | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    snapshot === undefined ? effect : Effect.provideService(effect, CurrentSnapshot, snapshot)

/** Clears any caller-bound hook snapshot before entering another Session or Location boundary. */
export const withoutSnapshot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provideService(CurrentSnapshot, undefined), Effect.provideService(CurrentAttempt, undefined))

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const owner = {}
    let callbacks = new Map<string, Entry[]>()
    let captured: Snapshot | undefined
    const key = (domain: keyof Domains, name: PropertyKey) => `${domain}.${String(name)}`

    const insert = Effect.fn("PluginHooks.register")(function* (id: string, entry: Entry) {
      const scope = yield* Scope.Scope
      let active = true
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
    })

    const register: Interface["register"] = (domain, name, callback, options, producer, binding) =>
      insert(
        key(domain, name),
        Object.freeze({
          callback,
          options: options === undefined ? undefined : Object.freeze({ ...options }),
          producer: producer === undefined ? undefined : Object.freeze(new Producer(producer)),
          binding,
        }),
      )
    const registerRoute: Interface["registerRoute"] = (route, producer) =>
      insert("@isolated.provider", Object.freeze({ route, producer }))

    const snapshot = (): Snapshot => {
      if (captured?.revision === callbacks) return captured
      const current = callbacks
      const isolated = Array.from(current.values()).flatMap((entries) =>
        entries.filter((entry) => entry.binding || entry.route),
      )
      const registrations = Array.from(current)
        .filter(([name]) => name !== "@isolated.provider")
        .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .flatMap(([name, entries]) =>
          entries.map((entry) => ({ name, producer: entry.producer, options: entry.options })),
        )
      const complete = registrations.every((entry) => entry.producer !== undefined)
      const trigger: Interface["trigger"] = Effect.fnUntraced(
        function* (domain, name, event) {
          for (const entry of current.get(key(domain, name)) ?? []) {
            if (entry.options?.providerID !== undefined && entry.options.providerID !== eventProviderID(event)) continue
            if (!entry.callback) continue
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
        ...(isolated.length ? { isolated } : {}),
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
          registerRoute,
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
      registerRoute,
      has: (domain, name, providerID) =>
        selected.pipe(Effect.flatMap((value) => value.hooks.has(domain, name, providerID))),
      trigger: (domain, name, event) =>
        selected.pipe(Effect.flatMap((value) => value.hooks.trigger(domain, name, event))),
      snapshot: () => selected,
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [] })
