export * as Sandbox from "./index.js"

import path from "path"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Global } from "@omnixa/util/global"
import { Context, Effect, Layer, Schema } from "effect"
import { Config } from "../config.js"
import { Location } from "../location.js"
import { ManagedPolicy } from "../managed-policy.js"
import type { Permission } from "../permission.js"
import type { Agent } from "@omnixa/schema/agent"
import type { Session } from "@omnixa/schema/session"
import { SandboxOS } from "./os.js"
import { SandboxPolicy } from "./policy.js"
import { SandboxProxy } from "./proxy.js"

export class UnavailableError extends Schema.TaggedError<UnavailableError>()("Sandbox.UnavailableError", {
  reason: Schema.String,
  managedLocked: Schema.Boolean,
}) {
  override get message() {
    return this.managedLocked
      ? `Sandbox execution is required by organization policy but unavailable: ${this.reason}`
      : `Sandbox execution is enabled but unavailable: ${this.reason}`
  }
}

export class DeniedError extends Schema.TaggedError<DeniedError>()("Sandbox.DeniedError", {
  kind: Schema.Literals(["read", "write", "network"]),
  target: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Blocked by sandbox policy (${this.kind} ${this.target}): ${this.reason}`
  }
}

export interface ExecutionContext {
  readonly sessionID?: Session.ID
  readonly agent?: Agent.ID
  readonly messageID?: string
  readonly toolCallID?: string
  readonly permission?: Permission.Interface
}

export interface PrepareProcessInput {
  readonly executionID: string
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string | undefined>>
  /** Explicitly granted process-scoped variables (e.g. MCP server config or bound credentials) merged after host scrubbing. */
  readonly extraEnv?: Readonly<Record<string, string>>
  readonly context?: ExecutionContext
}

export interface PreparedProcess {
  readonly executionID: string
  readonly sandboxed: boolean
  readonly command: string
  readonly args: readonly string[]
  readonly env: Record<string, string>
  readonly warnings: readonly SandboxPolicy.LinuxGlobWarning[]
  readonly violations: () => readonly SandboxProxy.Violation[]
  readonly dispose: () => Effect.Effect<void>
}

export interface Interface {
  readonly policy: () => Effect.Effect<SandboxPolicy.Effective>
  readonly workspaceRoots: () => readonly string[]
  readonly home: () => string
  readonly assertRead: (absolutePath: string) => Effect.Effect<void, DeniedError>
  readonly assertWrite: (absolutePath: string) => Effect.Effect<void, DeniedError>
  readonly assertNetwork: (
    url: URL,
    context?: ExecutionContext,
  ) => Effect.Effect<void, DeniedError | Error>
  readonly prepareProcess: (
    input: PrepareProcessInput,
  ) => Effect.Effect<PreparedProcess, UnavailableError | Error>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/Sandbox") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const managed = yield* ManagedPolicy.Service
    const location = yield* Location.Service
    const global = yield* Global.Service

    const workspaceRoots = () => {
      const worktree = path.resolve(location.project.directory)
      const roots = [path.resolve(location.directory)]
      if (worktree !== path.parse(worktree).root && !roots.includes(worktree)) roots.push(worktree)
      return roots
    }

    const resolvePolicy = Effect.fn("Sandbox.policy")(function* () {
      return SandboxPolicy.resolve(yield* config.entries(), managed.current(), {
        globalConfigDir: global.config,
      })
    })

    const assertRead = Effect.fn("Sandbox.assertRead")(function* (absolutePath: string) {
      const current = yield* resolvePolicy()
      if (SandboxPolicy.isReadDenied(absolutePath, workspaceRoots(), current, global.home)) {
        yield* new DeniedError({
          kind: "read",
          target: absolutePath,
          reason: "Path matches sandbox filesystem.denyRead policy",
        })
      }
    })

    const assertWrite = Effect.fn("Sandbox.assertWrite")(function* (absolutePath: string) {
      const current = yield* resolvePolicy()
      if (!SandboxPolicy.isWriteAllowed(absolutePath, workspaceRoots(), current, global.home)) {
        yield* new DeniedError({
          kind: "write",
          target: absolutePath,
          reason:
            current.mode === "read-only"
              ? "Sandbox mode is read-only"
              : "Path is outside sandbox write boundary or matched by denyWrite",
        })
      }
    })

    const authorizeWithPermission = (
      action: "sandbox.network" | "sandbox.bypass",
      resources: readonly string[],
      metadata: Record<string, unknown>,
      context: ExecutionContext | undefined,
      requireExplicitAsk: boolean,
    ): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const permission = context?.permission
        if (!permission || !context.sessionID) {
          yield* Effect.fail(new Error(`No approval responder available for ${action}`))
          return
        }
        yield* permission.assert({
          action,
          resources: [...resources],
          save: requireExplicitAsk ? [] : [...resources],
          metadata,
          sessionID: context.sessionID,
          agent: context.agent,
          requireExplicitAsk,
          ...(context.messageID && context.toolCallID
            ? { source: { type: "tool" as const, messageID: context.messageID, id: context.toolCallID } }
            : {}),
        })
      })

    const assertNetwork = Effect.fn("Sandbox.assertNetwork")(function* (url: URL, context?: ExecutionContext) {
      const current = yield* resolvePolicy()
      const decision = SandboxPolicy.evaluateDomain(url.hostname, current)
      if (decision.effect === "allow") return
      if (decision.effect === "deny") {
        yield* new DeniedError({
          kind: "network",
          target: url.hostname,
          reason: decision.reason ?? "Domain blocked by sandbox policy",
        })
        return
      }
      yield* authorizeWithPermission(
        "sandbox.network",
        [url.hostname],
        { url: url.href, hostname: url.hostname },
        context,
        false,
      ).pipe(
        Effect.mapError((error) =>
          new DeniedError({
            kind: "network",
            target: url.hostname,
            reason: error instanceof Error ? error.message : String(error),
          }),
        ),
      )
    })

    const prepareProcess = Effect.fn("Sandbox.prepareProcess")(function* (input: PrepareProcessInput) {
      const current = yield* resolvePolicy()
      const scrubbed = {
        ...SandboxPolicy.scrubEnvironment(input.env, current),
        ...input.extraEnv,
      }
      if (current.mode === "off") {
        return {
          executionID: input.executionID,
          sandboxed: false,
          command: input.command,
          args: input.args,
          env: scrubbed,
          warnings: [],
          violations: () => [],
          dispose: () => Effect.void,
        } satisfies PreparedProcess
      }

      const backend = SandboxOS.detectBackend(current)
      if (!backend.available) {
        if (current.managedLocked || !current.allowHostFallback) {
          return yield* new UnavailableError({
            reason: backend.reason,
            managedLocked: current.managedLocked,
          })
        }
        // Host fallback requires explicit per-call confirmation that ignores saved rules and master override.
        yield* authorizeWithPermission(
          "sandbox.bypass",
          [input.executionID],
          {
            executionID: input.executionID,
            command: input.command,
            reason: backend.reason,
          },
          input.context,
          true,
        ).pipe(
          Effect.mapError(
            () =>
              new UnavailableError({
                reason: `${backend.reason} (sandbox.bypass not authorized)`,
                managedLocked: current.managedLocked,
              }),
          ),
        )
        return {
          executionID: input.executionID,
          sandboxed: false,
          command: input.command,
          args: input.args,
          env: scrubbed,
          warnings: [],
          violations: () => [],
          dispose: () => Effect.void,
        } satisfies PreparedProcess
      }

      const needsProxy = current.network.mode !== "none"
      const proxy = needsProxy
        ? yield* Effect.tryPromise({
            try: () =>
              SandboxProxy.start({
                executionID: input.executionID,
                policy: current,
                transport: backend.kind === "bwrap" ? "unix" : "tcp",
                authorizeDomain: async (hostname, port) => {
                  const outcome = await Effect.runPromise(
                    authorizeWithPermission(
                      "sandbox.network",
                      [hostname],
                      {
                        executionID: input.executionID,
                        hostname,
                        port,
                        ...(input.context?.toolCallID ? { toolCallID: input.context.toolCallID } : {}),
                      },
                      input.context,
                      false,
                    ).pipe(
                      Effect.as({ allowed: true as const }),
                      Effect.catch((error) =>
                        Effect.succeed({
                          allowed: false as const,
                          reason: error instanceof Error ? error.message : String(error),
                        }),
                      ),
                    ),
                  )
                  return outcome
                },
              }),
            catch: (cause) =>
              new UnavailableError({
                reason: `Failed to start sandbox egress proxy: ${cause instanceof Error ? cause.message : String(cause)}`,
                managedLocked: current.managedLocked,
              }),
          })
        : undefined

      const wrapped = yield* Effect.try({
        try: () =>
          SandboxOS.wrapCommand({
            backend,
            policy: current,
            command: input.command,
            args: input.args,
            cwd: input.cwd,
            env: scrubbed,
            workspaceRoots: workspaceRoots(),
            home: global.home,
            proxySocketPath: proxy?.socketPath,
            proxyPort: proxy?.port,
          }),
        catch: (cause) =>
          new UnavailableError({
            reason: cause instanceof Error ? cause.message : String(cause),
            managedLocked: current.managedLocked,
          }),
      }).pipe(Effect.tapError(() => (proxy ? Effect.promise(() => proxy.dispose()).pipe(Effect.ignore) : Effect.void)))

      return {
        executionID: input.executionID,
        sandboxed: true,
        command: wrapped.command,
        args: wrapped.args,
        env: wrapped.env,
        warnings: wrapped.warnings,
        violations: () => proxy?.violations() ?? [],
        dispose: () => (proxy ? Effect.promise(() => proxy.dispose()).pipe(Effect.ignore) : Effect.void),
      } satisfies PreparedProcess
    })

    return Service.of({
      policy: resolvePolicy,
      workspaceRoots,
      home: () => global.home,
      assertRead,
      assertWrite,
      assertNetwork,
      prepareProcess,
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Config.node, ManagedPolicy.node, Location.node, Global.node],
})

export function formatViolations(violations: readonly SandboxProxy.Violation[]) {
  if (violations.length === 0) return ""
  const lines = violations.map(
    (item) => `- [${item.kind}] ${item.target}: ${item.reason} (execution=${item.executionID})`,
  )
  return `[sandbox violations]\n${lines.join("\n")}`
}
