export * as IsolatedChild from "./isolated-child"

import { pathToFileURL } from "node:url"
import { AsyncLocalStorage } from "node:async_hooks"
import { Failure } from "@omnixa/plugin/isolated"
import type { Callback, Context, Host, Json, JsonObject, Registration, RequestOptions } from "@omnixa/plugin/isolated"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"

type Message<F = PluginHostProtocol.Frame> = F extends PluginHostProtocol.Frame
  ? Omit<F, "v" | "instance" | "id">
  : never
interface Pending {
  readonly kind: "host" | "registration" | "withdraw"
  readonly inflight?: string
  readonly resolve: (value: Json) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly cleanup: () => void
}
interface Incoming {
  readonly inflight: string
  readonly controller: AbortController
}
interface LocalRegistration {
  readonly callbacks: ReadonlyMap<string, string>
}

/** Trusted child runtime. The production bootstrap seals the process before calling this function. */
export function run(entry: string) {
  const done = Promise.withResolvers<void>()
  const decoder = new PluginHostProtocol.FrameDecoder()
  const pending = new Map<string, Pending>()
  const incoming = new Map<string, Incoming>()
  const callbacks = new Map<string, Callback>()
  const callScope = new AsyncLocalStorage<{ inflight: string; signal: AbortSignal }>()
  const registrations = new Map<string, LocalRegistration>()
  const disposers: (() => void | Promise<void>)[] = []
  const timestamps: number[] = []
  const state: {
    phase: "hello" | "setting" | "active" | "closing" | "closed"
    instance?: string
    hello?: PluginHostProtocol.Hello
    hostSequence: number
    sequence: number
    contribution: number
    callback: number
    writes: number
    tail: Promise<void>
    heartbeat?: ReturnType<typeof setInterval>
  } = { phase: "hello", hostSequence: 0, sequence: 0, contribution: 0, callback: 0, writes: 0, tail: Promise.resolve() }
  const startup = setTimeout(() => fail("handshake_timeout"), 10000)
  startup.unref()

  async function send(message: Message) {
    if (!state.instance || state.phase === "closed" || state.writes >= 16 || state.sequence >= Number.MAX_SAFE_INTEGER)
      throw new Failure("unavailable")
    const bytes = PluginHostProtocol.encodeFrame({
      ...message,
      v: 1,
      instance: state.instance,
      id: "c-" + ++state.sequence,
    } as PluginHostProtocol.Frame)
    if (bytes.byteLength - 4 > (state.hello?.limits.frameBytes ?? PluginHostProtocol.limits.frameBytes))
      throw new PluginHostProtocol.ProtocolViolation("frame_size")
    state.writes++
    const written = state.tail.then(
      () =>
        new Promise<void>((resolve, reject) => {
          process.stdout.write(bytes, (error) => (error ? reject(new Failure("transport_failed")) : resolve()))
        }),
    )
    state.tail = written.catch(() => {})
    try {
      await written
    } finally {
      state.writes--
    }
  }
  function finish(error?: Error) {
    if (state.phase === "closed") return
    state.phase = "closed"
    clearTimeout(startup)
    if (state.heartbeat) clearInterval(state.heartbeat)
    for (const [id] of pending) settle(id, new Failure("unavailable"))
    for (const item of incoming.values()) item.controller.abort()
    incoming.clear()
    callbacks.clear()
    registrations.clear()
    if (error) done.reject(error)
    if (!error) done.resolve()
  }
  function fail(code: string) {
    finish(new PluginHostProtocol.ProtocolViolation(code))
  }
  function settle(id: string, error?: Error, value: Json = null) {
    const item = pending.get(id)
    if (!item) return
    pending.delete(id)
    clearTimeout(item.timer)
    item.cleanup()
    if (error) item.reject(error)
    if (!error) item.resolve(value)
  }
  function available() {
    return state.phase === "setting" || state.phase === "active"
  }
  function isClosed() {
    return state.phase === "closed"
  }
  function rate() {
    const now = Date.now()
    while (timestamps.length && timestamps[0] <= now - 1000) timestamps.shift()
    if (timestamps.length >= state.hello!.limits.requestsPerSecond) return false
    timestamps.push(now)
    return true
  }
  function request(message: Message, kind: Pending["kind"], options: RequestOptions = {}, inflight?: string) {
    if (
      !available() ||
      options.signal?.aborted ||
      pending.size + incoming.size >= state.hello!.limits.inflight ||
      !rate()
    )
      return Promise.reject(new Failure("unavailable"))
    if (
      options.timeoutMs !== undefined &&
      (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0 || options.timeoutMs > 30000)
    )
      return Promise.reject(new Failure("invalid_timeout"))
    const id = "c-" + (state.sequence + 1)
    return new Promise<Json>((resolve, reject) => {
      const abort = () => settle(id, new Failure("canceled"))
      const timer = setTimeout(() => settle(id, new Failure("timeout")), options.timeoutMs ?? 30000)
      timer.unref()
      pending.set(id, {
        kind,
        inflight,
        resolve,
        reject,
        timer,
        cleanup: () => options.signal?.removeEventListener("abort", abort),
      })
      options.signal?.addEventListener("abort", abort, { once: true })
      void send({ ...message, ...(inflight ? { inflight } : {}) } as Message).catch((error: unknown) => {
        settle(id, new Failure("invalid_payload"))
        if (!(error instanceof PluginHostProtocol.ProtocolViolation)) fail("transport_failed")
      })
    })
  }
  function host(inflight?: string, signal?: AbortSignal): Host {
    return Object.freeze({
      request(service: string, method: string, input: Json, options: RequestOptions = {}) {
        const scope = inflight && signal ? { inflight, signal } : callScope.getStore()
        const combined =
          scope && options.signal ? AbortSignal.any([scope.signal, options.signal]) : (scope?.signal ?? options.signal)
        return request(
          { type: "host.request", payload: { service, method, input } },
          "host",
          { ...options, signal: combined },
          scope?.inflight,
        )
      },
    })
  }
  async function register(
    kind: string,
    definition: JsonObject,
    handlers: Readonly<Record<string, Callback>> = {},
  ): Promise<Registration> {
    if (!available() || state.contribution >= 1024) throw new Failure("unavailable")
    PluginHostProtocol.assertJson(definition)
    if (
      !definition ||
      typeof definition !== "object" ||
      Array.isArray(definition) ||
      Object.hasOwn(definition, "callbacks") ||
      (Object.getPrototypeOf(handlers) !== Object.prototype && Object.getPrototypeOf(handlers) !== null)
    )
      throw new Failure("invalid_definition")
    // oxlint-disable-next-line no-restricted-globals -- Own keys including symbols must be enumerated so non-string handlers are rejected, not silently ignored.
    const entries = Reflect.ownKeys(handlers).map((name) => {
      const handler: TypedPropertyDescriptor<Callback> | undefined = Object.getOwnPropertyDescriptor(handlers, name)
      if (
        typeof name !== "string" ||
        !name ||
        name.length > 128 ||
        /[\u0000-\u001f\u007f]/.test(name) ||
        ["__proto__", "constructor", "prototype"].includes(name) ||
        !handler ||
        !("value" in handler) ||
        !handler.enumerable ||
        typeof handler.value !== "function"
      )
        throw new Failure("invalid_callback")
      return [name, handler.value] as const
    })
    if (state.callback + entries.length > 4096) throw new Failure("unavailable")
    const id = "contribution-" + ++state.contribution
    const assigned = entries.map(([name, callback]) => {
      const callbackID = "callback-" + ++state.callback
      callbacks.set(callbackID, callback)
      return [name, callbackID] as const
    })
    const local: LocalRegistration = { callbacks: new Map(assigned) }
    registrations.set(id, local)
    const remove = () => {
      registrations.delete(id)
      local.callbacks.forEach((callbackID) => callbacks.delete(callbackID))
    }
    try {
      await request(
        {
          type: "contribution.register",
          payload: {
            contributionID: id,
            kind,
            definition: { ...definition, callbacks: Object.fromEntries(assigned) },
            callbackIDs: assigned.map(([, callbackID]) => callbackID),
          },
        },
        "registration",
      )
    } catch (error) {
      remove()
      throw error
    }
    let withdrawal: Promise<void> | undefined
    return Object.freeze({
      id,
      withdraw() {
        withdrawal ??= (async () => {
          await request({ type: "contribution.withdraw", payload: { contributionID: id } }, "withdraw")
          remove()
        })()
        return withdrawal
      },
    })
  }
  async function setup(frame: Extract<PluginHostProtocol.Frame, { type: "hello" | "hello.ack" }>) {
    state.instance = frame.instance
    state.hello = structuredClone(frame.payload)
    state.phase = "setting"
    await send({ type: "hello.ack", replyTo: frame.id, payload: state.hello })
    if (!available()) return
    state.heartbeat = setInterval(() => {
      if (available()) void send({ type: "heartbeat", payload: {} }).catch(() => fail("transport_failed"))
    }, state.hello.limits.heartbeatIntervalMs)
    state.heartbeat.unref()
    const context: Context = Object.freeze({
      identity: Object.freeze({
        packageID: state.hello.packageID,
        serverID: state.hello.serverID,
        digest: state.hello.digest,
        activationGeneration: state.hello.activationGeneration,
        location: Object.freeze({ ...state.hello.location }),
        capabilities: Object.freeze([...state.hello.capabilities]),
      }),
      host: host(),
      register,
      onDispose(dispose: () => void | Promise<void>) {
        if (!available() || disposers.length >= 1024 || typeof dispose !== "function") throw new Failure("unavailable")
        disposers.push(dispose)
      },
    })
    const plugin: { default?: unknown } = await import(pathToFileURL(entry).href)
    if (!available()) return
    if (typeof plugin.default !== "function") throw new Failure("invalid_plugin")
    await plugin.default(context)
    if (!available()) return
    state.phase = "active"
    await send({ type: "ready", payload: {} })
    clearTimeout(startup)
  }
  async function invoke(
    frame: Extract<PluginHostProtocol.Frame, { type: "callback.request" | "contribution.invoke" }>,
  ) {
    if (state.phase !== "active") throw new PluginHostProtocol.ProtocolViolation("not_ready")
    const callbackID =
      frame.type === "callback.request"
        ? frame.payload.callbackID
        : registrations.get(frame.payload.contributionID)?.callbacks.get(frame.payload.operation)
    const callback = callbackID ? callbacks.get(callbackID) : undefined
    const callbackResponse = frame.type === "callback.request"
    const reply = { replyTo: frame.id, inflight: frame.inflight }
    const reject = (payload: PluginHostProtocol.Failure) =>
      send({ ...reply, type: callbackResponse ? "callback.error" : "error", payload })
    if (!callback || pending.size + incoming.size >= state.hello!.limits.inflight) {
      await reject({ type: callback ? "rate_limited" : "unknown_callback", message: "isolated operation unavailable" })
      return
    }
    const controller = new AbortController()
    incoming.set(frame.id, { inflight: frame.inflight!, controller })
    try {
      const result = await callScope.run({ inflight: frame.inflight!, signal: controller.signal }, () =>
        callback(
          frame.payload.input,
          Object.freeze({ signal: controller.signal, host: host(frame.inflight, controller.signal) }),
        ),
      )
      if (!controller.signal.aborted && incoming.has(frame.id) && state.phase === "active")
        await send({ ...reply, type: callbackResponse ? "callback.result" : "result", payload: result })
    } catch (error) {
      if (!controller.signal.aborted && incoming.has(frame.id) && state.phase === "active") await reject(failure(error))
    } finally {
      incoming.delete(frame.id)
      controller.abort()
    }
  }
  async function dispose(deadline: number) {
    if (state.phase === "closing" || state.phase === "closed") return
    state.phase = "closing"
    clearTimeout(startup)
    if (state.heartbeat) clearInterval(state.heartbeat)
    for (const [id] of pending) settle(id, new Failure("unavailable"))
    for (const item of incoming.values()) item.controller.abort()
    incoming.clear()
    const timer = setTimeout(() => finish(), Math.max(0, Math.min(deadline - Date.now(), 2000)))
    try {
      for (const cleanup of disposers.splice(0).reverse()) {
        if (isClosed()) return
        await cleanup()
      }
      finish()
    } catch {
      fail("dispose_failed")
    } finally {
      clearTimeout(timer)
    }
  }
  function receive(frame: PluginHostProtocol.Frame) {
    if (state.phase === "closed") return
    const sequence = /^h-([1-9][0-9]*)$/.exec(frame.id)?.[1]
    const value = sequence ? Number(sequence) : NaN
    if (!Number.isSafeInteger(value) || value <= state.hostSequence) {
      if (frame.replyTo && value <= state.hostSequence) return
      throw new PluginHostProtocol.ProtocolViolation("frame_id_reused")
    }
    state.hostSequence = value
    if (state.phase === "hello") {
      if (frame.type !== "hello" || frame.id !== "h-1") throw new PluginHostProtocol.ProtocolViolation("expected_hello")
      void setup(frame).catch(() => fail("setup_failed"))
      return
    }
    if (frame.instance !== state.instance) throw new PluginHostProtocol.ProtocolViolation("wrong_instance")
    if (frame.type === "result" || frame.type === "error") {
      const item = pending.get(frame.replyTo!)
      if (!item) return
      if (
        item.kind === "host"
          ? item.inflight
            ? frame.inflight !== item.inflight
            : frame.type === "result" && !frame.inflight
          : frame.inflight !== undefined
      )
        throw new PluginHostProtocol.ProtocolViolation("wrong_inflight")
      if (frame.type === "error") settle(frame.replyTo!, new Failure(frame.payload.type, frame.payload.data))
      if (frame.type === "result") settle(frame.replyTo!, undefined, frame.payload)
      return
    }
    if (frame.type === "callback.request" || frame.type === "contribution.invoke") {
      void invoke(frame).catch(() => fail("callback_failed"))
      return
    }
    if (frame.type === "cancel") {
      const item = incoming.get(frame.payload.requestID)
      if (!item) return
      if (item.inflight !== frame.inflight) throw new PluginHostProtocol.ProtocolViolation("wrong_inflight")
      incoming.delete(frame.payload.requestID)
      item.controller.abort()
      return
    }
    if (frame.type === "dispose") {
      void dispose(frame.payload.deadline)
      return
    }
    throw new PluginHostProtocol.ProtocolViolation("wrong_direction")
  }
  void (async () => {
    try {
      for await (const chunk of process.stdin) {
        decoder.accept(Buffer.from(chunk), receive)
        if (state.phase === "closed") return
      }
      decoder.end()
      if (state.phase !== "closed") fail("transport_closed")
    } catch {
      fail("protocol_failed")
    }
  })()
  process.stdout.on("error", () => fail("transport_failed"))
  return done.promise
}

function failure(error: unknown): PluginHostProtocol.Failure {
  // Bundled external consumers have their own Failure constructor. Read only its public data fields.
  if (
    error &&
    typeof error === "object" &&
    Object.getOwnPropertyDescriptor(error, "name")?.value === "IsolatedFailure"
  ) {
    const type: unknown = Object.getOwnPropertyDescriptor(error, "type")?.value
    const data: unknown = Object.getOwnPropertyDescriptor(error, "data")?.value
    if (typeof type === "string" && type.length > 0 && type.length <= 128 && !/[\u0000-\u001f\u007f]/.test(type)) {
      try {
        if (data !== undefined) PluginHostProtocol.assertJson(data)
        return { type, message: "isolated operation failed", ...(data === undefined ? {} : { data }) }
      } catch {
        /* Invalid declared failure data becomes an ordinary failed operation. */
      }
    }
  }
  return { type: "operation_failed", message: "isolated operation failed" }
}
