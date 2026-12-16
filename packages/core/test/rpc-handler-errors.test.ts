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
      const result = yield* rpc
        .client(Broken)
        [method]()
        .pipe(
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
