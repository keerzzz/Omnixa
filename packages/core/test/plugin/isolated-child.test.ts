import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { fileURLToPath } from "node:url"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { IsolatedSession } from "../../src/plugin/isolated-session"

const sdk = new URL("../../../plugin/src/isolated.ts", import.meta.url).href

async function processHost(source: (files: { loaded: string; disposed: string }) => string) {
  const directory = await mkdtemp(path.join(tmpdir(), "omnixa-isolated-child-"))
  const files = { loaded: path.join(directory, "loaded"), disposed: path.join(directory, "disposed") }
  const entry = path.join(directory, "plugin.mjs")
  await Bun.write(entry, source(files))
  const child = spawn(
    process.execPath,
    [
      "--no-env-file",
      "--no-macros",
      fileURLToPath(new URL("../fixture/isolated-child-host.ts", import.meta.url)),
      entry,
    ],
    {
      cwd: directory,
      env: {},
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    },
  )
  const started = Promise.withResolvers<void>()
  const exited = Promise.withResolvers<{ code: number | null; signal: string | null }>()
  const status = { stderr: "", finished: false }
  child.stderr.on("data", (bytes: Buffer) => {
    status.stderr = (status.stderr + bytes.toString("utf8")).slice(0, 4096)
  })
  child.once("error", (error) => {
    started.reject(error)
    exited.resolve({ code: 78, signal: null })
  })
  child.once("close", (code, signal) => {
    status.finished = true
    started.reject(new Error("child exited before keeper readiness: " + status.stderr))
    exited.resolve({ code, signal })
  })
  const control = child.stdio[3]
  if (!(control instanceof Readable)) throw new Error("missing keeper readiness pipe")
  control.once("data", (bytes: Buffer) => {
    if (bytes.toString("utf8") !== "keeper.ready\n") {
      started.reject(new Error("invalid keeper readiness"))
      return
    }
    started.resolve()
  })
  const hello: PluginHostProtocol.Hello = {
    protocol: PluginHostProtocol.protocol,
    packageID: "test.child",
    serverID: "test.child.server",
    digest: "a".repeat(64),
    activationGeneration: "activation-1",
    location: { directory: "/target" },
    capabilities: ["server.rpc", "server.storage"],
    limits: {
      frameBytes: PluginHostProtocol.limits.frameBytes,
      inflight: 8,
      requestsPerSecond: 30,
      heartbeatIntervalMs: 5000,
    },
    paths: { proxySocket: null, temporaryDirectory: "/tmp", dataDirectory: null },
  }
  const registrations: PluginHostProtocol.Registration[] = []
  const calls: { input: PluginHostProtocol.HostRequest; context: IsolatedSession.Context }[] = []
  const disposed: string[] = []
  const transport: IsolatedSession.Transport = {
    stdin: {
      write: (bytes) =>
        new Promise<void>((resolve, reject) => {
          child.stdin.write(bytes, (error) => (error ? reject(error) : resolve()))
        }),
    },
    stdout: child.stdout,
    exited: exited.promise,
    async terminate() {
      if (!status.finished) child.kill("SIGKILL")
      await exited.promise
    },
  }
  const sessions: ReturnType<typeof IsolatedSession.create>[] = []
  await started.promise
  return {
    files,
    registrations,
    calls,
    disposed,
    transport,
    exited: exited.promise,
    status,
    connect() {
      const session = IsolatedSession.create({
        instance: "instance-1",
        hello,
        transport,
        host: {
          allow: (request) => request.service === "storage" && request.method === "get",
          async handle(input, context) {
            calls.push({ input, context })
            return input.input
          },
        },
        async register(input) {
          registrations.push(input)
          return {
            dispose() {
              disposed.push(input.contributionID)
            },
          }
        },
        onFence() {},
      })
      sessions.push(session)
      return session
    },
    async close() {
      await Promise.all(sessions.map((session) => session.teardown()))
      await transport.terminate("keeper_cleanup")
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function callbackID(input: PluginHostProtocol.Registration, method: string) {
  const mapping = input.definition.callbacks
  if (!mapping || typeof mapping !== "object" || Array.isArray(mapping) || typeof mapping[method] !== "string")
    throw new Error("missing registered callback")
  return mapping[method]
}

test("a real child evaluates its entry only after hello and emits generated callback identities with a frozen public identity", async () => {
  const host = await processHost(
    (files) => `
    import { writeFileSync } from "node:fs"
    writeFileSync(${JSON.stringify(files.loaded)}, "loaded")
    export default async context => {
      const setup = await context.host.request("storage", "get", { phase: "setup" })
      await context.register("rpc", { id: "s01.echo", methods: { echo: { input: {}, output: {} } } }, {
        echo: async (input, call) => ({ input, setup, identity: context.identity, frozen: Object.isFrozen(context.identity),
          scoped: await context.host.request("storage", "get", { phase: "callback" }) })
      })
    }
  `,
  )
  try {
    expect(await Bun.file(host.files.loaded).exists()).toBe(false)
    const session = host.connect()
    await session.ready
    expect(await readFile(host.files.loaded, "utf8")).toBe("loaded")
    expect(host.registrations).toHaveLength(1)
    expect(host.registrations[0].callbackIDs).toEqual([callbackID(host.registrations[0], "echo")])
    expect(host.calls).toHaveLength(1)
    const result = await session.callback(
      callbackID(host.registrations[0], "echo"),
      { n: 1 },
      { host: [{ service: "storage", method: "get" }] },
    )
    expect(result).toEqual({
      input: { n: 1 },
      setup: { phase: "setup" },
      frozen: true,
      scoped: { phase: "callback" },
      identity: {
        packageID: "test.child",
        serverID: "test.child.server",
        digest: "a".repeat(64),
        activationGeneration: "activation-1",
        location: { directory: "/target" },
        capabilities: ["server.rpc", "server.storage"],
      },
    })
    expect(host.calls).toHaveLength(2)
    expect(host.calls[0].context.inflight).not.toBe(host.calls[1].context.inflight)
    expect(host.calls[1].context.origin).toEqual({ callbackID: callbackID(host.registrations[0], "echo") })
  } finally {
    await host.close()
  }
})

test("real child declared failures preserve only typed data and arbitrary exceptions or non-JSON results stay bounded", async () => {
  const host = await processHost(
    () => `
    import { Failure } from ${JSON.stringify(sdk)}
    export default async context => {
      await context.register("rpc", { id: "s01.echo" }, {
        declared: () => { throw new Failure("account_missing", { id: "one" }) },
        defect: () => { throw new Error("/private/host/token=should-not-cross") },
        invalid: () => 1n,
        echo: input => input
      })
    }
  `,
  )
  try {
    const session = host.connect()
    await session.ready
    for (const name of ["declared", "defect", "invalid"]) {
      // Let the child pipe settle before entering Bun's synchronous matcher on Windows.
      const [result] = await Promise.allSettled([session.callback(callbackID(host.registrations[0], name), {})])
      expect(result).toMatchObject({
        status: "rejected",
        reason: {
          type: name === "declared" ? "account_missing" : "operation_failed",
          data: name === "declared" ? { id: "one" } : undefined,
          message: "isolated operation failed",
        },
      })
    }
    expect(await session.contribution(host.registrations[0].contributionID, "echo", { probe: true })).toEqual({
      probe: true,
    })
    expect(session.active()).toBe(true)
  } finally {
    await host.close()
  }
})

test("host cancellation aborts the child callback and closes its bound proxy before any late host operation", async () => {
  const host = await processHost(
    () => `
    export default async context => {
      const started = Promise.withResolvers()
      const completed = Promise.withResolvers()
      const state = { canceled: false, rejected: false }
      await context.register("rpc", { id: "s01.echo" }, {
        wait: async (_, call) => {
          const abort = Promise.withResolvers()
          call.signal.addEventListener("abort", () => { state.canceled = true; abort.resolve() }, { once: true })
          started.resolve()
          await abort.promise
          try { await context.host.request("storage", "get", { late: true }) } catch { state.rejected = true }
          completed.resolve()
          return { late: true }
        },
        started: async () => { await started.promise; return null },
        inspect: async () => { await completed.promise; return state }
      })
    }
  `,
  )
  try {
    const session = host.connect()
    await session.ready
    const controller = new AbortController()
    const waiting = session.callback(
      callbackID(host.registrations[0], "wait"),
      {},
      { signal: controller.signal, host: [{ service: "storage", method: "get" }] },
    )
    await session.callback(callbackID(host.registrations[0], "started"), {})
    controller.abort()
    await expect(waiting).rejects.toMatchObject({ code: "canceled" })
    expect(await session.callback(callbackID(host.registrations[0], "inspect"), {})).toEqual({
      canceled: true,
      rejected: true,
    })
    expect(host.calls).toEqual([])
    expect(session.active()).toBe(true)
  } finally {
    await host.close()
  }
})

test("a captured Attempt can still use a real child callback and bound host proxy during drain while fresh calls are rejected", async () => {
  const host = await processHost(
    () => `
    export default async context => {
      await context.register("hook", { hook: "session.retry" }, {
        retry: (input, call) => call.host.request("storage", "get", input)
      })
    }
  `,
  )
  try {
    const session = host.connect()
    await session.ready
    const id = callbackID(host.registrations[0], "retry")
    const attempt = session.beginAttempt({
      sessionID: "session",
      attemptID: "attempt",
      callbackIDs: [id],
      host: [{ service: "storage", method: "get" }],
      deadline: Date.now() + 10000,
    })
    session.fence("disable")
    await expect(session.callback(id, {})).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    expect(await session.callback(id, { captured: true }, { attempt: attempt.id })).toEqual({ captured: true })
    expect(host.calls[0].context.inflight).toBe(attempt.id)
    attempt.close()
    expect(await session.closed).toMatchObject({ reason: "drained", forced: false })
    expect(host.disposed).toEqual([host.registrations[0].contributionID])
  } finally {
    await host.close()
  }
})

test("explicit withdrawal is sent once and graceful disposal executes registered cleanup once in reverse order", async () => {
  const host = await processHost(
    (files) => `
    import { writeFileSync } from "node:fs"
    export default async context => {
      const cleanup = []
      context.onDispose(() => { cleanup.push(1); writeFileSync(${JSON.stringify(files.disposed)}, JSON.stringify(cleanup)) })
      context.onDispose(() => { cleanup.push(2) })
      const temporary = await context.register("rpc", { id: "temporary" }, { read: () => 1 })
      await Promise.all([temporary.withdraw(), temporary.withdraw()])
      await context.register("rpc", { id: "s01.echo" }, { read: () => 2 })
    }
  `,
  )
  try {
    const session = host.connect()
    await session.ready
    expect(host.registrations).toHaveLength(2)
    expect(host.disposed).toEqual([host.registrations[0].contributionID])
    expect(await session.callback(callbackID(host.registrations[1], "read"), {})).toBe(2)
    session.fence("disable")
    expect(await session.closed).toMatchObject({ forced: false })
    expect(await readFile(host.files.disposed, "utf8")).toBe("[2,1]")
    expect(host.disposed).toEqual(host.registrations.map((input) => input.contributionID))
    expect(await host.exited).toEqual({ code: 0, signal: null })
  } finally {
    await host.close()
  }
})

test("setup failure and a wrong-instance host frame terminate the real process and withdraw its contributions", async () => {
  const setup = await processHost(
    () => `
    export default async context => { await context.register("rpc", { id: "s01.echo" }, { read: () => 1 }); throw new Error("setup failed") }
  `,
  )
  try {
    const session = setup.connect()
    await expect(session.ready).rejects.toBeInstanceOf(IsolatedSession.Unavailable)
    expect(await session.closed).toMatchObject({ forced: true })
    expect(setup.disposed).toEqual([setup.registrations[0].contributionID])
    expect(await setup.exited).not.toEqual({ code: 0, signal: null })
  } finally {
    await setup.close()
  }
  const identity = await processHost(
    () => `
    export default async context => { await context.register("rpc", { id: "s01.echo" }, { read: () => 1 }) }
  `,
  )
  try {
    const session = identity.connect()
    await session.ready
    await identity.transport.stdin.write(
      PluginHostProtocol.encodeFrame({
        v: 1,
        instance: "wrong-instance",
        id: "h-999",
        type: "dispose",
        payload: { reason: "forged", deadline: Date.now() + 1000 },
      }),
    )
    expect(await session.closed).toMatchObject({ forced: true })
    expect(identity.disposed).toEqual([identity.registrations[0].contributionID])
    expect(await identity.exited).not.toEqual({ code: 0, signal: null })
  } finally {
    await identity.close()
  }
})
