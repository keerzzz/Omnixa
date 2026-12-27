import { expect, test } from "bun:test"
import { PassThrough } from "node:stream"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Bus } from "@omnixa/core/bus"
import { Location } from "@omnixa/core/location"
import { Rpc } from "@omnixa/core/rpc"
import { AbsolutePath } from "@omnixa/core/schema"
import type { RpcHandlers } from "@omnixa/plugin/effect/rpc"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Exit, Fiber, Layer, Schema, type Scope, Stream } from "effect"
import { IsolatedRpc } from "../../src/plugin/isolated-rpc"
import { IsolatedSession } from "../../src/plugin/isolated-session"
import { location } from "../fixture/location"
import { testEffect } from "../lib/effect"

const directory = AbsolutePath.make("/isolated-rpc-project")
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Rpc.node, Bus.node]), [
    Location.node.replace(Layer.succeed(Location.Service, location({ directory }))),
  ]),
)
const count = {
  type: "object",
  properties: { count: { type: "integer", minimum: 0 } },
  required: ["count"],
  additionalProperties: false,
}
const guard = {
  packageID: "test.pkg",
  digest: "a".repeat(64),
  pluginID: "test.server",
  activationGeneration: "activation-1",
}
const definition = (): PluginHostProtocol.Registration => ({
  contributionID: "rpc-1",
  kind: "rpc",
  callbackIDs: ["read", "declared"],
  definition: {
    id: "test.server.rpc",
    methods: {
      read: { input: count, output: count },
      declared: { input: { type: "null" }, output: count, errors: { rejected: count } },
    },
    callbacks: { read: "read", declared: "declared" },
    events: { changed: { schema: count } },
  },
})
type PeerMessage<F = PluginHostProtocol.Frame> = F extends PluginHostProtocol.Frame
  ? Omit<F, "v" | "id" | "instance">
  : never
type Callback = Extract<PluginHostProtocol.Frame, { type: "callback.request" }>
type Reply =
  | { type: "callback.result"; payload: PluginHostProtocol.Json }
  | { type: "callback.error"; payload: PluginHostProtocol.Failure }
type Response = Extract<PluginHostProtocol.Frame, { type: "result" | "callback.result" | "error" | "callback.error" }>
type RpcProxy = Effect.Success<ReturnType<typeof IsolatedRpc.registerRpc>>

/** Real framed Session + Core registry; only the remote peer is scripted by this keeper. */
const peer = Effect.fn(function* (registration = definition()) {
  const rpc = yield* Rpc.Service
  const run = Effect.runPromiseWith(yield* Effect.context<Scope.Scope>())
  const output = new PassThrough()
  const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>()
  const registered = Promise.withResolvers<Response>()
  const invoked = Promise.withResolvers<Callback>()
  const pending = new Map<string, (frame: Response) => void>()
  const decoder = new PluginHostProtocol.FrameDecoder()
  const state = {
    sequence: 0,
    active: true,
    current: true,
    registrationID: "",
    duringSetup: false,
    invocations: [] as Callback[],
    registrationController: new AbortController(),
    proxy: undefined as RpcProxy | undefined,
    reply: (frame: Callback): Reply | undefined => ({ type: "callback.result", payload: frame.payload.input }),
  }
  const owner: Rpc.Owner = {
    pluginID: guard.pluginID,
    activationGeneration: guard.activationGeneration,
    active: () => state.active,
    managedPackage: {
      id: guard.packageID,
      digest: guard.digest,
      managementRpc: "outside.management",
      current: () => state.current,
    },
  }
  const finish = () => {
    output.end()
    exited.resolve({ code: 0, signal: null })
  }
  const send = (message: PeerMessage) => {
    const id = "c-" + ++state.sequence
    output.write(PluginHostProtocol.encodeFrame({ ...message, v: 1, instance: "rpc-instance", id }))
    return id
  }
  const request = (input: PluginHostProtocol.Json) => {
    const response = Promise.withResolvers<Response>()
    pending.set("c-" + (state.sequence + 1), response.resolve)
    send({ type: "host.request", payload: { service: "rpc", method: "event.emit", input } })
    return response.promise
  }
  const session = IsolatedSession.create({
    instance: "rpc-instance",
    hello: {
      protocol: PluginHostProtocol.protocol,
      packageID: guard.packageID,
      serverID: guard.pluginID,
      digest: guard.digest,
      activationGeneration: guard.activationGeneration,
      location: { directory: "/isolated-rpc-project" },
      capabilities: ["server.rpc"],
      limits: {
        frameBytes: PluginHostProtocol.limits.frameBytes,
        inflight: 8,
        requestsPerSecond: 30,
        heartbeatIntervalMs: 5000,
      },
      paths: { proxySocket: null, temporaryDirectory: "/tmp", dataDirectory: null },
    },
    transport: {
      stdout: output,
      exited: exited.promise,
      async terminate() {
        finish()
      },
      stdin: {
        async write(bytes) {
          decoder.accept(bytes, (frame) => {
            if (frame.type === "hello") {
              send({ type: "hello.ack", payload: frame.payload, replyTo: frame.id })
              state.registrationID = send({ type: "contribution.register", payload: registration })
              return
            }
            if (frame.type === "result" || frame.type === "error") {
              if (frame.replyTo === state.registrationID) {
                registered.resolve(frame)
                send({ type: "ready", payload: {} })
                return
              }
              const resolve = pending.get(frame.replyTo!)
              pending.delete(frame.replyTo!)
              resolve?.(frame)
              return
            }
            if (frame.type === "callback.request") {
              state.invocations.push(frame)
              invoked.resolve(frame)
              const reply = state.reply(frame)
              if (reply) send({ ...reply, replyTo: frame.id, inflight: frame.inflight })
            }
            if (frame.type === "dispose") finish()
          })
        },
      },
    },
    host: {
      allow: (request) => request.service === "rpc" && request.method === "event.emit",
      async handle(request) {
        if (!state.proxy || request.input === null || typeof request.input !== "object" || Array.isArray(request.input))
          throw new Error("event_unavailable")
        await run(state.proxy.emit(request.input))
        return null
      },
    },
    async register(registration, context) {
      state.duringSetup = !session.active() && session.phase() === "active"
      const proxy = await run(
        IsolatedRpc.registerRpc({
          registration,
          session,
          owner,
          signal: AbortSignal.any([context.signal, state.registrationController.signal]),
          context: {
            rpc: Object.assign(<D extends Rpc.Definition>(definition: D) => rpc.client(definition), {
              register: <const D extends Rpc.Definition>(definition: D, handlers: RpcHandlers<NoInfer<D>>) =>
                rpc.registerOwned(definition, handlers, owner),
            }),
          },
        }),
      )
      state.proxy = proxy
      return { dispose: () => run(proxy.dispose) }
    },
    onFence() {
      state.active = false
    },
  })
  void session.closed.then(({ reason }) => registered.reject(new Error("session_closed:" + reason)))
  yield* Effect.addFinalizer(() => Effect.promise(() => session.teardown()).pipe(Effect.asVoid))
  const response = yield* Effect.promise(async () => {
    const response = await registered.promise
    await session.ready
    return response
  })
  return { rpc, session, state, response, owner, request, invoked: invoked.promise }
})

test("isolated schemas preserve finite JSON while enforcing nested records, unions and Unicode lengths", () => {
  const schema = IsolatedRpc.compileJsonSchema({
    type: "object",
    properties: {
      events: {
        type: "array",
        items: { anyOf: [{ type: "null" }, { type: "string", minLength: 1, maxLength: 1 }] },
        minItems: 1,
        maxItems: 2,
      },
      values: { type: "object", additionalProperties: { type: "number", exclusiveMinimum: 0, maximum: 2 } },
      choice: { enum: ["a", "b"] },
    },
    required: ["events", "values", "choice"],
    additionalProperties: false,
  })
  const value = { events: ["😀", null], values: { first: 1.5 }, choice: "b" }
  expect(Schema.decodeUnknownSync(schema)(value)).toEqual(value)
  for (const invalid of [
    { ...value, events: ["two"] },
    { ...value, values: { first: 0 } },
    { ...value, values: { first: 3 } },
    { ...value, choice: "c" },
    { ...value, unexpected: true },
    { ...value, events: [] },
  ])
    expect(Exit.isFailure(Schema.decodeUnknownExit(schema)(invalid))).toBe(true)
  const unrestricted = IsolatedRpc.compileJsonSchema({})
  for (const invalid of [undefined, NaN, Infinity, new Date(), () => 1, [undefined], Array(1), { missing: undefined }])
    expect(Exit.isFailure(Schema.decodeUnknownExit(unrestricted)(invalid))).toBe(true)
  expect(
    Schema.decodeUnknownSync(IsolatedRpc.compileJsonSchema({ type: "object", additionalProperties: true }))({
      extra: 1,
    }),
  ).toEqual({ extra: 1 })
})

test("isolated schemas reject unsupported constraints before registration and detach from caller mutation", () => {
  const unsupported: PluginHostProtocol.Json[] = [
    true,
    [],
    { $ref: "#/elsewhere" },
    { type: ["string"] },
    { type: "string", pattern: ".*" },
    { type: "string", format: "email" },
    { oneOf: [{ type: "string" }] },
    { type: "array", items: false },
    { type: "string", minLength: -1 },
    { type: "number", maxLength: 1 },
    { anyOf: [{ type: "string" }], type: "string" },
    { type: "object", required: ["missing"] },
    { enum: [{}] },
    { $schema: "http://json-schema.org/draft-07/schema#" },
    { type: "object", properties: { count: { type: "number" } }, additionalProperties: { type: "string" } },
  ]
  unsupported.forEach((schema) => expect(() => IsolatedRpc.compileJsonSchema(schema)).toThrow())
  const source = { type: "string" }
  const schema = IsolatedRpc.compileJsonSchema(source)
  source.type = "number"
  expect(Schema.decodeUnknownSync(schema)("fixed")).toBe("fixed")
  expect(Exit.isFailure(Schema.decodeUnknownExit(schema)(1))).toBe(true)
})

it.live("registers during setup and uses real Core schemas for inputs, outputs and declared errors", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    expect(host.response.type).toBe("result")
    expect(host.state.duringSetup).toBe(true)
    expect(yield* host.rpc.call("test.server.rpc", "read", { count: 1 })).toEqual({ count: 1 })
    expect(host.state.invocations).toHaveLength(1)
    expect((yield* host.rpc.call("test.server.rpc", "read", { count: 1.5 }).pipe(Effect.flip)).type).toBe(
      "rpc.invalid_input",
    )
    expect((yield* host.rpc.call("test.server.rpc", "read", { count: 1, private: true }).pipe(Effect.flip)).type).toBe(
      "rpc.invalid_input",
    )
    expect(host.state.invocations).toHaveLength(1)
    host.state.reply = () => ({ type: "callback.result", payload: { count: "wrong" } })
    expect((yield* host.rpc.call("test.server.rpc", "read", { count: 1 }).pipe(Effect.flip)).type).toBe(
      "rpc.invalid_output",
    )
    host.state.reply = () => ({
      type: "callback.error",
      payload: { type: "rejected", message: "private remote path", data: { count: 2 } },
    })
    expect(yield* host.rpc.call("test.server.rpc", "declared", null).pipe(Effect.flip)).toEqual({
      type: "rejected",
      message: "Isolated operation failed",
      data: { count: 2 },
    })
    for (const failure of [
      { type: "rejected", message: "private", data: { count: "wrong" } },
      { type: "unknown", message: "private", data: null },
      { type: "rpc.unavailable", message: "private", data: null },
    ]) {
      host.state.reply = () => ({ type: "callback.error", payload: failure })
      expect(yield* host.rpc.call("test.server.rpc", "declared", null).pipe(Effect.flip)).toEqual({
        type: "rpc.internal",
        message: "RPC call failed",
      })
    }
  }),
)

it.live("binds server-only management RPC to the existing host registration and guard", () =>
  Effect.gen(function* () {
    const registration = definition()
    registration.definition.id = "outside.management"
    const host = yield* peer(registration)
    expect(host.response.type).toBe("result")
    yield* host.rpc.recordManagedRegistration("outside.management", guard)
    const snapshot = yield* host.rpc.managedRegistration("outside.management", guard)
    expect(snapshot?.registrationID).toMatch(/^reg_/)
    expect(snapshot?.methods).toEqual(["declared", "read"])
    expect((yield* host.rpc.call("outside.management", "read", { count: 1 }).pipe(Effect.flip)).type).toBe(
      "rpc.management_authorization_required",
    )
    expect(
      (yield* host.rpc
        .call("outside.management", "read", { count: 1 }, { ...guard, digest: "b".repeat(64) })
        .pipe(Effect.flip)).type,
    ).toBe("rpc.stale_target")
    expect(host.state.invocations).toHaveLength(0)
    expect(yield* host.rpc.call("outside.management", "read", { count: 2 }, guard)).toEqual({ count: 2 })
    expect(host.state.invocations).toHaveLength(1)
    yield* Effect.promise(() => host.session.teardown())
  }),
)

it.live("rejects an entire malformed or foreign RPC contribution with zero partial registration", () =>
  Effect.gen(function* () {
    const candidates: ((input: PluginHostProtocol.Registration) => void)[] = [
      (input) => {
        input.definition.id = "foreign.rpc"
      },
      (input) => {
        input.callbackIDs.push("extra")
      },
      (input) => {
        input.definition.callbacks = { read: "read", declared: "not-listed" }
      },
      (input) => {
        input.definition.methods = {
          read: { input: {}, output: {} },
          declared: { input: { type: "string", pattern: ".*" }, output: {} },
        }
      },
      (input) => {
        input.definition.methods = {
          read: { input: {}, output: {} },
          declared: { input: {}, output: {}, errors: { "rpc.internal": {} } },
        }
      },
      (input) => {
        input.definition.events = { bad: { schema: { type: "array" } } }
      },
      (input) => {
        input.definition.unrecognized = true
      },
      (input) => {
        input.definition.methods = { events: { input: {}, output: {} } }
        input.definition.callbacks = { events: "read" }
        input.callbackIDs = ["read"]
      },
    ]
    for (const alter of candidates) {
      const registration = structuredClone(definition())
      alter(registration)
      const host = yield* peer(registration)
      expect(host.response.type).toBe("error")
      expect((yield* host.rpc.call("test.server.rpc", "read", { count: 1 }).pipe(Effect.flip)).type).toBe(
        "rpc.unavailable",
      )
      expect(host.state.invocations).toHaveLength(0)
      yield* Effect.promise(() => host.session.teardown())
    }
  }),
)

it.live("publishes declared events through Core Bus and rejects malformed event data", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    const bus = yield* Bus.Service
    const events = yield* bus.subscribe().pipe(
      Stream.filter((event) => event.type === "rpc.test.server.rpc.changed"),
      Stream.take(2),
      Stream.runCollect,
      Effect.timeout("2 seconds"),
      Effect.forkScoped({ startImmediately: true }),
    )
    expect((yield* Effect.promise(() => host.request({ name: "changed", data: { count: 1 } }))).type).toBe("result")
    const invalid: PluginHostProtocol.Json[] = [
      { name: "changed", data: { count: "wrong" } },
      { name: "other", data: { count: 9 } },
      { name: "changed", data: { count: 9, credential: "private" } },
      { name: "changed", data: { count: 9 }, other: true },
    ]
    for (const request of invalid) expect((yield* Effect.promise(() => host.request(request))).type).toBe("error")
    expect((yield* Effect.promise(() => host.request({ name: "changed", data: { count: 2 } }))).type).toBe("result")
    const published = yield* Fiber.join(events)
    expect(published.map((event) => event.data)).toEqual([{ count: 1 }, { count: 2 }])
    expect(published.map((event) => event.location?.directory)).toEqual([directory, directory])
  }),
)

it.live("checks registration cancellation next to the framed send and returns a guarded stale target", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    const failure = yield* host.rpc
      .call(
        "test.server.rpc",
        "read",
        { count: 1 },
        guard,
        Effect.sync(() => host.state.registrationController.abort()),
      )
      .pipe(Effect.flip)
    expect(failure).toEqual({ type: "rpc.stale_target", message: "RPC is unavailable" })
    expect(host.state.invocations).toHaveLength(0)
  }),
)

it.live("maps a real Session transport loss during a call to the host unavailable failure", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    host.state.reply = () => undefined
    const call = yield* host.rpc.call("test.server.rpc", "read", { count: 1 }).pipe(Effect.flip, Effect.forkChild)
    yield* Effect.promise(() => host.invoked)
    yield* Effect.promise(() => host.session.teardown())
    expect(yield* Fiber.join(call)).toEqual({ type: "rpc.unavailable", message: "RPC is unavailable" })
    expect(host.state.invocations).toHaveLength(1)
  }),
)

it.live("reserves unavailable adaptation for host private identities rather than names or remote data", () =>
  Effect.gen(function* () {
    const rpc = yield* Rpc.Service
    const definition = Rpc.define({
      id: "trusted.proxy",
      methods: {
        unavailable: { input: Schema.Null, output: Schema.String },
        stale: { input: Schema.Null, output: Schema.String },
        named: { input: Schema.Null, output: Schema.String },
        object: { input: Schema.Null, output: Schema.String },
      },
      events: {},
    })
    yield* rpc.registerOwned(
      definition,
      {
        unavailable: () => Effect.die(Rpc.isolatedUnavailable()),
        stale: () => Effect.die(Rpc.isolatedUnavailable(true)),
        named: () => Effect.die(Object.assign(new Error("private"), { name: "IsolatedUnavailable", stale: true })),
        object: () => Effect.die({ type: "rpc.unavailable", stale: true }),
      },
      {
        pluginID: guard.pluginID,
        activationGeneration: guard.activationGeneration,
        active: () => true,
        managedPackage: { id: guard.packageID, digest: guard.digest, current: () => true },
      },
    )
    expect((yield* rpc.call(definition.id, "unavailable", null).pipe(Effect.flip)).type).toBe("rpc.unavailable")
    expect((yield* rpc.call(definition.id, "stale", null).pipe(Effect.flip)).type).toBe("rpc.unavailable")
    expect((yield* rpc.call(definition.id, "stale", null, guard).pipe(Effect.flip)).type).toBe("rpc.stale_target")
    for (const name of ["named", "object"])
      expect(yield* rpc.call(definition.id, name, null).pipe(Effect.flip)).toEqual({
        type: "rpc.internal",
        message: "RPC call failed",
      })
  }),
)
