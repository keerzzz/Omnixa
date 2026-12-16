import { describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner"
import { NodeChildProcessSpawner, NodeFileSystem, NodePath } from "@effect/platform-node"
import { CrossSpawnSpawner } from "@omnixa/util/cross-spawn-spawner"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Location } from "@omnixa/schema/location"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessageID } from "@omnixa/schema/session-message-id"
import { AbsolutePath } from "@omnixa/core/schema"
import { CodexAppServer } from "@omnixa/core/tool/codex-app-server"
import { ExecutionSourceBuiltins } from "@omnixa/core/execution-source/builtins"
import { withEnv } from "./fixture/env"
import { tmpdirScoped } from "./fixture/tmpdir"
import { which } from "@omnixa/core/util/which"
import { awaitWithTimeout, testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)
const posixTest = process.platform === "win32" ? test.skip : test

function makePeer(options?: {
  readonly ephemeral?: boolean
  readonly sandbox?:
    | { readonly type: "readOnly"; readonly networkAccess: boolean }
    | { readonly type: "workspaceWrite"; readonly networkAccess: boolean }
  readonly model?: string
  readonly modelProvider?: string
  readonly pages?: ReadonlyArray<{ readonly turns: readonly unknown[]; readonly nextCursor?: string | null }>
  readonly modelPages?: ReadonlyArray<{ readonly data: readonly unknown[]; readonly nextCursor?: string | null }>
  readonly failTurnStart?: Error
  readonly userAgent?: string
  readonly onTurnStart?: (emit: {
    readonly notify: (notification: CodexAppServer.CodexAppServerServerNotification) => void
    readonly request: (req: CodexAppServer.ServerRequest) => void
    readonly close: (err: Error) => void
  }) => void
}) {
  const listeners = new Set<(notification: CodexAppServer.CodexAppServerServerNotification) => void>()
  const requestListeners = new Set<(req: CodexAppServer.ServerRequest) => void>()
  const closeListeners = new Set<(err: Error) => void>()
  const requests: { readonly method: string; readonly params: unknown }[] = []
  const replies: { readonly id: string | number; readonly result: CodexAppServer.CodexServerRequestReply }[] = []
  let closed = 0
  let pageIndex = 0
  let modelPageIndex = 0

  const threadBase = {
    id: "thread-main-1",
    cliVersion: "0.162.1",
    createdAt: 1,
    cwd: "/project",
    ephemeral: options?.ephemeral ?? false,
    modelProvider: options?.modelProvider ?? "openai",
    preview: "",
    projectId: null,
    sessionId: "thread-main-1",
    source: "app-server",
    status: { type: "idle" },
    turns: [],
    updatedAt: 1,
  }

  const connection: CodexAppServer.CodexAppServerConnection = {
    request: <T>(method: string, params?: unknown, responseSchema?: Schema.Decoder<T>) =>
      Effect.gen(function* () {
        requests.push({ method, params })
        if (!responseSchema) return yield* Effect.die(new Error(`Missing response schema for ${method}`))
        if (method === "turn/start" && options?.failTurnStart) {
          return yield* Effect.fail(options.failTurnStart)
        }
        const response =
          method === "initialize"
            ? { userAgent: options?.userAgent ?? "codex/0.162.1 (linux)" }
            : method === "model/list"
              ? (options?.modelPages?.[modelPageIndex++] ?? {
                  data: [
                    {
                      id: "gpt-5.3-codex",
                      displayName: "GPT-5.3 Codex",
                      isDefault: true,
                      defaultReasoningEffort: "high",
                      supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
                    },
                  ],
                  nextCursor: null,
                })
              : method === "thread/inject_items"
                ? {}
                : method === "thread/turns/list"
                  ? (options?.pages?.[pageIndex++] ?? { turns: [], nextCursor: null })
                  : method === "thread/read"
                    ? { thread: threadBase }
                    : method === "thread/revert"
                      ? { thread: threadBase, nextCursor: null }
                      : method === "turn/start"
                        ? { turn: { id: "turn-main-1", items: [], status: "inProgress", error: null } }
                        : method === "turn/interrupt"
                          ? {}
                          : {
                              approvalPolicy: "on-request",
                              approvalsReviewer: "user",
                              cwd: "/project",
                              model: options?.model ?? "gpt-5.3-codex",
                              modelProvider: options?.modelProvider ?? "openai",
                              sandbox: options?.sandbox ?? { type: "workspaceWrite", networkAccess: false },
                              thread: threadBase,
                            }

        const decoded = yield* Schema.decodeUnknownEffect(responseSchema)(response).pipe(
          Effect.mapError((error) => new Error(String(error))),
        )
        if (method === "turn/start" && options?.onTurnStart) {
          options.onTurnStart({
            notify: (n) => listeners.forEach((l) => l(n)),
            request: (r) => requestListeners.forEach((l) => l(r)),
            close: (e) => closeListeners.forEach((l) => l(e)),
          })
        }
        return decoded
      }),
    onNotification: (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    onRequest: (cb) => {
      requestListeners.add(cb)
      return () => requestListeners.delete(cb)
    },
    onClose: (cb) => {
      closeListeners.add(cb)
      return () => closeListeners.delete(cb)
    },
    notify: () => Effect.void,
    respond: (id, result) =>
      Effect.sync(() => {
        replies.push({ id, result })
      }),
    close: () =>
      Effect.sync(() => {
        closed += 1
      }),
  }

  return {
    factory: () => Effect.succeed(connection),
    requests,
    replies,
    get closed() {
      return closed
    },
  }
}

describe("Codex 0.162.1 main-session protocol contract (fixture)", () => {
  posixTest("reads the installed CLI version without starting the app-server", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "omnixa-codex-version-"))
    try {
      const command = path.join(directory, "codex")
      await Bun.write(
        command,
        `#!/bin/sh
[ "$1" = "--version" ] || exit 64
printf '%s\n' 'Codex 0.163.0'
`,
      )
      await chmod(command, 0o755)
      expect(await CodexAppServer.readCliVersion(command)).toBe("0.163.0")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it.effect("lists paginated models and reasoning efforts via model/list", () =>
    Effect.gen(function* () {
      const peer = makePeer({
        modelPages: [
          {
            data: [{ id: "gpt-5.3-codex", isDefault: true, defaultReasoningEffort: "high" }],
            nextCursor: "cursor-2",
          },
          {
            data: [{ id: "gpt-5.3-codex-mini", isDefault: false, defaultReasoningEffort: "medium" }],
            nextCursor: null,
          },
        ],
      })
      const result = yield* CodexAppServer.listModels(peer.factory, { cwd: "/project", modelProvider: "openai" })
      expect(result.models.map((m) => m.id)).toEqual(["gpt-5.3-codex", "gpt-5.3-codex-mini"])
      expect(result.cliVersion).toBe("0.162.1")
      expect(peer.requests.filter((r) => r.method === "model/list")).toHaveLength(2)
      expect(peer.closed).toBe(1)
    }),
  )

  it.effect("detects a newer Codex app-server version for catalog reads but keeps execution pinned", () =>
    Effect.gen(function* () {
      const catalogPeer = makePeer({ userAgent: "codex/0.163.0 (linux)" })
      const catalog = yield* CodexAppServer.listModels(catalogPeer.factory, { cwd: "/project" })
      expect(catalog.cliVersion).toBe("0.163.0")
      expect(catalog.models.map((model) => model.id)).toContain("gpt-5.3-codex")

      const executionPeer = makePeer({ userAgent: "codex/0.163.0 (linux)" })
      const execution = yield* CodexAppServer.executeMainSession(executionPeer.factory, {
        cwd: "/project",
        sandbox: "read-only",
        approvalPolicy: "never",
        input: [{ type: "text", text: "hi" }],
      }).pipe(Effect.result)
      expect(execution._tag).toBe("Failure")
      expect(executionPeer.requests.map((request) => request.method)).toEqual(["initialize"])
      expect(executionPeer.closed).toBe(1)
    }),
  )

  it.effect("isolates discovery profiles, preserves effort choices and never starts a thread", () =>
    Effect.gen(function* () {
      const directory = yield* tmpdirScoped("omnixa-codex-discovery-")
      const peer = makePeer()
      const homes: (string | undefined)[] = []
      const contribution = ExecutionSourceBuiltins.codexContribution({
        dataDir: directory.path,
        connectionFactory: (input) => {
          homes.push(input.env?.CODEX_HOME)
          return peer.factory()
        },
      })
      const instance = (yield* contribution.inspect()).instances[0]
      expect(homes).toEqual([])
      for (const configProfile of ["team-a", "team-b"]) {
        const result = yield* contribution.discover!({
          cwd: directory.path,
          instance: {
            ...instance,
            connection: { mode: "native_default", configProfile },
          },
        })
        expect(result.models).toEqual([
          {
            id: "gpt-5.3-codex",
            name: "GPT-5.3 Codex",
            isDefault: true,
            supportedEfforts: ["low", "high"],
            defaultEffort: "high",
          },
        ])
      }
      expect(homes[0]).toContain(directory.path)
      expect(homes[1]).toContain(directory.path)
      expect(homes[0]).not.toBe(homes[1])
      expect(peer.requests.map((request) => request.method)).toEqual([
        "initialize",
        "model/list",
        "initialize",
        "model/list",
      ])
      expect(peer.closed).toBe(2)
    }).pipe(Effect.scoped),
  )

  it.effect("rejects repeated model/list cursors without publishing a partial catalog", () =>
    Effect.gen(function* () {
      const peer = makePeer({
        modelPages: [
          { data: [{ id: "first" }], nextCursor: "repeated" },
          { data: [{ id: "second" }], nextCursor: "repeated" },
        ],
      })
      const result = yield* CodexAppServer.listModels(peer.factory, { cwd: "/project" }).pipe(Effect.result)
      expect(result).toMatchObject({ failure: { method: "model/list", reason: "Repeated cursor" } })
      expect(peer.closed).toBe(1)
    }),
  )

  it.effect("enforces non-ephemeral persistence and rejects ephemeral threads", () =>
    Effect.gen(function* () {
      const peer = makePeer({ ephemeral: true })
      const exit = yield* CodexAppServer.executeMainSession(peer.factory, {
        cwd: "/project",
        input: [{ type: "text", text: "Hello" }],
        sandbox: "workspace-write",
        approvalPolicy: "on-request",
      }).pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(String(Cause.squash(exit.cause))).toContain("non-ephemeral")
      }
      expect(peer.requests.find((r) => r.method === "thread/start")?.params).toMatchObject({ ephemeral: false })
    }),
  )

  it.effect("supports writable workspace, modelProvider, inject_items, rerouted model, and usage notifications", () =>
    Effect.gen(function* () {
      const observed: string[] = []
      const peer = makePeer({
        model: "gpt-5.3-codex",
        modelProvider: "custom-openai",
        sandbox: { type: "workspaceWrite", networkAccess: false },
        onTurnStart: ({ notify }) => {
          notify({
            method: "model/rerouted",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              fromModel: "gpt-5.3-codex",
              toModel: "gpt-5.3-codex-actual",
              reason: "capacity",
            },
          })
          notify({
            method: "item/commandExecution/outputDelta",
            params: { threadId: "thread-main-1", turnId: "turn-main-1", itemId: "cmd-1", delta: "ok\n" },
          })
          notify({
            method: "thread/tokenUsage/updated",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              tokenUsage: { inputTokens: 120, outputTokens: 45 },
            },
          })
          notify({
            method: "item/agentMessage/delta",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              itemId: "msg-1",
              delta: "Done with injected context",
            },
          })
          notify({
            method: "turn/completed",
            params: {
              threadId: "thread-main-1",
              turn: {
                id: "turn-main-1",
                status: "completed",
                error: null,
                itemsView: "full",
                items: [{ type: "agentMessage", id: "msg-1", text: "Done with injected context" }],
              },
            },
          })
        },
      })

      const result = yield* CodexAppServer.executeMainSession(peer.factory, {
        cwd: "/project",
        resumeId: "thread-main-1",
        model: "gpt-5.3-codex",
        modelProvider: "custom-openai",
        effort: "high",
        sandbox: "workspace-write",
        approvalPolicy: "on-request",
        injectItems: [
          { type: "message", role: "user", content: [{ type: "input_text", text: "Claude added fact X" }] },
        ],
        input: [{ type: "text", text: "Continue using fact X" }],
        onCommandOutput: (e) => Effect.sync(() => void observed.push(`cmd:${e.delta.trim()}`)),
        onModelRerouted: (e) => Effect.sync(() => void observed.push(`reroute:${e.fromModel}->${e.toModel}`)),
      })

      expect(result.status).toBe("completed")
      expect(result.text).toBe("Done with injected context")
      expect(result.resolvedModel).toBe("gpt-5.3-codex-actual")
      expect(result.reroutedFromModel).toBe("gpt-5.3-codex")
      expect(result.resolvedModelProvider).toBe("custom-openai")
      expect(result.injectedCount).toBe(1)
      expect(result.tokenUsage).toEqual({ inputTokens: 120, outputTokens: 45 })
      expect(observed).toEqual(["reroute:gpt-5.3-codex->gpt-5.3-codex-actual", "cmd:ok"])
      expect(peer.requests.map((r) => r.method)).toEqual([
        "initialize",
        "thread/resume",
        "thread/inject_items",
        "turn/start",
      ])
    }),
  )

  it.effect("routes all 0.162.1 server request kinds and honors serverRequest/resolved cancellation", () =>
    Effect.gen(function* () {
      const seenKinds: string[] = []
      const pendingGate = yield* Deferred.make<void>()
      let emitRef:
        | {
            readonly notify: (notification: CodexAppServer.CodexAppServerServerNotification) => void
            readonly request: (req: CodexAppServer.ServerRequest) => void
          }
        | undefined

      const peer = makePeer({
        onTurnStart: ({ notify, request }) => {
          emitRef = { notify, request }
          // Command approval with omitted optional kind/environmentId/command/cwd
          request({
            id: 1,
            method: "item/commandExecution/requestApproval",
            params: { threadId: "thread-main-1", turnId: "turn-main-1", itemId: "cmd-1" },
          })
          // Permissions approval with profile
          request({
            id: 2,
            method: "item/permissions/requestApproval",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              itemId: "perm-1",
              permissions: { network: true },
            },
          })
          // User input request
          request({
            id: 3,
            method: "item/tool/requestUserInput",
            params: { threadId: "thread-main-1", turnId: "turn-main-1", itemId: "ui-1", questions: [{ id: "q1" }] },
          })
          // MCP elicitation
          request({
            id: 4,
            method: "mcpServer/elicitation/request",
            params: { threadId: "thread-main-1", turnId: "turn-main-1", serverName: "docs", message: "confirm" },
          })
          // Dynamic tool call
          request({
            id: 5,
            method: "item/tool/call",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              callId: "c1",
              tool: "omnixa_history",
              arguments: {},
            },
          })
          // Request that gets resolved server-side before handler responds
          request({
            id: 6,
            method: "item/commandExecution/requestApproval",
            params: {
              threadId: "thread-main-1",
              turnId: "turn-main-1",
              itemId: "cmd-6",
              command: "echo hi",
              cwd: "/project",
            },
          })
        },
      })

      const fiber = yield* CodexAppServer.executeMainSession(peer.factory, {
        cwd: "/project",
        sandbox: "workspace-write",
        approvalPolicy: "on-request",
        input: [{ type: "text", text: "Run checks" }],
        onServerRequest: (req) =>
          Effect.gen(function* () {
            seenKinds.push(req.kind)
            if (req.requestID === 6) {
              yield* Deferred.succeed(pendingGate, undefined)
              return yield* Effect.never
            }
            if (req.kind === "command") return { decision: "accept" as const }
            if (req.kind === "permissions") return { permissions: { network: true }, scope: "turn" as const }
            if (req.kind === "user_input") return { answers: { q1: { answers: ["yes"] } } }
            if (req.kind === "mcp_elicitation") return { action: "decline" as const }
            if (req.kind === "dynamic_tool_call") return { contentItems: [{ type: "text", text: "ok" }], success: true }
            return { decision: "decline" as const }
          }),
      }).pipe(Effect.forkChild)

      yield* awaitWithTimeout(Deferred.await(pendingGate), "Did not reach request 6")
      emitRef?.notify({
        method: "serverRequest/resolved",
        params: { threadId: "thread-main-1", requestId: 6 },
      })
      emitRef?.notify({
        method: "turn/completed",
        params: {
          threadId: "thread-main-1",
          turn: {
            id: "turn-main-1",
            status: "completed",
            error: null,
            itemsView: "full",
            items: [{ type: "agentMessage", id: "m1", text: "All approvals handled" }],
          },
        },
      })

      const result = yield* Fiber.join(fiber)
      expect(result.status).toBe("completed")
      expect(seenKinds).toEqual([
        "command",
        "permissions",
        "user_input",
        "mcp_elicitation",
        "dynamic_tool_call",
        "command",
      ])
      // Request 6 was resolved externally and must not receive a duplicate late reply
      expect(peer.replies.map((r) => r.id)).toEqual([1, 2, 3, 4, 5])
      expect(peer.replies[1]?.result).toEqual({ permissions: { network: true }, scope: "turn" })
    }),
  )

  it.effect("reads paginated history via thread/turns/list with itemsView=full and reverts via thread/revert", () =>
    Effect.gen(function* () {
      const peer = makePeer({
        pages: [
          {
            turns: [
              {
                id: "t1",
                status: "completed",
                error: null,
                itemsView: "full",
                items: [{ type: "agentMessage", id: "a1", text: "p1" }],
              },
            ],
            nextCursor: "next-1",
          },
          {
            turns: [
              {
                id: "t2",
                status: "completed",
                error: null,
                itemsView: "full",
                items: [{ type: "agentMessage", id: "a2", text: "p2" }],
              },
            ],
            nextCursor: null,
          },
        ],
      })
      const history = yield* CodexAppServer.listTurnsPaginated(peer.factory, {
        cwd: "/project",
        threadID: "thread-main-1",
        itemsView: "full",
        pageSize: 1,
      })
      expect(history.turns.map((t) => t.id)).toEqual(["t1", "t2"])
      expect(history.nextCursor).toBeNull()

      const reverted = yield* CodexAppServer.revertThread(peer.factory, {
        cwd: "/project",
        threadID: "thread-main-1",
        beforeTurnId: "t2",
      })
      expect(reverted.workspaceFilesReverted).toBe(false)
      expect(peer.requests.some((r) => r.method === "thread/revert")).toBe(true)
      expect(peer.requests.some((r) => r.method === "thread/rollback")).toBe(false)
    }),
  )

  it.effect("classifies turn/start RPC rejection as not_sent and transport drop as sent_no_ack/unknown", () =>
    Effect.gen(function* () {
      const rejectedPeer = makePeer({
        sandbox: { type: "readOnly", networkAccess: false },
        failTurnStart: new CodexAppServer.RpcResponseError({
          method: "turn/start",
          requestID: 4,
          reason: "invalid model",
          code: -32602,
        }),
      })
      const rejected = yield* CodexAppServer.executeMainSession(rejectedPeer.factory, {
        cwd: "/project",
        sandbox: "read-only",
        approvalPolicy: "never",
        input: [{ type: "text", text: "hi" }],
      })
      expect(rejected.status).toBe("failed")
      expect(rejected.phase).toBe("not_sent")

      const droppedPeer = makePeer({
        sandbox: { type: "readOnly", networkAccess: false },
        failTurnStart: new Error("Broken pipe while writing turn/start"),
      })
      const dropped = yield* CodexAppServer.executeMainSession(droppedPeer.factory, {
        cwd: "/project",
        sandbox: "read-only",
        approvalPolicy: "never",
        input: [{ type: "text", text: "hi" }],
      })
      expect(dropped.status).toBe("unknown")
      expect(dropped.phase).toBe("sent_no_ack")
    }),
  )

  posixTest(
    "strips inherited parent-session env in readCliVersion and default Codex app-server spawn while preserving CODEX_HOME",
    async () => {
      const directory = await mkdtemp(path.join(tmpdir(), "omnixa-codex-env-"))
      try {
        const recordPath = path.join(directory, "codex-env.jsonl")
        const command = path.join(directory, "codex")
        const script = `#!/usr/bin/env bun
import { appendFileSync } from "node:fs"
const args = process.argv.slice(2)
const stage = args[0] === "--version" ? "version" : args[0] === "app-server" ? "app-server" : "other"
appendFileSync(${JSON.stringify(recordPath)}, JSON.stringify({
  stage,
  hasClaudeCode: "CLAUDECODE" in process.env,
  hasClaudeSession: "CLAUDE_CODE_SESSION_ID" in process.env,
  hasCodexThread: "CODEX_THREAD_ID" in process.env,
  hasCodexSession: "CODEX_SESSION_ID" in process.env,
  hasCodexToolCall: "CODEX_TOOL_CALL_ID" in process.env,
  hasUserMarker: process.env.OMNIXA_USER_ENV_MARKER === "keep-codex",
  codexHome: process.env.CODEX_HOME ?? null,
}) + "\\n")
if (stage === "version") {
  process.stdout.write("Codex 0.162.1\\n")
  process.exit(0)
}
if (stage === "app-server") {
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
  let buffer = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (chunk) => {
    buffer += chunk
    for (;;) {
      const index = buffer.indexOf("\\n")
      if (index < 0) break
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (!line) continue
      const message = JSON.parse(line)
      if (message.method === "initialize") {
        send({ id: message.id, result: { userAgent: "codex/0.162.1 (linux)" } })
      } else if (message.method === "model/list") {
        send({ id: message.id, result: { data: [{ id: "gpt-5.3-codex", isDefault: true }], nextCursor: null } })
      } else if (message.method === "thread/start") {
        send({
          id: message.id,
          result: {
            approvalPolicy: "never",
            approvalsReviewer: "user",
            cwd: message.params.cwd,
            model: "gpt-5.3-codex",
            modelProvider: "openai",
            sandbox: { type: "readOnly", networkAccess: false },
            thread: {
              id: "thread-env-1",
              cliVersion: "0.162.1",
              createdAt: 1,
              cwd: message.params.cwd,
              ephemeral: false,
              modelProvider: "openai",
              preview: "",
              projectId: null,
              sessionId: "thread-env-1",
              source: "app-server",
              status: { type: "idle" },
              turns: [],
              updatedAt: 1,
            },
          },
        })
      } else if (message.method === "turn/start") {
        send({ id: message.id, result: { turn: { id: "turn-env-1", items: [], status: "inProgress", error: null } } })
        send({
          method: "turn/completed",
          params: {
            threadId: "thread-env-1",
            turn: {
              id: "turn-env-1",
              status: "completed",
              error: null,
              itemsView: "full",
              items: [{ type: "agentMessage", id: "msg-1", text: "ok" }],
            },
          },
        })
      } else if (message.method === "thread/read") {
        send({
          id: message.id,
          result: {
            thread: {
              id: "thread-env-1",
              cliVersion: "0.162.1",
              createdAt: 1,
              cwd: ${JSON.stringify(directory)},
              ephemeral: false,
              modelProvider: "openai",
              preview: "",
              projectId: null,
              sessionId: "thread-env-1",
              source: "app-server",
              status: { type: "idle" },
              turns: [],
              updatedAt: 1,
            },
          },
        })
      } else if (message.method === "thread/turns/list") {
        send({
          id: message.id,
          result: {
            turns: [
              {
                id: "turn-env-1",
                status: "completed",
                error: null,
                itemsView: "full",
                items: [{ type: "agentMessage", id: "msg-1", text: "reconciled" }],
              },
            ],
            nextCursor: null,
          },
        })
      }
    }
  })
} else {
  process.exit(64)
}
`
        await Bun.write(command, script)
        await chmod(command, 0o755)

        const isolatedHome = path.join(directory, "profile-home")
        const contribution = ExecutionSourceBuiltins.codexContribution({ command, dataDir: directory })

        await Effect.runPromise(
          withEnv(
            {
              CLAUDECODE: "1",
              CLAUDE_CODE_SESSION_ID: "parent-claude-ses",
              CODEX_THREAD_ID: "parent-codex-thread",
              CODEX_SESSION_ID: "parent-codex-ses",
              CODEX_TOOL_CALL_ID: "parent-codex-tool",
              OMNIXA_USER_ENV_MARKER: "keep-codex",
              CODEX_HOME: undefined,
            },
            () =>
              Effect.gen(function* () {
                const version = yield* Effect.promise(() => CodexAppServer.readCliVersion(command))
                expect(version).toBe("0.162.1")

                const instance = (yield* contribution.inspect()).instances[0]
                const discovered = yield* contribution.discover!({ cwd: directory, instance })
                expect(discovered.cliVersion).toBe("0.162.1")

                const executed = yield* Effect.scoped(
                  contribution.startRun!({
                    sessionID: SessionID.make("ses_codex_env"),
                    executionID: "exec_codex_env",
                    bindingID: "bind_codex_env",
                    generation: 1,
                    inputID: SessionMessageID.ID.make("msg_codex_env"),
                    cwd: directory,
                    location: Location.Ref.make({ directory: AbsolutePath.make(directory) }),
                    selection: {
                      source: "codex",
                      model: "gpt-5.3-codex",
                      connection: { mode: "native_default", instanceID: "native-default" },
                    },
                    connectionKey: "native:default",
                    configDir: isolatedHome,
                    prompt: "Check env",
                    readOnly: true,
                  }),
                )
                expect(executed.status).toBe("completed")

                const reconciled = yield* contribution.reconcile!({
                  cwd: directory,
                  nativeID: "thread-env-1",
                  nativeTurnID: "turn-env-1",
                  connectionKey: "native:default",
                  configDir: isolatedHome,
                })
                expect(reconciled).toEqual({ status: "completed", text: "reconciled" })
              }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
          ),
        )

        // When host CODEX_HOME is set, default discovery/execution inherits it while explicit profile overrides it.
        const hostCodexHome = "/tmp/omnixa-review-fixture-codex"
        await Effect.runPromise(
          withEnv(
            {
              CLAUDECODE: "1",
              CODEX_THREAD_ID: "parent-codex-thread",
              OMNIXA_USER_ENV_MARKER: "keep-codex",
              CODEX_HOME: hostCodexHome,
            },
            () =>
              Effect.gen(function* () {
                const instance = (yield* contribution.inspect()).instances[0]
                yield* contribution.discover!({ cwd: directory, instance })
                yield* contribution.discover!({
                  cwd: directory,
                  instance: {
                    ...instance,
                    id: "profile-codex",
                    connection: { mode: "native_default", instanceID: "profile-codex", configProfile: "profile-codex" },
                  },
                })
                const executedDefault = yield* Effect.scoped(
                  contribution.startRun!({
                    sessionID: SessionID.make("ses_codex_env_inherited"),
                    executionID: "exec_codex_env_inherited",
                    bindingID: "bind_codex_env_inherited",
                    generation: 1,
                    inputID: SessionMessageID.ID.make("msg_codex_env_inherited"),
                    cwd: directory,
                    location: Location.Ref.make({ directory: AbsolutePath.make(directory) }),
                    selection: {
                      source: "codex",
                      model: "gpt-5.3-codex",
                      connection: { mode: "native_default", instanceID: "native-default" },
                    },
                    connectionKey: "native:default",
                    prompt: "Check inherited CODEX_HOME",
                    readOnly: true,
                  }),
                )
                expect(executedDefault.status).toBe("completed")
              }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
          ),
        )

        const parseRecord = Schema.decodeUnknownSync(
          Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
        )
        const records = (await Bun.file(recordPath).text())
          .trim()
          .split("\n")
          .map((line) => parseRecord(line))

        expect(records).toHaveLength(7)
        expect(records.map((r) => r.stage)).toEqual([
          "version",
          "app-server",
          "app-server",
          "app-server",
          "app-server",
          "app-server",
          "app-server",
        ])
        for (const rec of records) {
          expect(rec.hasClaudeCode).toBe(false)
          expect(rec.hasClaudeSession).toBe(false)
          expect(rec.hasCodexThread).toBe(false)
          expect(rec.hasCodexSession).toBe(false)
          expect(rec.hasCodexToolCall).toBe(false)
          expect(rec.hasUserMarker).toBe(true)
        }
        expect(records[1]?.codexHome).toBeNull()
        expect(records[2]?.codexHome).toBe(isolatedHome)
        expect(records[3]?.codexHome).toBe(isolatedHome)
        expect(records[4]?.codexHome).toBe(hostCodexHome)
        expect(typeof records[5]?.codexHome).toBe("string")
        expect(records[5]?.codexHome).not.toBe(hostCodexHome)
        expect(String(records[5]?.codexHome).startsWith(path.join(directory, "execution-sources"))).toBe(true)
        expect(records[6]?.codexHome).toBe(hostCodexHome)
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    },
  )

  it.effect("does not expose host process.env to an injected Codex connectionFactory", () =>
    withEnv({ OMNIXA_HOST_SECRET_MARKER: "do-not-expose", CODEX_THREAD_ID: "parent-thread" }, () =>
      Effect.gen(function* () {
        const directory = yield* tmpdirScoped("omnixa-codex-injected-factory-")
        const peer = makePeer()
        const seenEnvs: Array<Readonly<Record<string, string | undefined>> | undefined> = []
        const contribution = ExecutionSourceBuiltins.codexContribution({
          dataDir: directory.path,
          connectionFactory: (input) => {
            seenEnvs.push(input.env)
            return peer.factory()
          },
        })
        const instance = (yield* contribution.inspect()).instances[0]
        yield* contribution.discover!({ cwd: directory.path, instance })
        yield* contribution.discover!({
          cwd: directory.path,
          instance: { ...instance, connection: { mode: "native_default", configProfile: "isolated" } },
        })
        expect(seenEnvs[0]).toBeUndefined()
        expect(Object.keys(seenEnvs[1] ?? {})).toEqual(["CODEX_HOME"])
      }).pipe(Effect.scoped),
    ),
  )
})

describe("Codex 0.162.1 real isolated CLI handshake (no paid model call)", () => {
  const realIt = testEffect(
    Layer.provide(NodeChildProcessSpawner.layer, Layer.merge(NodeFileSystem.layer, NodePath.layer)),
  )

  realIt.effect("handshakes with local codex app-server 0.162.1 using isolated CODEX_HOME", () =>
    Effect.gen(function* () {
      const codexPath = which("codex")
      if (!codexPath) return
      const versionProbe = Bun.spawnSync([codexPath, "--version"], { stdout: "pipe", stderr: "pipe" })
      if (versionProbe.exitCode !== 0 || !versionProbe.stdout.toString("utf8").includes("0.162.1")) return
      const isolatedHome = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(path.join(tmpdir(), "omnixa-codex-handshake-"))),
        (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
      )
      const result = yield* CodexAppServer.listModels(CodexAppServer.makeCodexAppServerProcessConnection, {
        cwd: isolatedHome,
        command: codexPath,
        env: {
          CODEX_HOME: isolatedHome,
          HOME: isolatedHome,
          XDG_CONFIG_HOME: path.join(isolatedHome, "config"),
          XDG_DATA_HOME: path.join(isolatedHome, "data"),
          XDG_CACHE_HOME: path.join(isolatedHome, "cache"),
        },
      }).pipe(Effect.provideService(ChildProcessSpawner, yield* ChildProcessSpawner))
      expect(result.cliVersion).toBe("0.162.1")
      expect(result.userAgent).toContain("0.162.1")
    }).pipe(Effect.scoped),
  )
})
