import { expect, test } from "bun:test"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { IsolatedSession } from "../../src/plugin/isolated-session"

class Mailbox<T> implements AsyncIterableIterator<T> {
  private readonly items: T[] = []
  private readonly waiters: ((value: IteratorResult<T>) => void)[] = []
  private done = false
  push(value: T) {
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter({ value, done: false })
      return
    }
    this.items.push(value)
  }
  finish() {
    this.done = true
    this.waiters.splice(0).forEach((resolve) => resolve({ value: undefined, done: true }))
  }
  next(): Promise<IteratorResult<T>> {
    if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false })
    if (this.done) return Promise.resolve({ value: undefined, done: true })
    return new Promise((resolve) => this.waiters.push(resolve))
  }
  [Symbol.asyncIterator]() {
    return this
  }
}

function pair(overrides: Partial<Pick<IsolatedSession.Options, "host" | "register" | "timeouts">> = {}) {
  const output = new Mailbox<Uint8Array>()
  const sent = new Mailbox<PluginHostProtocol.Frame>()
  const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>()
  const decoder = new PluginHostProtocol.FrameDecoder()
  const state = {
    sequence: 0,
    calls: 0,
    disposed: 0,
    terminations: 0,
    fences: [] as string[],
    discards: [] as string[],
  }
  const hello: PluginHostProtocol.Hello = {
    protocol: PluginHostProtocol.protocol,
    packageID: "test.pkg",
    serverID: "test.server",
    digest: "a".repeat(64),
    activationGeneration: "generation",
    location: { directory: "/target" },
    capabilities: ["server.rpc"],
    limits: {
      frameBytes: PluginHostProtocol.limits.frameBytes,
      inflight: 8,
      requestsPerSecond: 30,
      heartbeatIntervalMs: 5000,
    },
    paths: { proxySocket: null, temporaryDirectory: "/tmp", dataDirectory: null },
  }
  const finish = () => {
    output.finish()
    exited.resolve({ code: 0, signal: null })
  }
  const session = IsolatedSession.create({
    instance: "instance",
    hello,
    transport: {
      stdin: {
        async write(bytes) {
          decoder.accept(bytes, (frame) => {
            sent.push(frame)
            if (frame.type === "dispose") finish()
          })
        },
      },
      stdout: output,
      exited: exited.promise,
      async terminate() {
        state.terminations++
        finish()
      },
    },
    host: {
      allow: () => true,
      async handle(request) {
        state.calls++
        return request.input
      },
    },
    async register() {
      return {
        dispose() {
          state.disposed++
        },
      }
    },
    onFence: (reason) => state.fences.push(reason),
    onDiscard: (reason) => state.discards.push(reason),
    ...overrides,
  })
  type Incoming<F = PluginHostProtocol.Frame> = F extends PluginHostProtocol.Frame
    ? Omit<F, "v" | "instance" | "id"> & { instance?: string; id?: string }
    : never
  const emit = (message: Incoming) => {
    output.push(PluginHostProtocol.encodeFrame({ v: 1, instance: "instance", id: "c-" + ++state.sequence, ...message }))
  }
  const next = async () => {
    const item = await sent.next()
    if (item.done) throw new Error("unexpected end")
    return item.value
  }
  const open = async () => {
    const first = await next()
    expect(first.type).toBe("hello")
    emit({ type: "hello.ack", payload: hello, replyTo: first.id })
    emit({
      type: "contribution.register",
      payload: {
        contributionID: "rpc",
        kind: "rpc",
        definition: {},
        callbackIDs: ["handler", "hook"],
      },
    })
    expect((await next()).type).toBe("result")
    emit({ type: "ready", payload: {} })
    await session.ready
  }
  const crash = () => exited.resolve({ code: 1, signal: null })
  return { session, state, hello, emit, next, open, finish, crash }
}

test("fully matched hello plus setup ready admits a callback and preserves its exact inflight identity", async () => {
  const host = pair()
  try {
    await host.open()
    expect(host.session.active()).toBe(true)
    const call = host.session.callback("handler", { input: 1 })
    const frame = await host.next()
    expect(frame).toMatchObject({ type: "callback.request", payload: { callbackID: "handler", input: { input: 1 } } })
    expect(frame.inflight).toBeString()
    host.emit({ type: "callback.result", payload: { output: 2 }, replyTo: frame.id, inflight: frame.inflight })
    expect(await call).toEqual({ output: 2 })
    host.emit({ type: "callback.result", payload: { output: 999 }, replyTo: frame.id, inflight: frame.inflight })
    host.session.fence("disable")
    await host.session.closed
    expect(host.state.disposed).toBe(1)
    expect(host.state.fences).toEqual(["disable"])
  } finally {
    await host.session.teardown()
  }
})

test("handshake identity or generation mismatch kills the instance before any registration", async () => {
  const host = pair()
  const frame = await host.next()
  host.emit({
    type: "hello.ack",
    payload: { ...host.hello, activationGeneration: "old-generation" },
    replyTo: frame.id,
  })
  expect(await host.session.closed).toMatchObject({ reason: "handshake_mismatch", forced: true })
  await expect(host.session.ready).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
  expect(host.state.disposed).toBe(0)
})

test("missing setup completion and absent heartbeat are bounded startup and process failures", async () => {
  const startup = pair({ timeouts: { handshakeMs: 50 } })
  await startup.next()
  expect((await startup.session.closed).reason).toBe("handshake_timeout")
  const heartbeat = pair({ timeouts: { heartbeatMs: 50 } })
  await heartbeat.open()
  expect((await heartbeat.session.closed).reason).toBe("heartbeat_timeout")
  expect(heartbeat.state.disposed).toBe(1)
})

test("timeout and cancellation send cancel, discard late results, and never replay a call", async () => {
  for (const event of ["timeout", "abort"] as const) {
    const host = pair()
    try {
      await host.open()
      const controller = new AbortController()
      const call = host.session.callback("handler", {}, { timeoutMs: 50, signal: controller.signal })
      const request = await host.next()
      if (event === "abort") controller.abort()
      await expect(call).rejects.toMatchObject({ code: event === "abort" ? "canceled" : "timeout" })
      expect(await host.next()).toMatchObject({
        type: "cancel",
        inflight: request.inflight,
        payload: { requestID: request.id },
      })
      host.emit({ type: "callback.result", payload: { late: true }, replyTo: request.id, inflight: request.inflight })
      const probe = host.session.callback("handler", {})
      const fresh = await host.next()
      expect(fresh.id).not.toBe(request.id)
      expect(fresh.inflight).not.toBe(request.inflight)
      host.emit({ type: "callback.result", payload: null, replyTo: fresh.id, inflight: fresh.inflight })
      expect(await probe).toBeNull()
      expect(host.state.discards).toContain("unmatched_response")
    } finally {
      await host.session.teardown()
    }
  }
})

test("the ninth in-flight call is rejected without an unbounded queue", async () => {
  const host = pair()
  try {
    await host.open()
    const calls = Array.from({ length: 8 }, () => host.session.callback("handler", {}))
    const frames: PluginHostProtocol.Frame[] = []
    for (const _ of calls) frames.push(await host.next())
    await expect(host.session.callback("handler", {})).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    for (const frame of frames)
      host.emit({ type: "callback.result", payload: null, replyTo: frame.id, inflight: frame.inflight })
    await Promise.all(calls)
    expect(host.session.active()).toBe(true)
  } finally {
    await host.session.teardown()
  }
})

test("an independent host request receives one host-issued identity that cannot be reused", async () => {
  const host = pair()
  try {
    await host.open()
    host.emit({ type: "host.request", payload: { service: "storage", method: "get", input: { key: "x" } } })
    const result = await host.next()
    expect(result.type).toBe("result")
    expect(result.inflight).toBeString()
    expect(host.state.calls).toBe(1)
    host.emit({
      type: "host.request",
      payload: { service: "storage", method: "get", input: {} },
      inflight: result.inflight,
    })
    expect((await host.session.closed).reason).toBe("forged_inflight")
    expect(host.state.calls).toBe(1)
  } finally {
    await host.session.teardown()
  }
})

test("fence forbids new work but admits captured Attempt hooks with the original identity and scope", async () => {
  const host = pair()
  try {
    await host.open()
    const attempt = host.session.beginAttempt({
      sessionID: "session",
      attemptID: "attempt",
      callbackIDs: ["hook"],
      host: [{ service: "storage", method: "get" }],
      deadline: Date.now() + 60000,
    })
    const initial = attempt.context.deadline
    host.session.fence("disable")
    expect(attempt.context.deadline).toBeLessThan(initial)
    expect(attempt.context.signal.aborted).toBe(false)
    expect(host.session.active()).toBe(false)
    await expect(host.session.callback("handler", {})).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    await expect(host.session.callback("handler", {}, { attempt: attempt.id })).rejects.toMatchObject({
      code: "stale_attempt",
    })
    host.emit({ type: "host.request", payload: { service: "storage", method: "get", input: {} } })
    expect(await host.next()).toMatchObject({ type: "error", payload: { type: "unavailable" } })
    expect(host.state.calls).toBe(0)
    const call = host.session.callback("hook", {}, { attempt: attempt.id })
    const frame = await host.next()
    expect(frame.inflight).toBe(attempt.id)
    host.emit({
      type: "host.request",
      payload: { service: "storage", method: "get", input: "allowed" },
      inflight: attempt.id,
    })
    expect(await host.next()).toMatchObject({ type: "result", inflight: attempt.id, payload: "allowed" })
    host.emit({ type: "callback.result", payload: { completed: true }, replyTo: frame.id, inflight: attempt.id })
    expect(await call).toEqual({ completed: true })
    attempt.close()
    expect(attempt.context.signal.aborted).toBe(true)
    expect((await host.session.closed).forced).toBe(false)
    expect(host.state.fences).toEqual(["disable"])
  } finally {
    await host.session.teardown()
  }
})

test("withdrawal drains a dispatched call and a captured Attempt but drops work still waiting for the pipe", async () => {
  const host = pair()
  try {
    await host.open()
    const attempt = host.session.beginAttempt({
      sessionID: "session",
      attemptID: "physical",
      callbackIDs: ["hook"],
      deadline: Date.now() + 60_000,
    })
    const dispatched = host.session.callback("handler", "started")
    const first = await host.next()
    const queued = host.session.callback("handler", "not dispatched")
    const tool = host.session.contribution("rpc", "execute", "not dispatched")
    const captured = host.session.callback("hook", "captured", { attempt: attempt.id })
    const pending = Promise.allSettled([queued, tool])
    host.session.fence("upgrade")
    for (const result of await pending)
      expect(result).toMatchObject({ status: "rejected", reason: { code: "stale_target" } })
    const hook = await host.next()
    expect(hook).toMatchObject({ type: "callback.request", inflight: attempt.id, payload: { callbackID: "hook" } })
    expect(() =>
      host.session.beginAttempt({
        sessionID: "session",
        attemptID: "retry",
        callbackIDs: ["hook"],
        deadline: Date.now() + 60_000,
      }),
    ).toThrow(IsolatedSession.Unavailable)
    host.emit({ type: "callback.result", payload: "old handler", replyTo: first.id, inflight: first.inflight })
    host.emit({ type: "callback.result", payload: "old hook", replyTo: hook.id, inflight: attempt.id })
    expect(await dispatched).toBe("old handler")
    expect(await captured).toBe("old hook")
    expect(host.session.phase()).toBe("draining")
    const late = host.session.callback("hook", "already closed", { attempt: attempt.id })
    attempt.close()
    await expect(late).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    expect((await host.next()).type).toBe("dispose")
    expect(await host.session.closed).toEqual({ reason: "drained", forced: false })
    expect(host.state.disposed).toBe(1)
  } finally {
    await host.session.teardown()
  }
})

test("hard withdrawal distinguishes a queued RPC from one already dispatched", async () => {
  const host = pair()
  try {
    await host.open()
    const rpc = { rpcID: "test.server.rpc", method: "write" }
    const dispatched = host.session.callback("handler", "started", { rpc })
    expect((await host.next()).type).toBe("callback.request")
    const queued = host.session.callback("handler", "queued", { rpc })
    const pending = Promise.allSettled([dispatched, queued])
    host.session.fence("hard")
    expect(await pending).toMatchObject([
      { status: "rejected", reason: { code: "hard" } },
      { status: "rejected", reason: { code: "stale_target" } },
    ])
    expect(await host.session.closed).toEqual({ reason: "hard", forced: true })
    expect(host.state.terminations).toBe(1)
  } finally {
    await host.session.teardown()
  }
})

test("a draining Attempt expires at its original shorter deadline without an explicit close", async () => {
  const host = pair()
  try {
    await host.open()
    const deadline = Date.now() + 100
    const attempt = host.session.beginAttempt({
      sessionID: "session",
      attemptID: "physical",
      callbackIDs: ["hook"],
      deadline,
    })
    host.session.fence("disable")
    expect(attempt.context.deadline).toBe(deadline)
    expect(host.session.phase()).toBe("draining")
    expect(await host.session.closed).toEqual({ reason: "drained", forced: false })
    expect(attempt.context.signal.aborted).toBe(true)
    await expect(host.session.callback("hook", {}, { attempt: attempt.id })).rejects.toBeInstanceOf(
      IsolatedSession.Unavailable,
    )
    expect((await host.next()).type).toBe("dispose")
    expect(host.state.disposed).toBe(1)
  } finally {
    await host.session.teardown()
  }
})

test("closing an Attempt in drain cancels its dispatched callback before a single graceful dispose", async () => {
  const host = pair()
  try {
    await host.open()
    const attempt = host.session.beginAttempt({
      sessionID: "session",
      attemptID: "physical",
      callbackIDs: ["hook"],
      deadline: Date.now() + 60_000,
    })
    host.session.fence("disable")
    const call = host.session.callback("hook", {}, { attempt: attempt.id })
    const request = await host.next()
    attempt.close()
    const closing = host.session.teardown("activation_closed")
    await expect(call).rejects.toMatchObject({ code: "scope_closed" })
    expect(await host.next()).toMatchObject({
      type: "cancel",
      inflight: attempt.id,
      payload: { requestID: request.id },
    })
    expect((await host.next()).type).toBe("dispose")
    expect(await closing).toEqual({ reason: "drained", forced: false })
    expect(host.state.disposed).toBe(1)
    expect(host.state.terminations).toBe(1)
  } finally {
    await host.session.teardown()
  }
})

test.each(["active", "draining"] as const)(
  "process exit while %s aborts the Attempt and fails its callback once",
  async (phase) => {
    const host = pair()
    try {
      await host.open()
      const attempt = host.session.beginAttempt({
        sessionID: "session",
        attemptID: "physical",
        callbackIDs: ["hook"],
        deadline: Date.now() + 60_000,
      })
      const call = host.session.callback("hook", {}, { attempt: attempt.id })
      expect((await host.next()).inflight).toBe(attempt.id)
      if (phase === "draining") host.session.fence("revoke")
      host.crash()
      await expect(call).rejects.toMatchObject({ code: "process_exit" })
      expect(attempt.context.signal.aborted).toBe(true)
      expect(await host.session.closed).toEqual({ reason: "process_exit", forced: true })
      expect(host.state.fences).toEqual([phase === "draining" ? "revoke" : "process_exit"])
      expect(host.state.terminations).toBe(1)
      expect(host.state.disposed).toBe(1)
      await expect(host.session.callback("hook", {}, { attempt: attempt.id })).rejects.toBeInstanceOf(
        IsolatedSession.Unavailable,
      )
      attempt.close()
    } finally {
      await host.session.teardown()
    }
  },
)

test("forged identity, wrong operation scope and cross-instance frames hard-revoke without host dispatch", async () => {
  for (const event of ["forged", "scope", "instance"] as const) {
    const host = pair()
    try {
      await host.open()
      const call = host.session.callback("handler", {}, { host: [{ service: "storage", method: "get" }] })
      const frame = await host.next()
      host.emit({
        type: "host.request",
        payload: { service: "storage", method: "set", input: {} },
        inflight: event === "forged" ? "not-issued" : frame.inflight,
        ...(event === "instance" ? { instance: "other" } : {}),
      })
      expect((await host.session.closed).forced).toBe(true)
      await expect(call).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
      expect(host.state.calls).toBe(0)
      expect(host.state.disposed).toBe(1)
    } finally {
      await host.session.teardown()
    }
  }
})

test("ordinary declared callback failures preserve the declared type and do not expose child error text", async () => {
  const host = pair()
  try {
    await host.open()
    const call = host.session.callback("handler", {})
    const frame = await host.next()
    host.emit({
      type: "callback.error",
      payload: { type: "denied", message: "/secret/path token=private", data: { denied: true } },
      replyTo: frame.id,
      inflight: frame.inflight,
    })
    await expect(call).rejects.toMatchObject({
      type: "denied",
      message: "isolated operation failed",
      data: { denied: true },
    })
    expect(host.session.active()).toBe(true)
  } finally {
    await host.session.teardown()
  }
})

test("contribution operations use a fresh scoped identity and the generic result channel", async () => {
  const host = pair()
  try {
    await host.open()
    const call = host.session.contribution("rpc", "execute", { value: 1 })
    const frame = await host.next()
    expect(frame).toMatchObject({
      type: "contribution.invoke",
      payload: { contributionID: "rpc", operation: "execute", input: { value: 1 } },
    })
    expect(frame.inflight).toBeString()
    host.emit({ type: "result", payload: 2, replyTo: frame.id, inflight: frame.inflight })
    expect(await call).toBe(2)
  } finally {
    await host.session.teardown()
  }
})

test("an admitted independent host failure returns its host-issued identity and keeps the instance active", async () => {
  const host = pair({
    host: {
      allow: () => true,
      async handle() {
        throw new Error("private details")
      },
    },
  })
  try {
    await host.open()
    host.emit({ type: "host.request", payload: { service: "storage", method: "get", input: {} } })
    expect(await host.next()).toMatchObject({
      type: "error",
      inflight: expect.any(String),
      payload: { type: "operation_failed", message: "isolated request rejected" },
    })
    expect(host.session.active()).toBe(true)
  } finally {
    await host.session.teardown()
  }
})

test("hard teardown starts termination immediately and waits boundedly for each acquired disposer once", async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const host = pair({
    register: async () => ({
      async dispose() {
        host.state.disposed++
        entered.resolve()
        await release.promise
      },
    }),
  })
  await host.open()
  const closing = host.session.teardown()
  await entered.promise
  expect(host.state.terminations).toBe(1)
  let completed = false
  void closing.then(() => {
    completed = true
  })
  await Promise.resolve()
  expect(completed).toBe(false)
  release.resolve()
  await closing
  await host.session.teardown()
  expect(host.state.disposed).toBe(1)
  expect(host.state.terminations).toBe(1)
})

test("a replacement disposer failure fences the instance and releases the unpublished replacement", async () => {
  const calls: number[] = []
  let acquired = 0
  const host = pair({
    register: async () => {
      const id = ++acquired
      return {
        dispose() {
          calls.push(id)
          if (id === 1) throw new Error("cleanup failed")
        },
      }
    },
  })
  await host.open()
  host.emit({
    type: "contribution.register",
    payload: { contributionID: "rpc", kind: "rpc", definition: {}, callbackIDs: ["new"] },
  })
  expect(await host.session.closed).toMatchObject({ reason: "contribution_dispose_failed", forced: true })
  expect(calls).toEqual([1, 2])
  expect(host.state.terminations).toBe(1)
})

test("a hard withdrawal escalates an existing drain immediately", async () => {
  const host = pair()
  await host.open()
  const attempt = host.session.beginAttempt({
    sessionID: "session",
    attemptID: "attempt",
    callbackIDs: ["hook"],
    deadline: Date.now() + 10000,
  })
  host.session.fence("disable")
  expect(host.session.phase()).toBe("draining")
  host.session.fence("hard")
  expect(host.state.terminations).toBe(1)
  expect(await host.session.closed).toMatchObject({ reason: "hard", forced: true })
  attempt.close()
})

test("contribution withdrawal permanently invalidates its callback identities", async () => {
  const host = pair()
  try {
    await host.open()
    const attempt = host.session.beginAttempt({
      sessionID: "session",
      attemptID: "physical",
      callbackIDs: ["hook"],
      deadline: Date.now() + 60_000,
    })
    host.emit({ type: "contribution.withdraw", payload: { contributionID: "rpc" } })
    expect((await host.next()).type).toBe("result")
    await expect(host.session.callback("handler", {})).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    await expect(host.session.callback("hook", {}, { attempt: attempt.id })).rejects.toBeInstanceOf(
      IsolatedSession.Unavailable,
    )
    attempt.close()
    expect(host.state.disposed).toBe(1)
    host.emit({
      type: "contribution.register",
      payload: {
        contributionID: "other",
        kind: "rpc",
        definition: {},
        callbackIDs: ["handler"],
      },
    })
    expect((await host.session.closed).reason).toBe("reused_contribution_identity")
  } finally {
    await host.session.teardown()
  }
})

test("concurrent registrations cannot reserve the same callback identity", async () => {
  const gate = Promise.withResolvers<IsolatedSession.Contribution>()
  const entered = Promise.withResolvers<void>()
  const disposed = Promise.withResolvers<void>()
  const host = pair({
    register: async () => {
      entered.resolve()
      return gate.promise
    },
    timeouts: { disposeMs: 50 },
  })
  const first = await host.next()
  host.emit({ type: "hello.ack", payload: host.hello, replyTo: first.id })
  host.emit({
    type: "contribution.register",
    payload: { contributionID: "one", kind: "rpc", definition: {}, callbackIDs: ["shared"] },
  })
  await entered.promise
  host.emit({
    type: "contribution.register",
    payload: { contributionID: "two", kind: "rpc", definition: {}, callbackIDs: ["shared"] },
  })
  expect((await host.session.closed).reason).toBe("reused_contribution_identity")
  gate.resolve({
    dispose() {
      host.state.disposed++
      disposed.resolve()
    },
  })
  await disposed.promise
  expect(host.state.disposed).toBe(1)
})

test("a contribution completing after fence is immediately disposed and never becomes callable", async () => {
  const gate = Promise.withResolvers<IsolatedSession.Contribution>()
  const entered = Promise.withResolvers<void>()
  const disposed = Promise.withResolvers<void>()
  const host = pair({
    register: async () => {
      entered.resolve()
      return gate.promise
    },
    timeouts: { disposeMs: 50 },
  })
  const first = await host.next()
  host.emit({ type: "hello.ack", payload: host.hello, replyTo: first.id })
  host.emit({
    type: "contribution.register",
    payload: { contributionID: "rpc", kind: "rpc", definition: {}, callbackIDs: ["handler"] },
  })
  await entered.promise
  host.session.fence("hard")
  gate.resolve({
    dispose() {
      host.state.disposed++
      disposed.resolve()
    },
  })
  await host.session.closed
  await disposed.promise
  expect(host.session.active()).toBe(false)
  expect(host.state.disposed).toBe(1)
  await expect(host.session.callback("handler", {})).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
})
