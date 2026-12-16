export * as AcpClientConnection from "./connection.js"

import { Schema } from "effect"
import { ClientSideConnection } from "@agentclientprotocol/sdk"
import { AcpUpdate } from "./update.js"
import type {
  AnyMessage,
  Client,
  InitializeResponse,
  ReadTextFileRequest,
  ReadTextFileResponse,
  RequestId,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
  SystemPrompt,
  Usage,
  Stream,
} from "@agentclientprotocol/sdk"

/**
 * A `session/update` notification pushed by the agent while a prompt turn runs.
 * The adapter accumulates text chunks / tool-call progress from these.
 */
type Update = SessionNotification

/** Handler invoked for every `session/update` notification during a turn. */
export type UpdateHandler = (update: Update) => void | Promise<void>

/** Handler that resolves an ACP `session/request_permission` into a response. */
export type PermissionHandler = (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>

export type ReadTextFileHandler = (request: ReadTextFileRequest) => Promise<ReadTextFileResponse>

const LegacySessionModels = Schema.Struct({
  models: Schema.Struct({
    currentModelId: Schema.optional(Schema.String),
    availableModels: Schema.Array(Schema.Struct({ modelId: Schema.String })),
  }),
})

const LegacyPromptUserMessage = Schema.Struct({
  userMessageId: Schema.NullOr(Schema.String),
})

/** Request identity belongs to this connection's prompt call, not a native turn. */
type PromptResult = {
  usage?: Usage
  stopReason: string
  sessionID: string
  requestID: NonNullable<RequestId>
  userMessageID?: string | null
}

type PromptScope = {
  sessionID: string
  requestID?: NonNullable<RequestId>
  active: boolean
  updates: Promise<void>
}

/**
 * A client-side ACP connection with a lifecycle surface that mirrors the
 * protocol: initialize → session/new|session/load → session/prompt →
 * session/cancel. Wraps the protocol SDK's `ClientSideConnection`; callers drive
 * the lifecycle and MUST `close()` to release the underlying stream/process.
 *
 * `makeClientConnection` takes a stream so tests can feed an in-memory transport
 * while production passes an `ndJsonStream` over a spawned bridge process.
 */
export interface OpenSessionOptions {
  readonly systemPrompt?: SystemPrompt
  readonly meta?: Record<string, unknown>
}

export interface AcpClientConnectionValue {
  initialize(): Promise<InitializeResponse>
  /** Create a session and return its id. */
  newSession(cwd: string): Promise<string>
  /** Open a fresh session, selecting the requested model only over an advertised protocol. */
  openSession?(
    cwd: string,
    model?: string,
    options?: OpenSessionOptions,
  ): Promise<{ sessionID: string; model?: string; availableModels?: string[] }>
  /** Load an existing session; the original request owns the resumed SID. */
  loadSession(cwd: string, sessionId: string): Promise<void>
  /** Send one prompt and retain its actual connection-local request identity. */
  prompt(sessionId: string, prompt: string): Promise<PromptResult>
  /** Request cancellation of the in-flight turn (a notification). */
  cancel(sessionId: string): Promise<void>
  /** Close the underlying stream / release the process. */
  close(): Promise<void>
}

export function makeClientConnection(
  stream: Stream,
  handlers: { onUpdate: UpdateHandler; requestPermission: PermissionHandler; readTextFile?: ReadTextFileHandler },
): AcpClientConnectionValue {
  const readTextFile = handlers.readTextFile
  const reader = stream.readable.getReader()
  const writer = stream.writable.getWriter()
  const shutdown = Promise.withResolvers<void>()
  const closedError = new Error("ACP connection closed")
  let pending: PromptScope | undefined
  let closing: Promise<void> | undefined
  const observed: Stream = {
    writable: new WritableStream<AnyMessage>({
      write: async (message) => {
        if (
          pending?.active &&
          "method" in message &&
          message.method === "session/prompt" &&
          "id" in message &&
          (typeof message.id === "number" || typeof message.id === "string")
        ) {
          const params = message.params
          if (
            typeof params === "object" &&
            params !== null &&
            "sessionId" in params &&
            params.sessionId === pending.sessionID
          )
            pending.requestID = message.id
        }
        await Promise.race([
          writer.write(message),
          shutdown.promise.then(() => {
            throw closedError
          }),
        ])
      },
    }),
    readable: new ReadableStream<AnyMessage>(
      {
        pull: async (controller) => {
          try {
            const next = await Promise.race([
              reader.read(),
              shutdown.promise.then(() => {
                throw closedError
              }),
            ])
            if (next.done) {
              if (pending) pending.active = false
              controller.close()
              return
            }
            if (
              pending &&
              pending.requestID !== undefined &&
              !("method" in next.value) &&
              next.value.id === pending.requestID
            )
              pending.active = false
            controller.enqueue(next.value)
          } catch (error) {
            if (pending) pending.active = false
            controller.error(error)
          }
        },
      },
      { highWaterMark: 0 },
    ),
  }
  const conn = new ClientSideConnection(
    (): Client => ({
      sessionUpdate: async (params) => {
        const owner = pending
        if (!owner?.active || owner.requestID === undefined || params.sessionId !== owner.sessionID) return
        // The SDK dispatches notifications without awaiting their handlers. Retain
        // accepted updates in wire order so the prompt result cannot overtake text.
        owner.updates = owner.updates.then(() => handlers.onUpdate(params))
        await owner.updates
      },
      requestPermission: async (params) => {
        const owner = pending
        if (!owner?.active || owner.requestID === undefined || params.sessionId !== owner.sessionID)
          return { outcome: { outcome: "cancelled" } }
        const response = await handlers.requestPermission(params)
        if (pending !== owner || !owner.active) return { outcome: { outcome: "cancelled" } }
        return response
      },
      ...(readTextFile
        ? {
            readTextFile: async (params: ReadTextFileRequest) => {
              const owner = pending
              if (!owner?.active || owner.requestID === undefined || params.sessionId !== owner.sessionID)
                throw new Error("ACP file read has no owning prompt")
              const response = await readTextFile(params)
              if (pending !== owner || !owner.active) throw new Error("ACP file read prompt ended")
              return response
            },
          }
        : {}),
    }),
    observed,
  )
  return {
    initialize: () =>
      conn.initialize({
        protocolVersion: 1,
        clientInfo: { name: "Omnixa", version: "1.0" },
        ...(readTextFile ? { clientCapabilities: { fs: { readTextFile: true } } } : {}),
      }),
    newSession: async (cwd) => (await conn.newSession({ cwd, mcpServers: [] })).sessionId,
    openSession: async (cwd, model, options) => {
      const session = await conn.newSession({
        cwd,
        mcpServers: [],
        ...(options?.systemPrompt ? { systemPrompt: options.systemPrompt } : {}),
        ...(options?.meta ? { _meta: options.meta } : {}),
      })
      const sessionId = session.sessionId
      const legacyModels = Schema.decodeUnknownOption(LegacySessionModels)(session)
      const models =
        legacyModels._tag === "Some" ? legacyModels.value.models.availableModels.map((item) => item.modelId) : undefined
      const option = session.configOptions?.find((item) => item.category === "model" && item.type === "select")
      const current =
        AcpUpdate.selectedModel(session.configOptions, models) ??
        (legacyModels._tag === "Some" ? legacyModels.value.models.currentModelId : undefined)
      if (!model || model === current) return { sessionID: sessionId, model: current, availableModels: models }
      if (option) {
        const result = await conn.setSessionConfigOption({ sessionId, configId: option.id, value: model })
        if (AcpUpdate.selectedModel(result.configOptions, models) !== model)
          throw new Error("ACP model was not applied")
        return { sessionID: sessionId, model, availableModels: models }
      }
      if (models?.includes(model)) {
        await conn.request("session/set_model", { sessionId, modelId: model })
        return { sessionID: sessionId, model, availableModels: models }
      }
      throw new Error("ACP model selection unavailable")
    },
    loadSession: async (cwd, sessionId) => {
      await conn.loadSession({ sessionId, cwd, mcpServers: [] })
    },
    prompt: async (sessionId, prompt) => {
      // Updates carry no prompt request ID, so this connection owns one pending prompt.
      if (pending) throw new Error("ACP connection already has a pending prompt")
      if (closing) throw new Error("ACP connection is closing")
      const current: PromptScope = { sessionID: sessionId, active: true, updates: Promise.resolve() }
      pending = current
      try {
        const response = await conn.prompt({ sessionId, prompt: [{ type: "text", text: prompt }] })
        await current.updates
        if (current.requestID === undefined) throw new Error("ACP prompt has no observed wire request identity")
        const legacyUserMessage = Schema.decodeUnknownOption(LegacyPromptUserMessage)(response)
        return {
          stopReason: response.stopReason,
          ...(response.usage ? { usage: response.usage } : {}),
          sessionID: current.sessionID,
          requestID: current.requestID,
          ...(legacyUserMessage._tag === "Some" ? { userMessageID: legacyUserMessage.value.userMessageId } : {}),
        }
      } finally {
        if (pending === current) pending = undefined
      }
    },
    cancel: async (sessionId) => {
      if (pending?.sessionID === sessionId) pending.active = false
      // Send cancellation through the already-owned transport writer. The SDK
      // serializes notifications behind its request queue, which can be closed
      // with the in-flight prompt before a queued cancel reaches an ACP agent.
      await Promise.race([
        writer.write({
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId },
        } satisfies AnyMessage),
        shutdown.promise.then(() => {
          throw closedError
        }),
      ])
    },
    close: () => {
      if (closing) return closing
      if (pending) pending.active = false
      closing = (async () => {
        shutdown.resolve()
        // Pending writes may need process teardown. Let the SDK observe shutdown
        // before releasing the reader so pending calls get the connection error.
        void writer.abort(closedError).catch(() => {})
        writer.releaseLock()
        await conn.closed
        // ndJsonStream drains stdout until process exit. Cancelling its decoded
        // stream would make the SDK log valid late frames as malformed JSON.
        reader.releaseLock()
      })()
      return closing
    },
  }
}
