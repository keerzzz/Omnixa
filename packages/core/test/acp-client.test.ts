/**
 * ACP client connection lifecycle contract tests (M5 Phase A #1).
 *
 * Drives the real `ClientSideConnection` (wrapped by `makeClientConnection`)
 * against a real `AgentSideConnection` — both from @agentclientprotocol/sdk —
 * over an in-memory duplex transport. The only thing faked is the byte
 * transport, so the protocol sequence is exercised end to end:
 *
 *   initialize → session/new|session/load → session/prompt → session/update
 *   (notification) + session/request_permission (request) → session/cancel
 *
 * @see packages/core/src/acp-client/connection.ts
 */
import { describe, expect, test } from "bun:test"
import { AgentSideConnection, ndJsonStream } from "@agentclientprotocol/sdk"
import type {
  Agent,
  AnyMessage,
  CancelNotification,
  InitializeRequest,
  LoadSessionRequest,
  NewSessionRequest,
  PromptRequest,
  ReadTextFileRequest,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
  Stream,
} from "@agentclientprotocol/sdk"
import { makeClientConnection } from "../src/acp-client/connection"
import { makeBridgeConnectionFactory } from "../src/acp-client/process"
import { CrossSpawnSpawner } from "@omnixa/util/cross-spawn-spawner"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Deferred, Effect, Exit, Layer, Schema } from "effect"
import { ExecutionSourceProcessEnv } from "../src/execution-source/process-env"
import { withEnv } from "./fixture/env"
import { awaitWithTimeout, testEffect } from "./lib/effect"

// Two connected `Stream`s: messages written to [0].writable appear on [1].readable
// and vice versa — a full-duplex in-memory pipe between client and agent.
const processFx = testEffect(LayerNode.compile(CrossSpawnSpawner.node))

const duplexStreamPair = (): [Stream, Stream] => {
  const a2b = new TransformStream<AnyMessage, AnyMessage>()
  const b2a = new TransformStream<AnyMessage, AnyMessage>()
  return [
    { writable: a2b.writable, readable: b2a.readable },
    { writable: b2a.writable, readable: a2b.readable },
  ]
}

for (const enabled of [false, true])
  testEffect(Layer.empty).live(
    `MC06 ACP formal file reads ${enabled ? "advertise their callback" : "omit the capability"} and retain the prompt owner`,
    () =>
      Effect.gen(function* () {
        const [clientStream, agentStream] = duplexStreamPair()
        const initialized: InitializeRequest[] = []
        const requests: ReadTextFileRequest[] = []
        const rejected: string[] = []
        const server = new AgentSideConnection(
          (conn) => ({
            initialize: async (params) => {
              initialized.push(params)
              return { protocolVersion: 1 }
            },
            newSession: async () => {
              await conn
                .readTextFile({ sessionId: "ses_fs", path: "/tmp/ws/early.txt" })
                .catch(() => rejected.push("early"))
              return { sessionId: "ses_fs" }
            },
            loadSession: async () => ({}),
            authenticate: async () => {},
            cancel: async () => {},
            prompt: async (params) => {
              await conn
                .readTextFile({ sessionId: "ses_other", path: "/tmp/ws/foreign.txt" })
                .catch(() => rejected.push("foreign"))
              if (enabled)
                expect(
                  await conn.readTextFile({
                    sessionId: params.sessionId,
                    path: "/tmp/ws/original.txt",
                    line: 2,
                    limit: 1,
                  }),
                ).toEqual({ content: "  原文🙂  " })
              return { stopReason: "end_turn" }
            },
          }),
          agentStream,
        )
        const client = makeClientConnection(clientStream, {
          onUpdate: () => {},
          requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
          ...(enabled
            ? {
                readTextFile: async (request: ReadTextFileRequest) => {
                  requests.push(request)
                  return { content: "  原文🙂  " }
                },
              }
            : {}),
        })
        yield* Effect.addFinalizer(() => Effect.promise(() => client.close()))
        yield* Effect.promise(() => client.initialize())
        const sid = yield* Effect.promise(() => client.newSession("/tmp/ws"))
        yield* Effect.promise(() => client.prompt(sid, "read once"))
        const late = yield* Effect.promise(() =>
          server.readTextFile({ sessionId: sid, path: "/tmp/ws/late.txt" }).then(
            () => undefined,
            (error: unknown) => error,
          ),
        )
        if (enabled) expect(late).toBeInstanceOf(Error)
        expect(initialized[0]?.clientCapabilities?.fs?.readTextFile ?? false).toBe(enabled)
        if (enabled) expect(rejected).toEqual(["early", "foreign"])
        expect(requests).toEqual(enabled ? [{ sessionId: sid, path: "/tmp/ws/original.txt", line: 2, limit: 1 }] : [])
        yield* Effect.promise(() => client.close())
        yield* awaitWithTimeout(
          Effect.promise(() => server.closed),
          "The fs ACP peer did not close",
        )
      }),
  )

testEffect(Layer.empty).live(
  "MC06 ACP formal late file-read reply cannot become the next same-SID prompt's content",
  () =>
    Effect.gen(function* () {
      const [clientStream, agentStream] = duplexStreamPair()
      const entered = yield* Deferred.make<void>()
      const readGate = yield* Deferred.make<void>()
      const reply = yield* Deferred.make<unknown>()
      const nextEntered = yield* Deferred.make<void>()
      const nextGate = yield* Deferred.make<void>()
      const run = Effect.runPromiseWith(yield* Effect.context())
      const server = new AgentSideConnection(
        (conn) => ({
          initialize: async () => ({ protocolVersion: 1 }),
          newSession: async () => ({ sessionId: "ses_fs_owner" }),
          loadSession: async () => ({}),
          authenticate: async () => {},
          cancel: async () => {},
          prompt: async (params) => {
            if (params.prompt.some((part) => part.type === "text" && part.text === "second")) {
              await run(Deferred.succeed(nextEntered, undefined))
              await run(Deferred.await(nextGate))
              return { stopReason: "end_turn" }
            }
            void conn.readTextFile({ sessionId: params.sessionId, path: "/tmp/ws/original.txt" }).then(
              (response) => run(Deferred.succeed(reply, response)),
              (error: unknown) => run(Deferred.succeed(reply, error)),
            )
            await run(Deferred.await(entered))
            return { stopReason: "end_turn" }
          },
        }),
        agentStream,
      )
      const reads: ReadTextFileRequest[] = []
      const client = makeClientConnection(clientStream, {
        onUpdate: () => {},
        requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
        readTextFile: async (request) => {
          reads.push(request)
          await run(Deferred.succeed(entered, undefined))
          await run(Deferred.await(readGate))
          return { content: "original owner" }
        },
      })
      yield* Effect.addFinalizer(() =>
        Deferred.succeed(readGate, undefined).pipe(
          Effect.andThen(Deferred.succeed(nextGate, undefined)),
          Effect.andThen(Effect.promise(() => client.close())),
        ),
      )
      yield* Effect.promise(() => client.initialize())
      const sid = yield* Effect.promise(() => client.newSession("/tmp/ws"))
      yield* Effect.promise(() => client.prompt(sid, "first"))
      const next = client.prompt(sid, "second")
      yield* awaitWithTimeout(Deferred.await(nextEntered), "The next file-read prompt did not start")
      yield* Deferred.succeed(readGate, undefined)
      const late = yield* awaitWithTimeout(Deferred.await(reply), "The original file-read reply did not settle")
      expect(late).toBeInstanceOf(Error)
      expect(reads).toEqual([{ sessionId: sid, path: "/tmp/ws/original.txt" }])
      yield* Deferred.succeed(nextGate, undefined)
      yield* awaitWithTimeout(
        Effect.promise(() => next),
        "The next file-read prompt did not finish",
      )
      yield* Effect.promise(() => client.close())
      yield* awaitWithTimeout(
        Effect.promise(() => server.closed),
        "The late file-read ACP peer did not close",
      )
    }),
)

describe("ACP client connection lifecycle", () => {
  test("keeps the exact ACP model ID when the agent splits its model and thought level", async () => {
    const [clientStream, agentStream] = duplexStreamPair()
    const options = (level: string) =>
      [
        { category: "model", value: "gemini-4-hydrogen" },
        { category: "thought_level", value: level },
      ].map((item) => ({
        type: "select" as const,
        id: item.category,
        name: item.category,
        category: item.category,
        currentValue: item.value,
        options: [{ value: item.value, name: item.value }],
      }))
    const changes: string[] = []
    const server = new AgentSideConnection(
      () => ({
        initialize: async () => ({ protocolVersion: 1 }),
        newSession: async () => ({
          sessionId: "ses_model",
          models: {
            currentModelId: "gemini-4-hydrogen-high",
            availableModels: ["high", "low", "medium"].map((level) => ({
              modelId: `gemini-4-hydrogen-${level}`,
              name: level,
            })),
          },
          configOptions: options("high"),
        }),
        setSessionConfigOption: async ({ value }) => {
          changes.push(String(value))
          return { configOptions: options("low") }
        },
        authenticate: async () => {},
        cancel: async () => {},
        prompt: async () => ({ stopReason: "end_turn" }),
      }),
      agentStream,
    )
    const client = makeClientConnection(clientStream, {
      onUpdate: () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    try {
      await client.initialize()
      expect((await client.openSession!("/project")).model).toBe("gemini-4-hydrogen-high")
      expect((await client.openSession!("/project", "gemini-4-hydrogen-low")).model).toBe("gemini-4-hydrogen-low")
      await expect(client.openSession!("/project", "gemini-4-hydrogen-medium")).rejects.toThrow(
        "ACP model was not applied",
      )
      expect(changes).toEqual(["gemini-4-hydrogen-low", "gemini-4-hydrogen-medium"])
    } finally {
      await client.close()
      await server.closed
    }
  })

  test("forwards unstable systemPrompt or _meta on openSession only when provided", async () => {
    const [clientStream, agentStream] = duplexStreamPair()
    const received: Array<{ systemPrompt: unknown; _meta: unknown }> = []
    const server = new AgentSideConnection(
      () => ({
        initialize: async () => ({
          protocolVersion: 1,
          agentCapabilities: { sessionCapabilities: { systemPrompt: {} } },
        }),
        newSession: async (params) => {
          received.push({ systemPrompt: params.systemPrompt, _meta: params._meta })
          return { sessionId: `ses_${received.length}` }
        },
        authenticate: async () => {},
        cancel: async () => {},
        prompt: async () => ({ stopReason: "end_turn" }),
      }),
      agentStream,
    )
    const client = makeClientConnection(clientStream, {
      onUpdate: () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    try {
      await client.initialize()
      await client.openSession!("/project")
      await client.openSession!("/project", undefined, {
        systemPrompt: { mode: "append", content: [{ type: "text", text: "Follow Omnixa rules." }] },
      })
      await client.openSession!("/project", undefined, {
        meta: { antigravity: { systemPrompt: { append: "Follow agy dialect rules." } } },
      })
      expect(received).toEqual([
        { systemPrompt: undefined, _meta: undefined },
        {
          systemPrompt: { mode: "append", content: [{ type: "text", text: "Follow Omnixa rules." }] },
          _meta: undefined,
        },
        {
          systemPrompt: undefined,
          _meta: { antigravity: { systemPrompt: { append: "Follow agy dialect rules." } } },
        },
      ])
    } finally {
      await client.close()
      await server.closed
    }
  })

  test("falls back to legacy session/set_model over JSON-RPC when configOptions is absent", async () => {
    const [clientStream, agentStream] = duplexStreamPair()
    const observedMethods: Array<{ method: string; params: unknown }> = []
    const reader = agentStream.readable.getReader()
    const writer = agentStream.writable.getWriter()
    const pump = (async () => {
      try {
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          const msg = next.value
          if (!("method" in msg) || !("id" in msg) || msg.id === undefined) continue
          observedMethods.push({ method: msg.method, params: msg.params })
          if (msg.method === "initialize") {
            await writer.write({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } })
            continue
          }
          if (msg.method === "session/new") {
            await writer.write({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                sessionId: "ses_legacy",
                models: {
                  currentModelId: "model-a",
                  availableModels: [
                    { modelId: "model-a", name: "Model A" },
                    { modelId: "model-b", name: "Model B" },
                  ],
                },
              },
            })
            continue
          }
          if (msg.method === "session/set_model") {
            await writer.write({ jsonrpc: "2.0", id: msg.id, result: {} })
          }
        }
      } catch {
        // Expected when client.close() aborts the duplex stream.
      }
    })()

    const client = makeClientConnection(clientStream, {
      onUpdate: () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    try {
      await client.initialize()
      const switched = await client.openSession!("/project", "model-b")
      expect(switched).toEqual({
        sessionID: "ses_legacy",
        model: "model-b",
        availableModels: ["model-a", "model-b"],
      })
      await expect(client.openSession!("/project", "model-unknown")).rejects.toThrow("ACP model selection unavailable")
      expect(observedMethods.filter((m) => m.method === "session/set_model")).toEqual([
        { method: "session/set_model", params: { sessionId: "ses_legacy", modelId: "model-b" } },
      ])
    } finally {
      await client.close()
      await writer.close().catch(() => {})
      await pump
    }
  })

  test("drains asynchronous session updates in wire order before settling the prompt", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const firstEntered = yield* Deferred.make<void>()
          const releaseFirst = yield* Deferred.make<void>()
          const terminalSeen = yield* Deferred.make<void>()
          const run = Effect.runPromiseWith(yield* Effect.context())
          const text: string[] = []
          const c2a = new TransformStream<AnyMessage, AnyMessage>()
          const a2c = new TransformStream<AnyMessage, AnyMessage>({
            transform: (frame, controller) => {
              controller.enqueue(frame)
              if (
                !("method" in frame) &&
                "result" in frame &&
                typeof frame.result === "object" &&
                frame.result !== null &&
                "stopReason" in frame.result &&
                frame.result.stopReason === "end_turn"
              )
                void run(Deferred.succeed(terminalSeen, undefined))
            },
          })
          const server = new AgentSideConnection(
            (conn) => ({
              initialize: async () => ({ protocolVersion: 1 }),
              newSession: async () => ({ sessionId: "ses_drain" }),
              authenticate: async () => {},
              cancel: async () => {},
              prompt: async (params) => {
                for (const chunk of ["first", "tail"])
                  await conn.sessionUpdate({
                    sessionId: params.sessionId,
                    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
                  })
                return { stopReason: "end_turn" }
              },
            }),
            { writable: a2c.writable, readable: c2a.readable },
          )
          const client = makeClientConnection(
            { writable: c2a.writable, readable: a2c.readable },
            {
              onUpdate: async (notification) => {
                const update = notification.update
                if (update.sessionUpdate !== "agent_message_chunk" || update.content.type !== "text") return
                if (update.content.text === "first") {
                  await run(Deferred.succeed(firstEntered, undefined))
                  await run(Deferred.await(releaseFirst))
                }
                text.push(update.content.text)
              },
              requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
            },
          )
          yield* Effect.addFinalizer(() =>
            Deferred.succeed(releaseFirst, undefined).pipe(Effect.andThen(Effect.promise(() => client.close()))),
          )
          yield* Effect.promise(() => client.initialize())
          const sid = yield* Effect.promise(() => client.newSession("/project"))
          let settled = false
          const prompt = client.prompt(sid, "ordinary prompt").then((response) => {
            settled = true
            return response
          })
          yield* awaitWithTimeout(Deferred.await(firstEntered), "First notification was not delivered")
          yield* awaitWithTimeout(Deferred.await(terminalSeen), "Terminal response did not arrive")
          expect(settled).toBe(false)
          expect(text).toEqual([])
          yield* Deferred.succeed(releaseFirst, undefined)
          expect((yield* Effect.promise(() => prompt)).stopReason).toBe("end_turn")
          expect(text).toEqual(["first", "tail"])
          yield* Effect.promise(() => client.close())
          yield* awaitWithTimeout(
            Effect.promise(() => server.closed),
            "ACP drain peer did not close",
          )
        }),
      ),
    )
  })

  test("initialize → newSession → prompt (updates + permission) → cancel over the wire", async () => {
    const [clientStream, agentStream] = duplexStreamPair()
    const received: {
      initialize?: InitializeRequest
      newSession?: NewSessionRequest
      prompt?: PromptRequest
      cancel?: CancelNotification
    } = {}
    const updates: SessionNotification[] = []
    const permissionRequests: RequestPermissionRequest[] = []
    let permissionResponse: RequestPermissionResponse | undefined
    let agentConn: AgentSideConnection

    // The test-side "agent": responds to client requests and pushes updates.
    const agent: Agent = {
      initialize: async (params) => {
        received.initialize = params
        return { protocolVersion: 1, agentCapabilities: { loadSession: true } }
      },
      newSession: async (params) => {
        received.newSession = params
        return { sessionId: "ses_1" }
      },
      loadSession: async (_params) => {
        return {}
      },
      prompt: async (params) => {
        received.prompt = params
        // Request permission first; the client must answer before the turn ends.
        permissionResponse = await agentConn.requestPermission({
          sessionId: params.sessionId,
          toolCall: { toolCallId: "tc_1", title: "Run the command", kind: "execute" },
          options: [
            { optionId: "allow_1", name: "Allow", kind: "allow_once" },
            { optionId: "reject_1", name: "Reject", kind: "reject_once" },
          ],
        })
        // Push a session update, then complete the turn.
        await agentConn.sessionUpdate({
          sessionId: params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello from agent" } },
        })
        return { stopReason: "end_turn" }
      },
      cancel: async (params) => {
        received.cancel = params
      },
      authenticate: async () => {},
    }
    new AgentSideConnection((conn) => {
      agentConn = conn
      return agent
    }, agentStream)

    const client = makeClientConnection(clientStream, {
      onUpdate: (update) => {
        updates.push(update)
      },
      requestPermission: async (request) => {
        permissionRequests.push(request)
        return { outcome: { outcome: "cancelled" } }
      },
    })

    await client.initialize()
    expect(received.initialize?.protocolVersion).toBe(1)

    const sessionId = await client.newSession("/tmp/ws")
    expect(sessionId).toBe("ses_1")
    expect(received.newSession?.cwd).toBe("/tmp/ws")

    const { stopReason } = await client.prompt(sessionId, "hello")
    expect(stopReason).toBe("end_turn")
    expect(received.prompt?.prompt).toEqual([{ type: "text", text: "hello" }])
    // The permission request reached the client handler and its answer returned.
    expect(permissionRequests).toHaveLength(1)
    expect(permissionRequests[0].toolCall.toolCallId).toBe("tc_1")
    expect(permissionResponse).toEqual({ outcome: { outcome: "cancelled" } })
    // The agent's session/update notification reached the client handler.
    const chunk = updates.find((u) => u.update.sessionUpdate === "agent_message_chunk")
    expect(chunk).toBeDefined()
    const content = chunk?.update
    expect(content?.sessionUpdate).toBe("agent_message_chunk")
    if (content?.sessionUpdate === "agent_message_chunk" && content.content.type === "text") {
      expect(content.content.text).toBe("Hello from agent")
    }

    await client.cancel(sessionId)
    expect(received.cancel?.sessionId).toBe("ses_1")

    await client.close()
  })

  test("loadSession echoes the resume id for session/load", async () => {
    const [clientStream, agentStream] = duplexStreamPair()
    let loaded: LoadSessionRequest | undefined
    const agent: Agent = {
      initialize: async () => ({ protocolVersion: 1 }),
      newSession: async () => ({ sessionId: "new" }),
      loadSession: async (params) => {
        loaded = params
        return {}
      },
      prompt: async () => ({ stopReason: "end_turn" }),
      cancel: async () => {},
      authenticate: async () => {},
    }
    new AgentSideConnection((_conn) => agent, agentStream)

    const client = makeClientConnection(clientStream, {
      onUpdate: () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    await client.initialize()
    await client.loadSession("/tmp/ws", "ses_resume")
    expect(loaded?.sessionId).toBe("ses_resume")
    expect(loaded?.cwd).toBe("/tmp/ws")
    await client.close()
  })
})

test("closing an ACP client lets the process-owned NDJSON decoder finish a late cancellation reply", async () => {
  const fromAgent = new TransformStream<Uint8Array, Uint8Array>()
  const stream = ndJsonStream(new WritableStream<Uint8Array>(), fromAgent.readable)
  const client = makeClientConnection(stream, {
    onUpdate: () => {},
    requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
  })
  await client.cancel("ses_late")
  await client.close()
  // A CLI can flush its terminal frame between releasing the SDK connection and exiting.
  const writer = fromAgent.writable.getWriter()
  const response = { jsonrpc: "2.0" as const, id: 1, result: { stopReason: "cancelled" } }
  await writer.write(new TextEncoder().encode(`${JSON.stringify(response)}\n`))
  await writer.close()
  const reader = stream.readable.getReader()
  expect(await reader.read()).toEqual({ done: false, value: response })
  expect((await reader.read()).done).toBe(true)
})

testEffect(Layer.empty).live(
  "MC06 ACP foundation close releases a backpressured prompt before the transport write finishes",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>()
      const gate = yield* Deferred.make<void>()
      const aborted = yield* Deferred.make<void>()
      const run = Effect.runPromiseWith(yield* Effect.context())
      const stream: Stream = {
        readable: new ReadableStream<AnyMessage>(),
        writable: new WritableStream<AnyMessage>({
          write: () => run(Deferred.succeed(entered, undefined)).then(() => run(Deferred.await(gate))),
          abort: () => run(Deferred.succeed(aborted, undefined)).then(() => undefined),
        }),
      }
      const client = makeClientConnection(stream, {
        onUpdate: () => {},
        requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
      })
      yield* Effect.addFinalizer(() =>
        Deferred.succeed(gate, undefined).pipe(Effect.andThen(Effect.promise(() => client.close()))),
      )
      const prompt = client.prompt("ses_backpressure", "Blocked original prompt").then(
        () => undefined,
        (error: unknown) => error,
      )
      yield* awaitWithTimeout(Deferred.await(entered), "The ACP prompt did not reach the backpressured transport")
      yield* awaitWithTimeout(
        Effect.promise(() => client.close()),
        "ACP close waited for its blocked transport write",
      )
      expect(yield* Deferred.isDone(gate)).toBe(false)
      expect(stream.readable.locked).toBe(false)
      expect(stream.writable.locked).toBe(false)
      const error = yield* awaitWithTimeout(
        Effect.promise(() => prompt),
        "The SDK pending prompt was not rejected by close",
      )
      expect(error).toBeInstanceOf(Error)
      if (!(error instanceof Error)) return yield* Effect.die(new Error("ACP close did not retain its SDK failure"))
      expect(error.message).toContain("closed")
      yield* Deferred.succeed(gate, undefined)
      yield* awaitWithTimeout(Deferred.await(aborted), "The original transport did not finish its queued abort")
      yield* Effect.promise(() => client.close())
    }),
)

testEffect(Layer.empty).live(
  "MC06 ACP foundation late permission retains its original owner during the next same-SID prompt",
  () =>
    Effect.gen(function* () {
      const [clientStream, agentStream] = duplexStreamPair()
      const permissionEntered = yield* Deferred.make<void>()
      const permissionGate = yield* Deferred.make<void>()
      const permissionReply = yield* Deferred.make<RequestPermissionResponse, Error>()
      const nextEntered = yield* Deferred.make<void>()
      const nextGate = yield* Deferred.make<void>()
      const run = Effect.runPromiseWith(yield* Effect.context())
      const server = new AgentSideConnection(
        (conn) => ({
          initialize: async () => ({ protocolVersion: 1 }),
          newSession: async () => ({ sessionId: "ses_owner" }),
          loadSession: async () => ({}),
          authenticate: async () => {},
          cancel: async () => {},
          prompt: async (params) => {
            if (params.prompt.some((part) => part.type === "text" && part.text === "second")) {
              await run(Deferred.succeed(nextEntered, undefined))
              await run(Deferred.await(nextGate))
              return { stopReason: "end_turn" }
            }
            void conn
              .requestPermission({
                sessionId: params.sessionId,
                toolCall: { toolCallId: "tc_original", kind: "read" },
                options: [{ optionId: "allow_original", name: "Allow once", kind: "allow_once" }],
              })
              .then(
                (response) => run(Deferred.succeed(permissionReply, response)),
                (error: unknown) =>
                  run(Deferred.fail(permissionReply, error instanceof Error ? error : new Error(String(error)))),
              )
            await conn.sessionUpdate({
              sessionId: params.sessionId,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "first result" } },
            })
            return { stopReason: "end_turn" }
          },
        }),
        agentStream,
      )
      const requests: RequestPermissionRequest[] = []
      const client = makeClientConnection(clientStream, {
        onUpdate: () => {},
        requestPermission: async (request) => {
          requests.push(request)
          await run(Deferred.succeed(permissionEntered, undefined))
          await run(Deferred.await(permissionGate))
          return { outcome: { outcome: "selected", optionId: "allow_original" } }
        },
      })
      yield* Effect.addFinalizer(() =>
        Deferred.succeed(permissionGate, undefined).pipe(
          Effect.andThen(Deferred.succeed(nextGate, undefined)),
          Effect.andThen(Effect.promise(() => client.close())),
        ),
      )
      yield* Effect.promise(() => client.initialize())
      const sid = yield* Effect.promise(() => client.newSession("/tmp/ws"))
      const first = client.prompt(sid, "first")
      yield* awaitWithTimeout(
        Deferred.await(permissionEntered),
        "The original prompt did not own its permission callback",
      )
      const original = yield* awaitWithTimeout(
        Effect.promise(() => first),
        "The original SDK prompt did not finish",
      )
      const second = client.prompt(sid, "second")
      yield* awaitWithTimeout(Deferred.await(nextEntered), "The same-SID successor did not begin")
      yield* Deferred.succeed(permissionGate, undefined)
      expect(
        yield* awaitWithTimeout(Deferred.await(permissionReply), "The original permission reply did not settle"),
      ).toEqual({
        outcome: { outcome: "cancelled" },
      })
      expect(requests.map((request) => request.toolCall.toolCallId)).toEqual(["tc_original"])
      yield* Deferred.succeed(nextGate, undefined)
      const successor = yield* awaitWithTimeout(
        Effect.promise(() => second),
        "The same-SID successor did not finish",
      )
      expect(successor.sessionID).toBe(original.sessionID)
      expect(successor.requestID).not.toBe(original.requestID)
      yield* Effect.promise(() => client.close())
      yield* awaitWithTimeout(
        Effect.promise(() => server.closed),
        "The actual peer SDK did not close",
      )
      expect(clientStream.readable.locked).toBe(false)
      expect(clientStream.writable.locked).toBe(false)
    }),
)

processFx.live("ACP process bridge forwards cancellation after a pending prompt", () =>
  Effect.gen(function* () {
    const childCode = String.raw`
        let buffer = ""
        let promptID
        const send = (value) => process.stdout.write(JSON.stringify(value) + "\n")
        process.stdin.setEncoding("utf8")
        process.stdin.on("data", (chunk) => {
          buffer += chunk
          for (;;) {
            const index = buffer.indexOf("\n")
            if (index < 0) break
            const line = buffer.slice(0, index)
            buffer = buffer.slice(index + 1)
            if (!line.trim()) continue
            const message = JSON.parse(line)
            if (message.method === "initialize")
              send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1 } })
            else if (message.method === "session/new")
              send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "ses_process" } })
            else if (message.method === "session/prompt") {
              promptID = message.id
              send({
                jsonrpc: "2.0",
                method: "session/update",
                params: {
                  sessionId: message.params.sessionId,
                  update: {
                    sessionUpdate: "agent_message_chunk",
                    content: { type: "text", text: "started" },
                  },
                },
              })
            } else if (message.method === "session/cancel")
              send({ jsonrpc: "2.0", id: promptID, result: { stopReason: "cancelled" } })
          }
        })
      `
    const started = Promise.withResolvers<void>()
    const connection = yield* makeBridgeConnectionFactory({
      command: process.execPath,
      args: ["-e", childCode],
    })({
      cwd: process.cwd(),
      onUpdate: async () => {
        started.resolve()
      },
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    yield* Effect.addFinalizer(() => Effect.promise(() => connection.close()))
    yield* Effect.promise(() => connection.initialize())
    const sessionID = yield* Effect.promise(() => connection.newSession(process.cwd()))
    const prompt = connection.prompt(sessionID, "wait")
    yield* awaitWithTimeout(
      Effect.promise(() => started.promise),
      "The ACP process fixture did not start the prompt",
    )
    yield* Effect.promise(() => connection.cancel(sessionID))
    const result = yield* awaitWithTimeout(
      Effect.promise(() => prompt),
      "The ACP process fixture did not receive cancellation",
    )
    expect(result.stopReason).toBe("cancelled")
    yield* Effect.promise(() => connection.close())
  }),
)

processFx.live("ACP process bridge rejects a pending write when the child exits", () =>
  Effect.gen(function* () {
    const connection = yield* makeBridgeConnectionFactory({
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
    })({
      cwd: process.cwd(),
      onUpdate: () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    })
    yield* Effect.addFinalizer(() => Effect.promise(() => connection.close()))
    const result = yield* awaitWithTimeout(
      Effect.promise(() => connection.initialize()).pipe(Effect.exit),
      "An ACP bridge exit left a pending stdin write unresolved",
    )
    expect(Exit.isFailure(result)).toBe(true)
  }),
)

processFx.live(
  "ACP process bridge keeps inherited env for legacy callers without explicit env and disables extendEnv when full env is passed",
  () =>
    withEnv(
      {
        CLAUDECODE: "1",
        OMNIXA_BRIDGE_ENV_MARKER: "legacy-present",
      },
      () =>
        Effect.gen(function* () {
          const childCode = `
            const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
            let buffer = ""
            process.stdin.setEncoding("utf8")
            process.stdin.on("data", (chunk) => {
              buffer += chunk
              for (;;) {
                const index = buffer.indexOf("\\n")
                if (index < 0) break
                const line = buffer.slice(0, index)
                buffer = buffer.slice(index + 1)
                if (!line.trim()) continue
                const message = JSON.parse(line)
                if (message.method === "initialize")
                  send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1 } })
                else if (message.method === "session/new")
                  send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "ses_env" } })
                else if (message.method === "session/prompt") {
                  send({
                    jsonrpc: "2.0",
                    method: "session/update",
                    params: {
                      sessionId: message.params.sessionId,
                      update: {
                        sessionUpdate: "agent_message_chunk",
                        content: {
                          type: "text",
                          text: JSON.stringify({
                            hasClaudeCode: "CLAUDECODE" in process.env,
                            marker: process.env.OMNIXA_BRIDGE_ENV_MARKER ?? null,
                          }),
                        },
                      },
                    },
                  })
                  send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } })
                }
              }
            })
          `
          const probe = (env?: Readonly<Record<string, string | undefined>>) =>
            Effect.scoped(
              Effect.gen(function* () {
                const chunks: string[] = []
                const connection = yield* makeBridgeConnectionFactory({
                  command: process.execPath,
                  args: ["-e", childCode],
                  ...(env ? { env } : {}),
                })({
                  cwd: process.cwd(),
                  onUpdate: (notification) => {
                    if (
                      notification.update.sessionUpdate === "agent_message_chunk" &&
                      notification.update.content.type === "text"
                    ) {
                      chunks.push(notification.update.content.text)
                    }
                  },
                  requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
                })
                yield* Effect.addFinalizer(() => Effect.promise(() => connection.close()))
                yield* Effect.promise(() => connection.initialize())
                const sessionID = yield* Effect.promise(() => connection.newSession(process.cwd()))
                yield* Effect.promise(() => connection.prompt(sessionID, "inspect"))
                const parseProbe = Schema.decodeUnknownSync(
                  Schema.fromJsonString(
                    Schema.Struct({
                      hasClaudeCode: Schema.Boolean,
                      marker: Schema.NullOr(Schema.String),
                    }),
                  ),
                )
                return parseProbe(chunks.join(""))
              }),
            )

          // Legacy bridge callers (claude-code-acp, codex-acp) omit env and retain extendEnv: true.
          const legacy = yield* probe()
          expect(legacy).toEqual({ hasClaudeCode: true, marker: "legacy-present" })

          // Execution-source callers pass a full filtered env and rely on extendEnv: false so stripped keys stay removed.
          const isolated = yield* probe(ExecutionSourceProcessEnv.buildExecutionSourceEnv())
          expect(isolated).toEqual({ hasClaudeCode: false, marker: "legacy-present" })
        }),
    ),
)

if (process.platform !== "win32")
  processFx.live("ACP process bridge teardown reaps detached PGID-escaped child and grandchild processes", () =>
    Effect.gen(function* () {
      const isAlive = (pid: number) => {
        try {
          process.kill(pid, 0)
          return true
        } catch (error) {
          return typeof error === "object" && error !== null && "code" in error && error.code === "EPERM"
        }
      }
      const childCode = `
          import { spawn } from "node:child_process"
          const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
          let escapedPids = []
          const grandCode = "setInterval(() => {}, 10000)"
          const detachedCode = [
            'import { spawn } from "node:child_process"',
            'const grand = spawn(process.execPath, ["-e", ' + JSON.stringify(grandCode) + '], { stdio: "ignore" })',
            'process.stdout.write(String(process.pid) + "," + String(grand.pid) + String.fromCharCode(10))',
            'setInterval(() => {}, 10000)',
          ].join(String.fromCharCode(10))
          const detached = spawn(process.execPath, ["-e", detachedCode], { detached: true, stdio: ["ignore", "pipe", "ignore"] })
          const ready = new Promise((resolve, reject) => {
            let out = ""
            detached.stdout.setEncoding("utf8")
            detached.stdout.on("data", (chunk) => {
              out += chunk
              if (out.includes("\\n")) {
                escapedPids = out.trim().split(",").map(Number)
                detached.stdout.destroy()
                detached.unref()
                resolve()
              }
            })
            detached.once("exit", (code) => {
              if (!escapedPids.length) reject(new Error("detached child exited early: " + code))
            })
          })
          let buffer = ""
          process.stdin.setEncoding("utf8")
          process.stdin.on("data", async (chunk) => {
            buffer += chunk
            for (;;) {
              const index = buffer.indexOf("\\n")
              if (index < 0) break
              const line = buffer.slice(0, index)
              buffer = buffer.slice(index + 1)
              if (!line.trim()) continue
              const message = JSON.parse(line)
              if (message.method === "initialize") {
                await ready
                send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1 } })
              } else if (message.method === "session/new") {
                send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "ses_detached" } })
              } else if (message.method === "session/prompt") {
                send({
                  jsonrpc: "2.0",
                  method: "session/update",
                  params: {
                    sessionId: message.params.sessionId,
                    update: {
                      sessionUpdate: "agent_message_chunk",
                      content: { type: "text", text: JSON.stringify(escapedPids) },
                    },
                  },
                })
                send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } })
              }
            }
          })
        `
      let escapedPids: number[] = []
      try {
        const chunks: string[] = []
        yield* Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* makeBridgeConnectionFactory({
              command: process.execPath,
              args: ["-e", childCode],
            })({
              cwd: process.cwd(),
              onUpdate: (notification) => {
                if (
                  notification.update.sessionUpdate === "agent_message_chunk" &&
                  notification.update.content.type === "text"
                ) {
                  chunks.push(notification.update.content.text)
                }
              },
              requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
            })
            yield* Effect.addFinalizer(() => Effect.promise(() => connection.close()))
            yield* Effect.promise(() => connection.initialize())
            const sessionID = yield* Effect.promise(() => connection.newSession(process.cwd()))
            yield* Effect.promise(() => connection.prompt(sessionID, "spawn detached"))
            const parsePids = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.Number)))
            escapedPids = [...parsePids(chunks.join(""))]
            expect(escapedPids).toHaveLength(2)
            expect(escapedPids.every((pid) => isAlive(pid))).toBe(true)
          }),
        )

        const deadline = Date.now() + 3_000
        while (Date.now() < deadline && escapedPids.some((pid) => isAlive(pid))) {
          yield* Effect.sleep("25 millis")
        }
        expect(escapedPids.every((pid) => !isAlive(pid))).toBe(true)
      } finally {
        for (const pid of escapedPids) {
          try {
            process.kill(pid, "SIGKILL")
          } catch {
            // Already exited.
          }
        }
      }
    }),
  )
