export * as IsolatedSession from "./isolated-session"

import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"

export interface Transport {
  stdin: { write(bytes: Uint8Array): Promise<void> }
  stdout: AsyncIterable<Uint8Array>
  exited: Promise<{ code: number | null; signal: string | null }>
  terminate(reason: string): Promise<void>
}
export interface HostOperation {
  service: string
  method: string
}
export interface Context {
  inflight: string
  origin: Readonly<PluginHostProtocol.JsonObject>
  permissions: readonly string[]
  deadline: number
  signal: AbortSignal
}
export interface Contribution {
  dispose(): void | Promise<void>
}
export interface Options {
  instance: string
  hello: PluginHostProtocol.Hello
  transport: Transport
  host: {
    allow(request: PluginHostProtocol.HostRequest, context?: Context): boolean
    handle(request: PluginHostProtocol.HostRequest, context: Context): Promise<PluginHostProtocol.Json>
  }
  register(input: PluginHostProtocol.Registration, context: { signal: AbortSignal }): Promise<Contribution>
  onFence(reason: string): void
  onDiscard?(reason: string): void
  timeouts?: { handshakeMs?: number; heartbeatMs?: number; requestMs?: number; disposeMs?: number }
}
export type FenceReason =
  | "disable"
  | "revoke"
  | "uninstall"
  | "upgrade"
  | "restore"
  | "reconnect"
  | "capability"
  | "hard"
export interface CallOptions {
  signal?: AbortSignal
  timeoutMs?: number
  host?: readonly HostOperation[]
  /** Only the trusted RPC adapter supplies this validated scope; it is never taken from a child frame. */
  rpc?: { rpcID: string; method: string }
}
export class Unavailable extends Error {
  constructor(readonly code = "unavailable") {
    super("isolated operation unavailable")
    this.name = "IsolatedUnavailable"
  }
}
export class RemoteError extends Error {
  constructor(
    readonly type: string,
    readonly data?: PluginHostProtocol.Json,
  ) {
    super("isolated operation failed")
    this.name = "IsolatedRemoteError"
  }
}
interface Scope {
  kind: "call" | "attempt" | "host"
  origin: Readonly<PluginHostProtocol.JsonObject>
  deadline: number
  permissions: readonly string[]
  callbacks: readonly string[]
  host: readonly HostOperation[]
  controller: AbortController
  timer?: ReturnType<typeof setTimeout>
}
interface Pending {
  inflight: string
  callback: boolean
  ownScope: boolean
  dispatched: boolean
  resolve(value: PluginHostProtocol.Json): void
  reject(error: Error): void
  cleanup(): void
  timer: ReturnType<typeof setTimeout>
}
interface Incoming {
  controller: AbortController
  inflight?: string
  timer: ReturnType<typeof setTimeout>
  settled: Promise<void>
}
type Message<F = PluginHostProtocol.Frame> = F extends PluginHostProtocol.Frame
  ? Omit<F, "v" | "id" | "instance">
  : never

/** Owns one already sealed process. Its transport never executes untrusted code in this process. */
export function create(options: Options) {
  const hello = structuredClone(options.hello)
  const ready = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<{ reason: string; forced: boolean }>()
  void ready.promise.catch(() => {})
  const maximum = { handshakeMs: 10000, heartbeatMs: 15000, requestMs: 30000, disposeMs: 2000 }
  const timeouts = { ...maximum, ...options.timeouts }
  for (const key of ["handshakeMs", "heartbeatMs", "requestMs", "disposeMs"] as const) {
    if (!Number.isSafeInteger(timeouts[key]) || timeouts[key] <= 0 || timeouts[key] > maximum[key])
      throw new Unavailable("invalid_timeout")
  }
  const decoder = new PluginHostProtocol.FrameDecoder(hello.limits.frameBytes)
  const scopes = new Map<string, Scope>()
  const retired = new Map<string, number>()
  const pending = new Map<string, Pending>()
  const incoming = new Map<string, Incoming>()
  const registrations = new Map<string, { input: PluginHostProtocol.Registration; contribution: Contribution }>()
  const callbacks = new Map<string, string>()
  const seenContributions = new Set<string>()
  const seenCallbacks = new Set<string>()
  const registering = new Set<string>()
  const registeringCallbacks = new Set<string>()
  const disposed = new WeakMap<Contribution, Promise<void>>()
  const timestamps: number[] = []
  let phase: "starting" | "active" | "draining" | "teardown" | "closed" = "starting"
  let setup = false
  let fenced = false
  let hostSequence = 0
  let childSequence = 0
  let writes = 0
  let tail = Promise.resolve()
  let heartbeat = Date.now()
  let drainTimer: ReturnType<typeof setTimeout> | undefined
  let forceStop: ((reason: string) => void) | undefined
  const startupTimer = setTimeout(() => hard("handshake_timeout"), timeouts.handshakeMs)
  const heartbeatTimer = setInterval(
    () => {
      if ((phase === "active" || phase === "draining") && Date.now() - heartbeat >= timeouts.heartbeatMs)
        hard("heartbeat_timeout")
    },
    Math.min(hello.limits.heartbeatIntervalMs, timeouts.heartbeatMs),
  )
  startupTimer.unref()
  heartbeatTimer.unref()

  function send(message: Message) {
    if (phase === "closed" || writes >= 16 || hostSequence >= Number.MAX_SAFE_INTEGER)
      return Promise.reject(new Unavailable("transport_backpressure"))
    const frame = {
      ...message,
      v: 1,
      instance: options.instance,
      id: "h-" + ++hostSequence,
    } as PluginHostProtocol.Frame
    const bytes = PluginHostProtocol.encodeFrame(frame)
    if (bytes.byteLength - 4 > hello.limits.frameBytes) throw new PluginHostProtocol.ProtocolViolation("frame_size")
    writes++
    const written = tail.then(() => {
      // A slow pipe can keep an invocation queued across withdrawal or Attempt completion.
      // Only a still-live captured callback may start dispatch during drain.
      if (phase === "closed" || (phase === "teardown" && frame.type !== "dispose" && frame.type !== "cancel")) return
      if (frame.type === "callback.request" || frame.type === "contribution.invoke") {
        const item = pending.get(frame.id)
        if (!item) return
        const registered =
          frame.type === "callback.request"
            ? callbacks.has(frame.payload.callbackID)
            : registrations.has(frame.payload.contributionID)
        if (!registered) return complete(frame.id, new Unavailable("stale_target"))
        if (!scopeFor(item.inflight)) return complete(frame.id, new Unavailable())
        item.dispatched = true
      }
      return options.transport.stdin.write(bytes)
    })
    tail = written.catch(() => {})
    return written.finally(() => {
      writes--
    })
  }
  function discard(reason: string) {
    options.onDiscard?.(reason)
  }
  function rate() {
    const now = Date.now()
    while (timestamps.length && timestamps[0] <= now - 1000) timestamps.shift()
    if (timestamps.length >= hello.limits.requestsPerSecond) return false
    timestamps.push(now)
    return true
  }
  function available() {
    return pending.size + incoming.size < hello.limits.inflight
  }
  function context(id: string, scope: Scope, signal = scope.controller.signal): Context {
    return {
      inflight: id,
      origin: scope.origin,
      get deadline() {
        return scope.deadline
      },
      permissions: scope.permissions,
      signal,
    }
  }
  function scopeFor(id: string) {
    const scope = scopes.get(id)
    if (!scope || scope.deadline <= Date.now() || scope.controller.signal.aborted) return undefined
    return scope
  }
  function newScope(
    kind: Scope["kind"],
    origin: PluginHostProtocol.JsonObject,
    deadline: number,
    host: readonly HostOperation[],
    allowedCallbacks: readonly string[] = [],
  ) {
    if (phase !== "active" || scopes.size >= hello.limits.inflight) throw new Unavailable()
    const id = randomUUID()
    const scope: Scope = {
      kind,
      origin: Object.freeze(origin),
      deadline,
      permissions: Object.freeze([...hello.capabilities]),
      callbacks: [...allowedCallbacks],
      host: structuredClone(host),
      controller: new AbortController(),
    }
    scopes.set(id, scope)
    if (kind === "attempt") scope.timer = setTimeout(() => endScope(id), Math.max(0, deadline - Date.now()))
    scope.timer?.unref()
    return id
  }
  function endScope(id: string) {
    const scope = scopes.get(id)
    if (!scope) return
    scopes.delete(id)
    const now = Date.now()
    for (const [key, expiry] of retired) if (expiry <= now || retired.size >= 1024) retired.delete(key)
    if (scope.kind !== "host") retired.set(id, now + 30000)
    if (scope.timer) clearTimeout(scope.timer)
    scope.controller.abort()
    for (const [request, item] of pending) if (item.inflight === id) cancel(request, "scope_closed")
    for (const item of incoming.values()) if (item.inflight === id) item.controller.abort()
    drained()
  }
  function complete(id: string, error?: Error, value: PluginHostProtocol.Json = null) {
    const item = pending.get(id)
    if (!item) return
    pending.delete(id)
    clearTimeout(item.timer)
    item.cleanup()
    if (error) item.reject(error)
    if (!error) item.resolve(value)
    if (item.ownScope) endScope(item.inflight)
    drained()
  }
  function cancel(id: string, code: string) {
    const item = pending.get(id)
    if (!item) return
    if (item.dispatched && (phase === "active" || phase === "draining"))
      void send({ type: "cancel", payload: { requestID: id }, inflight: item.inflight }).catch(() =>
        hard("transport_failed"),
      )
    complete(id, new Unavailable(code))
  }
  function drained() {
    if (phase === "draining" && scopes.size === 0 && pending.size === 0 && incoming.size === 0)
      void teardown("drained", true)
  }
  function notifyFence(reason: string) {
    if (fenced) return true
    fenced = true
    try {
      options.onFence(reason)
      return true
    } catch {
      return false
    }
  }
  function dispose(contribution: Contribution) {
    const previous = disposed.get(contribution)
    if (previous) return previous
    const result = Promise.resolve()
      .then(() => contribution.dispose())
      .catch(() => {
        hard("contribution_dispose_failed")
        throw new Unavailable("contribution_dispose_failed")
      })
    disposed.set(contribution, result)
    return result
  }
  function hard(reason: string) {
    if (phase === "teardown") {
      forceStop?.(reason)
      return
    }
    void teardown(reason, false)
  }
  async function teardown(reason: string, graceful: boolean) {
    if (phase === "teardown" || phase === "closed") return closed.promise
    phase = "teardown"
    notifyFence(reason)
    clearTimeout(startupTimer)
    clearInterval(heartbeatTimer)
    if (drainTimer) clearTimeout(drainTimer)
    ready.reject(new Unavailable(reason))
    for (const [id, item] of pending)
      complete(id, new Unavailable(item.ownScope && !item.dispatched ? "stale_target" : reason))
    for (const id of scopes.keys()) endScope(id)
    retired.clear()
    const operations = [...incoming.values()].map((item) => item.settled)
    for (const item of incoming.values()) {
      clearTimeout(item.timer)
      item.controller.abort()
    }
    incoming.clear()
    callbacks.clear()
    seenCallbacks.clear()
    seenContributions.clear()
    let forced = !graceful
    let closeReason = reason
    let stopping: Promise<void> | undefined
    const stop = () =>
      (stopping ??= options.transport.terminate(closeReason).catch(() => {
        forced = true
      }))
    forceStop = (value) => {
      forced = true
      closeReason = value
      void stop()
    }
    // Hard revocation starts process termination before awaiting host cleanup.
    if (!graceful) void stop()
    const contributions = [...registrations.values()]
    registrations.clear()
    const cleanup = Promise.allSettled([
      ...operations,
      ...contributions.map((entry) => dispose(entry.contribution)),
    ]).then((results) => results.every((result) => result.status === "fulfilled"))
    if (graceful)
      void send({ type: "dispose", payload: { reason, deadline: Date.now() + timeouts.disposeMs } }).catch(() => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    const finished = await Promise.race([
      Promise.all([
        cleanup,
        graceful
          ? options.transport.exited.then(
              () => true,
              () => false,
            )
          : Promise.resolve(true),
      ]).then((results) => results.every(Boolean)),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeouts.disposeMs)
      }),
    ])
    if (timer) clearTimeout(timer)
    if (!finished) forced = true
    await stop()
    phase = "closed"
    forceStop = undefined
    closed.resolve({ reason: closeReason, forced })
    return closed.promise
  }
  function fence(reason: FenceReason) {
    if (reason === "hard") {
      hard(reason)
      return
    }
    if (phase === "closed" || phase === "teardown" || phase === "draining") return
    if (phase === "starting" || !setup) {
      hard(reason)
      return
    }
    phase = "draining"
    if (!notifyFence(reason)) {
      hard("fence_failed")
      return
    }
    const grace = {
      disable: 15000,
      revoke: 5000,
      uninstall: 15000,
      upgrade: 30000,
      restore: 30000,
      reconnect: 5000,
      capability: 5000,
    }[reason]
    const deadline = Date.now() + grace
    for (const [id, scope] of scopes) {
      scope.deadline = Math.min(scope.deadline, deadline)
      if (scope.timer) clearTimeout(scope.timer)
      scope.timer = setTimeout(() => endScope(id), Math.max(0, scope.deadline - Date.now()))
      scope.timer.unref()
    }
    for (const item of incoming.values()) if (!item.inflight) item.controller.abort()
    drainTimer = setTimeout(() => {
      void teardown("drain_timeout", true)
    }, grace)
    drainTimer.unref()
    for (const [id, item] of pending) {
      if (item.ownScope && !item.dispatched) complete(id, new Unavailable("stale_target"))
    }
    drained()
  }
  function respond(frame: PluginHostProtocol.Frame, payload: PluginHostProtocol.Json, inflight = frame.inflight) {
    return send({ type: "result", replyTo: frame.id, ...(inflight ? { inflight } : {}), payload })
  }
  function refuse(frame: PluginHostProtocol.Frame, type: string, inflight = frame.inflight) {
    return send({
      type: "error",
      replyTo: frame.id,
      ...(inflight ? { inflight } : {}),
      payload: { type, message: "isolated request rejected" },
    })
  }
  async function processIncoming(
    frame: Extract<
      PluginHostProtocol.Frame,
      { type: "contribution.register" | "contribution.withdraw" | "host.request" }
    >,
  ) {
    const controller = new AbortController()
    const settled = Promise.withResolvers<void>()
    const item: Incoming = {
      controller,
      inflight: frame.inflight,
      timer: setTimeout(() => {
        controller.abort()
        hard("host_operation_timeout")
      }, timeouts.requestMs),
      settled: settled.promise,
    }
    item.timer.unref()
    incoming.set(frame.id, item)
    let ownScope: string | undefined
    try {
      if (frame.type === "host.request") {
        const scope = frame.inflight ? scopeFor(frame.inflight) : undefined
        if (frame.inflight && !scope) throw new PluginHostProtocol.ProtocolViolation("forged_inflight")
        if (
          scope &&
          !scope.host.some((entry) => entry.service === frame.payload.service && entry.method === frame.payload.method)
        )
          throw new PluginHostProtocol.ProtocolViolation("inflight_scope")
        if (!options.host.allow(frame.payload, scope && context(frame.inflight!, scope))) {
          await refuse(frame, "unsupported")
          return
        }
        if (!scope && phase !== "active") {
          await refuse(frame, "unavailable")
          return
        }
        const id =
          frame.inflight ??
          newScope(
            "host",
            { requestID: frame.id, service: frame.payload.service, method: frame.payload.method },
            Date.now() + timeouts.requestMs,
            [{ service: frame.payload.service, method: frame.payload.method }],
          )
        if (!frame.inflight) {
          ownScope = id
          item.inflight = id
        }
        const admitted = scopeFor(id)!
        const abort = () => controller.abort()
        admitted.controller.signal.addEventListener("abort", abort, { once: true })
        try {
          const result = await options.host.handle(frame.payload, context(id, admitted, controller.signal))
          if (controller.signal.aborted || !scopeFor(id) || phase === "closed" || phase === "teardown") return
          await respond(frame, result, id)
        } finally {
          admitted.controller.signal.removeEventListener("abort", abort)
        }
        return
      }
      if (phase !== "active") {
        await refuse(frame, "unavailable")
        return
      }
      if (frame.type === "contribution.withdraw") {
        const entry = registrations.get(frame.payload.contributionID)
        if (!entry || registering.has(frame.payload.contributionID)) {
          await refuse(frame, "unknown_contribution")
          return
        }
        registrations.delete(frame.payload.contributionID)
        for (const id of entry.input.callbackIDs) callbacks.delete(id)
        await dispose(entry.contribution)
        if (!controller.signal.aborted) await respond(frame, null)
        return
      }
      const registration = frame.payload
      const previous = registrations.get(registration.contributionID)
      if (
        registering.has(registration.contributionID) ||
        (!previous &&
          (seenContributions.has(registration.contributionID) || seenContributions.size + registering.size >= 1024)) ||
        registration.callbackIDs.some((id) => registeringCallbacks.has(id)) ||
        registration.callbackIDs.some(
          (id) => seenCallbacks.has(id) && callbacks.get(id) !== registration.contributionID,
        ) ||
        new Set([...seenCallbacks, ...registeringCallbacks, ...registration.callbackIDs]).size > 4096
      )
        throw new PluginHostProtocol.ProtocolViolation("reused_contribution_identity")
      registering.add(registration.contributionID)
      registration.callbackIDs.forEach((id) => registeringCallbacks.add(id))
      try {
        const contribution = await options.register(registration, { signal: controller.signal })
        let published = false
        try {
          if (controller.signal.aborted || phase !== "active") return
          if (previous) {
            registrations.delete(registration.contributionID)
            for (const id of previous.input.callbackIDs) callbacks.delete(id)
            await dispose(previous.contribution)
            if (controller.signal.aborted || phase !== "active") return
          }
          seenContributions.add(registration.contributionID)
          registration.callbackIDs.forEach((id) => {
            seenCallbacks.add(id)
            callbacks.set(id, registration.contributionID)
          })
          registrations.set(registration.contributionID, { input: registration, contribution })
          published = true
          await respond(frame, null)
        } finally {
          if (!published) await dispose(contribution)
        }
      } finally {
        registering.delete(registration.contributionID)
        registration.callbackIDs.forEach((id) => registeringCallbacks.delete(id))
      }
    } catch (error) {
      if (error instanceof PluginHostProtocol.ProtocolViolation) {
        hard(error.code)
        return
      }
      if (!controller.signal.aborted && (phase === "active" || phase === "draining"))
        await refuse(frame, error instanceof Unavailable ? error.code : "operation_failed", ownScope ?? frame.inflight)
    } finally {
      clearTimeout(item.timer)
      incoming.delete(frame.id)
      if (ownScope) endScope(ownScope)
      settled.resolve()
      drained()
    }
  }
  function receive(frame: PluginHostProtocol.Frame) {
    if (phase === "teardown" || phase === "closed") {
      discard("closed")
      return
    }
    if (frame.instance !== options.instance) throw new PluginHostProtocol.ProtocolViolation("wrong_instance")
    const sequence = /^c-([1-9][0-9]*)$/.exec(frame.id)?.[1]
    const value = sequence ? Number(sequence) : NaN
    if (!Number.isSafeInteger(value) || value <= childSequence) {
      if (frame.replyTo && value <= childSequence) {
        discard("duplicate_response")
        return
      }
      throw new PluginHostProtocol.ProtocolViolation("frame_id_reused")
    }
    childSequence = value
    if (phase === "starting") {
      if (frame.type !== "hello.ack" || frame.replyTo !== "h-1" || !isDeepStrictEqual(frame.payload, hello))
        throw new PluginHostProtocol.ProtocolViolation("handshake_mismatch")
      phase = "active"
      heartbeat = Date.now()
      return
    }
    if (frame.type === "heartbeat") {
      heartbeat = Date.now()
      return
    }
    if (frame.type === "ready") {
      if (phase !== "active" || setup) throw new PluginHostProtocol.ProtocolViolation("unexpected_ready")
      setup = true
      clearTimeout(startupTimer)
      ready.resolve()
      return
    }
    if (
      frame.type === "result" ||
      frame.type === "error" ||
      frame.type === "callback.result" ||
      frame.type === "callback.error"
    ) {
      const item = pending.get(frame.replyTo!)
      if (!item?.dispatched) {
        discard("unmatched_response")
        return
      }
      if (item.inflight !== frame.inflight) throw new PluginHostProtocol.ProtocolViolation("forged_inflight")
      if (!scopeFor(item.inflight)) {
        complete(frame.replyTo!, new Unavailable())
        discard("expired_response")
        return
      }
      if (item.callback !== frame.type.startsWith("callback."))
        throw new PluginHostProtocol.ProtocolViolation("response_type")
      if (frame.type === "error" || frame.type === "callback.error")
        complete(frame.replyTo!, new RemoteError(frame.payload.type, frame.payload.data))
      if (frame.type === "result" || frame.type === "callback.result")
        complete(frame.replyTo!, undefined, frame.payload)
      return
    }
    if (
      frame.type !== "host.request" &&
      frame.type !== "contribution.register" &&
      frame.type !== "contribution.withdraw"
    )
      throw new PluginHostProtocol.ProtocolViolation("wrong_direction")
    // A standalone host request owns one response, never a child-call scope. The peer
    // may observe the response before the transport has finished flushing its write.
    if (frame.inflight && scopes.get(frame.inflight)?.kind === "host")
      throw new PluginHostProtocol.ProtocolViolation("forged_inflight")
    if (frame.inflight && !scopeFor(frame.inflight)) {
      if (scopes.has(frame.inflight) || (retired.get(frame.inflight) ?? 0) > Date.now()) {
        discard("expired_request")
        void refuse(frame, "unavailable").catch(() => hard("transport_failed"))
        return
      }
      throw new PluginHostProtocol.ProtocolViolation("forged_inflight")
    }
    if (!available() || !rate()) {
      void refuse(frame, "rate_limited").catch(() => hard("transport_failed"))
      return
    }
    if (phase !== "active" && (frame.type !== "host.request" || !frame.inflight)) {
      discard("fenced_request")
      void refuse(frame, "unavailable").catch(() => hard("transport_failed"))
      return
    }
    void processIncoming(frame).catch(() => hard("transport_failed"))
  }
  function invoke(message: Message, scopeID: string, ownScope: boolean, input: CallOptions) {
    if (!available() || writes >= 16 || hostSequence >= Number.MAX_SAFE_INTEGER || !rate()) {
      if (ownScope) endScope(scopeID)
      return Promise.reject(new Unavailable("rate_limited"))
    }
    const scope = scopeFor(scopeID)
    if (!scope || input.signal?.aborted) {
      if (ownScope) endScope(scopeID)
      return Promise.reject(new Unavailable())
    }
    const id = "h-" + (hostSequence + 1)
    return new Promise<PluginHostProtocol.Json>((resolve, reject) => {
      const abort = () => cancel(id, "canceled")
      const timeout = Math.min(input.timeoutMs ?? timeouts.requestMs, timeouts.requestMs, scope.deadline - Date.now())
      const timer = setTimeout(() => cancel(id, "timeout"), Math.max(0, timeout))
      timer.unref()
      pending.set(id, {
        inflight: scopeID,
        callback: message.type === "callback.request",
        ownScope,
        dispatched: false,
        resolve,
        reject,
        timer,
        cleanup: () => input.signal?.removeEventListener("abort", abort),
      })
      input.signal?.addEventListener("abort", abort, { once: true })
      try {
        void send({ ...message, inflight: scopeID } as Message).catch(() => hard("transport_failed"))
      } catch {
        complete(id, new Unavailable("invalid_payload"))
      }
    })
  }
  async function callback(
    callbackID: string,
    input: PluginHostProtocol.Json,
    call: CallOptions & { attempt?: string } = {},
  ) {
    if (call.timeoutMs !== undefined && (!Number.isSafeInteger(call.timeoutMs) || call.timeoutMs <= 0))
      throw new Unavailable("invalid_timeout")
    if (!setup || (phase !== "active" && phase !== "draining")) return Promise.reject(new Unavailable())
    const attempt = call.attempt ? scopeFor(call.attempt) : undefined
    if (call.attempt && (!attempt || attempt.kind !== "attempt" || !attempt.callbacks.includes(callbackID)))
      return Promise.reject(new Unavailable("stale_attempt"))
    if (!attempt && (phase !== "active" || !callbacks.has(callbackID))) return Promise.reject(new Unavailable())
    const id =
      call.attempt ??
      newScope(
        "call",
        { callbackID, ...(call.rpc ? { ...call.rpc, input: structuredClone(input) } : {}) },
        Date.now() + Math.min(call.timeoutMs ?? timeouts.requestMs, timeouts.requestMs),
        call.host ?? [],
      )
    return invoke({ type: "callback.request", payload: { callbackID, input } }, id, !attempt, call)
  }
  async function contribution(
    contributionID: string,
    operation: string,
    input: PluginHostProtocol.Json,
    call: CallOptions = {},
  ) {
    if (call.timeoutMs !== undefined && (!Number.isSafeInteger(call.timeoutMs) || call.timeoutMs <= 0))
      throw new Unavailable("invalid_timeout")
    if (!setup || phase !== "active" || !registrations.has(contributionID)) return Promise.reject(new Unavailable())
    const id = newScope(
      "call",
      { contributionID, operation },
      Date.now() + Math.min(call.timeoutMs ?? timeouts.requestMs, timeouts.requestMs),
      call.host ?? [],
    )
    return invoke({ type: "contribution.invoke", payload: { contributionID, operation, input } }, id, true, call)
  }
  function beginAttempt(input: {
    sessionID: string
    attemptID: string
    callbackIDs: readonly string[]
    host?: readonly HostOperation[]
    deadline: number
  }) {
    if (
      !setup ||
      phase !== "active" ||
      !input.sessionID ||
      !input.attemptID ||
      !Number.isSafeInteger(input.deadline) ||
      input.deadline <= Date.now() ||
      input.deadline - Date.now() > 2147483647 ||
      input.callbackIDs.some((id) => !callbacks.has(id))
    )
      throw new Unavailable("stale_attempt")
    const id = newScope(
      "attempt",
      { sessionID: input.sessionID, attemptID: input.attemptID },
      input.deadline,
      input.host ?? [],
      input.callbackIDs,
    )
    return { id, context: context(id, scopes.get(id)!), close: () => endScope(id) }
  }
  try {
    void send({ type: "hello", payload: hello }).catch(() => hard("transport_failed"))
  } catch {
    hard("invalid_hello")
  }
  function transportEnded(reason: string) {
    if (phase !== "teardown" && phase !== "closed") hard(reason)
  }
  void (async () => {
    try {
      for await (const chunk of options.transport.stdout) decoder.accept(chunk, receive)
      decoder.end()
      transportEnded("transport_closed")
    } catch (error) {
      hard(error instanceof PluginHostProtocol.ProtocolViolation ? error.code : "transport_failed")
    }
  })()
  void options.transport.exited.then(
    () => transportEnded("process_exit"),
    () => hard("process_exit"),
  )
  return {
    ready: ready.promise,
    closed: closed.promise,
    phase: () => phase,
    active: () => setup && phase === "active",
    callback,
    contribution,
    beginAttempt,
    fence,
    teardown: (reason = "shutdown") => teardown(reason, false),
  }
}
