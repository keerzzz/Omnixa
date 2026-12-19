import { expect } from "bun:test"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Location } from "@omnixa/core/location"
import { Rpc } from "@omnixa/core/rpc"
import { AbsolutePath } from "@omnixa/core/schema"
import { Effect, Layer, Logger, Schema } from "effect"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(Rpc.node, [
    Location.node.replace(Layer.succeed(Location.Service, location({ directory: AbsolutePath.make("/rpc-project") }))),
  ]),
)
const Broken = Rpc.define({
  id: "broken",
  methods: {
    dies: { input: Schema.Undefined, output: Schema.String },
    throws: { input: Schema.Undefined, output: Schema.String },
    raw: { input: Schema.Undefined, output: Schema.String },
    undeclared: { input: Schema.Undefined, output: Schema.String },
    invalidError: {
      input: Schema.Undefined,
      output: Schema.String,
      errors: { known: Schema.Struct({ count: Schema.Int }) },
    },
  },
  events: {},
})

for (const method of ["dies", "throws", "raw", "undeclared", "invalidError"] as const) {
  it.effect(`recovers from ${method} through the typed rpc.internal failure`, () =>
    Effect.gen(function* () {
      const rpc = yield* Rpc.Service
      yield* rpc.register(Broken, {
        dies: () => Effect.die(new Error("handler defect")),
        throws: () => {
          throw new Error("handler threw")
        },
        // Raw Promise rejections reach this boundary as failed Effects.
        // @ts-expect-error intentionally exercise an undeclared failure
        raw: () => Effect.fail(new Error("raw failure")),
        // @ts-expect-error intentionally exercise an undeclared error name
        undeclared: (_input, context) => Effect.fail(context.error("unknown", "Unknown")),
        invalidError: (_input, context) => Effect.fail(context.error("known", "Invalid count", { count: 1.5 })),
      })
      const logged: unknown[] = []
      const client = rpc.client(Broken)
      const result = yield* client[method]().pipe(
        Effect.catchIf(
          (error) => "type" in error && error.type === "rpc.internal",
          (error) => Effect.succeed(error),
        ),
        Effect.provideService(Logger.CurrentLoggers, new Set([Logger.make((entry) => logged.push(entry.message))])),
      )
      expect(result).toEqual({ type: "rpc.internal", message: "RPC call failed" })
      expect(logged).toHaveLength(1)
    }),
  )
}

const Encoded = Rpc.define({
  id: "encoded-errors",
  methods: {
    encodedError: {
      input: Schema.Undefined,
      output: Schema.String,
      errors: {
        expired: Schema.Struct({ at: Schema.DateFromString }),
      },
    },
    guarded: {
      input: Schema.Undefined,
      output: Schema.String,
    },
  },
  events: {},
})

it.effect("encodes declared error payloads on the wire and decodes them for typed clients", () =>
  Effect.gen(function* () {
    const rpc = yield* Rpc.Service
    const at = new Date("2026-12-14T12:00:00.000Z")
    yield* rpc.register(Encoded, {
      encodedError: (_input, context) => Effect.fail(context.error("expired", "Token expired", { at })),
      guarded: () => Effect.succeed("ok"),
    })

    const raw = yield* rpc.call(Encoded.id, "encodedError", undefined).pipe(Effect.flip)
    expect(raw).toEqual({
      type: "expired",
      message: "Token expired",
      data: { at: "2026-12-14T12:00:00.000Z" },
    })

    const decoded = yield* rpc.client(Encoded).encodedError().pipe(Effect.flip)
    expect(decoded).toEqual({
      type: "expired",
      message: "Token expired",
      data: { at },
    })
  }),
)

it.effect("rejects stale managed RPC dispatch without invoking the handler", () =>
  Effect.gen(function* () {
    const rpc = yield* Rpc.Service
    let calls = 0
    let active = true
    yield* rpc.registerOwned(
      Encoded,
      {
        encodedError: () => Effect.succeed("unused"),
        guarded: () =>
          Effect.sync(() => {
            calls += 1
            return "ok"
          }),
      },
      {
        pluginID: "demo.server",
        activationGeneration: "gen-1",
        managedPackage: { id: "demo", digest: "digest-1", current: () => active },
        active: () => active,
      },
    )

    const ok = yield* rpc.call(Encoded.id, "guarded", undefined, {
      packageID: "demo",
      digest: "digest-1",
      pluginID: "demo.server",
      activationGeneration: "gen-1",
    })
    expect(ok).toBe("ok")
    expect(calls).toBe(1)

    const wrongGen = yield* rpc
      .call(Encoded.id, "guarded", undefined, {
        packageID: "demo",
        digest: "digest-1",
        pluginID: "demo.server",
        activationGeneration: "gen-2",
      })
      .pipe(Effect.flip)
    expect(wrongGen.type).toBe("rpc.stale_target")
    expect(calls).toBe(1)

    active = false
    const deactivated = yield* rpc
      .call(Encoded.id, "guarded", undefined, {
        packageID: "demo",
        digest: "digest-1",
        pluginID: "demo.server",
        activationGeneration: "gen-1",
      })
      .pipe(Effect.flip)
    expect(deactivated.type).toBe("rpc.stale_target")
    expect(calls).toBe(1)
  }),
)

const managementOwner = {
  pluginID: "demo.server",
  activationGeneration: "gen-1",
  managedPackage: { id: "demo", digest: "digest-1", current: () => true },
  active: () => true,
}
const managementGuard = {
  packageID: "demo",
  digest: "digest-1",
  pluginID: "demo.server",
  activationGeneration: "gen-1",
}

it.effect("binds managed registration identity and rejects same-generation re-registration", () =>
  Effect.gen(function* () {
    const rpc = yield* Rpc.Service
    let calls = 0
    const owner = managementOwner
    const guard = managementGuard
    const first = yield* rpc.registerOwned(
      Encoded,
      {
        encodedError: () => Effect.succeed("unused"),
        guarded: () =>
          Effect.sync(() => {
            calls += 1
            return "ok"
          }),
      },
      owner,
    )
    yield* rpc.recordManagedRegistration(Encoded.id, guard)
    const snapshot = yield* rpc.managedRegistration(Encoded.id, guard)
    expect(snapshot).toBeDefined()
    expect(snapshot?.registrationID).toMatch(/^reg_/)
    expect(snapshot?.rpcID).toBe(Encoded.id)
    expect(snapshot?.methods).toEqual(["encodedError", "guarded"])
    expect(snapshot?.registrationID).not.toBe(owner.activationGeneration)

    // Binding the captured registration identity keeps the call valid while that exact entry is current.
    expect(yield* rpc.call(Encoded.id, "guarded", undefined, guard)).toBe("ok")
    expect(calls).toBe(1)

    // Same activationGeneration dispose + re-register yields a new registrationID; old binding fails closed.
    yield* first.dispose
    const second = yield* rpc.registerOwned(
      Encoded,
      {
        encodedError: () => Effect.succeed("unused"),
        guarded: () =>
          Effect.sync(() => {
            calls += 1
            return "second"
          }),
      },
      owner,
    )
    expect(yield* rpc.managedRegistration(Encoded.id, guard)).toBeUndefined()
    const afterReregister = yield* rpc.call(Encoded.id, "guarded", undefined, guard).pipe(Effect.flip)
    expect(afterReregister.type).toBe("rpc.stale_target")
    expect(calls).toBe(1)
    expect(yield* rpc.recordManagedRegistration(Encoded.id, guard)).toBe("changed")
    expect((yield* rpc.call(Encoded.id, "guarded", undefined, guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
    expect(calls).toBe(1)
    yield* second.dispose
    expect(yield* rpc.managedRegistration(Encoded.id, guard)).toBeUndefined()
    expect(yield* rpc.hasManagedRegistration(Encoded.id, guard)).toBe(false)
  }),
)

for (const change of ["transient registration", "method set"] as const) {
  it.effect("keeps a changed management binding stale until a new generation: " + change, () =>
    Effect.gen(function* () {
      const rpc = yield* Rpc.Service
      const methods = { read: { input: Schema.Undefined, output: Schema.String } }
      const mutableMethods: Record<string, typeof methods.read> = methods
      const definition = Rpc.define({ id: "managed", methods, events: {} })
      const calls: string[] = []
      const handlers = {
        read: () =>
          Effect.sync(() => {
            calls.push("read")
            return "ok"
          }),
      }
      yield* rpc.registerOwned(definition, handlers, managementOwner)
      yield* rpc.recordManagedRegistration(definition.id, managementGuard)
      if (change === "transient registration") {
        const shadow = yield* rpc.registerOwned(definition, handlers, managementOwner)
        yield* shadow.dispose
      } else {
        mutableMethods.extra = methods.read
      }
      const rejected = yield* rpc.call(definition.id, "read", undefined, managementGuard).pipe(Effect.flip)
      expect(rejected.type).toBe("rpc.stale_target")
      delete mutableMethods.extra
      expect((yield* rpc.call(definition.id, "read", undefined, managementGuard).pipe(Effect.flip)).type).toBe(
        "rpc.stale_target",
      )
      expect(calls).toEqual([])
      const next = { ...managementGuard, activationGeneration: "gen-2" }
      yield* rpc.registerOwned(definition, handlers, {
        ...managementOwner,
        activationGeneration: next.activationGeneration,
      })
      yield* rpc.recordManagedRegistration(definition.id, next)
      expect(yield* rpc.call(definition.id, "read", undefined, next)).toBe("ok")
      expect(calls).toEqual(["read"])
    }),
  )
}

it.effect("rejects undeclared management DTO fields instead of silently dropping them", () =>
  Effect.gen(function* () {
    const rpc = yield* Rpc.Service
    const definition = Rpc.define({
      id: "managed.dto",
      methods: { read: { input: Schema.Undefined, output: Schema.Struct({ count: Schema.Int }) } },
      events: {},
    })
    yield* rpc.registerOwned(
      definition,
      { read: () => Effect.succeed({ count: 1, internal: "private" }) },
      managementOwner,
    )
    yield* rpc.recordManagedRegistration(definition.id, managementGuard)
    expect((yield* rpc.call(definition.id, "read", undefined, managementGuard).pipe(Effect.flip)).type).toBe(
      "rpc.invalid_output",
    )
  }),
)
