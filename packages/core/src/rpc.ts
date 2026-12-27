export * as Rpc from "./rpc.js"
export { define } from "@omnixa/schema/rpc"
export type { Definition, EventPayload, Failure } from "@omnixa/schema/rpc"

import type { RpcClient, RpcDomain, RpcHandlers, RpcRegistration } from "@omnixa/plugin/effect/rpc"
import type { Rpc } from "@omnixa/schema/rpc"
import { Event } from "@omnixa/schema/event"
import type { Tool } from "@omnixa/schema/tool"
import type { StandardSchemaV1 } from "@standard-schema/spec"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { randomUUID } from "node:crypto"
import {
  Context,
  Deferred,
  Effect,
  JsonSchema,
  Layer,
  PubSub,
  Schema,
  SchemaRepresentation,
  Scope,
  Stream,
} from "effect"
import { Bus } from "./bus.js"
import { Location } from "./location.js"
import { optional, statics } from "./schema.js"

export interface ManagedGuard {
  readonly packageID: string
  readonly digest: string
  readonly pluginID?: string
  readonly activationGeneration: string
}

export interface Owner {
  readonly pluginID: string
  readonly activationGeneration: string
  readonly managedPackage?: {
    readonly id: string
    readonly digest: string
    /** Declared management RPC ID from the managed package manifest, when the package exposes one. */
    readonly managementRpc?: string
    readonly current: () => boolean
  }
  readonly active: () => boolean
}

/** Host-side view of one RPC registration owned by an active or previously active managed package. */
export interface ManagedRpcOwnership {
  readonly rpcID: string
  readonly packageID: string
  readonly digest: string
  readonly pluginID: string
  readonly activationGeneration: string
  readonly managementRpc?: string
  readonly registrationID?: string
  readonly methods?: readonly string[]
  readonly active: boolean
}

/** Host-issued identity of one active RPC registration. Never chosen by the plugin and never reused. */
export interface ManagedRegistration {
  readonly registrationID: string
  readonly rpcID: string
  readonly methods: readonly string[]
}

export type RegistrationChange = {
  readonly rpcID: string
  readonly registrationID: string
  readonly kind: "registered" | "disposed" | "changed"
  readonly owner?: Owner
}

export interface Interface {
  readonly register: RpcDomain["register"]
  readonly registerOwned: <const D extends Rpc.Definition>(
    definition: D,
    handlers: RpcHandlers<NoInfer<D>>,
    owner: Owner,
  ) => Effect.Effect<RpcRegistration<D>, unknown, Scope.Scope>
  readonly client: <D extends Rpc.Definition>(definition: D) => RpcClient<D, Rpc.SystemError, never, unknown>
  readonly call: (
    rpcID: string,
    method: string,
    input: unknown,
    guard?: ManagedGuard,
    beforeDispatch?: Effect.Effect<void, Rpc.Failure>,
  ) => Effect.Effect<unknown, Rpc.Failure>
  readonly hasManagedRegistration: (rpcID: string, guard: ManagedGuard) => Effect.Effect<boolean>
  readonly managedRegistration: (rpcID: string, guard: ManagedGuard) => Effect.Effect<ManagedRegistration | undefined>
  /**
   * Classifies one RPC ID from the actual registration table, never from a caller-supplied guard.
   * Returns undefined for an unregistered ID and an inactive record for an unavailable managed RPC.
   */
  readonly managedOwnership: (rpcID: string) => Effect.Effect<ManagedRpcOwnership | undefined>
  /**
   * Whether this RPC ID was registered as a managed package's declared management RPC, whether or not
   * that registration is still current. Used to keep caller-supplied guards from being the only gate.
   */
  readonly isManagementRpc: (rpcID: string) => Effect.Effect<boolean>
  /** Capture once per activation. An invalidated binding cannot be replaced within that activation. */
  readonly recordManagedRegistration: (
    rpcID: string,
    guard: ManagedGuard,
  ) => Effect.Effect<ManagedRegistration | "changed" | "missing">
  readonly changes: Stream.Stream<RegistrationChange>
  readonly close: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/Rpc") {}

class DeclaredError extends Error {
  constructor(
    readonly type: string,
    message: string,
    readonly data?: unknown,
  ) {
    super(message)
  }
}

class IsolatedUnavailable extends Error {
  constructor(readonly stale: boolean) {
    super("RPC is unavailable")
  }
}

/** Trusted host proxies die with this value; child errors never acquire its private identity. */
export function isolatedUnavailable(stale = false) {
  return new IsolatedUnavailable(stale)
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const location = yield* Location.Service
    const ref = Location.Ref.make({ directory: location.directory, workspaceID: location.workspaceID })
    const closed = yield* Deferred.make<void>()
    const registrationChanges = yield* PubSub.unbounded<RegistrationChange>()
    const publishRegistrationChange = (change: RegistrationChange) => PubSub.publishUnsafe(registrationChanges, change)
    const callContext = {
      error: (type: string, message: string, data?: unknown) => new DeclaredError(type, message, data),
    }
    type Entry = {
      readonly definition: Rpc.Definition
      readonly handlers: Readonly<Record<string, Function>>
      readonly owner?: Owner
      readonly registrationID: string
      disposed: boolean
    }
    const registrations = new Map<string, Entry[]>()
    // A declared management RPC stays classified for this Location even after its registration is
    // disposed, so a later ordinary registration cannot silently downgrade the same RPC ID.
    const managementRpcIDs = new Map<string, ManagedRpcOwnership>()
    // Each managed package declares at most one management RPC in a Location.
    const managedBindings = new Map<
      string,
      ManagedRegistration & {
        readonly activationGeneration: string
        readonly pluginID: string
        readonly digest: string
        changed: boolean
      }
    >()
    const bindingFor = (rpcID: string, owner?: Owner) => {
      if (!owner?.managedPackage) return undefined
      const bound = managedBindings.get(owner.managedPackage.id)
      return bound?.rpcID === rpcID && bound.activationGeneration === owner.activationGeneration ? bound : undefined
    }
    // Record the transition synchronously, even if a temporary override disappears before supervisor refresh.
    const invalidate = (rpcID: string, entry?: Entry) => {
      const bound = bindingFor(rpcID, entry?.owner)
      if (bound && bound.registrationID === entry?.registrationID) bound.changed = true
    }
    const definitions = new WeakMap<
      Rpc.Definition,
      ReadonlyMap<string, { readonly event: Rpc.EventDefinition; readonly definition: Event.Definition }>
    >()
    const eventsFor = (definition: Rpc.Definition) => {
      const existing = definitions.get(definition)
      if (existing) return existing
      const events = new Map(
        Object.entries(definition.events).map(([name, event]) => [
          name,
          { event, definition: eventDefinition(definition, name) },
        ]),
      )
      definitions.set(definition, events)
      return events
    }

    const registerInternal = Effect.fn("Rpc.register")(function* <const D extends Rpc.Definition>(
      definition: D,
      handlers: RpcHandlers<NoInfer<D>>,
      owner?: Owner,
    ) {
      const registrationID = `reg_${randomUUID()}`
      const entry = { definition, handlers, owner, registrationID, disposed: false }
      if (owner?.managedPackage?.managementRpc === definition.id) {
        managementRpcIDs.set(definition.id, {
          rpcID: definition.id,
          packageID: owner.managedPackage.id,
          digest: owner.managedPackage.digest,
          pluginID: owner.pluginID,
          activationGeneration: owner.activationGeneration,
          managementRpc: definition.id,
          active: false,
        })
      }
      const dispose = Effect.sync(() => {
        if (entry.disposed) return
        entry.disposed = true
        invalidate(definition.id, entry)
        const remaining = (registrations.get(definition.id) ?? []).filter((candidate) => candidate !== entry)
        if (remaining.length === 0) {
          registrations.delete(definition.id)
        } else {
          registrations.set(definition.id, remaining)
        }
        publishRegistrationChange({
          rpcID: definition.id,
          registrationID,
          kind: "disposed",
          ...(owner === undefined ? {} : { owner }),
        })
      })
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          invalidate(definition.id, registrations.get(definition.id)?.at(-1))
          registrations.set(definition.id, [...(registrations.get(definition.id) ?? []), entry])
          publishRegistrationChange({
            rpcID: definition.id,
            registrationID,
            kind: "registered",
            ...(owner === undefined ? {} : { owner }),
          })
        }),
        () => dispose,
      )

      const events = eventsFor(definition)
      return {
        dispose,
        events: {
          emit: Effect.fn("Rpc.emit")(function* (...args: Rpc.EventInput<D>) {
            const registered = events.get(args[0])
            if (!registered) return yield* Effect.fail(new Error(`Unknown RPC event: ${definition.id}.${args[0]}`))
            const event = registered.event
            // SAFETY: The public event-schema contract guarantees an object encoded/output type.
            // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
            const data = (yield* encode(event.schema, args[1])) as Readonly<Record<string, unknown>>
            return yield* bus
              .publish(registered.definition, data, {
                location: Location.Ref.make({ directory: ref.directory, workspaceID: ref.workspaceID }),
              })
              .pipe(Effect.asVoid)
          }),
        },
      }
    })

    const register: Interface["register"] = (definition, handlers) => registerInternal(definition, handlers)
    const registerOwned: Interface["registerOwned"] = (definition, handlers, owner) =>
      registerInternal(definition, handlers, owner)

    const verifyEntry = (rpcID: string, entry: Entry, guard?: ManagedGuard): Rpc.Failure | undefined => {
      if (entry.disposed || registrations.get(rpcID)?.at(-1) !== entry) {
        return failure(guard ? "rpc.stale_target" : "rpc.unavailable", `RPC is unavailable: ${rpcID}`)
      }
      const owner = entry.owner
      if (guard) {
        if (
          !owner ||
          !owner.managedPackage ||
          owner.managedPackage.id !== guard.packageID ||
          owner.managedPackage.digest !== guard.digest ||
          (guard.pluginID !== undefined && owner.pluginID !== guard.pluginID) ||
          owner.activationGeneration !== guard.activationGeneration ||
          !owner.active() ||
          !owner.managedPackage.current()
        ) {
          return failure(
            "rpc.stale_target",
            `RPC registration no longer matches the confirmed package activation: ${rpcID}`,
          )
        }
      } else if (owner?.managedPackage && !owner.active()) {
        return failure("rpc.unavailable", "RPC is unavailable: " + rpcID)
      } else if (managementRpcIDs.has(rpcID)) {
        return failure("rpc.management_authorization_required", `Management RPC requires a managed guard: ${rpcID}`)
      }
      const bound = bindingFor(rpcID, owner)
      if (!bound) return undefined
      syncBinding(rpcID, entry, bound)
      if (bound.changed) return failure("rpc.stale_target", "Management RPC registration changed")
      return undefined
    }

    // Record a changed snapshot even when the first observation comes from a read-only ownership query.
    const syncBinding = (rpcID: string, entry: Entry, bound: NonNullable<ReturnType<typeof bindingFor>>) => {
      if (bound.changed) return
      const names = Object.keys(entry.definition.methods).sort()
      if (
        bound.registrationID !== entry.registrationID ||
        bound.pluginID !== entry.owner?.pluginID ||
        bound.digest !== entry.owner?.managedPackage?.digest ||
        names.length !== bound.methods.length ||
        names.some((name, index) => name !== bound.methods[index])
      ) {
        bound.changed = true
        publishRegistrationChange({ rpcID, registrationID: entry.registrationID, kind: "changed" })
      }
    }

    const call = Effect.fn("Rpc.call")(function* (
      rpcID: string,
      name: string,
      input: unknown,
      guard?: ManagedGuard,
      beforeDispatch?: Effect.Effect<void, Rpc.Failure>,
    ) {
      if (yield* Deferred.isDone(closed))
        return yield* Effect.fail(failure("rpc.unavailable", `RPC is unavailable: ${rpcID}`))
      const entry = registrations.get(rpcID)?.at(-1)
      if (!entry)
        return yield* Effect.fail(
          failure(guard ? "rpc.stale_target" : "rpc.unavailable", `RPC is unavailable: ${rpcID}`),
        )
      const initialCheck = verifyEntry(rpcID, entry, guard)
      if (initialCheck) return yield* Effect.fail(initialCheck)
      if (!Object.hasOwn(entry.definition.methods, name) || !Object.hasOwn(entry.handlers, name))
        return yield* Effect.fail(failure("rpc.method_not_found", `Unknown RPC method: ${rpcID}.${name}`))
      const method = entry.definition.methods[name]
      const handler = entry.handlers[name]
      const parsed = yield* parse(method.input, input).pipe(
        Effect.mapError((error) => failure("rpc.invalid_input", errorMessage(error, "Invalid RPC input"))),
      )
      const result = yield* Effect.suspend(() => beforeDispatch ?? Effect.void).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            // Authorization may wait, so verify the exact selected entry after it completes.
            const dispatchCheck = verifyEntry(rpcID, entry, guard)
            if (dispatchCheck) return Effect.fail(dispatchCheck)
            return Effect.suspend(() => {
              // The heterogeneous registry erases handlers after their selected schema validates input.
              const execution: Effect.Effect<unknown, unknown> = handler(parsed, callContext)
              return execution
            }).pipe(
              Effect.catch((error) => encodeError(method, error)),
              // Normalize handler bugs here so direct callers can recover just like HTTP callers.
              Effect.catchDefect((defect) =>
                defect instanceof IsolatedUnavailable
                  ? Effect.fail(
                      failure(
                        defect.stale && guard !== undefined ? "rpc.stale_target" : "rpc.unavailable",
                        "RPC is unavailable",
                      ),
                    )
                  : Effect.logError("rpc handler failed", { rpc: rpcID, method: name, defect }).pipe(
                      Effect.andThen(Effect.fail(failure("rpc.internal", "RPC call failed"))),
                    ),
              ),
            )
          }),
        ),
        // A long-lived RPC must release its location when the routing cache invalidates it.
        Effect.raceFirst(
          Deferred.await(closed).pipe(
            Effect.andThen(Effect.fail(failure("rpc.unavailable", `RPC is unavailable: ${rpcID}`))),
          ),
        ),
      )
      const management = bindingFor(rpcID, entry.owner) !== undefined
      return yield* encode(method.output, result, management).pipe(
        Effect.mapError((error) =>
          failure(
            "rpc.invalid_output",
            management ? "Invalid management RPC output" : errorMessage(error, "Invalid RPC output"),
          ),
        ),
      )
    })

    const client = <D extends Rpc.Definition>(definition: D): RpcClient<D, Rpc.SystemError, never, unknown> => {
      const events = eventsFor(definition)
      const methods = Object.fromEntries(
        Object.entries(definition.methods).map(([name, method]) => [
          name,
          (input: unknown) =>
            call(definition.id, name, input).pipe(
              Effect.catch((error) => decodeError(method, error)),
              Effect.flatMap((value) => read(method.output, value).pipe(Effect.catch((cause) => Effect.die(cause)))),
            ),
        ]),
      )
      // SAFETY: Every runtime key comes from this definition, and each method delegates through its corresponding schema.
      // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
      return {
        ...methods,
        events: {
          subscribe: <Name extends keyof D["events"] & string>(name: Name) => {
            const registered = events.get(name)
            if (!registered) return Stream.fail(new Error(`Unknown RPC event: ${definition.id}.${name}`))
            return bus.subscribe(registered.definition).pipe(
              Stream.provideService(Location.Service, location),
              Stream.mapEffect((payload) => logicalEvent(definition, name, payload, ref)),
            )
          },
        },
      } as RpcClient<D, Rpc.SystemError, never, unknown>
    }

    const managedRegistration: Interface["managedRegistration"] = (rpcID, guard) =>
      Effect.sync(() => {
        const entry = registrations.get(rpcID)?.at(-1)
        if (!entry || verifyEntry(rpcID, entry, guard)) return undefined
        const bound = bindingFor(rpcID, entry.owner)
        if (!bound) return undefined
        return { registrationID: bound.registrationID, rpcID, methods: bound.methods }
      })

    const hasManagedRegistration: Interface["hasManagedRegistration"] = (rpcID, guard) =>
      Effect.sync(() => {
        const entry = registrations.get(rpcID)?.at(-1)
        return entry !== undefined && !verifyEntry(rpcID, entry, guard)
      })

    const managedOwnership: Interface["managedOwnership"] = (rpcID) =>
      Effect.sync(() => {
        const entry = registrations.get(rpcID)?.at(-1)
        const owner = entry?.owner
        const managed = owner?.managedPackage
        if (entry && owner && managed) {
          const bound = bindingFor(rpcID, owner)
          if (bound) syncBinding(rpcID, entry, bound)
          const active =
            !entry.disposed &&
            registrations.get(rpcID)?.at(-1) === entry &&
            owner.active() &&
            managed.current() &&
            !bound?.changed
          return {
            rpcID,
            packageID: managed.id,
            digest: managed.digest,
            pluginID: owner.pluginID,
            activationGeneration: owner.activationGeneration,
            ...(managed.managementRpc ? { managementRpc: managed.managementRpc } : {}),
            ...(active
              ? {
                  registrationID: entry.registrationID,
                  methods: Object.freeze(Object.keys(entry.definition.methods).sort()),
                }
              : {}),
            active,
          }
        }
        const known = managementRpcIDs.get(rpcID)
        return known ? { ...known, active: false } : undefined
      })

    const isManagementRpc: Interface["isManagementRpc"] = (rpcID) => Effect.sync(() => managementRpcIDs.has(rpcID))

    const recordManagedRegistration: Interface["recordManagedRegistration"] = (rpcID, guard) =>
      Effect.sync(() => {
        const entry = registrations.get(rpcID)?.at(-1)
        const prior = managedBindings.get(guard.packageID)
        if (!entry?.owner || verifyEntry(rpcID, entry, guard)) {
          return prior?.activationGeneration === guard.activationGeneration ? "changed" : "missing"
        }
        if (prior?.activationGeneration === guard.activationGeneration && prior.rpcID !== rpcID) return "changed"
        const snapshot = {
          rpcID,
          registrationID: entry.registrationID,
          methods: Object.freeze(Object.keys(entry.definition.methods).sort()),
        }
        if (prior?.activationGeneration !== guard.activationGeneration) {
          managedBindings.set(guard.packageID, {
            ...snapshot,
            digest: guard.digest,
            pluginID: entry.owner.pluginID,
            activationGeneration: guard.activationGeneration,
            changed: false,
          })
        }
        return snapshot
      })

    return Service.of({
      register,
      registerOwned,
      call,
      hasManagedRegistration,
      managedRegistration,
      managedOwnership,
      isManagementRpc,
      recordManagedRegistration,
      changes: Stream.fromPubSub(registrationChanges),
      client,
      close: Deferred.succeed(closed, undefined).pipe(Effect.asVoid),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Bus.node, Location.node] })

const fields = {
  id: Event.ID,
  created: Schema.Finite,
  metadata: optional(Schema.Record(Schema.String, Schema.Unknown)),
  location: optional(Location.Ref),
}
const EventData = Schema.Record(Schema.String, Schema.Unknown)
const jsonSchemas = new WeakMap<JsonSchema.JsonSchema, Schema.Codec<unknown>>()

function eventType<const D extends Rpc.Definition, const Name extends keyof D["events"] & string>(
  definition: D,
  name: Name,
): `rpc.${D["id"]}.${Name}` {
  return `rpc.${definition.id}.${name}`
}

function eventDefinition(definition: Rpc.Definition, name: string): Event.Definition {
  const type = eventType(definition, name)
  const data = EventData
  return Schema.Struct({ ...fields, type: Schema.Literal(type), data }).pipe(
    statics(() => ({ type, durability: "ephemeral" as const, durable: undefined, data })),
  ) satisfies Event.EphemeralDefinition<string, typeof data>
}

function parse(schema: Tool.ValueSchema, value: unknown, strict = false): Effect.Effect<unknown, unknown> {
  if (Schema.isSchema(schema)) return Schema.decodeUnknownEffect(schema)(value)
  if (isStandardSchema(schema)) {
    return Effect.gen(function* () {
      const parsed = yield* Effect.try({ try: () => schema["~standard"].validate(value), catch: (cause) => cause })
      const result =
        parsed instanceof Promise ? yield* Effect.tryPromise({ try: () => parsed, catch: (cause) => cause }) : parsed
      if (result.issues) return yield* Effect.fail(new Error(result.issues.map((issue) => issue.message).join("\n")))
      return result.value
    })
  }
  return Effect.try({
    try: () => {
      const existing = jsonSchemas.get(schema)
      if (existing) return existing
      const codec = Schema.make<Schema.Codec<unknown>>(
        SchemaRepresentation.fromJsonSchemaDocument(JsonSchema.fromSchemaDraft2020_12(schema)).ast,
      )
      jsonSchemas.set(schema, codec)
      return codec
    },
    catch: (cause) => cause,
  }).pipe(
    Effect.flatMap((codec) =>
      Schema.decodeUnknownEffect(codec, strict ? { onExcessProperty: "error" } : undefined)(value),
    ),
  )
}

function encode(schema: Tool.ValueSchema, value: unknown, strict = false): Effect.Effect<unknown, unknown> {
  return Schema.isSchema(schema)
    ? Schema.encodeUnknownEffect(schema, strict ? { onExcessProperty: "error" } : undefined)(value)
    : parse(schema, value, strict)
}

function encodeError(method: Rpc.Method, error: unknown): Effect.Effect<never, Rpc.Failure> {
  if (!(error instanceof DeclaredError)) return Effect.die(error)
  if (!method.errors || !Object.hasOwn(method.errors, error.type)) {
    return Effect.die(new Error(`Undeclared RPC error: ${error.type}`))
  }
  return encode(method.errors[error.type], error.data).pipe(
    Effect.catch((cause) => Effect.die(cause)),
    Effect.flatMap((data) => Effect.fail(failure(error.type, error.message, data))),
  )
}

function decodeError(method: Rpc.Method, error: Rpc.Failure): Effect.Effect<never, Rpc.Failure> {
  if (!method.errors || !Object.hasOwn(method.errors, error.type)) return Effect.fail(error)
  return read(method.errors[error.type], error.data).pipe(
    Effect.catch((cause) => Effect.die(cause)),
    Effect.flatMap((data) => Effect.fail(failure(error.type, error.message, data))),
  )
}

function failure(type: string, message: string, data?: unknown): Rpc.Failure {
  return data === undefined ? { type, message } : { type, message, data }
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  return fallback
}

function isStandardSchema(schema: Tool.ValueSchema): schema is Extract<Tool.ValueSchema, StandardSchemaV1> {
  return "~standard" in schema
}

function read(schema: Tool.ValueSchema, value: unknown): Effect.Effect<unknown, unknown> {
  // Standard Schema results were already parsed by the publisher; don't apply transforms twice.
  return Schema.isSchema(schema) ? Schema.decodeUnknownEffect(schema)(value) : Effect.succeed(value)
}

const logicalEvent = Effect.fn("Rpc.logicalEvent")(function* <
  D extends Rpc.Definition,
  Name extends keyof D["events"] & string,
>(
  definition: D,
  name: Name,
  payload: Event.Payload,
  ref: Location.Ref,
): Effect.fn.Return<Rpc.EventPayload<D, Name>, unknown> {
  const event = definition.events[name]
  const data = yield* read(event.schema, payload.data)
  // SAFETY: The private Bus definition owns the envelope and location.
  // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
  return {
    ...payload,
    type: eventType(definition, name),
    data,
    location: Location.Ref.make({ directory: ref.directory, workspaceID: ref.workspaceID }),
  } as Rpc.EventPayload<D, Name>
})
