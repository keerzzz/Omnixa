import { describe, expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import path from "node:path"
import { Effect, Fiber } from "effect"
import { Location } from "@omnixa/schema/location"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionMessageID } from "@omnixa/schema/session-message-id"
import { AbsolutePath } from "@omnixa/schema/schema"
import { AcpExecutionSource } from "../src/execution-source/acp"
import type { ExecutionPermissionRequest, ExecutionRunInput } from "../src/execution-source/types"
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
})
