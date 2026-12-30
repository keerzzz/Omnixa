import { expect } from "bun:test"
import { PassThrough } from "node:stream"
import { LLMClient } from "@omnixa/ai"
import { RequestExecutor } from "@omnixa/ai/route"
import { FetchHttpClient } from "effect/http"
import { SessionModelRequest } from "@omnixa/core/session/model-request"
import { SessionModelSelection } from "@omnixa/core/session/model-selection"
import { IsolatedRoute } from "../../src/plugin/isolated-route"
import { Credential } from "@omnixa/core/credential"
import { Integration } from "@omnixa/core/integration"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHost } from "@omnixa/core/plugin/host"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Provider } from "@omnixa/core/provider"
import { Tool } from "@omnixa/core/tool"
import { Agent } from "@omnixa/schema/agent"
import { Session } from "@omnixa/schema/session"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Connection } from "@omnixa/schema/connection"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Cause, Effect, Exit, Fiber, Schema, type Scope, Stream } from "effect"
import { IsolatedContributions } from "../../src/plugin/isolated-contributions"
import { IsolatedSession } from "../../src/plugin/isolated-session"
import { testEffect } from "../lib/effect"
import { makePluginTestLayerWith } from "./fixture"

const it = testEffect(makePluginTestLayerWith(LayerNode.group([ModelResolver.node, SessionModelRequest.node])))
const providerID = Provider.ID.make("test.pool")
const integrationID = Integration.ID.make(providerID)
const modelID = Model.ID.make("local-model")
const serverID = "test.server"
const specifier = "@omnixa/ai/providers/openai-compatible"
const management = {
  rpcID: "test.management",
  operations: [
    { method: "browse", allow: ["connection.models"] },
    { method: "channel", allow: ["connection.models"] },
    { method: "balance", allow: ["connection.balance"] },
    { method: "renew", allow: ["connection.renew"] },
    { method: "check", allow: ["connection.test"] },
  ],
} as const
const sessionID = Session.ID.make("ses_isolated")
const agent = Agent.ID.make("test")
const messageID = SessionMessage.ID.make("msg_isolated")
const location = { sessionID, agent, messageID }
const capabilities = ["server.provider", "server.integration", "server.network.loopback", "server.hook", "server.tool"]
const json = Schema.decodeUnknownSync(Schema.MutableJson)
const model = { ...Model.Info.default(providerID, modelID), package: specifier }
const info = { id: providerID, integrationID, name: "Pool", activation: "enabled", package: specifier }
const upsert = { op: "integration.upsert", id: integrationID, name: "Pool" }
const method = {
  op: "integration.method.set",
  integrationID,
  method: { type: "external", id: "pool", label: "Account" },
}
const account = (id: number) => ({ integrationID, accountID: "account-" + id, label: "Shared", createdAt: id })
const provider = (connection: Connection.CredentialInfo) => ({
  op: "provider.upsert",
  info,
  models: [model],
  sourceConnection: connection,
})
type Frame = PluginHostProtocol.Frame
type Request = Extract<Frame, { type: "callback.request" | "contribution.invoke" }>
type Message<F = Frame> = F extends Frame ? Omit<F, "v" | "instance" | "id"> : never

/** The only remote peer is an in-memory wire endpoint. All registrations, callbacks and lifecycle use Core owners. */
const peer = Effect.fn(function* (grants = capabilities, origin?: string) {
  const plugins = yield* Plugin.Service
  const host = yield* PluginHost.make(plugins)
  const owner = {
    pluginID: serverID,
    activationGeneration: crypto.randomUUID(),
    active: () => true,
    managedPackage: { id: "test.pkg", digest: "a".repeat(64), managementRpc: management.rpcID, current: () => true },
  }
  const plugin = host.forPlugin(serverID, new Plugin.Producer({ id: serverID, revision: "1" }), owner)
  const run = Effect.runPromiseWith(yield* Effect.context<Scope.Scope>())
  const output = new PassThrough()
  const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>()
  const decoder = new PluginHostProtocol.FrameDecoder()
  const pending = new Map<string, (frame: Frame) => void>()
  const state = {
    sequence: 0,
    chat: 0,
    operations: [] as string[],
    callbackFrames: [] as Request[],
    reply: (frame: Request): PluginHostProtocol.Json => frame.payload.input,
  }
  const send = (message: Message) => {
    const id = "c-" + ++state.sequence
    output.write(PluginHostProtocol.encodeFrame({ v: 1, instance: owner.activationGeneration, id, ...message }))
  }
  const finish = () => {
    output.end()
    exited.resolve({ code: 0, signal: null })
  }
  let api: Effect.Success<ReturnType<typeof IsolatedContributions.create>>
  const session = IsolatedSession.create({
    instance: owner.activationGeneration,
    hello: {
      protocol: PluginHostProtocol.protocol,
      packageID: "test.pkg",
      serverID,
      digest: "a".repeat(64),
      activationGeneration: owner.activationGeneration,
      location: { directory: plugin.location.directory },
      capabilities: grants,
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
              send({ type: "ready", payload: {} })
            }
            if (frame.type === "result" || frame.type === "error") {
              pending.get(frame.replyTo!)?.(frame)
              pending.delete(frame.replyTo!)
            }
            if (frame.type === "callback.request" || frame.type === "contribution.invoke") {
              state.callbackFrames.push(frame)
              send({
                type: frame.type === "callback.request" ? "callback.result" : "result",
                payload: state.reply(frame),
                replyTo: frame.id,
                inflight: frame.inflight,
              })
            }
            if (frame.type === "dispose") finish()
          })
        },
      },
    },
    async register(registration, options) {
      const dispose = await run(api.register(registration, options))
      return { dispose: () => run(dispose) }
    },
    host: {
      allow: (request, context) => api.allow(request, context),
      handle: (request, context) => run(api.handle(request, context)),
    },
    onFence: () => api.fence(),
  })
  api = yield* IsolatedContributions.create({
    owner,
    context: plugin,
    capabilities: grants,
    session: () => session,
    host: [],
    routes: [
      origin
        ? IsolatedRoute.create({
            origin,
            identity: {
              packageID: "test.pkg",
              serverID,
              digest: owner.managedPackage.digest,
              directory: plugin.location.directory,
            },
            providerID,
            integrationID,
            management,
          })
        : {
            providerID,
            integrationID,
            management,
            package: specifier,
            allowedHosts: ["127.0.0.1:35123"],
            accounts: {
              async ensure(account) {
                return {
                  type: "credential",
                  method: "external",
                  id: Credential.ID.make("isolated_" + account.accountID),
                  label: account.label,
                }
              },
              async remove() {},
              baseURL(connection) {
                return "http://127.0.0.1:35123/accounts/" + connection.id.slice("isolated_".length) + "/v1"
              },
              async operation(method) {
                state.operations.push(method)
                return { count: 1 }
              },
              async chat() {
                state.chat++
                return new Response()
              },
            },
          },
    ],
  })
  yield* Effect.addFinalizer(() => Effect.promise(() => session.teardown()).pipe(Effect.asVoid))
  yield* Effect.promise(() => session.ready)
  const roundTrip = (message: Message) =>
    Effect.promise(() => {
      const result = Promise.withResolvers<Frame>()
      pending.set("c-" + (state.sequence + 1), result.resolve)
      send(message)
      return result.promise
    })
  const register = (
    kind: string,
    contributionID: string,
    definition: PluginHostProtocol.JsonObject,
    callbacks: Record<string, string> = {},
  ) =>
    roundTrip({
      type: "contribution.register",
      payload: {
        contributionID,
        kind,
        definition: { ...definition, callbacks },
        callbackIDs: Object.values(callbacks),
      },
    })
  const declare = (kind: string, operations: unknown[], id = kind) =>
    register(kind, id, { operations: json(operations) })
  const withdraw = (contributionID: string) => roundTrip({ type: "contribution.withdraw", payload: { contributionID } })
  const hook = (domain: string, name: string, scope?: string) =>
    register("hook", name, { domain, name, ...(scope ? { providerID: scope } : {}) }, { handle: name })
  const request = (method: string, data: unknown, service = "integration", inflight?: string) =>
    roundTrip({
      type: "host.request",
      payload: { service, method, input: json(data) },
      ...(inflight ? { inflight } : {}),
    })
  const enroll = Effect.fn(function* (id: number) {
    const response = yield* request("connection.ensure", account(id))
    expect(response.type).toBe("result")
    return Schema.decodeUnknownSync(Connection.CredentialInfo)(response.payload)
  })
  return { api, owner, plugin, session, state, register, declare, withdraw, hook, request, enroll }
})

it.live(
  "isolated declarations reject unsupported domains, implicit network and foreign edits without partial publication",
  () =>
    Effect.gen(function* () {
      const host = yield* peer()
      const integration = yield* Integration.Service
      const providers = yield* Provider.Service
      const hooks = yield* PluginHooks.Service
      const foreign = Integration.ID.make("test.server.foreign")
      yield* integration.transform((editor) =>
        editor.update(foreign, (ref) => {
          ref.name = "Existing"
        }),
      )
      expect((yield* host.declare("integration", [upsert, { ...upsert, id: foreign }])).type).toBe("error")
      expect(yield* integration.get(integrationID)).toBeUndefined()
      expect((yield* integration.get(foreign))?.name).toBe("Existing")
      for (const rejected of [
        { type: "command", command: ["unused"] },
        { type: "oauth" },
        { type: "env", names: ["UNUSED"] },
        { ...method.method, endpoint: "http://example.invalid/" },
        { ...method.method, form: [{ type: "external", key: "key", url: "http://example.invalid/" }] },
      ]) {
        expect((yield* host.declare("integration", [upsert, { ...method, method: rejected }])).type).toBe("error")
        expect(yield* integration.get(integrationID)).toBeUndefined()
      }
      expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
      const connection = yield* host.enroll(1)
      const route = provider(connection)
      for (const invalid of [
        { ...route, info: { ...info, settings: { baseURL: "http://example.invalid" } } },
        { ...route, info: { ...info, package: "file:///unused.ts" } },
        { ...route, info: { ...info, package: "aisdk:unapproved" } },
        { ...route, info: { ...info, headers: { Authorization: "forbidden" } } },
        { ...route, models: [{ ...model, variants: [{ id: "extra", body: {} }] }] },
        { ...route, models: [{ ...model, package: "unapproved" }] },
        { ...route, models: [{ ...model, settings: { endpoint: "forbidden" } }] },
        { ...route, sourceConnection: { ...connection, id: "foreign" } },
        { ...route, sourceConnection: { ...connection, label: "Other" } },
      ]) {
        expect((yield* host.declare("provider", [route, invalid])).type).toBe("error")
        expect(yield* providers.get(providerID)).toBeUndefined()
      }
      for (const name of ["http.request", "http.response", "model.request", "context", "generate"]) {
        expect((yield* host.hook("session", name)).type).toBe("error")
      }
      expect((yield* host.declare("worktree", [])).type).toBe("error")
      expect(yield* hooks.has("session", "http.request")).toBe(false)
      expect(host.state.callbackFrames).toHaveLength(0)
      expect(host.state.chat).toBe(0)
      expect(host.state.operations).toHaveLength(0)
    }),
)

it.live("prompt admission commits a live managed connection and rejects it after withdrawal", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
    const account = yield* host.enroll(1)
    expect((yield* host.declare("provider", [provider(account)])).type).toBe("result")
    const session = yield* host.plugin.session.create({ agent })
    const selection = yield* SessionModelSelection.capture(session, { model: { providerID, id: modelID } }, messageID)
    expect(selection?.model).toMatchObject({ connection: { type: "credential", id: account.id } })
    const commit = yield* SessionModelSelection.prepareCommit(session, selection, messageID)
    yield* commit
    const binding = yield* SessionModelSelection.prepareCommit(session, undefined, messageID, {
      providerID,
      connection: { type: "credential", id: account.id },
    })
    yield* binding
    host.session.fence("disable")
    for (const pending of [commit, binding]) {
      const exit = yield* Effect.exit(pending)
      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toMatchObject({
        _tag: "SessionInbox.LifecycleConflict",
        id: messageID,
        reason: "source_changed",
      })
    }
  }),
)

it.live("same-label accounts select exact native routes, expose no secrets and disappear together at fence", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    const integrations = yield* Integration.Service
    const providers = yield* Provider.Service
    const models = yield* Model.Service
    const resolver = yield* ModelResolver.Service
    const credentials = yield* Credential.Service
    const hooks = yield* PluginHooks.Service
    expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
    const a = yield* host.enroll(1)
    const b = yield* host.enroll(2)
    expect(a.id).not.toBe(b.id)
    expect(a.label).toBe(b.label)
    expect((yield* host.declare("provider", [provider(a), provider(b)])).type).toBe("result")
    expect((yield* integrations.get(integrationID))?.connections).toEqual([a, b])
    expect(yield* credentials.list(integrationID)).toEqual([])
    expect(yield* integrations.connection.resolve(a)).toEqual({
      type: "external",
      methodID: Integration.MethodID.make("pool"),
    })
    for (const item of [a, b]) {
      const resolved = yield* resolver.resolve({ providerID, id: modelID }, item)
      expect(resolved?.connection).toEqual({ type: "credential", id: item.id })
      expect(resolved?.activationGeneration).toBe(host.owner.activationGeneration)
      expect(resolved?.model.route.endpoint.baseURL).toBe(
        "http://127.0.0.1:35123/accounts/" + item.id.slice("isolated_".length) + "/v1",
      )
    }
    expect((yield* host.request("connection.active", { integrationID })).payload).toEqual(a)
    expect(
      (yield* host.request("connection.status", {
        integrationID,
        connection: a,
        status: { status: "needs_auth", message: "Reconnect", url: "https://example.invalid" },
      })).type,
    ).toBe("error")
    const result = yield* host.request("connection.resolve", { integrationID, connection: b })
    expect(result.type).toBe("result")
    const handle = Schema.decodeUnknownSync(
      Schema.Struct({ credentialHandle: Schema.String, expiresAt: Schema.Number }),
    )(result.payload)
    expect(Object.keys(result.payload ?? {})).toEqual(["credentialHandle", "expiresAt"])
    expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35123")).toEqual(b)
    expect(host.api.resolveHandle(handle.credentialHandle, "other", "127.0.0.1:35123")).toBeUndefined()
    expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35124")).toBeUndefined()
    expect(
      (yield* host.request("connection.test", {
        integrationID,
        connectionID: b.id,
        model: modelID,
        expectedBilling: { kind: "unknown" },
      })).type,
    ).toBe("error")
    expect(
      (yield* host.request("connection.test", {
        integrationID,
        connectionID: b.id,
        model: modelID,
        expectedBilling: { kind: "free" },
      })).type,
    ).toBe("error")
    for (const action of ["models", "balance", "renew"])
      expect((yield* host.request("connection." + action, { integrationID, connectionID: b.id })).type).toBe("error")
    expect(host.state.operations).toEqual([])
    expect(
      (yield* host.declare("model", [
        { op: "model.update", providerID, modelID, info: { ...model, name: "Updated" } },
        { op: "model.default.set", providerID, modelID },
      ])).type,
    ).toBe("result")
    expect((yield* models.get(providerID, modelID))?.name).toBe("Updated")
    expect((yield* host.withdraw("model")).type).toBe("result")
    expect((yield* models.get(providerID, modelID))?.name).toBe(modelID)
    expect((yield* host.declare("provider", [provider(b)])).type).toBe("result")
    expect((yield* integrations.connection.active(integrationID))?.type).toBe("credential")
    expect(yield* integrations.connection.active(integrationID)).toEqual(b)
    expect(yield* resolver.resolve({ providerID, id: modelID }, a)).toBeUndefined()
    expect((yield* resolver.resolve({ providerID, id: modelID }))?.connection).toEqual({ type: "credential", id: b.id })
    const captured = yield* hooks.snapshot()
    const dispatch = () => PluginHooks.currentRoute(captured, sessionID, providerID, b.id)
    expect(yield* dispatch()).toBeUndefined()
    yield* Effect.gen(function* () {
      const lease = yield* dispatch()
      expect(lease?.accountID).toBe("account-2")
      expect(lease?.context.origin).toEqual({ sessionID, attemptID: "physical-2" })
      expect(yield* PluginHooks.currentRoute(captured, sessionID, providerID, a.id)).toBeUndefined()
      host.session.fence("disable")
      expect((yield* dispatch())?.context.inflight).toBe(lease?.context.inflight)
      expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35123")).toBeUndefined()
    }).pipe(PluginHooks.withAttempt(captured, sessionID, providerID, b, "physical-2"))
    expect(yield* dispatch()).toBeUndefined()
    yield* Effect.promise(() => host.session.closed)
    expect(yield* integrations.get(integrationID)).toBeUndefined()
    expect(yield* providers.get(providerID)).toBeUndefined()
    expect(yield* models.get(providerID, modelID)).toBeUndefined()
    expect(yield* integrations.connection.resolve(b)).toBeUndefined()
    expect(host.state.chat).toBe(0)
  }),
)

it.live("the exact hook snapshot owns a single bounded Attempt across fence and rejects all later triggers", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    const hooks = yield* PluginHooks.Service
    expect((yield* host.hook("session", "retry", providerID)).type).toBe("result")
    expect((yield* host.hook("session", "model.quota", providerID)).type).toBe("result")
    expect((yield* host.hook("permission", "evaluate")).type).toBe("result")
    expect((yield* host.hook("tool", "execute.before")).type).toBe("result")
    const captured = yield* hooks.snapshot()
    expect(captured.complete).toBe(true)
    const retry = () =>
      captured.hooks.trigger("session", "retry", {
        sessionID,
        agent,
        model: { providerID, id: modelID },
        error: { type: "http", message: "sensitive response", status: 503 },
        attempt: 2,
        decision: { retry: false },
      })
    const permission = () =>
      captured.hooks.trigger("permission", "evaluate", {
        sessionID,
        action: "test.server.tool",
        resources: ["item"],
        effect: "allow",
      })
    const before = () =>
      captured.hooks.trigger("tool", "execute.before", {
        ...location,
        tool: "read",
        id: Tool.CallID.make("call"),
        input: { count: 1 },
      })
    host.state.reply = (frame): PluginHostProtocol.Json => {
      if (frame.type !== "callback.request") throw new Error("expected a callback")
      if (frame.payload.callbackID === "retry") return { decision: { retry: true, delay: 50 } }
      if (frame.payload.callbackID === "evaluate") return { effect: "ask" }
      return { input: { count: 2 } }
    }
    yield* Effect.gen(function* () {
      expect((yield* retry()).decision).toEqual({ retry: true, delay: 50 })
      expect(JSON.stringify(host.state.callbackFrames)).not.toContain("sensitive response")
      host.session.fence("disable")
      expect(host.session.phase()).toBe("draining")
      expect((yield* permission()).effect).toBe("ask")
      expect((yield* before()).input).toEqual({ count: 2 })
      const fresh = yield* hooks.snapshot()
      expect(yield* fresh.hooks.has("session", "retry", providerID)).toBe(false)
      expect(yield* fresh.hooks.has("permission", "evaluate")).toBe(false)
      expect(yield* fresh.hooks.has("tool", "execute.before")).toBe(false)
      expect(host.state.callbackFrames).toHaveLength(3)
      expect(new Set(host.state.callbackFrames.map((entry) => entry.inflight)).size).toBe(1)
    }).pipe(PluginHooks.withAttempt(captured, sessionID, providerID, undefined, "physical"))
    yield* Effect.promise(() => host.session.closed)
    expect((yield* retry()).decision).toEqual({ retry: false })
    expect((yield* permission()).effect).toBe("deny")
    expect(yield* before().pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
    expect(host.state.callbackFrames).toHaveLength(3)
  }),
)

it.live(
  "hook result validation blocks unsafe tool input, denies malformed permissions and preserves host retry and quota",
  () =>
    Effect.gen(function* () {
      const host = yield* peer()
      const hooks = yield* PluginHooks.Service
      const connection = { type: "credential" as const, id: Credential.ID.make("isolated_a") }
      for (const name of ["execute.before", "execute.after"])
        expect((yield* host.hook("tool", name)).type).toBe("result")
      expect((yield* host.hook("permission", "evaluate")).type).toBe("result")
      expect((yield* host.hook("session", "retry", providerID)).type).toBe("result")
      expect((yield* host.hook("session", "model.quota", providerID)).type).toBe("result")
      host.state.reply = () => ({ unknown: true })
      const call = { ...location, id: Tool.CallID.make("call"), tool: "test", input: { count: 1 } }
      expect(yield* hooks.trigger("tool", "execute.before", call).pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
      const after = yield* hooks.trigger("tool", "execute.after", {
        ...call,
        status: "completed",
        result: { content: "done" },
      })
      expect(after.status === "completed" && after.result.content).toBe("done")
      expect(
        (yield* hooks.trigger("permission", "evaluate", {
          sessionID,
          action: "test.server.run",
          resources: ["x"],
          effect: "allow",
        })).effect,
      ).toBe("deny")
      const scope = { sessionID, model: { providerID, id: modelID }, connection }
      expect(
        (yield* hooks.trigger("session", "retry", {
          ...scope,
          agent,
          error: { type: "http", status: 403, message: "denied" },
          attempt: 2,
          decision: { retry: false },
        })).decision,
      ).toEqual({ retry: false })
      const quota = { status: "known" as const, source: "test", connection, windows: [] }
      host.state.reply = () => ({ quota: { ...quota, connection: { type: "credential", id: "isolated_b" } } })
      expect((yield* hooks.trigger("session", "model.quota", scope)).quota).toBeUndefined()
      host.state.reply = () => ({ quota })
      expect((yield* hooks.trigger("session", "model.quota", scope)).quota).toEqual(quota)
    }),
)

it.live("Core owns isolated tool validation, execution, replacement, withdrawal and captured stale tools", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    const tools = yield* Tool.Service
    const inputSchema = {
      type: "object",
      properties: { count: { type: "integer" } },
      required: ["count"],
      additionalProperties: false,
    }
    const add = {
      op: "tool.add",
      name: "isolated_count",
      description: "Count",
      inputSchema,
      outputSchema: { type: "integer" },
    }
    const install = (operations: unknown[], callback = "execute") =>
      host.register("tool", "counter", { operations: json(operations) }, { execute: callback })
    expect((yield* install([add, { ...add, name: "execute" }])).type).toBe("error")
    expect((yield* tools.list()).some((tool) => tool.name === add.name)).toBe(false)
    expect(
      (yield* install([add, { ...add, name: "other", inputSchema: { type: "object", pattern: ".*" } }])).type,
    ).toBe("error")
    expect((yield* install([{ ...add, permission: "other.plugin" }])).type).toBe("error")
    expect((yield* install([add])).type).toBe("result")
    const snapshot = yield* tools.snapshot()
    expect(snapshot.definitions.find((item) => item.name === add.name)?.inputSchema).toEqual(inputSchema)
    const run = (input: unknown) =>
      snapshot.execute({ ...location, call: { type: "tool-call", name: add.name, id: "call", input } })
    host.state.reply = () => ({ output: 2 })
    expect(yield* run({ count: "2" }).pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
    expect(yield* run({ count: 2, other: true }).pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
    expect(host.state.callbackFrames).toHaveLength(0)
    expect((yield* run({ count: 2 })).output).toBe(2)
    expect(host.state.callbackFrames[0]).toMatchObject({
      type: "contribution.invoke",
      payload: {
        contributionID: "counter",
        operation: "execute",
        input: { tool: add.name, input: { count: 2 }, context: { ...location, id: "call" } },
      },
    })
    host.state.reply = () => ({ output: "wrong" })
    expect(yield* run({ count: 1 }).pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
    expect((yield* install([{ ...add, description: "New count" }], "updated")).type).toBe("result")
    expect((yield* tools.list()).find((tool) => tool.name === add.name)?.description).toBe("New count")
    expect(yield* run({ count: 1 }).pipe(Effect.flip)).toBeInstanceOf(Tool.Error)
    expect((yield* host.withdraw("counter")).type).toBe("result")
    expect((yield* tools.list()).some((tool) => tool.name === add.name)).toBe(false)
    expect(host.state.callbackFrames).toHaveLength(2)
  }),
)

it.live(
  "permission assertions bind the host session, target and plugin namespace; missing grants deny registration",
  () =>
    Effect.gen(function* () {
      const host = yield* peer([])
      expect((yield* host.declare("integration", [upsert, method])).type).toBe("error")
      expect((yield* host.hook("tool", "execute.before")).type).toBe("error")
      expect((yield* host.request("connection.ensure", account(1))).type).toBe("error")
      const session = yield* host.plugin.session.create({ agent })
      const input = { sessionID: session.id, action: "test.server.request", resources: ["resource"] }
      expect((yield* host.request("assert", input, "permission")).type).toBe("result")
      for (const bad of [
        { ...input, action: "*" },
        { ...input, action: "other.request" },
        { ...input, agent: "another" },
        { ...input, sessionID: "ses_missing" },
        { ...input, resources: [] },
        { ...input, location: "other" },
      ])
        expect((yield* host.request("assert", bad, "permission")).type).toBe("error")
      const aborted = new AbortController()
      aborted.abort()
      const rejected = yield* host.api
        .handle(
          { service: "permission", method: "assert", input },
          {
            inflight: "old",
            origin: {},
            deadline: Date.now() + 1000,
            permissions: [],
            signal: aborted.signal,
          },
        )
        .pipe(Effect.exit)
      expect(Exit.isFailure(rejected)).toBe(true)
    }),
)

it.live(
  "native isolated model attempts require a matching live route, preserve HTTP accounting and drain only the accepted stream",
  () =>
    Effect.gen(function* () {
      const records: Array<{ path: string; method: string; model: string; leaked: boolean }> = []
      const partial = Promise.withResolvers<string>()
      const release = Promise.withResolvers<void>()
      const state: {
        mode: "normal" | "done" | "truncated" | "11128" | "11140" | "403" | "503" | "redirect" | "drain"
      } = { mode: "normal" }
      const upstream = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const path = new URL(request.url).pathname
          const body =
            request.method === "POST"
              ? Schema.decodeUnknownSync(Schema.Struct({ model: Schema.String }))(await request.json())
              : { model: "" }
          records.push({
            path,
            method: request.method,
            model: body.model,
            leaked:
              request.headers.has("x-ambient") ||
              (request.headers.get("authorization") ?? "").includes("not-a-credential") ||
              request.headers.has("cookie"),
          })
          if (state.mode === "redirect") return Response.redirect(new URL("/unexpected", request.url).href, 307)
          if (state.mode === "403" || state.mode === "503")
            return Response.json({ error: { message: "Rejected" } }, { status: Number(state.mode) })
          const chunk = (terminal: boolean) =>
            "data: " +
            JSON.stringify({
              id: "loopback",
              object: "chat.completion.chunk",
              created: 1,
              model: modelID,
              choices: [
                { index: 0, delta: terminal ? {} : { content: "reply" }, finish_reason: terminal ? "stop" : null },
              ],
            }) +
            "\n\n"
          if (state.mode === "drain") {
            const encoder = new TextEncoder()
            return new Response(
              new ReadableStream({
                async start(controller) {
                  controller.enqueue(encoder.encode(chunk(false)))
                  await release.promise
                  controller.enqueue(encoder.encode(chunk(true) + "data: [DONE]\n\n"))
                  controller.close()
                },
              }),
              { headers: { "content-type": "text/event-stream" } },
            )
          }
          const payload =
            state.mode === "11128" || state.mode === "11140"
              ? "data: " +
                JSON.stringify({
                  code: Number(state.mode),
                  error: { code: Number(state.mode), message: "simulation" },
                }) +
                "\n\n"
              : chunk(false) +
                (state.mode === "truncated" ? "" : (state.mode === "done" ? "" : chunk(true)) + "data: [DONE]\n\n")
          return new Response(payload, { headers: { "content-type": "text/event-stream" } })
        },
      })
      yield* Effect.gen(function* () {
        const host = yield* peer(capabilities, "http://127.0.0.1:" + upstream.port)
        const requests = yield* SessionModelRequest.Service
        const resolver = yield* ModelResolver.Service
        const session = yield* host.plugin.session.create({ agent })
        expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
        const a = yield* host.enroll(1)
        const b = yield* host.enroll(2)
        expect((yield* host.declare("provider", [provider(a), provider(b)])).type).toBe("result")
        const prepare = Effect.fn(function* (connection: Connection.CredentialInfo, customHeaders = false) {
          const resolved = yield* resolver.resolve({ providerID, id: modelID }, connection)
          if (!resolved) return yield* Effect.fail(new Error("Missing route"))
          return yield* requests.primary({
            session,
            agent,
            model: resolved,
            request: {
              settings: {},
              body: {},
              headers: customHeaders
                ? {
                    "x-ambient": "must not leave Core",
                    authorization: "Bearer not-a-credential",
                    cookie: "not-a-cookie",
                  }
                : {},
            },
            system: [],
            messages: [{ role: "user", content: [{ type: "text", text: "ping" }] }],
          })
        })
        const one = yield* prepare(a)
        const two = yield* prepare(b)
        const invoke = (prepared: typeof one, connection?: Connection.CredentialInfo) =>
          Effect.gen(function* () {
            const client = yield* LLMClient.Service
            const stream = Effect.suspend(() =>
              client.stream(prepared.request, prepared.options).pipe(
                Stream.tap((item) =>
                  Effect.sync(() => {
                    if (state.mode === "drain" && item.type === "text-delta") partial.resolve(item.text)
                  }),
                ),
                Stream.runCollect,
              ),
            )
            return yield* connection
              ? stream.pipe(PluginHooks.withAttempt(prepared.hooks, session.id, providerID, connection))
              : stream
          }).pipe(
            Effect.provide(LLMClient.layer),
            Effect.provide(RequestExecutor.layer),
            Effect.provide(FetchHttpClient.layer),
          )
        expect(records).toHaveLength(0)
        expect(Exit.isFailure(yield* invoke(one).pipe(Effect.exit))).toBe(true)
        expect(Exit.isFailure(yield* invoke(one, b).pipe(Effect.exit))).toBe(true)
        expect(records).toHaveLength(0)
        const first = yield* invoke(one, a)
        expect(
          first
            .filter((item) => item.type === "text-delta")
            .map((item) => item.text)
            .join(""),
        ).toBe("reply")
        expect(records).toEqual([
          { path: "/accounts/account-1/v1/chat/completions", method: "POST", model: modelID, leaked: false },
        ])
        state.mode = "done"
        const second = yield* invoke(two, b)
        expect(second.some((item) => item.type === "finish")).toBe(true)
        expect(records.at(-1)?.path).toBe("/accounts/account-2/v1/chat/completions")
        expect(records).toHaveLength(2)
        for (const mode of ["11128", "11140", "truncated", "503", "403", "redirect"] as const) {
          state.mode = mode
          const before = records.length
          expect(Exit.isFailure(yield* invoke(one, a).pipe(Effect.exit))).toBe(true)
          expect(records).toHaveLength(before + 1)
          expect(records.at(-1)?.path).toBe("/accounts/account-1/v1/chat/completions")
        }
        state.mode = "normal"
        const custom = yield* prepare(a, true)
        yield* invoke(custom, a).pipe(Effect.exit)
        expect(records.some((record) => record.leaked)).toBe(false)
        state.mode = "drain"
        const before = records.length
        const running = yield* invoke(two, b).pipe(Effect.forkChild)
        expect(yield* Effect.promise(() => partial.promise).pipe(Effect.timeout("3 seconds"))).toBe("reply")
        host.session.fence("disable")
        expect(host.session.phase()).toBe("draining")
        release.resolve()
        expect((yield* Fiber.join(running)).some((item) => item.type === "finish")).toBe(true)
        yield* Effect.promise(() => host.session.closed)
        expect(Exit.isFailure(yield* invoke(two, b).pipe(Effect.exit))).toBe(true)
        expect(records).toHaveLength(before + 1)
      }).pipe(
        Effect.ensuring(
          Effect.promise(() => {
            release.resolve()
            return upstream.stop(true)
          }),
        ),
      )
    }),
)

it.live("a managed account test requires that account's current published model and exact approved input", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
    const first = yield* host.enroll(1)
    const second = yield* host.enroll(2)
    const check = (connectionID: string, id = "account-1", selected = "local-model") => {
      const command = { model: selected, expectedBilling: { kind: "credits", rate: 2, discountedRate: 1 } }
      return host.api.handle(
        {
          service: "integration",
          method: "connection.test",
          input: { integrationID, connectionID, ...command },
        },
        {
          inflight: crypto.randomUUID(),
          signal: new AbortController().signal,
          permissions: capabilities,
          deadline: Date.now() + 10000,
          origin: { rpcID: management.rpcID, method: "check", input: { id, ...command, confirmed: true } },
        },
      )
    }
    expect(Exit.isFailure(yield* check(first.id).pipe(Effect.exit))).toBe(true)
    expect((yield* host.declare("provider", [provider(first), provider(second)])).type).toBe("result")
    expect(Exit.isFailure(yield* check(second.id).pipe(Effect.exit))).toBe(true)
    expect(Exit.isFailure(yield* check(first.id, "account-1", "unpublished").pipe(Effect.exit))).toBe(true)
    expect(yield* check(first.id)).toEqual({ count: 1 })
    expect((yield* host.declare("model", [{ op: "model.remove", providerID, modelID }])).type).toBe("result")
    expect(Exit.isFailure(yield* check(first.id).pipe(Effect.exit))).toBe(true)
    expect((yield* host.withdraw("model")).type).toBe("result")
    expect((yield* host.declare("provider", [provider(second)])).type).toBe("result")
    expect(Exit.isFailure(yield* check(first.id).pipe(Effect.exit))).toBe(true)
    expect(yield* check(second.id, "account-2")).toEqual({ count: 1 })
    expect(host.state.operations).toEqual(["connection.test", "connection.test"])
  }),
)

it.live("a captured attempt can finish reading its own history during drain without admitting new work", () =>
  Effect.gen(function* () {
    const host = yield* peer()
    expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
    const attempt = host.session.beginAttempt({
      sessionID,
      attemptID: "retiring",
      callbackIDs: [],
      deadline: Date.now() + 5000,
      host: ["connection.logs", "connection.ensure"].map((method) => ({ service: "integration", method })),
    })
    host.session.fence("disable")
    expect((yield* host.request("connection.logs", { integrationID })).type).toBe("error")
    expect((yield* host.request("connection.ensure", account(1), "integration", attempt.id)).type).toBe("error")
    expect((yield* host.request("connection.logs", { integrationID }, "integration", attempt.id)).type).toBe("result")
    expect(host.state.operations).toEqual(["connection.logs"])
    attempt.close()
    yield* Effect.promise(() => host.session.closed)
  }),
)

it.live(
  "host-signed account operations stay local until explicit admission and recheck the quoted fee before inference",
  () =>
    Effect.gen(function* () {
      const attempts: string[] = []
      const signed: string[] = []
      const state: { quote: "free" | "unknown" | "credits"; redirect?: boolean } = { quote: "unknown" }
      const upstream = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const path = new URL(request.url).pathname
          attempts.push(request.method + " " + path)
          if (!request.headers.has("authorization")) return new Response(null, { status: 401 })
          if (state.redirect) return Response.redirect(new URL("/forbidden", request.url).href, 307)
          if (path.endsWith("/models"))
            return Response.json({
              models: [
                {
                  id: modelID,
                  context: 32000,
                  output: 4096,
                  billing: state.quote === "credits" ? { kind: "credits", rate: 2 } : { kind: state.quote },
                },
              ],
            })
          if (path.endsWith("/chat/completions")) {
            const body = Schema.decodeUnknownSync(Schema.Struct({ model: Schema.String, stream: Schema.Boolean }))(
              await request.json(),
            )
            if (body.stream || body.model !== modelID) return new Response(null, { status: 400 })
            return Response.json({
              choices: [{ message: { content: "not returned to the plugin" } }],
              usage: { prompt_tokens: 1, completion_tokens: 2 },
            })
          }
          if (path.endsWith("/balance")) return Response.json({ kind: "known", remaining: 42 })
          if (path.endsWith("/renew")) return Response.json({ status: "renewed" })
          return new Response(null, { status: 404 })
        },
      })
      yield* Effect.gen(function* () {
        const origin = "http://127.0.0.1:" + upstream.port
        const identity = { packageID: "test.pkg", serverID, digest: "a".repeat(64), directory: "/location-a" }
        const options = { identity, providerID, integrationID }
        for (const target of [
          origin + "/",
          origin + "/path",
          "http://localhost:1234",
          "https://127.0.0.1:1234",
          "http://127.0.0.1",
        ])
          expect(() => IsolatedRoute.create({ ...options, origin: target })).toThrow()
        const route = IsolatedRoute.create({
          ...options,
          origin,
          management,
          async sign(input) {
            signed.push(input.connectionID)
            return "Bearer synthetic"
          },
        })
        const context: IsolatedSession.Context = {
          inflight: "active",
          signal: new AbortController().signal,
          origin: { callbackID: "approved" },
          permissions: capabilities,
          deadline: Date.now() + 10000,
        }
        const scope = { accountID: "account-1", label: "Same", createdAt: 123 }
        const first = yield* Effect.promise(() => route.accounts.ensure(scope, context))
        expect((yield* Effect.promise(() => route.accounts.ensure({ ...scope, label: "Renamed" }, context))).id).toBe(
          first.id,
        )
        const other = IsolatedRoute.create({ ...options, origin, identity: { ...identity, directory: "/location-b" } })
        expect((yield* Effect.promise(() => other.accounts.ensure(scope, context))).id).not.toBe(first.id)
        expect(attempts).toHaveLength(0)
        const operation = route.accounts.operation
        if (!operation) throw new Error("Missing synthetic account operation")
        const perform = (method: string, extra: PluginHostProtocol.JsonObject = {}, live = context) =>
          Effect.tryPromise({
            try: () => operation("connection." + method, { integrationID, connectionID: first.id, ...extra }, live),
            catch: (error) => error,
          })
        const subject = { id: scope.accountID }
        const quote = { model: modelID, expectedBilling: { kind: "free" } }
        const confirmed = { ...subject, ...quote, confirmed: true }
        const admitted = (
          method: string,
          input: PluginHostProtocol.JsonObject = subject,
          rpcID: string = management.rpcID,
        ) => ({ ...context, origin: { callbackID: "approved", rpcID, method, input } })
        const testAccount = () => perform("test", quote, admitted("check", confirmed))
        const second = yield* Effect.promise(() => route.accounts.ensure({ ...scope, accountID: "account-2" }, context))
        const alternate = yield* Effect.promise(() => other.accounts.ensure(scope, context))
        const absent = other.accounts.operation
        if (!absent) throw new Error("Missing operation adapter")
        yield* Effect.promise(async () => {
          await expect(
            absent("connection.balance", { integrationID, connectionID: alternate.id }, admitted("balance")),
          ).rejects.toThrow()
        })
        for (const denied of [
          perform("balance"),
          perform("renew"),
          perform("models"),
          perform("test", quote),
          perform("balance", {}, { ...admitted("balance"), permissions: [] }),
          perform("models", {}, { ...admitted("browse"), deadline: 0 }),
          perform("balance", {}, admitted("balance", subject, "test.foreign")),
          perform("balance", {}, admitted("snapshot")),
          perform("balance", {}, admitted("browse")),
          perform("balance", { connectionID: second.id }, admitted("balance")),
          perform("models", {}, admitted("channel", { ...subject, extra: true })),
          perform("test", quote, admitted("check", { ...confirmed, confirmed: false })),
          perform("test", quote, admitted("check", { ...confirmed, model: "different" })),
          perform("test", quote, admitted("check", { ...confirmed, expectedBilling: { kind: "credits", rate: 1 } })),
          perform("test", { ...quote, connectionID: second.id }, admitted("check", confirmed)),
          perform("renew", { connectionID: "other" }, admitted("renew", { ids: [subject.id] })),
          perform("renew", {}, admitted("renew", { ids: ["account-2"] })),
          perform("renew", {}, admitted("renew", { ids: [subject.id, subject.id] })),
          perform("renew", {}, admitted("renew", { ids: Array.from({ length: 9 }, (_, i) => "account-" + i) })),
        ])
          expect(Exit.isFailure(yield* denied.pipe(Effect.exit))).toBe(true)
        expect(yield* perform("logs")).toEqual({ logs: [] })
        expect(signed).toHaveLength(0)
        expect(attempts).toHaveLength(0)
        expect(yield* testAccount()).toEqual({ status: "billing_unknown" })
        state.quote = "credits"
        expect(yield* testAccount()).toEqual({ status: "billing_changed", billing: { kind: "credits", rate: 2 } })
        state.quote = "free"
        expect(yield* testAccount()).toEqual({ status: "success", usage: { inputTokens: 1, outputTokens: 2 } })
        expect(yield* perform("balance", {}, admitted("balance"))).toEqual({ kind: "known", remaining: 42 })
        const renewal = admitted("renew", { ids: ["account-1", "account-2"] })
        expect(yield* perform("renew", {}, renewal)).toEqual({ status: "renewed" })
        expect(Exit.isFailure(yield* perform("renew", {}, { ...renewal }).pipe(Effect.exit))).toBe(true)
        expect(yield* perform("renew", { connectionID: second.id }, renewal)).toEqual({ status: "renewed" })
        expect(yield* perform("models", {}, admitted("channel"))).toEqual({
          models: [{ id: modelID, context: 32000, output: 4096, billing: { kind: "free" } }],
        })
        state.redirect = true
        const failed = admitted("browse")
        expect(Exit.isFailure(yield* perform("models", {}, failed).pipe(Effect.exit))).toBe(true)
        expect(Exit.isFailure(yield* perform("models", {}, { ...failed }).pipe(Effect.exit))).toBe(true)
        expect(attempts).toEqual([
          "GET /accounts/account-1/v1/models",
          "GET /accounts/account-1/v1/models",
          "GET /accounts/account-1/v1/models",
          "POST /accounts/account-1/v1/chat/completions",
          "GET /accounts/account-1/v1/balance",
          "POST /accounts/account-1/v1/renew",
          "POST /accounts/account-2/v1/renew",
          "GET /accounts/account-1/v1/models",
          "GET /accounts/account-1/v1/models",
        ])
        expect(signed).toEqual(attempts.map((entry) => (entry.includes("/account-2/") ? second.id : first.id)))
        yield* Effect.promise(() => route.accounts.remove(scope, context))
        expect(Exit.isFailure(yield* perform("balance", {}, admitted("balance")).pipe(Effect.exit))).toBe(true)
        expect(attempts).toHaveLength(9)
      }).pipe(Effect.ensuring(Effect.promise(() => upstream.stop(true))))
    }),
)

it.live(
  "isolated connection status withdraws that account and its handles, without leaking stale status into a fresh enrollment",
  () =>
    Effect.gen(function* () {
      const host = yield* peer()
      const integrations = yield* Integration.Service
      const resolver = yield* ModelResolver.Service
      expect((yield* host.declare("integration", [upsert, method])).type).toBe("result")
      const first = yield* host.enroll(1)
      const second = yield* host.enroll(2)
      const implicit = { op: "provider.upsert", info, models: [model] }
      expect((yield* host.declare("provider", [implicit])).type).toBe("error")
      expect((yield* host.declare("provider", [provider(first), provider(second)])).type).toBe("result")
      const reference = { integrationID, connection: first }
      const handle = Schema.decodeUnknownSync(Schema.Struct({ credentialHandle: Schema.String }))(
        (yield* host.request("connection.resolve", reference)).payload,
      )
      expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35123")).toEqual(first)
      const block = () =>
        host.request("connection.status", {
          ...reference,
          status: { status: "needs_auth", message: "Reconnect" },
        })
      expect((yield* block()).type).toBe("result")
      expect((yield* integrations.connection.get(integrationID, first))?.status).toEqual({
        status: "needs_auth",
        message: "Reconnect",
      })
      expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35123")).toBeUndefined()
      expect((yield* host.request("connection.resolve", reference)).type).toBe("error")
      expect((yield* host.request("connection.active", { integrationID })).payload).toEqual(second)
      expect(yield* resolver.resolve({ providerID, id: modelID }, first)).toBeUndefined()
      expect((yield* resolver.resolve({ providerID, id: modelID }))?.connection).toEqual({
        type: "credential",
        id: second.id,
      })
      expect((yield* host.request("connection.status", { ...reference, status: null })).type).toBe("result")
      expect(host.api.resolveHandle(handle.credentialHandle, integrationID, "127.0.0.1:35123")).toBeUndefined()
      expect((yield* host.request("connection.resolve", reference)).type).toBe("result")
      expect((yield* block()).type).toBe("result")
      host.session.fence("disable")
      yield* Effect.promise(() => host.session.closed)
      const fresh = yield* peer()
      expect((yield* fresh.declare("integration", [upsert, method])).type).toBe("result")
      const again = yield* fresh.enroll(1)
      expect(again.id).toBe(first.id)
      expect((yield* integrations.connection.get(integrationID, again))?.status).toBeUndefined()
      expect((yield* fresh.declare("provider", [implicit])).type).toBe("result")
      const other = yield* fresh.enroll(2)
      expect(
        (yield* fresh.declare("integration", [{ ...method, method: { ...method.method, label: "Updated" } }], "update"))
          .type,
      ).toBe("result")
      expect((yield* resolver.resolve({ providerID, id: modelID }))?.connection).toEqual({
        type: "credential",
        id: first.id,
      })
      expect(yield* resolver.resolve({ providerID, id: modelID }, other)).toBeUndefined()
    }),
)
