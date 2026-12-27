export * as IsolatedRuntime from "./isolated-runtime.js"

import { createHash, randomUUID } from "node:crypto"
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Plugin } from "@omnixa/plugin/effect"
import type { IsolatedPolicy } from "@omnixa/plugin/management-identity"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import { Global } from "@omnixa/util/global"
import { Cause, Effect, Exit, type Scope } from "effect"
import type { Rpc } from "../rpc.js"
import { IsolatedContributions } from "./isolated-contributions.js"
import { IsolatedLinux } from "./isolated-linux.js"
import { IsolatedRoute } from "./isolated-route.js"
import { IsolatedRpc } from "./isolated-rpc.js"
import { IsolatedSession } from "./isolated-session.js"
import { IsolatedStorage } from "./isolated-storage.js"

export type Resources = Pick<IsolatedLinux.Input, "systemdRun" | "systemctl" | "bubblewrap" | "launcher" | "image">
export interface Host {
  readonly resources: () => Promise<Resources>
  readonly policy: IsolatedPolicy
}
export interface Installation {
  readonly host: Host
  readonly entry: string
  readonly capabilities: readonly string[]
  readonly files: readonly { path: string; data: Uint8Array }[]
  readonly signal: AbortSignal
}

const unavailable = () => new IsolatedSession.Unavailable("server_isolation_unavailable")

/** One immutable tree per launch. A digest may still be draining when another Location enables it. */
async function stage(directory: string, installation: Installation) {
  const directories = new Set([directory])
  const files: { path: string; sha256: string }[] = []
  for (const file of installation.files) {
    const target = path.resolve(directory, file.path)
    if (!target.startsWith(directory + path.sep)) throw unavailable()
    const parent = path.dirname(target)
    await mkdir(parent, { recursive: true, mode: 0o700 })
    for (let current = parent; current !== directory; current = path.dirname(current)) directories.add(current)
    await writeFile(target, file.data, { flag: "wx", mode: 0o400 })
    files.push({ path: file.path, sha256: createHash("sha256").update(file.data).digest("hex") })
  }
  for (const name of directories) await chmod(name, 0o500)
  return { directory, files }
}

async function remove(directory: string, installation: Installation) {
  await chmod(directory, 0o700)
  for (const file of installation.files) {
    let parent = directory
    for (const part of file.path.split("/").slice(0, -1)) {
      if (!part || part === "." || part === "..") throw unavailable()
      parent = path.join(parent, part)
      await chmod(parent, 0o700).catch(() => undefined)
    }
  }
  await rm(directory, { recursive: true, force: true })
}

/** Host-owned activation. Only validated frames, never a Plugin.Context, enter the child. */
export const activate = Effect.fn("IsolatedRuntime.activate")(function* (
  installation: Installation,
  context: Plugin.Context,
  owner: Rpc.Owner,
  crashed: (reason: string) => void,
) {
  const managed = owner.managedPackage
  if (!managed || !owner.active() || context.location.workspaceID || installation.signal.aborted)
    return yield* Effect.fail(unavailable())
  const directory = context.location.directory
  const identity = { packageID: managed.id, serverID: owner.pluginID, digest: managed.digest, directory }
  const policy = installation.host.policy.packages.find(
    (item) => item.packageID === managed.id && item.digest === managed.digest && item.rpcID === managed.managementRpc,
  )
  const capabilities = installation.capabilities
  const routes = policy?.route
    ? [
        IsolatedRoute.create({
          ...policy.route,
          identity,
          management: { rpcID: policy.rpcID, operations: policy.route.operations },
          ...(policy.route.proof === "ephemeral-ed25519" ? { sign: IsolatedRoute.loopbackProof() } : {}),
        }),
      ]
    : []
  const state: { session?: ReturnType<typeof IsolatedSession.create>; closing: boolean } = { closing: false }
  const storage = yield* IsolatedStorage.create({
    identity: { packageID: managed.id, serverID: owner.pluginID, location: { directory }, digest: managed.digest },
    current: () => capabilities.includes("server.storage") && (owner.active() || state.session?.phase() === "draining"),
  })
  const allowed: IsolatedSession.HostOperation[] = [
    { service: "permission", method: "assert" },
    ...["get", "set", "remove", "scan"].map((method) => ({ service: "storage", method })),
    ...[
      "connection.active",
      "connection.status",
      "connection.resolve",
      "connection.ensure",
      "connection.remove",
      "connection.logs",
    ].map((method) => ({ service: "integration", method })),
    { service: "rpc", method: "event.emit" },
  ]
  const read = allowed.filter((item) => ["get", "scan", "connection.active", "connection.logs"].includes(item.method))
  const contributions = yield* IsolatedContributions.create({
    context,
    owner,
    capabilities,
    routes,
    host: allowed,
    session: () => {
      if (!state.session) throw unavailable()
      return state.session
    },
  })
  const rpc = new Map<string, Effect.Success<ReturnType<typeof IsolatedRpc.registerRpc>>>()
  const run = Effect.runPromiseExitWith(yield* Effect.context<Scope.Scope>())
  async function dispatch<A, E>(effect: Effect.Effect<A, E, Scope.Scope>) {
    const exit = await run(effect)
    if (Exit.isFailure(exit)) throw Cause.squash(exit.cause)
    return exit.value
  }
  const image = yield* Effect.tryPromise({ try: installation.host.resources, catch: unavailable })
  const root = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: async () => {
        await mkdir(Global.Path.tmp, { recursive: true })
        return mkdtemp(path.join(Global.Path.tmp, "plugin-"))
      },
      catch: unavailable,
    }),
    (directory) => Effect.tryPromise(() => remove(directory, installation)).pipe(Effect.ignore),
  )
  const tree = yield* Effect.tryPromise({ try: () => stage(root, installation), catch: unavailable })
  const transport = yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        IsolatedLinux.launch({
          ...image,
          entry: installation.entry,
          installation: tree,
          assertCurrent() {
            if (state.session?.phase() === "draining") return
            if (!owner.active() || installation.signal.aborted) throw new IsolatedLinux.IsolationUnavailable("revoked")
          },
        }),
      catch: unavailable,
    }),
    (transport) => Effect.tryPromise(() => transport.terminate("activation_closed")).pipe(Effect.ignore),
  )
  const session = IsolatedSession.create({
    instance: randomUUID(),
    hello: {
      protocol: PluginHostProtocol.protocol,
      packageID: managed.id,
      digest: managed.digest,
      serverID: owner.pluginID,
      activationGeneration: owner.activationGeneration,
      location: { directory },
      capabilities: [...capabilities],
      limits: {
        frameBytes: PluginHostProtocol.limits.frameBytes,
        inflight: 8,
        requestsPerSecond: 30,
        heartbeatIntervalMs: 5000,
      },
      paths: { temporaryDirectory: "/tmp", dataDirectory: null, proxySocket: null },
    },
    transport,
    onFence(reason) {
      contributions.fence()
      if (!state.closing && !installation.signal.aborted && owner.active()) crashed(reason)
    },
    async register(registration, options): Promise<IsolatedSession.Contribution> {
      if (!owner.active()) throw unavailable()
      if (registration.kind !== "rpc") {
        const dispose = await dispatch(contributions.register(registration, options))
        return { dispose: () => dispatch(dispose) }
      }
      const id = registration.definition.id
      if (!capabilities.includes("server.rpc") || typeof id !== "string") throw unavailable()
      const proxy = await dispatch(
        IsolatedRpc.registerRpc({
          context,
          owner,
          registration,
          session,
          signal: options.signal,
          operations: (method) => {
            if (id !== managed.managementRpc) return allowed
            if (!policy?.writes.includes(method)) return read
            const extra = policy.route?.operations.find((op) => op.method === method)?.allow ?? []
            return [...allowed, ...extra.map((method) => ({ service: "integration", method }))]
          },
        }),
      )
      rpc.set(id, proxy)
      return {
        dispose: () => {
          if (rpc.get(id) === proxy) rpc.delete(id)
          return dispatch(proxy.dispose)
        },
      }
    },
    host: {
      allow(request, scope) {
        // IsolatedSession has already matched the live inflight ID and its frozen operation list.
        const active = owner.active()
        if (!active && (!scope || session.phase() !== "draining")) return false
        if (request.service === "storage") return storage.allow(request, scope)
        if (request.service === "rpc" && request.method === "event.emit")
          return active && capabilities.includes("server.rpc")
        return contributions.allow(request, scope)
      },
      async handle(request, scope) {
        if (request.service === "storage") return dispatch(storage.handle(request, scope))
        if (request.service !== "rpc") return dispatch(contributions.handle(request, scope))
        const value = request.input
        if (
          !value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          typeof value.rpcID !== "string" ||
          Object.keys(value).some((key) => !["rpcID", "name", "data"].includes(key))
        )
          throw unavailable()
        const proxy = rpc.get(value.rpcID)
        if (!proxy) throw unavailable()
        await dispatch(proxy.emit({ name: value.name, data: value.data }))
        return null
      },
    },
  })
  state.session = session
  const withdraw = () => {
    const reason: unknown = installation.signal.reason
    session.fence(
      reason === "disable" || reason === "hard" || reason === "restore"
        ? reason
        : reason === "switch"
          ? "upgrade"
          : reason === "remove"
            ? "uninstall"
            : "revoke",
    )
  }
  installation.signal.addEventListener("abort", withdraw, { once: true })
  if (installation.signal.aborted) withdraw()
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      state.closing = true
      installation.signal.removeEventListener("abort", withdraw)
      if (session.phase() === "draining") await session.closed
      else await session.teardown("activation_closed")
    }),
  )
  yield* Effect.tryPromise({ try: () => session.ready, catch: unavailable })
  if (!session.active() || !owner.active()) return yield* Effect.fail(unavailable())
  return session.closed
})
