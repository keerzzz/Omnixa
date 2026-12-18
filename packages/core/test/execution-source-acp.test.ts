import { describe, expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import path from "node:path"
import { Effect, Fiber, Schema } from "effect"
import { CrossSpawnSpawner } from "@omnixa/util/cross-spawn-spawner"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Location } from "@omnixa/schema/location"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessageID } from "@omnixa/schema/session-message-id"
import { AbsolutePath } from "@omnixa/schema/schema"
import { AcpExecutionSource } from "../src/execution-source/acp"
import type { ExecutionPermissionRequest, ExecutionRunInput } from "../src/execution-source/types"
import { withEnv } from "./fixture/env"
import { tmpdir } from "./fixture/tmpdir"

const posixTest = process.platform === "win32" ? test.skip : test

function runInput(cwd: string): ExecutionRunInput {
  return {
    sessionID: SessionID.make("ses_acp_test"),
    executionID: "exec_acp_test",
    bindingID: "bind_acp_test",
    generation: 1,
    inputID: SessionMessageID.ID.make("msg_acp_test"),
    cwd,
    location: Location.Ref.make({ directory: AbsolutePath.make(cwd) }),
    selection: {
      source: ExecutionSource.ID.make("opencode"),
      model: "default",
      connection: { mode: "native_default", instanceID: "native-default" },
    },
    connectionKey: "native:default",
    prompt: "Summarize this project",
    instructionsText: "Use the project conventions",
    readOnly: false,
  }
}

describe("ACP execution sources", () => {
  posixTest(
    "preserves the exact ACP runtime model when the CLI separates thought level from its model update",
    async () => {
      await using directory = await tmpdir("omnixa-agy-runtime-")
      const command = path.join(directory.path, "agy")
      await Bun.write(command, '#!/bin/sh\n[ "$1" = "--version" ] && echo 1.5.30\n')
      await chmod(command, 0o755)
      const options = () =>
        [
          { id: "model", name: "Model", category: "model", currentValue: "gemini-4-hydrogen" },
          { id: "thought_level", name: "Thought level", category: "thought_level", currentValue: "low" },
        ].map((option) => ({
          ...option,
          type: "select" as const,
          options: [{ value: option.currentValue, name: option.currentValue }],
        }))
      const contribution = AcpExecutionSource.contribution("agy", {
        command,
        connectionFactory: ({ onUpdate }) =>
          Effect.succeed({
            initialize: async () => ({ protocolVersion: 1 }),
            newSession: async () => "ses_agy",
            openSession: async () => ({
              sessionID: "ses_agy",
              model: "gemini-4-hydrogen-low",
              availableModels: ["gemini-4-hydrogen-high", "gemini-4-hydrogen-low"],
            }),
            loadSession: async () => {},
            prompt: async (sessionID) => {
              await onUpdate({
                sessionId: sessionID,
                update: { sessionUpdate: "config_option_update", configOptions: options() },
              })
              await onUpdate({
                sessionId: sessionID,
                update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" } },
              })
              return { stopReason: "end_turn", sessionID, requestID: 1 }
            },
            cancel: async () => {},
            close: async () => {},
          }),
      })
      const result = await Effect.runPromise(
        Effect.scoped(
          contribution.startRun!({
            ...runInput(directory.path),
            selection: {
              ...runInput(directory.path).selection,
              source: ExecutionSource.ID.make("agy"),
              model: "gemini-4-hydrogen-low",
            },
          }),
        ),
      )
      expect(result).toMatchObject({
        status: "completed",
        text: "Done",
        resolvedRuntime: { model: "gemini-4-hydrogen-low", cliVersion: "1.5.30" },
      })
    },
  )

  posixTest(
    "uses only fixed agy reads and reports incompatible or unauthenticated output without leaking it",
    async () => {
      await using directory = await tmpdir("omnixa-agy-source-")
      const command = path.join(directory.path, "agy")
      await Bun.write(
        command,
        `#!/bin/sh
printf '%s\\n' "$*" >> calls
case "$*" in
  --version) cat version ;;
  models) cat output ;;
  *) exit 64 ;;
esac
`,
      )
      await chmod(command, 0o755)
      const agy = AcpExecutionSource.contribution("agy", { command })
      const instance = (await Effect.runPromise(agy.inspect())).instances[0]
      const discover = (connection = instance.connection) =>
        Effect.runPromise(
          agy.discover!({ cwd: directory.path, instance: { ...instance, connection } }).pipe(Effect.result),
        )
      const version = path.join(directory.path, "version")
      const output = path.join(directory.path, "output")
      const calls = path.join(directory.path, "calls")
      expect(await discover({ mode: "managed", providerID: "test" })).toMatchObject({
        failure: "configuration_required",
      })
      expect(await discover({ mode: "native_default", configProfile: "other" })).toMatchObject({
        failure: "configuration_required",
      })
      expect(await Bun.file(calls).exists()).toBe(false)
      await Bun.write(version, "1.5.30")
      await Bun.write(output, "Fetching available models...\nagy-gemini-4-high  Gemini 4 (High)\n")
      expect(await discover()).toMatchObject({
        success: { cliVersion: "1.5.30", models: [{ id: "agy-gemini-4-high", name: "Gemini 4 (High)" }] },
      })
      expect(await Bun.file(calls).text()).toBe("--version\nmodels\n")

      await Bun.write(version, "not-a-version")
      expect(await discover()).toMatchObject({ failure: "incompatible" })
      expect(await Bun.file(calls).text()).toBe("--version\nmodels\n--version\n")

      await Bun.write(version, "1.5.31")
      await Bun.write(output, "Please sign in: private-fixture-value")
      expect(await discover()).toMatchObject({ failure: "configuration_required" })
      await Bun.write(output, "Unsupported output: private-fixture-value")
      expect(await discover()).toMatchObject({ failure: "incompatible" })
      await Bun.write(output, "Available models:\nfixture-model  Fixture Model\n")
      expect(await discover()).toMatchObject({
        success: { cliVersion: "1.5.31", models: [{ id: "fixture-model", name: "Fixture Model" }] },
      })
      expect(await Bun.file(calls).text()).toBe("--version\nmodels\n--version\n" + "--version\nmodels\n".repeat(3))

      const execution = await Effect.runPromise(
        agy.startRun!({
          ...runInput(directory.path),
          selection: { ...runInput(directory.path).selection, source: ExecutionSource.ID.make("agy") },
        }).pipe(Effect.scoped),
      )
      expect(execution).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
      expect(await Bun.file(calls).text()).toEndWith("--version\n")
    },
  )

  posixTest("discovers project models and routes ACP permission requests through Omnixa", async () => {
    await using directory = await tmpdir("omnixa-acp-source-")
    const command = path.join(directory.path, "opencode")
    await Bun.write(
      command,
      `#!/bin/sh
printf '%s\\n' "$*" >> calls
case "$1" in
  --version) printf '%s\\n' 'opencode v2.5.1' ;;
  models)
    [ "$2" = "--standalone" ] || exit 65
    printf '%s\\n' 'fixture/model-one' 'fixture/model-two'
    ;;
  *) exit 64 ;;
esac
`,
    )
    await chmod(command, 0o755)

    const requests: ExecutionPermissionRequest[] = []
    const responses: unknown[] = []
    let requestedModel: string | undefined = "unset"
    const contribution = AcpExecutionSource.contribution("opencode", {
      command,
      connectionFactory: ({ onUpdate, requestPermission }) =>
        Effect.succeed({
          initialize: async () => ({ protocolVersion: 1 }),
          newSession: async () => "ses_acp",
          openSession: async (_cwd, model) => {
            requestedModel = model
            return { sessionID: "ses_acp", model: "fixture/model-one" }
          },
          loadSession: async () => {},
          prompt: async (sessionID) => {
            responses.push(
              await requestPermission({
                sessionId: sessionID,
                toolCall: {
                  toolCallId: "call-command",
                  title: "Run npm test",
                  kind: "execute",
                  status: "pending",
                  rawInput: { command: "npm test" },
                  locations: [],
                },
                options: [
                  { optionId: "allow-once", kind: "allow_once", name: "Allow once" },
                  { optionId: "allow-always", kind: "allow_always", name: "Always allow" },
                  { optionId: "reject-once", kind: "reject_once", name: "Reject once" },
                ],
              }),
            )
            responses.push(
              await requestPermission({
                sessionId: sessionID,
                toolCall: {
                  toolCallId: "call-edit",
                  title: "Edit src/index.ts",
                  kind: "edit",
                  status: "pending",
                  rawInput: { filePath: "src/index.ts" },
                  locations: [{ path: "/workspace/project/src/index.ts" }],
                },
                options: [{ optionId: "reject-once", kind: "reject_once", name: "Reject once" }],
              }),
            )
            await onUpdate({
              sessionId: sessionID,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" } },
            })
            return { stopReason: "end_turn", sessionID, requestID: 1 }
          },
          cancel: async () => {},
          close: async () => {},
        }),
    })

    const instance: ExecutionSource.InstanceDescriptor = {
      id: "native-default",
      label: "OpenCode",
      connection: { mode: "native_default", instanceID: "native-default" },
      available: true,
    }
    const discovery = await Effect.runPromise(contribution.discover!({ cwd: directory.path, instance }))
    expect(discovery).toEqual({
      cliVersion: "2.5.1",
      models: [
        { id: "fixture/model-one", name: "model-one", modelProvider: "fixture" },
        { id: "fixture/model-two", name: "model-two", modelProvider: "fixture" },
      ],
    })
    expect(await Bun.file(path.join(directory.path, "calls")).text()).toBe("--version\nmodels --standalone\n")
    expect(contribution.capabilities.permissions).toEqual({
      command: "omnixa_intercept",
      fileWrite: "omnixa_intercept",
      permissionsApproval: "omnixa_intercept",
      userInput: "unsupported",
      mcpElicitation: "unsupported",
      dynamicTool: "unsupported",
    })

    const input: ExecutionRunInput = {
      ...runInput(directory.path),
      onPermission: (request) => {
        requests.push(request)
        return Effect.succeed(request.kind === "command" ? "allow" : "deny")
      },
    }
    const slash = await Effect.runPromise(Effect.scoped(contribution.startRun!({ ...input, prompt: " /review" })))
    expect(slash).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
    expect(requestedModel).toBe("unset")
    const result = await Effect.runPromise(Effect.scoped(contribution.startRun!(input)))

    expect(requestedModel).toBeUndefined()
    expect(requests).toEqual([
      {
        kind: "command",
        toolName: "bash",
        command: "npm test",
        cwd: directory.path,
        requestID: "call-command",
        externalSessionID: "ses_acp",
      },
      {
        kind: "file_write",
        toolName: "edit",
        cwd: directory.path,
        paths: ["/workspace/project/src/index.ts"],
        requestID: "call-edit",
        externalSessionID: "ses_acp",
      },
    ])
    expect(responses).toEqual([
      { outcome: { outcome: "selected", optionId: "allow-once" } },
      { outcome: { outcome: "selected", optionId: "reject-once" } },
    ])
    expect(result).toMatchObject({
      status: "completed",
      phase: "settled",
      text: "Done",
      resolvedRuntime: { provider: "fixture", model: "fixture/model-one" },
    })
  })

  posixTest("keeps the ACP connection open for the Session interrupt handler", async () => {
    await using directory = await tmpdir("omnixa-acp-stop-")
    const command = path.join(directory.path, "opencode")
    await Bun.write(
      command,
      `#!/bin/sh
[ "$*" = "--version" ] && echo 2.5.1
`,
    )
    await chmod(command, 0o755)
    const events: string[] = []
    const started = Promise.withResolvers<void>()
    const stopped = Promise.withResolvers<void>()
    const contribution = AcpExecutionSource.contribution("opencode", {
      command,
      connectionFactory: () =>
        Effect.succeed({
          initialize: async () => ({ protocolVersion: 1 }),
          newSession: async () => "ses_stop",
          openSession: async () => ({ sessionID: "ses_stop" }),
          loadSession: async () => {},
          prompt: async (sessionID) => {
            started.resolve()
            await stopped.promise
            return { stopReason: "cancelled", sessionID, requestID: 1 }
          },
          cancel: async (sessionID) => {
            events.push(`cancel ${sessionID}`)
            stopped.resolve()
          },
          close: async () => {
            events.push("close")
          },
        }),
    })
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let interrupt: () => Effect.Effect<void> = () => Effect.die("Missing active ACP handle")
          const running = yield* contribution.startRun!({
            ...runInput(directory.path),
            onActiveHandle: (handle) =>
              Effect.sync(() => {
                interrupt = handle.interrupt
              }),
          }).pipe(
            Effect.onInterrupt(() => interrupt()),
            Effect.forkChild(),
          )
          yield* Effect.promise(() => started.promise)
          yield* Fiber.interrupt(running)
        }),
      ),
    )
    expect(events).toEqual(["cancel ses_stop", "close"])
  })

  posixTest(
    "strips inherited parent-session env and applies per-source defaults across real ACP discovery and bridge spawn",
    async () => {
      await using directory = await tmpdir("omnixa-acp-env-")
      const recordPath = path.join(directory.path, "env-observations.jsonl")
      const makeFakeCli = async (name: "opencode" | "agy", versionOutput: string, modelsOutput: string) => {
        const scriptPath = path.join(directory.path, name)
        const script = `#!/usr/bin/env bun
import { appendFileSync } from "node:fs"
const args = process.argv.slice(2)
const stage = args[0] === "--version" ? "version" : args[0] === "models" ? "models" : args[0] === "acp" ? "acp" : "other"
appendFileSync(${JSON.stringify(recordPath)}, JSON.stringify({
  source: ${JSON.stringify(name)},
  stage,
  hasClaudeCode: "CLAUDECODE" in process.env,
  hasClaudeSession: "CLAUDE_CODE_SESSION_ID" in process.env,
  hasClaudeSocket: "CLAUDE_CODE_MESSAGING_SOCKET" in process.env,
  hasClaudeToken: "CLAUDE_CODE_MESSAGING_TOKEN" in process.env,
  hasCodexThread: "CODEX_THREAD_ID" in process.env,
  hasCodexSession: "CODEX_SESSION_ID" in process.env,
  hasCodexToolCall: "CODEX_TOOL_CALL_ID" in process.env,
  hasUserMarker: process.env.OMNIXA_USER_ENV_MARKER === "keep-me",
  noColor: process.env.NO_COLOR ?? null,
  disableAutoupdate: process.env.OPENCODE_DISABLE_AUTOUPDATE ?? null,
}) + "\\n")
if (stage === "version") {
  process.stdout.write(${JSON.stringify(versionOutput + "\n")})
  process.exit(0)
}
if (stage === "models") {
  process.stdout.write(${JSON.stringify(modelsOutput + "\n")})
  process.exit(0)
}
if (stage === "acp") {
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
        send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1 } })
      } else if (message.method === "session/new") {
        send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "ses_env_real" } })
      } else if (message.method === "session/prompt") {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: message.params.sessionId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } },
          },
        })
        send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } })
      }
    }
  })
} else {
  process.exit(64)
}
`
        await Bun.write(scriptPath, script)
        await chmod(scriptPath, 0o755)
        return scriptPath
      }

      const opencodeCmd = await makeFakeCli("opencode", "opencode v2.5.1", "fixture/model-a")
      const agyCmd = await makeFakeCli("agy", "1.5.30", "Available models:\nagy-model  Agy Model")
      const opencodeDiscover = AcpExecutionSource.contribution("opencode", { command: opencodeCmd })
      const opencodeRun = AcpExecutionSource.contribution("opencode", { command: opencodeCmd })
      const agyDiscover = AcpExecutionSource.contribution("agy", { command: agyCmd })
      const agyRun = AcpExecutionSource.contribution("agy", { command: agyCmd })

      await Effect.runPromise(
        withEnv(
          {
            CLAUDECODE: "1",
            CLAUDE_CODE_SESSION_ID: "parent-claude-ses",
            CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/parent-claude.sock",
            CLAUDE_CODE_MESSAGING_TOKEN: "parent-claude-tok",
            CODEX_THREAD_ID: "parent-codex-thread",
            CODEX_SESSION_ID: "parent-codex-ses",
            CODEX_TOOL_CALL_ID: "parent-codex-tool",
            OMNIXA_USER_ENV_MARKER: "keep-me",
            NO_COLOR: undefined,
            OPENCODE_DISABLE_AUTOUPDATE: undefined,
          },
          () =>
            Effect.gen(function* () {
              const ocInstance = (yield* opencodeDiscover.inspect()).instances[0]
              const agyInstance = (yield* agyDiscover.inspect()).instances[0]
              yield* opencodeDiscover.discover!({ cwd: directory.path, instance: ocInstance })
              const ocRun = yield* Effect.scoped(opencodeRun.startRun!(runInput(directory.path)))
              expect(ocRun.status).toBe("completed")

              yield* agyDiscover.discover!({ cwd: directory.path, instance: agyInstance })
              const agyResult = yield* Effect.scoped(
                agyRun.startRun!({
                  ...runInput(directory.path),
                  selection: {
                    ...runInput(directory.path).selection,
                    source: ExecutionSource.ID.make("agy"),
                  },
                }),
              )
              expect(agyResult.status).toBe("completed")
            }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
        ),
      )

      const parseRecord = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
      const records = (await Bun.file(recordPath).text())
        .trim()
        .split("\n")
        .map((line) => parseRecord(line))

      expect(records).toHaveLength(8)
      for (const rec of records) {
        expect(rec.hasClaudeCode).toBe(false)
        expect(rec.hasClaudeSession).toBe(false)
        expect(rec.hasClaudeSocket).toBe(false)
        expect(rec.hasClaudeToken).toBe(false)
        expect(rec.hasCodexThread).toBe(false)
        expect(rec.hasCodexSession).toBe(false)
        expect(rec.hasCodexToolCall).toBe(false)
        expect(rec.hasUserMarker).toBe(true)
      }

      const opencodeRecords = records.filter((r) => r.source === "opencode")
      expect(opencodeRecords.map((r) => r.stage)).toEqual(["version", "models", "version", "acp"])
      for (const rec of opencodeRecords) {
        expect(rec.noColor).toBe("1")
        expect(rec.disableAutoupdate).toBe("true")
      }

      const agyRecords = records.filter((r) => r.source === "agy")
      expect(agyRecords.map((r) => r.stage)).toEqual(["version", "models", "version", "acp"])
      for (const rec of agyRecords) {
        expect(rec.disableAutoupdate).toBeNull()
        expect(rec.noColor).toBe(rec.stage === "acp" ? null : "1")
      }
    },
  )

  posixTest(
    "preserves user-set env vars for agy bridge and refreshes snapshots between consecutive requests",
    async () => {
      await using directory = await tmpdir("omnixa-acp-snapshot-")
      const recordPath = path.join(directory.path, "snapshot-observations.jsonl")
      const command = path.join(directory.path, "agy")
      await Bun.write(
        command,
        `#!/usr/bin/env bun
import { appendFileSync } from "node:fs"
const args = process.argv.slice(2)
const stage = args[0] === "--version" ? "version" : args[0] === "models" ? "models" : args[0] === "acp" ? "acp" : "other"
appendFileSync(${JSON.stringify(recordPath)}, JSON.stringify({
  stage,
  noColor: process.env.NO_COLOR ?? null,
  disableAutoupdate: process.env.OPENCODE_DISABLE_AUTOUPDATE ?? null,
  dynamicMarker: process.env.OMNIXA_DYNAMIC_MARKER ?? null,
}) + "\\n")
if (stage === "version") {
  process.stdout.write("1.5.30\\n")
  process.exit(0)
}
if (stage === "models") {
  process.stdout.write("Available models:\\nagy-model  Agy Model\\n")
  process.exit(0)
}
if (stage === "acp") {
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
        send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: 1 } })
      } else if (message.method === "session/new") {
        send({ jsonrpc: "2.0", id: message.id, result: { sessionId: "ses_snap" } })
      } else if (message.method === "session/prompt") {
        send({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: message.params.sessionId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } },
          },
        })
        send({ jsonrpc: "2.0", id: message.id, result: { stopReason: "end_turn" } })
      }
    }
  })
} else {
  process.exit(64)
}
`,
      )
      await chmod(command, 0o755)
      const agy = AcpExecutionSource.contribution("agy", { command })

      await Effect.runPromise(
        withEnv(
          {
            NO_COLOR: "0",
            OPENCODE_DISABLE_AUTOUPDATE: "false",
            OMNIXA_DYNAMIC_MARKER: "req-1",
          },
          () =>
            Effect.gen(function* () {
              const res1 = yield* Effect.scoped(
                agy.startRun!({
                  ...runInput(directory.path),
                  selection: { ...runInput(directory.path).selection, source: ExecutionSource.ID.make("agy") },
                }),
              )
              expect(res1.status).toBe("completed")

              process.env.OMNIXA_DYNAMIC_MARKER = "req-2"
              const res2 = yield* Effect.scoped(
                agy.startRun!({
                  ...runInput(directory.path),
                  selection: { ...runInput(directory.path).selection, source: ExecutionSource.ID.make("agy") },
                }),
              )
              expect(res2.status).toBe("completed")
            }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node))),
        ),
      )

      const parseRecord = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
      const records = (await Bun.file(recordPath).text())
        .trim()
        .split("\n")
        .map((line) => parseRecord(line))

      expect(records).toEqual([
        { stage: "version", noColor: "1", disableAutoupdate: "false", dynamicMarker: "req-1" },
        { stage: "acp", noColor: "0", disableAutoupdate: "false", dynamicMarker: "req-1" },
        { stage: "version", noColor: "1", disableAutoupdate: "false", dynamicMarker: "req-2" },
        { stage: "acp", noColor: "0", disableAutoupdate: "false", dynamicMarker: "req-2" },
      ])
    },
  )

  posixTest(
    "blocks read-only, tool-restricted, and slash prompts before version probe or bridge creation, and blocks version mismatch before bridge creation",
    async () => {
      await using directory = await tmpdir("omnixa-acp-guards-")
      for (const source of ["opencode", "agy"] as const) {
        const callsFile = path.join(directory.path, `${source}-calls`)
        const command = path.join(directory.path, source)
        await Bun.write(
          command,
          `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(callsFile)}
[ "$1" = "--version" ] && printf '%s\\n' '9.9.9'
`,
        )
        await chmod(command, 0o755)
        let factoryCalls = 0
        const contribution = AcpExecutionSource.contribution(source, {
          command,
          connectionFactory: () => {
            factoryCalls += 1
            return Effect.fail(new Error("Bridge should not be created"))
          },
        })
        const base = {
          ...runInput(directory.path),
          selection: { ...runInput(directory.path).selection, source: ExecutionSource.ID.make(source) },
        }

        for (const blocked of [
          { ...base, readOnly: true },
          { ...base, allowedTools: ["Read"] },
          { ...base, disallowedTools: ["Bash"] },
          { ...base, prompt: " /help" },
        ]) {
          const result = await Effect.runPromise(Effect.scoped(contribution.startRun!(blocked)))
          expect(result).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
        }
        expect(await Bun.file(callsFile).exists()).toBe(false)
        expect(factoryCalls).toBe(0)

        // Version mismatch may run --version probe, but must never create the bridge or send a prompt.
        const mismatch = await Effect.runPromise(Effect.scoped(contribution.startRun!(base)))
        expect(mismatch).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
        expect(await Bun.file(callsFile).text()).toBe("--version\n")
        expect(factoryCalls).toBe(0)
      }
    },
  )

  posixTest(
    "denies ACP permissions by default when onPermission is omitted and settles prompt timeout as unknown without replay",
    async () => {
      await using directory = await tmpdir("omnixa-acp-default-deny-")
      const command = path.join(directory.path, "opencode")
      await Bun.write(command, '#!/bin/sh\n[ "$1" = "--version" ] && echo 2.5.1\n')
      await chmod(command, 0o755)

      let permissionOutcome: unknown
      let promptCalls = 0
      let cancelledID: string | undefined
      const contribution = AcpExecutionSource.contribution("opencode", {
        command,
        connectionFactory: ({ requestPermission }) =>
          Effect.succeed({
            initialize: async () => ({ protocolVersion: 1 }),
            newSession: async () => "ses_deny",
            openSession: async () => ({ sessionID: "ses_deny" }),
            loadSession: async () => {},
            prompt: async (sessionID) => {
              promptCalls += 1
              permissionOutcome = await requestPermission({
                sessionId: sessionID,
                toolCall: {
                  toolCallId: "call-deny",
                  title: "Run rm",
                  kind: "execute",
                  status: "pending",
                  rawInput: { command: "echo test" },
                  locations: [],
                },
                options: [
                  { optionId: "allow-once", kind: "allow_once", name: "Allow" },
                  { optionId: "reject-once", kind: "reject_once", name: "Reject" },
                ],
              })
              return await new Promise<never>(() => {})
            },
            cancel: async (sessionID) => {
              cancelledID = sessionID
            },
            close: async () => {},
          }),
      })

      const result = await Effect.runPromise(
        Effect.scoped(
          contribution.startRun!({
            ...runInput(directory.path),
            onPermission: undefined,
            timeoutMs: 30,
          }),
        ),
      )

      expect(permissionOutcome).toEqual({ outcome: { outcome: "selected", optionId: "reject-once" } })
      expect(cancelledID).toBe("ses_deny")
      expect(promptCalls).toBe(1)
      expect(result).toMatchObject({ status: "unknown", phase: "unknown", nativeID: "ses_deny" })
    },
  )

  posixTest(
    "negotiates unstable ACP systemPrompt.append, agy _meta dialect, and inline fallback while keeping handoffPrompt and prompt separate",
    async () => {
      await using directory = await tmpdir("omnixa-acp-sysprompt-")
      const makeVersionBin = async (name: "opencode" | "agy", version: string) => {
        const command = path.join(directory.path, name)
        await Bun.write(command, `#!/bin/sh\n[ "$1" = "--version" ] && echo ${version}\n`)
        await chmod(command, 0o755)
        return command
      }
      const opencodeCmd = await makeVersionBin("opencode", "2.5.1")
      const agyCmd = await makeVersionBin("agy", "1.5.30")

      const runCase = async (params: {
        source: "opencode" | "agy"
        agentCapabilities?: Record<string, unknown>
        instructionsText?: string
        handoffPrompt?: string
        prompt: string
      }) => {
        let openedOptions: unknown
        let sentPrompt: string | undefined
        const contribution = AcpExecutionSource.contribution(params.source, {
          command: params.source === "opencode" ? opencodeCmd : agyCmd,
          connectionFactory: ({ onUpdate }) =>
            Effect.succeed({
              initialize: async () => ({
                protocolVersion: 1,
                ...(params.agentCapabilities ? { agentCapabilities: params.agentCapabilities } : {}),
              }),
              newSession: async () => "ses_sys",
              openSession: async (_cwd, _model, options) => {
                openedOptions = options
                return { sessionID: "ses_sys" }
              },
              loadSession: async () => {},
              prompt: async (sessionID, promptText) => {
                sentPrompt = promptText
                await onUpdate({
                  sessionId: sessionID,
                  update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok" } },
                })
                return { stopReason: "end_turn", sessionID, requestID: 1 }
              },
              cancel: async () => {},
              close: async () => {},
            }),
        })
        const result = await Effect.runPromise(
          Effect.scoped(
            contribution.startRun!({
              ...runInput(directory.path),
              selection: {
                ...runInput(directory.path).selection,
                source: ExecutionSource.ID.make(params.source),
              },
              instructionsText: params.instructionsText,
              handoffPrompt: params.handoffPrompt,
              prompt: params.prompt,
            }),
          ),
        )
        expect(result.status).toBe("completed")
        return { openedOptions, sentPrompt }
      }

      // 1. Advertised unstable ACP systemPrompt takes precedence when negotiated (even if agy _meta is also present).
      const unstableAgy = await runCase({
        source: "agy",
        agentCapabilities: {
          sessionCapabilities: { systemPrompt: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        instructionsText: "  Project instructions\n",
        handoffPrompt: "Prior summary",
        prompt: "User ask",
      })
      expect(unstableAgy).toEqual({
        openedOptions: {
          systemPrompt: { mode: "append", content: [{ type: "text", text: "  Project instructions\n" }] },
        },
        sentPrompt: "Prior summary\n\nUser ask",
      })

      // 2. Advertised unstable ACP systemPrompt works for opencode when negotiated.
      const unstableOpenCode = await runCase({
        source: "opencode",
        agentCapabilities: { sessionCapabilities: { systemPrompt: {} } },
        instructionsText: "Project instructions",
        handoffPrompt: "Prior summary",
        prompt: "User ask",
      })
      expect(unstableOpenCode).toEqual({
        openedOptions: {
          systemPrompt: { mode: "append", content: [{ type: "text", text: "Project instructions" }] },
        },
        sentPrompt: "Prior summary\n\nUser ask",
      })

      // 3. agy falls back to advertised _meta.antigravity.systemPrompt.append when unstable systemPrompt is absent.
      const dialectAgy = await runCase({
        source: "agy",
        agentCapabilities: {
          sessionCapabilities: { resume: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        instructionsText: "Project instructions",
        handoffPrompt: "Prior summary",
        prompt: "User ask",
      })
      expect(dialectAgy).toEqual({
        openedOptions: {
          meta: { antigravity: { systemPrompt: { append: "Project instructions" } } },
        },
        sentPrompt: "Prior summary\n\nUser ask",
      })

      // 4. opencode never uses agy private _meta; unadvertised agents fall back to inline prefix.
      const fallbackOpenCode = await runCase({
        source: "opencode",
        agentCapabilities: {
          sessionCapabilities: { resume: {} },
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        instructionsText: "Project instructions",
        handoffPrompt: "Prior summary",
        prompt: "User ask",
      })
      expect(fallbackOpenCode).toEqual({
        openedOptions: undefined,
        sentPrompt: "[Omnixa instructions]\nProject instructions\n\nPrior summary\n\nUser ask",
      })

      // 5. Whitespace-only instructionsText never sends an empty systemPrompt payload.
      const blankInstructions = await runCase({
        source: "agy",
        agentCapabilities: { sessionCapabilities: { systemPrompt: {} } },
        instructionsText: "   \n  ",
        handoffPrompt: "Prior summary",
        prompt: "User ask",
      })
      expect(blankInstructions).toEqual({
        openedOptions: undefined,
        sentPrompt: "Prior summary\n\nUser ask",
      })
    },
  )

  posixTest(
    "classifies ACP prompt timeout, pre-chunk transport drop, post-chunk transport drop, and empty end_turn distinctly",
    async () => {
      await using directory = await tmpdir("omnixa-acp-e05-")
      const command = path.join(directory.path, "opencode")
      await Bun.write(command, '#!/bin/sh\n[ "$1" = "--version" ] && echo 2.5.1\n')
      await chmod(command, 0o755)

      const runFault = async (
        mode: "timeout" | "pre_chunk_drop" | "permission_then_drop" | "post_chunk_drop" | "empty_end_turn",
      ) => {
        let promptCalls = 0
        let cancelCalls = 0
        const contribution = AcpExecutionSource.contribution("opencode", {
          command,
          connectionFactory: ({ onUpdate, requestPermission }) =>
            Effect.succeed({
              initialize: async () => ({ protocolVersion: 1 }),
              newSession: async () => "ses_fault",
              openSession: async () => ({ sessionID: "ses_fault" }),
              loadSession: async () => {},
              prompt: async (sessionID) => {
                promptCalls += 1
                if (mode === "timeout") return await new Promise<never>(() => {})
                if (mode === "pre_chunk_drop") throw new Error("ACP bridge EOF before output")
                if (mode === "permission_then_drop") {
                  await requestPermission({
                    sessionId: sessionID,
                    toolCall: {
                      toolCallId: "call-e05",
                      title: "Run tool",
                      kind: "execute",
                      status: "pending",
                      rawInput: { command: "echo hi" },
                      locations: [],
                    },
                    options: [{ optionId: "reject-once", kind: "reject_once", name: "Reject" }],
                  })
                  throw new Error("ACP bridge dropped after permission request")
                }
                if (mode === "post_chunk_drop") {
                  await onUpdate({
                    sessionId: sessionID,
                    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Partial" } },
                  })
                  throw new Error("ACP bridge crashed mid-stream")
                }
                return { stopReason: "end_turn", sessionID, requestID: 1 }
              },
              cancel: async () => {
                cancelCalls += 1
              },
              close: async () => {},
            }),
        })
        const result = await Effect.runPromise(
          Effect.scoped(
            contribution.startRun!({
              ...runInput(directory.path),
              timeoutMs: 30,
            }),
          ),
        )
        return { result, promptCalls, cancelCalls }
      }

      const timedOut = await runFault("timeout")
      expect(timedOut.promptCalls).toBe(1)
      expect(timedOut.cancelCalls).toBe(1)
      expect(timedOut.result).toMatchObject({ status: "unknown", phase: "unknown", errorCode: "timeout" })

      const preChunk = await runFault("pre_chunk_drop")
      expect(preChunk.promptCalls).toBe(1)
      expect(preChunk.cancelCalls).toBe(1)
      expect(preChunk.result).toMatchObject({ status: "unknown", phase: "sent_no_ack", errorCode: "prompt_no_ack" })

      const permThenDrop = await runFault("permission_then_drop")
      expect(permThenDrop.promptCalls).toBe(1)
      expect(permThenDrop.cancelCalls).toBe(1)
      expect(permThenDrop.result).toMatchObject({
        status: "unknown",
        phase: "unknown",
        errorCode: "transport_unknown",
        text: "",
      })

      const postChunk = await runFault("post_chunk_drop")
      expect(postChunk.promptCalls).toBe(1)
      expect(postChunk.cancelCalls).toBe(1)
      expect(postChunk.result).toMatchObject({
        status: "unknown",
        phase: "unknown",
        errorCode: "transport_unknown",
        text: "Partial",
      })

      const emptyEnd = await runFault("empty_end_turn")
      expect(emptyEnd.promptCalls).toBe(1)
      expect(emptyEnd.cancelCalls).toBe(0)
      expect(emptyEnd.result).toMatchObject({ status: "failed", phase: "settled", errorCode: "empty_response" })
    },
  )

  posixTest(
    "caches verified --version probes by binary stat, cwd, and env snapshot while always probing on discover and invalidating on change or TTL",
    async () => {
      await using directory = await tmpdir("omnixa-acp-ver-cache-")
      await using otherDirectory = await tmpdir("omnixa-acp-ver-cache-other-")
      const callsFile = path.join(directory.path, "version-calls")
      const command = path.join(directory.path, "opencode")
      const writeCli = async (version: string, comment = "") => {
        await Bun.write(
          command,
          `#!/bin/sh
# ${comment}
printf '%s\\n' "$*" >> ${JSON.stringify(callsFile)}
case "$1" in
  --version) printf '%s\\n' ${JSON.stringify(version)} ;;
  models) printf '%s\\n' 'fixture/model-a' ;;
  *) exit 64 ;;
esac
`,
        )
        await chmod(command, 0o755)
      }
      await writeCli("opencode v2.5.1", "v1")

      const factory = () =>
        Effect.succeed({
          initialize: async () => ({ protocolVersion: 1 }),
          newSession: async () => "ses_cache",
          openSession: async () => ({ sessionID: "ses_cache" }),
          loadSession: async () => {},
          prompt: async (sessionID: string) => ({ stopReason: "end_turn", sessionID, requestID: 1 }),
          cancel: async () => {},
          close: async () => {},
        })

      const contribution = AcpExecutionSource.contribution("opencode", {
        command,
        connectionFactory: factory,
        versionCacheTtlMs: 150,
      })

      const readCalls = async () =>
        (await Bun.file(callsFile).exists())
          ? (await Bun.file(callsFile).text()).trim().split("\n").filter(Boolean)
          : []

      await Effect.runPromise(
        withEnv({ OMNIXA_CACHE_MARKER: "alpha" }, () =>
          Effect.gen(function* () {
            const first = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(first.status).toBe("failed") // empty text, but version check passed and bridge ran
            expect(first.errorCode).toBe("empty_response")

            // 1. Same binary, cwd, and env hits the cache -> no second --version probe.
            const second = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(second.errorCode).toBe("empty_response")
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(1)

            // 2. Changing an env var invalidates the cache key -> probes --version again.
            process.env.OMNIXA_CACHE_MARKER = "beta"
            const third = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(third.errorCode).toBe("empty_response")
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(2)

            // 3. Changing cwd invalidates the cache key -> probes --version again.
            const fourth = yield* Effect.scoped(contribution.startRun!(runInput(otherDirectory.path)))
            expect(fourth.errorCode).toBe("empty_response")
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(3)

            // 4. Updating the binary file (size/mtime/ctime) invalidates immediately -> probes and rejects mismatched version.
            yield* Effect.promise(() => writeCli("opencode v2.5.2", "upgraded-binary-payload"))
            const mismatched = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(mismatched).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(4)

            // 5. Mismatched version is never cached -> subsequent call probes again.
            const mismatchedAgain = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(mismatchedAgain).toMatchObject({ status: "failed", phase: "not_sent", errorCode: "unsupported" })
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(5)

            // 6. Restore supported version; discover() always probes live and warms the cache for startRun().
            yield* Effect.promise(() => writeCli("opencode v2.5.1", "restored-v1-with-longer-comment"))
            const instance = (yield* contribution.inspect()).instances[0]
            yield* contribution.discover!({ cwd: directory.path, instance })
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(6)
            const afterDiscover = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(afterDiscover.errorCode).toBe("empty_response")
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(6)

            // 7. After TTL expires, startRun() probes --version again.
            yield* Effect.sleep("200 millis")
            const afterTtl = yield* Effect.scoped(contribution.startRun!(runInput(directory.path)))
            expect(afterTtl.errorCode).toBe("empty_response")
            expect((yield* Effect.promise(readCalls)).filter((line) => line === "--version")).toHaveLength(7)
          }),
        ),
      )
    },
  )
})
