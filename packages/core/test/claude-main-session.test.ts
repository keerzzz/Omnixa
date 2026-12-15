import { describe, expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import path from "node:path"
import { Deferred, Effect, Fiber, Redacted, Schema } from "effect"
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import {
  CLAUDE_SDK_PINNED_VERSION,
  executeMainSession,
  readCliVersion,
  readMainSessionHistory,
  type ClaudeSdk,
} from "@omnixa/core/tool/claude-code-sdk"
import { ExecutionSourceBuiltins } from "@omnixa/core/execution-source/builtins"
import { Location } from "@omnixa/schema/location"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessageID } from "@omnixa/schema/session-message-id"
import { AbsolutePath } from "@omnixa/core/schema"
import { withEnv } from "./fixture/env"
import { tmpdir } from "./fixture/tmpdir"
import { awaitWithTimeout } from "./lib/effect"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const posixTest = process.platform === "win32" ? test.skip : test

describe("Claude Agent SDK 0.3.220 main-session contract (fixture)", () => {
  posixTest("reads the installed CLI version before native-session compatibility checks", async () => {
    await using directory = await tmpdir("omnixa-claude-version-")
    const command = path.join(directory.path, "claude")
    await Bun.write(
      command,
      `#!/bin/sh
[ "$1" = "--version" ] || exit 64
printf '%s\n' 'Claude Code 2.1.301'
`,
    )
    await chmod(command, 0o755)
    expect(await readCliVersion(command)).toBe("2.1.301")
  })

  posixTest("checks the installed CLI before SDK startup and accepts older initialization responses", async () => {
    await using directory = await tmpdir("omnixa-claude-legacy-")
    const command = path.join(directory.path, "claude")
    const version = path.join(directory.path, "version")
    await Bun.write(
      command,
      `#!/bin/sh
[ "$1" = "--version" ] || exit 64
cat "$(dirname "$0")/version"
`,
    )
    await chmod(command, 0o755)
    const calls: string[] = []
    const contribution = ExecutionSourceBuiltins.claudeCodeContribution({
      command,
      sdk: {
        query: () => {
          calls.push("query")
          return Object.assign((async function* () {})(), {
            initializationResult: async () => ({}),
            supportedModels: async () => {
              calls.push("models")
              return [{ value: "sonnet", displayName: "Sonnet", description: "" }]
            },
            close: () => calls.push("close"),
          })
        },
      },
    })
    const instance = (await run(contribution.inspect())).instances[0]
    const discover = () => run(contribution.discover!({ cwd: directory.path, instance }).pipe(Effect.result))
    await Bun.write(version, "invalid version")
    expect(await discover()).toMatchObject({ failure: "incompatible" })
    expect(calls).toEqual([])
    await Bun.write(version, "2.1.220 (Claude Code)")
    expect(await discover()).toMatchObject({ success: { cliVersion: "2.1.220", models: [{ id: "sonnet" }] } })
    expect(calls).toEqual(["query", "models", "close"])
  })

  test("reads supportedModels with an empty prompt and closes each isolated discovery query", async () => {
    await using directory = await tmpdir("omnixa-claude-discovery-")
    const calls: Parameters<ClaudeSdk["query"]>[0][] = []
    const discoveryOrder: string[] = []
    let closed = 0
    const contribution = ExecutionSourceBuiltins.claudeCodeContribution({
      // Bun provides a real cross-platform --version executable for the injected SDK.
      command: process.execPath,
      dataDir: directory.path,
      sdk: {
        query: (input) => {
          calls.push(input)
          return Object.assign((async function* () {})(), {
            supportedModels: async () => {
              discoveryOrder.push("models")
              return [
                { value: "default", displayName: "CLI default", description: "" },
                { value: "model-a", displayName: "A", description: "", supportedEffortLevels: ["high" as const] },
              ]
            },
            initializationResult: async () => {
              discoveryOrder.push("version")
              return { claude_code_version: Bun.version }
            },
            close: () => {
              closed++
            },
          })
        },
      },
    })
    const instance = (await run(contribution.inspect())).instances[0]
    expect(calls).toHaveLength(0)
    for (const configProfile of ["team-a", "team-b"]) {
      const result = await run(
        contribution.discover!({
          cwd: directory.path,
          instance: {
            ...instance,
            connection: { mode: "native_default", configProfile },
          },
        }),
      )
      expect(result).toMatchObject({
        cliVersion: Bun.version,
        models: [
          { id: "default", isDefault: true },
          { id: "model-a", name: "A", isDefault: false, supportedEfforts: ["high"] },
        ],
      })
    }
    expect(closed).toBe(2)
    expect(discoveryOrder).toEqual(["version", "models", "version", "models"])
    for (const call of calls) {
      expect(call.options).toMatchObject({
        cwd: directory.path,
        persistSession: false,
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
      })
      expect(call.options?.env?.CLAUDE_CONFIG_DIR).toContain(directory.path)
      if (typeof call.prompt === "string") throw new Error("Discovery must not send a prompt")
      expect(await Array.fromAsync(call.prompt)).toEqual([])
    }
    expect(calls[0]?.options?.env?.CLAUDE_CONFIG_DIR).not.toBe(calls[1]?.options?.env?.CLAUDE_CONFIG_DIR)
  })

  test("rejects a changed Claude handshake before publishing a mismatched catalog", async () => {
    const calls: string[] = []
    const contribution = ExecutionSourceBuiltins.claudeCodeContribution({
      command: process.execPath,
      sdk: {
        query: () =>
          Object.assign((async function* () {})(), {
            initializationResult: async () => ({ claude_code_version: "9.9.9" }),
            supportedModels: async () => {
              calls.push("models")
              return []
            },
            close: () => calls.push("close"),
          }),
      },
    })
    const instance = (await run(contribution.inspect())).instances[0]
    expect(await run(contribution.discover!({ cwd: process.cwd(), instance }).pipe(Effect.result))).toMatchObject({
      failure: "incompatible",
    })
    expect(calls).toEqual(["close"])
  })

  test("streams partial text before the final response and deduplicates complete assistant frames", async () => {
    const output = await run(
      Effect.gen(function* () {
        const firstDelta = yield* Deferred.make<void>()
        const releaseFinal = yield* Deferred.make<void>()
        const awaitFinal = Effect.runPromise(Deferred.await(releaseFinal))
        const chunks: string[] = []
        let partialMessages: boolean | undefined
        const sdk: ClaudeSdk = {
          query: (input) => {
            partialMessages = input.options?.includePartialMessages
            return (async function* () {
              yield { type: "system", subtype: "init", session_id: "stream-1" }
              yield { type: "stream_event", event: { type: "message_start", message: { id: "native-message-1" } } }
              yield {
                type: "stream_event",
                event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
              }
              await awaitFinal
              yield {
                type: "stream_event",
                event: {
                  type: "content_block_delta",
                  index: 0,
                  delta: { type: "thinking_delta", thinking: "private" },
                },
              }
              yield {
                type: "stream_event",
                parent_tool_use_id: "child-tool",
                event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "child private" } },
              }
              yield {
                type: "assistant",
                message: { id: "native-message-1", content: [{ type: "text", text: "Hello world" }] },
              }
              yield {
                type: "assistant",
                message: { id: "native-message-1", content: [{ type: "text", text: "Hello world" }] },
              }
              yield {
                type: "result",
                session_id: "stream-1",
                uuid: "result-1",
                result: "Hello world",
                usage: { input_tokens: 11, output_tokens: 2 },
              }
            })()
          },
        }
        const fiber = yield* executeMainSession(sdk, {
          prompt: "Hello",
          cwd: "/project",
          readOnly: true,
          onText: (delta) =>
            Effect.sync(() => void chunks.push(delta)).pipe(
              Effect.andThen(Deferred.succeed(firstDelta, undefined)),
              Effect.asVoid,
            ),
        }).pipe(Effect.forkChild)
        yield* awaitWithTimeout(Deferred.await(firstDelta), "Partial output was not delivered")
        expect(chunks).toEqual(["Hello"])
        yield* Deferred.succeed(releaseFinal, undefined)
        return { result: yield* Fiber.join(fiber), chunks, partialMessages }
      }),
    )
    expect(output.partialMessages).toBe(true)
    expect(output.chunks).toEqual(["Hello", " world"])
    expect(output.result.status).toBe("completed")
    expect(output.result.text).toBe("Hello world")
    expect(output.result.usage).toEqual({ input_tokens: 11, output_tokens: 2 })
  })

  test("persists session with isolated configDir, separates requested vs resolved model, and delivers multimodal attachments", async () => {
    let capturedOptions: Parameters<ClaudeSdk["query"]>[0]["options"] | undefined
    const capturedMessages: SDKUserMessage[] = []
    const observedTools: string[] = []

    const sdk: ClaudeSdk = {
      query: (input) => {
        capturedOptions = input.options
        return (async function* () {
          if (typeof input.prompt !== "string") {
            for await (const msg of input.prompt) capturedMessages.push(msg)
          }
          yield {
            type: "system",
            subtype: "init",
            session_id: "claude-main-1",
            model: "claude-sonnet-4-6-actual",
            claude_code_version: "2.1.300",
            tools: ["Read", "Edit", "Bash"],
          }
          yield {
            type: "assistant",
            session_id: "claude-main-1",
            message: {
              role: "assistant",
              model: "claude-sonnet-4-6-actual",
              content: [
                { type: "text", text: "Checking file..." },
                { type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "/project/a.ts" } },
              ],
            },
          }
          yield {
            type: "user",
            session_id: "claude-main-1",
            message: {
              role: "user",
              content: [{ type: "tool_result", tool_use_id: "tu-1", content: "export const a = 1", is_error: false }],
            },
          }
          yield {
            type: "result",
            subtype: "success",
            is_error: false,
            session_id: "claude-main-1",
            uuid: "res-uuid-1",
            result: "Verified file content",
            usage: { input_tokens: 200, output_tokens: 80 },
            total_cost_usd: 0.0042,
          }
        })()
      },
    }

    const result = await run(
      executeMainSession(sdk, {
        prompt: "Inspect attachment and file",
        attachments: [
          { kind: "image_base64", mime: "image/png", data: "iVBORw0KGgo=", name: "screen.png" },
          { kind: "text", text: "server path context", name: "notes.txt" },
        ],
        cwd: "/project",
        configDir: "/tmp/omnixa-claude-profile-a",
        model: "claude-sonnet-4-6",
        readOnly: false,
        settingSources: [],
        onPermission: async () => "allow",
        onToolUse: (ev) => Effect.sync(() => void observedTools.push(`use:${ev.name}`)),
        onToolResult: (ev) => Effect.sync(() => void observedTools.push(`res:${ev.toolUseID}`)),
      }),
    )

    expect(result.status).toBe("completed")
    expect(result.sessionID).toBe("claude-main-1")
    expect(result.messageID).toBe("res-uuid-1")
    expect(result.sdkVersion).toBe(CLAUDE_SDK_PINNED_VERSION)
    expect(result.cliVersion).toBe("2.1.300")
    expect(result.resolvedModel).toBe("claude-sonnet-4-6-actual")
    expect(result.costUSD).toBe(0.0042)
    expect(result.text).toBe("Verified file content")
    expect(observedTools).toEqual(["use:Read", "res:tu-1"])
    expect(capturedOptions?.persistSession).toBe(true)
    expect(capturedOptions?.settingSources).toEqual([])
    expect(capturedOptions?.env?.CLAUDE_CONFIG_DIR).toBe("/tmp/omnixa-claude-profile-a")
    expect(capturedMessages).toHaveLength(1)
    const content = capturedMessages[0]?.message.content
    expect(Array.isArray(content)).toBe(true)
    if (!Array.isArray(content)) throw new Error("Expected structured content blocks")
    expect(content.map((b) => b.type)).toEqual(["text", "image", "text"])
  })

  test("preserves observed partial text when the transport fails after acknowledgement", async () => {
    const sdk: ClaudeSdk = {
      query: () =>
        (async function* () {
          yield { type: "system", subtype: "init", session_id: "partial-failure" }
          yield { type: "stream_event", event: { type: "message_start", message: { id: "native-partial" } } }
          yield {
            type: "stream_event",
            event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Saved progress" } },
          }
          throw new Error("Transport disconnected")
        })(),
    }
    const result = await run(executeMainSession(sdk, { prompt: "Continue", cwd: "/project", readOnly: true }))
    expect(result.status).toBe("unknown")
    expect(result.text).toBe("Saved progress")
    expect(result.errorCode).toBe("transport_unknown")
    expect(result.sessionID).toBe("partial-failure")
  })

  test("classifies pre-ack transport failure as sent_no_ack/unknown instead of settled failed", async () => {
    const sdk: ClaudeSdk = {
      query: () =>
        (async function* () {
          throw new Error("Socket closed before init frame")
        })(),
    }
    const result = await run(executeMainSession(sdk, { prompt: "Start work", cwd: "/project", readOnly: false }))
    expect(result.status).toBe("unknown")
    expect(result.phase).toBe("sent_no_ack")
    expect(result.errorCode).toBe("sent_no_ack")
    expect(result.errorMessage).toContain("Socket closed before init frame")
  })

  test("enforces readOnly policy via PreToolUse hook even when SDK skips canUseTool", async () => {
    let preToolDecision: string | undefined
    let permissionCalls = 0
    const sdk: ClaudeSdk = {
      query: (input) =>
        (async function* () {
          const hook = input.options?.hooks?.PreToolUse?.[0]?.hooks?.[0]
          expect(hook).toBeDefined()
          const hookOut = await hook!(
            {
              hook_event_name: "PreToolUse",
              session_id: "claude-plan-1",
              transcript_path: "/tmp/t.jsonl",
              cwd: "/project",
              tool_name: "Write",
              tool_use_id: "tu-write",
              tool_input: { file_path: "/project/x.ts", content: "bad" },
            },
            "tu-write",
            { signal: new AbortController().signal },
          )
          if (typeof hookOut === "object" && hookOut !== null && "hookSpecificOutput" in hookOut) {
            const specific = hookOut.hookSpecificOutput
            if (
              typeof specific === "object" &&
              specific !== null &&
              "permissionDecision" in specific &&
              typeof specific.permissionDecision === "string"
            ) {
              preToolDecision = specific.permissionDecision
            }
          }
          yield { type: "result", is_error: false, session_id: "claude-plan-1", uuid: "u1", result: "Plan only" }
        })(),
    }

    const result = await run(
      executeMainSession(sdk, {
        prompt: "Try writing in Plan mode",
        cwd: "/project",
        readOnly: true,
        onPermission: async () => {
          permissionCalls += 1
          return "allow"
        },
      }),
    )

    expect(result.status).toBe("completed")
    expect(preToolDecision).toBe("deny")
    expect(permissionCalls).toBe(0)
  })

  test("redacts managedRoute API key in errors and results and isolates auth env", async () => {
    const secret = "sk-ant-super-secret-value-999"
    let capturedEnv: Record<string, string | undefined> | undefined
    const sdk: ClaudeSdk = {
      query: (input) => {
        capturedEnv = input.options?.env
        return (async function* () {
          yield { type: "system", subtype: "init", session_id: "claude-managed-1", model: "claude-sonnet-4-6" }
          yield { type: "assistant", message: { model: "<synthetic>", content: [] } }
          yield {
            type: "result",
            is_error: true,
            session_id: "claude-managed-1",
            uuid: "u-err",
            errors: [`Auth failed with key ${secret}`],
          }
        })()
      },
    }

    const result = await run(
      executeMainSession(sdk, {
        prompt: "Hello",
        cwd: "/project",
        readOnly: false,
        configDir: "/tmp/omnixa-managed-claude",
        managedRoute: {
          baseURL: "https://proxy.example.test",
          apiKey: Redacted.make(secret),
          apiModelID: "claude-sonnet-4-6",
        },
      }),
    )

    expect(result.status).toBe("failed")
    expect(result.resolvedModel).toBe("claude-sonnet-4-6")
    expect(result.errorMessage).not.toContain(secret)
    expect(result.errorMessage).toContain("[redacted]")
    expect(capturedEnv?.ANTHROPIC_BASE_URL).toBe("https://proxy.example.test")
    expect(capturedEnv?.ANTHROPIC_API_KEY).toBe(secret)
    expect(capturedEnv?.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
  })

  test("marks stream EOF without result frame as unknown and supports user interrupt", async () => {
    const eofSdk: ClaudeSdk = {
      query: () =>
        (async function* () {
          yield { type: "system", subtype: "init", session_id: "claude-eof-1", model: "claude-sonnet-4-6" }
        })(),
    }
    const eofResult = await run(
      executeMainSession(eofSdk, {
        prompt: "EOF test",
        cwd: "/project",
        readOnly: true,
      }),
    )
    expect(eofResult.status).toBe("unknown")
    expect(eofResult.phase).toBe("unknown")
    expect(eofResult.sessionID).toBe("claude-eof-1")

    const result = await run(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const interruptRef = yield* Deferred.make<() => Effect.Effect<void>>()
        let closed = 0
        const hangingSdk: ClaudeSdk = {
          query: (input) => ({
            close: () => {
              closed += 1
            },
            [Symbol.asyncIterator]: () => ({
              next: () =>
                new Promise((resolve) => {
                  const signal = input.options?.abortController?.signal
                  if (signal?.aborted) {
                    resolve({ done: true as const, value: undefined })
                    return
                  }
                  signal?.addEventListener("abort", () => {
                    resolve({ done: true as const, value: undefined })
                  })
                }),
              return: async () => ({ done: true as const, value: undefined }),
            }),
          }),
        }
        const fiber = yield* executeMainSession(hangingSdk, {
          prompt: "Wait forever",
          cwd: "/project",
          readOnly: true,
          onActiveHandle: (handle) =>
            Deferred.succeed(interruptRef, handle.interrupt).pipe(
              Effect.andThen(Deferred.succeed(started, undefined)),
              Effect.asVoid,
            ),
        }).pipe(Effect.forkChild)
        yield* awaitWithTimeout(Deferred.await(started), "Handle was not registered")
        const stop = yield* Deferred.await(interruptRef)
        yield* stop()
        const out = yield* Fiber.join(fiber)
        return { out, closed }
      }),
    )
    expect(result.out.status).toBe("interrupted")
    expect(result.closed).toBeGreaterThanOrEqual(1)
  })

  test("reads session history via SDK 0.3.220 getSessionInfo/getSessionMessages and verifies real pinned package exports", async () => {
    const sdk: ClaudeSdk = {
      query: () => (async function* () {})(),
      getSessionInfo: async (id) => ({ sessionId: id, summary: "Prev summary", cwd: "/project" }),
      getSessionMessages: async () => [
        { type: "user", text: "hi" },
        { type: "assistant", text: "hello" },
      ],
    }
    const history = await run(readMainSessionHistory(sdk, { sessionID: "claude-hist-1", dir: "/project" }))
    expect(history.info?.sessionId).toBe("claude-hist-1")
    expect(history.messages).toHaveLength(2)

    const realPkg = await import("@anthropic-ai/claude-agent-sdk")
    expect(typeof realPkg.query).toBe("function")
    expect(typeof realPkg.getSessionInfo).toBe("function")
    expect(typeof realPkg.getSessionMessages).toBe("function")
    expect(typeof realPkg.listSessions).toBe("function")
  })

  test("attributes native Claude runs to the configured endpoint without storing a gateway URL", async () => {
    const sdk: ClaudeSdk = {
      query: () =>
        (async function* () {
          yield { type: "system", subtype: "init", session_id: "claude-native", model: "sonnet" }
          yield { type: "assistant", message: { model: "deepseek-v4-flash", content: [] } }
          yield { type: "result", is_error: false, result: "Done" }
        })(),
    }
    const contribution = ExecutionSourceBuiltins.claudeCodeContribution({ sdk })
    for (const [endpoint, expected] of [
      ["https://api.deepseek.com/anthropic", "deepseek"],
      ["https://api.deepseek.com.example.org/private", undefined],
      ["https://api.anthropic.com", "anthropic"],
    ] as const) {
      const providers: Array<string | undefined> = []
      const result = await run(
        withEnv({ ANTHROPIC_BASE_URL: endpoint }, () =>
          Effect.scoped(
            contribution.startRun!({
              sessionID: SessionID.make("ses_provider"),
              executionID: "exec-provider",
              bindingID: "bind-provider",
              generation: 1,
              inputID: SessionMessageID.ID.make("msg_provider"),
              cwd: "/project",
              location: Location.Ref.make({ directory: AbsolutePath.make("/project") }),
              selection: { source: "claude-code", model: "sonnet" },
              connectionKey: "native:default:default",
              prompt: "Reply once",
              readOnly: true,
              onNativeBinding: (binding) => Effect.sync(() => void providers.push(binding.resolvedRuntime?.provider)),
            }),
          ),
        ),
      )
      expect(providers).toEqual([expected])
      expect(result.resolvedRuntime?.provider).toBe(expected)
      expect(result.resolvedRuntime?.model).toBe("deepseek-v4-flash")
    }
  })

  test("forwards verified effort 'max' to Claude SDK 0.3.220 and drops unverified 'ultra'", async () => {
    const capturedEfforts: Array<string | undefined> = []
    const sdk: ClaudeSdk = {
      query: (input) => {
        capturedEfforts.push(input.options?.effort)
        return (async function* () {
          yield {
            type: "result",
            subtype: "success",
            is_error: false,
            session_id: "claude-effort-1",
            uuid: "res-effort-1",
            result: "ok",
          }
        })()
      },
    }

    const contribution = ExecutionSourceBuiltins.claudeCodeContribution({ sdk })
    const inspected = await run(contribution.inspect())
    expect(inspected.models).toEqual([])

    await run(
      Effect.scoped(
        contribution.startRun!({
          sessionID: SessionID.make("ses_effort_1"),
          executionID: "ex-1",
          bindingID: "b-1",
          generation: 1,
          inputID: SessionMessageID.ID.make("msg_1"),
          cwd: "/project",
          location: Location.Ref.make({ directory: AbsolutePath.make("/project") }),
          selection: { source: "claude-code", model: "claude-opus-4-6", options: { effort: "max" } },
          connectionKey: "native:default:default",
          prompt: "Use max effort",
          readOnly: true,
        }),
      ),
    )

    await run(
      Effect.scoped(
        contribution.startRun!({
          sessionID: SessionID.make("ses_effort_2"),
          executionID: "ex-2",
          bindingID: "b-2",
          generation: 1,
          inputID: SessionMessageID.ID.make("msg_2"),
          cwd: "/project",
          location: Location.Ref.make({ directory: AbsolutePath.make("/project") }),
          selection: { source: "claude-code", model: "claude-opus-4-6", options: { effort: "ultra" } },
          connectionKey: "native:default:default",
          prompt: "Drop unverified ultra effort",
          readOnly: true,
        }),
      ),
    )

    expect(capturedEfforts).toEqual(["max", undefined])
  })

  posixTest(
    "strips inherited parent-session env in readCliVersion, default listModels, and default executeMainSession",
    async () => {
      await using directory = await tmpdir("omnixa-claude-env-")
      const recordPath = path.join(directory.path, "claude-probe.jsonl")
      const command = path.join(directory.path, "claude")
      await Bun.write(
        command,
        `#!/usr/bin/env bun
import { appendFileSync } from "node:fs"
appendFileSync(${JSON.stringify(recordPath)}, JSON.stringify({
  args: process.argv.slice(2),
  hasClaudeCode: "CLAUDECODE" in process.env,
  hasClaudeSession: "CLAUDE_CODE_SESSION_ID" in process.env,
  hasClaudeSocket: "CLAUDE_CODE_MESSAGING_SOCKET" in process.env,
  hasClaudeToken: "CLAUDE_CODE_MESSAGING_TOKEN" in process.env,
  hasCodexThread: "CODEX_THREAD_ID" in process.env,
  hasUserMarker: process.env.OMNIXA_USER_ENV_MARKER === "keep-claude",
}) + "\\n")
if (process.argv[2] === "--version") {
  process.stdout.write("Claude Code 2.1.301\\n")
  process.exit(0)
}
process.exit(64)
`,
      )
      await chmod(command, 0o755)

      let listModelsEnv: Record<string, string | undefined> | undefined
      let listModelsInheritedEnv: Record<string, string | undefined> | undefined
      let listModelsProfileEnv: Record<string, string | undefined> | undefined
      let executeEnv: Record<string, string | undefined> | undefined
      let executeInheritedEnv: Record<string, string | undefined> | undefined
      const sdk: ClaudeSdk = {
        query: (input) => {
          if (input.options?.persistSession === false) {
            if (!listModelsEnv) listModelsEnv = input.options.env
            else if (!listModelsInheritedEnv) listModelsInheritedEnv = input.options.env
            else listModelsProfileEnv = input.options.env
            return Object.assign((async function* () {})(), {
              initializationResult: async () => ({ claude_code_version: "2.1.301" }),
              supportedModels: async () => [{ value: "sonnet", displayName: "Sonnet", description: "" }],
              close: () => {},
            })
          }
          if (!executeEnv) executeEnv = input.options?.env
          else executeInheritedEnv = input.options?.env
          return (async function* () {
            yield { type: "result", is_error: false, session_id: "claude-env-1", result: "ok" }
          })()
        },
      }
      const contribution = ExecutionSourceBuiltins.claudeCodeContribution({ command, sdk, dataDir: directory.path })

      await run(
        withEnv(
          {
            CLAUDECODE: "1",
            CLAUDE_CODE_SESSION_ID: "parent-claude-ses",
            CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/parent-claude.sock",
            CLAUDE_CODE_MESSAGING_TOKEN: "parent-claude-tok",
            CODEX_THREAD_ID: "parent-codex-thread",
            OMNIXA_USER_ENV_MARKER: "keep-claude",
            CLAUDE_CONFIG_DIR: undefined,
          },
          () =>
            Effect.gen(function* () {
              const version = yield* Effect.promise(() => readCliVersion(command))
              expect(version).toBe("2.1.301")

              const instance = (yield* contribution.inspect()).instances[0]
              const discovered = yield* contribution.discover!({ cwd: directory.path, instance })
              expect(discovered.cliVersion).toBe("2.1.301")

              const executed = yield* executeMainSession(sdk, {
                prompt: "Default connection env check (CLAUDE_CONFIG_DIR unset)",
                cwd: directory.path,
                readOnly: true,
              })
              expect(executed.status).toBe("completed")
            }),
        ),
      )

      // When host CLAUDE_CONFIG_DIR is set, default discovery/execution inherits it while explicit profile overrides it.
      await run(
        withEnv(
          {
            CLAUDECODE: "1",
            OMNIXA_USER_ENV_MARKER: "keep-claude",
            CLAUDE_CONFIG_DIR: "/tmp/omnixa-review-fixture-claude",
          },
          () =>
            Effect.gen(function* () {
              const instance = (yield* contribution.inspect()).instances[0]
              yield* contribution.discover!({ cwd: directory.path, instance })
              yield* contribution.discover!({
                cwd: directory.path,
                instance: {
                  ...instance,
                  id: "profile-a",
                  connection: { mode: "native_default", instanceID: "profile-a", configProfile: "profile-a" },
                },
              })
              yield* executeMainSession(sdk, {
                prompt: "Default connection env check (CLAUDE_CONFIG_DIR inherited)",
                cwd: directory.path,
                readOnly: true,
              })
            }),
        ),
      )

      const parseRecord = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
      const probes = (await Bun.file(recordPath).text())
        .trim()
        .split("\n")
        .map((line) => parseRecord(line))
      expect(probes).toHaveLength(4)
      for (const probe of probes) {
        expect(probe.hasClaudeCode).toBe(false)
        expect(probe.hasClaudeSession).toBe(false)
        expect(probe.hasClaudeSocket).toBe(false)
        expect(probe.hasClaudeToken).toBe(false)
        expect(probe.hasCodexThread).toBe(false)
        expect(probe.hasUserMarker).toBe(true)
      }

      for (const env of [listModelsEnv, executeEnv]) {
        expect(env).toBeDefined()
        expect(env?.CLAUDECODE).toBeUndefined()
        expect(env?.CLAUDE_CODE_SESSION_ID).toBeUndefined()
        expect(env?.CLAUDE_CODE_MESSAGING_SOCKET).toBeUndefined()
        expect(env?.CLAUDE_CODE_MESSAGING_TOKEN).toBeUndefined()
        expect(env?.CODEX_THREAD_ID).toBeUndefined()
        expect(env?.OMNIXA_USER_ENV_MARKER).toBe("keep-claude")
        expect(env?.CLAUDE_CONFIG_DIR).toBeUndefined()
      }

      expect(listModelsInheritedEnv?.CLAUDECODE).toBeUndefined()
      expect(listModelsInheritedEnv?.CLAUDE_CONFIG_DIR).toBe("/tmp/omnixa-review-fixture-claude")
      expect(executeInheritedEnv?.CLAUDECODE).toBeUndefined()
      expect(executeInheritedEnv?.CLAUDE_CONFIG_DIR).toBe("/tmp/omnixa-review-fixture-claude")

      expect(listModelsProfileEnv?.CLAUDECODE).toBeUndefined()
      expect(listModelsProfileEnv?.CLAUDE_CONFIG_DIR).toBeDefined()
      expect(listModelsProfileEnv?.CLAUDE_CONFIG_DIR).not.toBe("/tmp/omnixa-review-fixture-claude")
      expect(listModelsProfileEnv?.CLAUDE_CONFIG_DIR?.startsWith(path.join(directory.path, "execution-sources"))).toBe(
        true,
      )
      expect(listModelsProfileEnv?.XDG_CONFIG_HOME).toBe(path.join(listModelsProfileEnv!.CLAUDE_CONFIG_DIR!, "config"))
    },
  )

  test("strips parent-session markers in managedRoute + configDir SDK input without caching across runs", async () => {
    const capturedEnvs: Array<Record<string, string | undefined> | undefined> = []
    const sdk: ClaudeSdk = {
      query: (input) => {
        capturedEnvs.push(input.options?.env)
        return (async function* () {
          yield { type: "result", is_error: false, session_id: "claude-managed-env", result: "ok" }
        })()
      },
    }

    await run(
      withEnv(
        {
          CLAUDECODE: "1",
          CLAUDE_CODE_SESSION_ID: "parent-ses",
          CODEX_THREAD_ID: "parent-codex",
          CLAUDE_CONFIG_DIR: undefined,
          XDG_CONFIG_HOME: undefined,
          XDG_CACHE_HOME: undefined,
          XDG_DATA_HOME: undefined,
          ANTHROPIC_BASE_URL: undefined,
          ANTHROPIC_API_KEY: undefined,
          ANTHROPIC_AUTH_TOKEN: "inherited-conflict-token",
          CLAUDE_CODE_USE_BEDROCK: "1",
          CLAUDE_CODE_USE_VERTEX: "1",
          OMNIXA_DYNAMIC_CLAUDE: "run-1",
        },
        () =>
          Effect.gen(function* () {
            yield* executeMainSession(sdk, {
              prompt: "Managed run 1",
              cwd: "/project",
              readOnly: true,
              configDir: "/tmp/claude-isolated-1",
              managedRoute: {
                baseURL: "https://managed.example.test",
                apiKey: Redacted.make("sk-managed-test-key"),
                apiModelID: "claude-sonnet-4-6",
              },
            })
            process.env.OMNIXA_DYNAMIC_CLAUDE = "run-2"
            yield* executeMainSession(sdk, {
              prompt: "Default run 2",
              cwd: "/project",
              readOnly: true,
            })
          }),
      ),
    )

    expect(capturedEnvs).toHaveLength(2)
    const [managedEnv, defaultEnv] = capturedEnvs
    expect(managedEnv?.CLAUDECODE).toBeUndefined()
    expect(managedEnv?.CLAUDE_CODE_SESSION_ID).toBeUndefined()
    expect(managedEnv?.CODEX_THREAD_ID).toBeUndefined()
    expect(managedEnv?.CLAUDE_CONFIG_DIR).toBe("/tmp/claude-isolated-1")
    expect(managedEnv?.XDG_CONFIG_HOME).toBe(path.join("/tmp/claude-isolated-1", "config"))
    expect(managedEnv?.ANTHROPIC_AUTH_TOKEN).toBeUndefined()
    expect(managedEnv?.CLAUDE_CODE_USE_BEDROCK).toBeUndefined()
    expect(managedEnv?.CLAUDE_CODE_USE_VERTEX).toBeUndefined()
    expect(managedEnv?.ANTHROPIC_BASE_URL).toBe("https://managed.example.test")
    expect(managedEnv?.ANTHROPIC_API_KEY).toBe("sk-managed-test-key")
    expect(managedEnv?.OMNIXA_DYNAMIC_CLAUDE).toBe("run-1")

    expect(defaultEnv?.CLAUDECODE).toBeUndefined()
    expect(defaultEnv?.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(defaultEnv?.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(defaultEnv?.ANTHROPIC_API_KEY).toBeUndefined()
    expect(defaultEnv?.OMNIXA_DYNAMIC_CLAUDE).toBe("run-2")
  })
})
