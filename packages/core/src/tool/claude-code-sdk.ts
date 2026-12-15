export * as ClaudeCodeSdkAdapter from "./claude-code-sdk.js"

import { execFile, spawn, type ExecFileOptions } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Duration, Effect, Option, Redacted, Schema } from "effect"
import type { CanUseTool, HookCallback, ModelInfo, Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import type { DelegatedRoute } from "./delegated-model.js"
import { CliExecutable } from "./cli-executable.js"
import { ExecutionSourceProcessEnv } from "../execution-source/process-env.js"
import { which } from "../util/which"
import type { CliAdapterValue, DelegationResult, SdkPermissionRequest } from "./cli-adapter.js"
import { DelegationParser } from "./delegation-parser.js"
import { DelegationReceipt } from "../delegation/receipt.js"

interface ClaudeQuery
  extends AsyncIterable<{
    type: string
    subtype?: string
    result?: string
    is_error?: boolean
    session_id?: string
    uuid?: string
    model?: string
    claude_code_version?: string
    tools?: readonly string[]
    mcp_servers?: readonly unknown[]
    event?: unknown
    parent_tool_use_id?: string | null
    message?:
      | string
      | {
          readonly role?: string
          readonly id?: string
          readonly model?: string
          readonly content?: unknown
          readonly usage?: unknown
        }
    usage?: unknown
    total_cost_usd?: number
    errors?: readonly string[]
  }> {
  supportedModels?: () => Promise<ModelInfo[]>
  initializationResult?: () => Promise<unknown>
  close?: () => void
}

/**
 * The minimal Claude Agent SDK surface this adapter drives. Injected so unit
 * tests provide a fake and production passes the real
 * `@anthropic-ai/claude-agent-sdk` `query()` function.
 */
export interface ClaudeSdk {
  query(input: {
    prompt: string | AsyncIterable<SDKUserMessage>
    options?: Pick<
      Options,
      | "cwd"
      | "resume"
      | "model"
      | "env"
      | "extraArgs"
      | "persistSession"
      | "abortController"
      | "canUseTool"
      | "tools"
      | "allowedTools"
      | "disallowedTools"
      | "permissionMode"
      | "systemPrompt"
      | "effort"
      | "maxTurns"
      | "includePartialMessages"
      | "settingSources"
      | "strictMcpConfig"
      | "mcpServers"
      | "spawnClaudeCodeProcess"
      | "hooks"
    >
  }): ClaudeQuery
  readonly getSessionInfo?: (
    sessionId: string,
    options?: { readonly dir?: string },
  ) => Promise<{ readonly sessionId: string; readonly summary?: string; readonly cwd?: string } | undefined>
  readonly getSessionMessages?: (
    sessionId: string,
    options?: {
      readonly dir?: string
      readonly limit?: number
      readonly offset?: number
      readonly includeSystemMessages?: boolean
    },
  ) => Promise<readonly unknown[]>
  readonly listSessions?: (options?: {
    readonly dir?: string
    readonly limit?: number
    readonly offset?: number
  }) => Promise<readonly { readonly sessionId: string; readonly summary?: string; readonly cwd?: string }[]>
}

const toSdkPermissionResult = (decision: "allow" | "deny") =>
  decision === "allow"
    ? { behavior: "allow" as const }
    : { behavior: "deny" as const, message: "denied by Omnixa permission policy" }

export const makeClaudeCodeSdkAdapter = (
  sdk: ClaudeSdk | ((command: string) => Promise<ClaudeSdk>),
  name = "claude-code",
  command = "claude",
): CliAdapterValue & Required<Pick<CliAdapterValue, "execute">> => ({
  name,
  command,
  description: "Claude Code — Anthropic's official AI coding assistant (SDK transport)",
  transport: "sdk",
  ...(name === "claude-code" && command === "claude" ? { delegatedProtocol: "anthropic-messages" as const } : {}),
  detect: () => Effect.sync(() => which(command) !== null),
  forCommand: (configuredCommand) => makeClaudeCodeSdkAdapter(sdk, name, configuredCommand),
  // Unused for the SDK transport; kept to satisfy the jsonl-shaped interface.
  buildArgs: () => Effect.succeed([]),
  parseOutput: (stdout) => Effect.succeed({ status: "success" as const, summary: stdout }),
  execute: ({ prompt, cwd, resumeId, readOnly, canUseTool, timeoutMs, sdkInput, onSdkObservation, delegatedRoute }) =>
    Effect.scoped(
      Effect.gen(function* () {
        if (delegatedRoute && (!readOnly || resumeId || sdkInput))
          return emptyResult(name, undefined, "isolated model routing requires a fresh foreground read-only invocation")
        const privateHome = delegatedRoute
          ? yield* Effect.acquireRelease(
              Effect.tryPromise({
                try: () => mkdtemp(path.join(tmpdir(), "omnixa-delegated-")),
                catch: () => new Error("Cannot create isolated CLI home"),
              }),
              (home) => Effect.promise(() => rm(home, { recursive: true, force: true })),
            )
          : undefined
        const client =
          typeof sdk === "function"
            ? yield* Effect.tryPromise({
                try: () => sdk(command),
                catch: (error) => new Error(errorMessage(error, delegatedRoute)),
              })
            : sdk
        const abortController = yield* Effect.acquireRelease(
          Effect.sync(() => new AbortController()),
          (controller) => Effect.sync(() => controller.abort()),
        )
        let observedSessionId: string | undefined
        const readOnlyTools = ["Read", "Grep", "Glob"]
        const sdkHook: HookCallback = async (input, _toolUseID, options) => {
          if (input.hook_event_name !== "PreToolUse") return {}
          const record = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(input.tool_input)
          const decision =
            canUseTool && readOnlyTools.includes(input.tool_name) && Option.isSome(record)
              ? await canUseTool({
                  toolName: input.tool_name,
                  input: record.value,
                  externalSessionID: input.session_id,
                  toolUseID: input.tool_use_id,
                  signal: options.signal,
                })
              : "deny"
          return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision } }
        }
        const sdkPermission: CanUseTool | undefined =
          !readOnly && canUseTool
            ? async (toolName, input, options) => {
                const request: SdkPermissionRequest = {
                  toolName,
                  input,
                  ...(observedSessionId ? { externalSessionID: observedSessionId } : {}),
                  toolUseID: options.toolUseID,
                  requestId: options.requestId,
                  signal: options.signal,
                }
                return toSdkPermissionResult(await canUseTool(request))
              }
            : undefined
        const sdkQuery = yield* Effect.acquireRelease(
          Effect.try({
            try: () => {
              const active = client.query({
                prompt: sdkInput ?? prompt,
                options: {
                  cwd,
                  resume: resumeId,
                  persistSession: !delegatedRoute,
                  ...(delegatedRoute && privateHome
                    ? {
                        model: delegatedRoute.apiModelID,
                        extraArgs: { bare: null },
                        env: {
                          PATH: process.env.PATH,
                          SystemRoot: process.env.SystemRoot,
                          HOME: privateHome,
                          USERPROFILE: privateHome,
                          CLAUDE_CONFIG_DIR: privateHome,
                          XDG_CONFIG_HOME: privateHome,
                          XDG_CACHE_HOME: privateHome,
                          XDG_DATA_HOME: privateHome,
                          APPDATA: privateHome,
                          LOCALAPPDATA: privateHome,
                          ANTHROPIC_BASE_URL: delegatedRoute.baseURL,
                          ANTHROPIC_API_KEY: Redacted.value(delegatedRoute.apiKey),
                          ANTHROPIC_MODEL: delegatedRoute.apiModelID,
                          ANTHROPIC_DEFAULT_SONNET_MODEL: delegatedRoute.apiModelID,
                          ANTHROPIC_DEFAULT_HAIKU_MODEL: delegatedRoute.apiModelID,
                          ANTHROPIC_DEFAULT_OPUS_MODEL: delegatedRoute.apiModelID,
                          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
                        },
                      }
                    : {}),
                  abortController,
                  ...(readOnly
                    ? {
                        tools: readOnlyTools,
                        settingSources: [],
                        strictMcpConfig: true,
                        mcpServers: {},
                        hooks: { PreToolUse: [{ hooks: [sdkHook] }] },
                      }
                    : { canUseTool: sdkPermission }),
                },
              })
              return { active, iterator: active[Symbol.asyncIterator]() }
            },
            catch: (error) => new Error(errorMessage(error, delegatedRoute)),
          }),
          (query) =>
            sdkInput || delegatedRoute
              ? Effect.tryPromise({
                  try: async () => {
                    // Release a pending next/hook before awaiting the original iterator's cleanup.
                    abortController.abort()
                    query.active.close?.()
                    await query.iterator.return?.()
                  },
                  catch: (error) => new Error(errorMessage(error, delegatedRoute)),
                }).pipe(Effect.orDie)
              : Effect.sync(() => query.active.close?.()),
        )

        const observe = Effect.runPromiseWith(yield* Effect.context())

        const collected = yield* Effect.tryPromise({
          try: async () => {
            let summary = ""
            let isError = false
            let sawResult = false
            let sessionId: string | undefined
            let messageId: string | undefined
            for await (const message of { [Symbol.asyncIterator]: () => sdkQuery.iterator }) {
              if (message.session_id) {
                observedSessionId = message.session_id
              }
              const observation = Option.map(
                Schema.decodeUnknownOption(DelegationReceipt.SdkObservation)(message),
                (value) => {
                  if (!delegatedRoute || !(value instanceof DelegationReceipt.SdkResultObservation)) return value
                  return new DelegationReceipt.SdkResultObservation({
                    ...value,
                    ...(value.result !== undefined ? { result: errorMessage(value.result, delegatedRoute) } : {}),
                    ...(value.errors
                      ? { errors: value.errors.map((detail) => errorMessage(detail, delegatedRoute)) }
                      : {}),
                  })
                },
              )
              if (onSdkObservation && Option.isSome(observation))
                await observe(onSdkObservation(observation.value), { signal: abortController.signal })
              if (message.type !== "result") continue
              sawResult = true
              isError = message.is_error === true
              summary =
                (message.result && errorMessage(message.result, delegatedRoute)) ||
                (isError &&
                Option.isSome(observation) &&
                observation.value instanceof DelegationReceipt.SdkResultObservation
                  ? (observation.value.errors?.join("\n") ?? "")
                  : "")
              sessionId = message.session_id
              messageId = message.uuid
            }
            return { summary, isError, sawResult, sessionId, messageId, timedOut: false as const }
          },
          catch: (error) => new Error(errorMessage(error, delegatedRoute)),
        }).pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(timeoutMs ?? 300_000),
            orElse: () =>
              Effect.succeed({
                summary: "",
                isError: true,
                sawResult: false,
                sessionId: observedSessionId ?? resumeId,
                messageId: undefined,
                timedOut: true as const,
              }),
          }),
          Effect.catch((error) =>
            Effect.succeed({
              summary: errorMessage(error, delegatedRoute),
              isError: true,
              sawResult: false,
              sessionId: observedSessionId ?? resumeId,
              messageId: undefined,
              timedOut: false as const,
            }),
          ),
        )

        if (collected.timedOut) {
          return emptyResult(name, collected.sessionId, "execution Timed out", {
            errorCode: "timeout",
            recoveryRequired: true,
          })
        }

        if (collected.isError) {
          return {
            status: "failed" as const,
            summary: collected.summary || "Claude Code reported an error without details",
            sessionId: collected.sessionId,
            ...(collected.sessionId && collected.messageId
              ? { sdkMessage: { sessionID: collected.sessionId, messageID: collected.messageId } }
              : {}),
            errorCode: "provider_error",
            recoveryRequired: true,
            errors: collected.summary ? [collected.summary] : ["Claude Code reported an error without details"],
          }
        }
        if (!collected.sawResult || !collected.summary.trim()) {
          return emptyResult(name, collected.sessionId, "completed without a final response")
        }
        if (!collected.sessionId) return emptyResult(name, undefined, "completed without a persistent session id")
        if (!collected.messageId)
          return emptyResult(name, collected.sessionId, "completed without a result message id", {
            errorCode: "malformed_output",
            recoveryRequired: true,
          })
        const parsed = DelegationParser.parseDelegationResult(collected.summary)
        return {
          status: "success" as const,
          summary: collected.summary,
          sessionId: collected.sessionId,
          sdkMessage: { sessionID: collected.sessionId, messageID: collected.messageId },
          review: parsed?.review,
        }
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed<DelegationResult>({
            status: "failed",
            summary: `CLI "${name}" SDK execution failed: ${errorMessage(error, delegatedRoute)}`,
            ...(resumeId ? { sessionId: resumeId } : {}),
            errorCode: "provider_error",
            recoveryRequired: true,
            errors: [errorMessage(error, delegatedRoute)],
          }),
        ),
      ),
    ),
})

const emptyResult = (
  name: string,
  sessionId: string | undefined,
  reason: string,
  extra: { errorCode?: string; recoveryRequired?: boolean } = {},
): DelegationResult => ({
  status: "failed",
  summary: `CLI "${name}" ${reason}`,
  ...(sessionId ? { sessionId } : {}),
  ...extra,
  errors: [reason],
})

function errorMessage(error: unknown, route?: DelegatedRoute) {
  const detail = error instanceof Error ? error.message : String(error)
  return route ? detail.replaceAll(Redacted.value(route.apiKey), "[redacted]") : detail
}

export const readCliVersion = async (command = "claude") =>
  probeVersion(CliExecutable.resolve("claude", which(command)), {
    env: ExecutionSourceProcessEnv.buildExecutionSourceEnv(),
  })

const probeVersion = (executable: string, options?: Pick<ExecFileOptions, "cwd" | "env" | "signal">) =>
  new Promise<string>((resolve, reject) => {
    const useNode = process.platform === "win32" && path.extname(executable).toLowerCase() === ".js"
    const binary = useNode ? which("node") : executable
    if (!binary) return reject(new Error("Claude Code CLI version is unavailable"))
    execFile(
      binary,
      useNode ? [executable, "--version"] : ["--version"],
      { ...options, encoding: "utf8", maxBuffer: 64 * 1024, timeout: 10_000, windowsHide: true },
      (error, stdout) => {
        if (error) return reject(new Error("Claude Code CLI version is unavailable"))
        const version = /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/.exec(stdout)?.[1]
        if (!version) return reject(new Error("incompatible"))
        resolve(version)
      },
    )
  })

// Explicitly use the user's installation instead of the CLI shipped with the SDK.
export const loadProductionClaudeSdk = async (command = "claude"): Promise<ClaudeSdk> => {
  const pathToClaudeCodeExecutable = CliExecutable.resolve(
    "claude",
    path.isAbsolute(command) ? command : which(command),
  )
  const mod = await import("@anthropic-ai/claude-agent-sdk")
  return {
    query: (input) => mod.query({ ...input, options: { ...input.options, pathToClaudeCodeExecutable } }),
    getSessionInfo: (sessionId, options) => mod.getSessionInfo(sessionId, options),
    getSessionMessages: (sessionId, options) => mod.getSessionMessages(sessionId, options),
    listSessions: (options) => mod.listSessions(options),
  }
}

// Keep the input stream open only for initialization. No SDKUserMessage is ever sent.
export const listModels = (
  sdk: ClaudeSdk | ((command: string) => Promise<ClaudeSdk>),
  input: {
    command: string
    cwd: string
    configDir?: string
  },
) =>
  Effect.tryPromise({
    try: async (signal) => {
      // Older CLIs include models but omit claude_code_version in the SDK initialize response.
      const executable = CliExecutable.resolve("claude", which(input.command))
      const env = buildMainSessionEnv(input)
      const cliVersion = await probeVersion(executable, { cwd: input.cwd, env, signal })
      const client = typeof sdk === "function" ? await sdk(executable) : sdk
      signal.throwIfAborted()
      const end = Promise.withResolvers<void>()
      async function* empty() {
        await end.promise
      }
      let overflow = false
      const query = client.query({
        prompt: empty(),
        options: {
          cwd: input.cwd,
          env,
          persistSession: false,
          tools: [],
          settingSources: [],
          strictMcpConfig: true,
          mcpServers: {},
          spawnClaudeCodeProcess: (options) => {
            const child = spawn(options.command, options.args, {
              cwd: options.cwd,
              env: options.env,
              signal: options.signal,
              stdio: ["pipe", "pipe", "ignore"],
            })
            let bytes = 0
            child.stdout.on("data", (chunk: Buffer) => {
              bytes += chunk.byteLength
              if (bytes <= 4 * 1024 * 1024) return
              overflow = true
              child.kill("SIGKILL")
            })
            return child
          },
        },
      })
      const close = () => {
        end.resolve()
        query.close?.()
      }
      signal.addEventListener("abort", close, { once: true })
      try {
        if (!query.supportedModels || !query.initializationResult) throw new Error("incompatible")
        const init = await query.initializationResult()
        if (!isRecord(init) || (init.claude_code_version !== undefined && init.claude_code_version !== cliVersion))
          throw new Error("incompatible")
        const rows = await query.supportedModels()
        return {
          cliVersion,
          models: rows.map((model) => ({
            id: model.value,
            name: model.displayName,
            isDefault: model.value === "default",
            supportedEfforts: model.supportedEffortLevels,
          })),
        }
      } finally {
        signal.removeEventListener("abort", close)
        close()
        if (overflow) throw new Error("output_limit")
      }
    },
    catch: (error) =>
      error instanceof Error && error.message === "output_limit"
        ? ("output_limit" as const)
        : error instanceof Error && error.message === "incompatible"
          ? ("incompatible" as const)
          : ("read_failed" as const),
  })

export const adapter: CliAdapterValue = makeClaudeCodeSdkAdapter(loadProductionClaudeSdk)

export const CLAUDE_SDK_PINNED_VERSION = "0.3.220"

export type ClaudeMainSessionAttachment =
  | { readonly kind: "image_base64"; readonly mime: string; readonly data: string; readonly name?: string }
  | { readonly kind: "text"; readonly text: string; readonly name?: string }

export interface ClaudeMainSessionInput {
  readonly prompt: string
  readonly attachments?: readonly ClaudeMainSessionAttachment[]
  readonly cwd: string
  readonly command?: string
  readonly resumeId?: string
  readonly persistSession?: boolean
  /** Stable isolated config/home dir for managed or per-instance sessions; never writes to user's global ~/.claude. */
  readonly configDir?: string
  readonly model?: string
  readonly effort?: Options["effort"]
  readonly systemPrompt?: Options["systemPrompt"]
  readonly readOnly: boolean
  readonly allowedTools?: readonly string[]
  readonly disallowedTools?: readonly string[]
  readonly settingSources?: Options["settingSources"]
  readonly mcpServers?: Options["mcpServers"]
  readonly strictMcpConfig?: boolean
  readonly managedRoute?: {
    readonly baseURL: string
    readonly apiKey: Redacted.Redacted<string>
    readonly apiModelID?: string
  }
  readonly timeoutMs?: number
  readonly onPermission?: (request: SdkPermissionRequest) => Promise<"allow" | "deny">
  readonly onInit?: (info: {
    readonly sessionID?: string
    readonly model?: string
    readonly cliVersion?: string
    readonly tools?: readonly string[]
  }) => Effect.Effect<void, Error>
  readonly onText?: (delta: string) => Effect.Effect<void, Error>
  readonly onToolUse?: (event: {
    readonly id: string
    readonly name: string
    readonly input: Record<string, unknown>
  }) => Effect.Effect<void, Error>
  readonly onToolResult?: (event: {
    readonly toolUseID: string
    readonly content: string
    readonly isError: boolean
  }) => Effect.Effect<void, Error>
  readonly onActiveHandle?: (handle: { readonly interrupt: () => Effect.Effect<void> }) => Effect.Effect<void, Error>
}

export interface ClaudeMainSessionResult {
  readonly status: "completed" | "failed" | "interrupted" | "unknown"
  readonly text: string
  readonly sessionID?: string
  readonly messageID?: string
  readonly sdkVersion: string
  readonly cliVersion?: string
  readonly resolvedModel?: string
  readonly usage?: unknown
  readonly costUSD?: number
  readonly errorCode?: string
  readonly errorMessage?: string
  readonly phase: "not_sent" | "sent_no_ack" | "running" | "settled" | "unknown"
}

const READ_ONLY_CLAUDE_TOOLS = ["Read", "Grep", "Glob"]

const redactSecret = (text: string, secret?: Redacted.Redacted<string>) =>
  secret ? text.replaceAll(Redacted.value(secret), "[redacted]") : text

const buildMainSessionEnv = (
  input: Pick<ClaudeMainSessionInput, "configDir" | "managedRoute">,
): Record<string, string> => {
  const overrides: Record<string, string | undefined> = {}
  const remove: string[] = []
  if (input.configDir) {
    overrides.CLAUDE_CONFIG_DIR = input.configDir
    overrides.XDG_CONFIG_HOME = path.join(input.configDir, "config")
    overrides.XDG_CACHE_HOME = path.join(input.configDir, "cache")
    overrides.XDG_DATA_HOME = path.join(input.configDir, "data")
  }
  if (input.managedRoute) {
    // Replace inherited auth variables when using an Omnixa-managed endpoint so credentials never leak or mix.
    remove.push("ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX")
    overrides.ANTHROPIC_BASE_URL = input.managedRoute.baseURL
    overrides.ANTHROPIC_API_KEY = Redacted.value(input.managedRoute.apiKey)
    if (input.managedRoute.apiModelID) {
      overrides.ANTHROPIC_MODEL = input.managedRoute.apiModelID
      overrides.ANTHROPIC_DEFAULT_SONNET_MODEL = input.managedRoute.apiModelID
      overrides.ANTHROPIC_DEFAULT_HAIKU_MODEL = input.managedRoute.apiModelID
      overrides.ANTHROPIC_DEFAULT_OPUS_MODEL = input.managedRoute.apiModelID
    }
    overrides.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1"
  }
  return ExecutionSourceProcessEnv.buildExecutionSourceEnv({ overrides, remove })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function toImageMediaType(mime: string): "image/jpeg" | "image/png" | "image/gif" | "image/webp" {
  if (mime === "image/jpeg" || mime === "image/png" || mime === "image/gif" || mime === "image/webp") return mime
  return "image/png"
}

const buildMainSessionPrompt = (
  prompt: string,
  attachments?: readonly ClaudeMainSessionAttachment[],
): string | AsyncIterable<SDKUserMessage> => {
  if (!attachments || attachments.length === 0) return prompt
  const blocks: Exclude<SDKUserMessage["message"]["content"], string> = [{ type: "text", text: prompt }]
  for (const attachment of attachments) {
    if (attachment.kind === "image_base64") {
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: toImageMediaType(attachment.mime),
          data: attachment.data,
        },
      })
      continue
    }
    blocks.push({
      type: "text",
      text: attachment.name ? `[Attachment: ${attachment.name}]\n${attachment.text}` : attachment.text,
    })
  }
  const message: SDKUserMessage = {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: blocks,
    },
  }
  return (async function* () {
    yield message
  })()
}

export const executeMainSession = (
  sdk: ClaudeSdk | ((command: string) => Promise<ClaudeSdk>),
  input: ClaudeMainSessionInput,
): Effect.Effect<ClaudeMainSessionResult, Error> =>
  Effect.scoped(
    Effect.gen(function* () {
      const secret = input.managedRoute?.apiKey
      const client =
        typeof sdk === "function"
          ? yield* Effect.tryPromise({
              try: () => sdk(input.command ?? "claude"),
              catch: (error) => new Error(redactSecret(error instanceof Error ? error.message : String(error), secret)),
            })
          : sdk

      const abortController = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (controller) => Effect.sync(() => controller.abort()),
      )

      let observedSessionID: string | undefined = input.resumeId
      let observedCliVersion: string | undefined
      let resolvedModel: string | undefined
      let userInterrupted = false
      let streamedText = ""

      // Enforce Omnixa permission boundaries on EVERY tool call via PreToolUse hook,
      // because SDK permission rules / auto-allow lists can bypass canUseTool.
      const preToolHook: HookCallback = async (hookInput, _toolUseID, options) => {
        if (hookInput.hook_event_name !== "PreToolUse") return {}
        if (hookInput.session_id) observedSessionID = hookInput.session_id
        if (input.readOnly && !READ_ONLY_CLAUDE_TOOLS.includes(hookInput.tool_name)) {
          return {
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
              permissionDecisionReason: "denied by Omnixa read-only policy",
            },
          }
        }
        const record = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(hookInput.tool_input)
        const parsedInput = Option.isSome(record) ? record.value : {}
        const decision = input.onPermission
          ? await input.onPermission({
              toolName: hookInput.tool_name,
              input: parsedInput,
              externalSessionID: hookInput.session_id,
              toolUseID: hookInput.tool_use_id,
              signal: options.signal,
            })
          : input.readOnly
            ? "allow"
            : "deny"
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: decision,
            ...(decision === "deny" ? { permissionDecisionReason: "denied by Omnixa permission policy" } : {}),
          },
        }
      }

      const canUseTool: CanUseTool = async (toolName, toolInput, options) => {
        if (input.readOnly && !READ_ONLY_CLAUDE_TOOLS.includes(toolName)) {
          return { behavior: "deny", message: "denied by Omnixa read-only policy" }
        }
        if (!input.onPermission) {
          return input.readOnly
            ? { behavior: "allow" }
            : { behavior: "deny", message: "denied by Omnixa permission policy" }
        }
        const decision = await input.onPermission({
          toolName,
          input: toolInput,
          ...(observedSessionID ? { externalSessionID: observedSessionID } : {}),
          toolUseID: options.toolUseID,
          requestId: options.requestId,
          signal: options.signal,
        })
        return toSdkPermissionResult(decision)
      }

      const env = buildMainSessionEnv(input)
      const requestedModel = input.managedRoute?.apiModelID ?? input.model

      const sdkQuery = yield* Effect.acquireRelease(
        Effect.try({
          try: () => {
            const active = client.query({
              prompt: buildMainSessionPrompt(input.prompt, input.attachments),
              options: {
                cwd: input.cwd,
                resume: input.resumeId,
                persistSession: input.persistSession ?? true,
                includePartialMessages: true,
                ...(requestedModel ? { model: requestedModel } : {}),
                ...(input.effort ? { effort: input.effort } : {}),
                ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
                env,
                abortController,
                settingSources: input.settingSources ?? [],
                strictMcpConfig: input.strictMcpConfig ?? true,
                mcpServers: input.mcpServers ?? {},
                ...(input.readOnly
                  ? { tools: READ_ONLY_CLAUDE_TOOLS, permissionMode: "plan" as const }
                  : {
                      ...(input.allowedTools ? { allowedTools: [...input.allowedTools] } : {}),
                      ...(input.disallowedTools ? { disallowedTools: [...input.disallowedTools] } : {}),
                    }),
                hooks: { PreToolUse: [{ hooks: [preToolHook] }] },
                canUseTool,
              },
            })
            return { active, iterator: active[Symbol.asyncIterator]() }
          },
          catch: (error) => new Error(redactSecret(error instanceof Error ? error.message : String(error), secret)),
        }),
        (query) =>
          Effect.tryPromise({
            try: async () => {
              abortController.abort()
              query.active.close?.()
              await query.iterator.return?.()
            },
            catch: (error) => new Error(redactSecret(error instanceof Error ? error.message : String(error), secret)),
          }).pipe(Effect.ignore),
      )

      if (input.onActiveHandle) {
        yield* input.onActiveHandle({
          interrupt: () =>
            Effect.sync(() => {
              userInterrupted = true
              abortController.abort()
              sdkQuery.active.close?.()
            }),
        })
      }

      const runEffect = Effect.runPromiseWith(yield* Effect.context())

      const collected = yield* Effect.tryPromise({
        try: async () => {
          let finalText = ""
          let isError = false
          let sawResult = false
          let sawAnyFrame = false
          let sessionID: string | undefined = observedSessionID
          let messageID: string | undefined
          let usage: unknown
          let costUSD: number | undefined
          let partialMessageID: string | undefined
          const partialBlocks = new Map<number, string>()
          const completedTextBlocks = new Map<string, string>()
          const completedToolUses = new Set<string>()

          if (!abortController.signal.aborted) {
            for await (const frame of { [Symbol.asyncIterator]: () => sdkQuery.iterator }) {
              sawAnyFrame = true
              if (frame.session_id) {
                observedSessionID = frame.session_id
                sessionID = frame.session_id
              }
              if (frame.type === "system" && frame.subtype === "init") {
                if (frame.model) resolvedModel = frame.model
                if (frame.claude_code_version) observedCliVersion = frame.claude_code_version
                if (input.onInit) {
                  await runEffect(
                    input.onInit({
                      sessionID: frame.session_id,
                      model: frame.model,
                      cliVersion: frame.claude_code_version,
                      tools: frame.tools,
                    }),
                    { signal: abortController.signal },
                  )
                }
                continue
              }
              // Only top-level text is shared. Thinking and tool-input deltas stay private to the CLI.
              if (frame.parent_tool_use_id) continue
              if (frame.type === "stream_event" && isRecord(frame.event)) {
                const event = frame.event
                if (event.type === "message_start" && isRecord(event.message)) {
                  partialMessageID = typeof event.message.id === "string" ? event.message.id : undefined
                  partialBlocks.clear()
                }
                if (
                  event.type === "content_block_delta" &&
                  typeof event.index === "number" &&
                  isRecord(event.delta) &&
                  event.delta.type === "text_delta" &&
                  typeof event.delta.text === "string"
                ) {
                  const clean = redactSecret(event.delta.text, secret)
                  partialBlocks.set(event.index, (partialBlocks.get(event.index) ?? "") + clean)
                  streamedText += clean
                  if (input.onText) await runEffect(input.onText(clean), { signal: abortController.signal })
                }
                continue
              }
              if (frame.type === "assistant" && typeof frame.message === "object" && frame.message !== null) {
                // The CLI reports local errors (e.g. login required) as synthetic assistant messages.
                if (frame.message.model && frame.message.model !== "<synthetic>") resolvedModel = frame.message.model
                if (frame.message.usage) usage = frame.message.usage
                if (Array.isArray(frame.message.content)) {
                  for (const [index, block] of frame.message.content.entries()) {
                    if (!isRecord(block)) continue
                    if (block.type === "text" && typeof block.text === "string") {
                      const clean = redactSecret(block.text, secret)
                      const key = frame.message.id ? `${frame.message.id}:${index}` : undefined
                      const partial =
                        (key ? completedTextBlocks.get(key) : undefined) ??
                        (frame.message.id === partialMessageID ? (partialBlocks.get(index) ?? "") : "")
                      const delta = clean.startsWith(partial) ? clean.slice(partial.length) : ""
                      if (key) completedTextBlocks.set(key, clean)
                      streamedText += delta
                      if (delta && input.onText)
                        await runEffect(input.onText(delta), { signal: abortController.signal })
                    }
                    if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
                      if (completedToolUses.has(block.id)) continue
                      completedToolUses.add(block.id)
                      const toolInput = isRecord(block.input) ? block.input : {}
                      if (input.onToolUse) {
                        await runEffect(input.onToolUse({ id: block.id, name: block.name, input: toolInput }), {
                          signal: abortController.signal,
                        })
                      }
                    }
                  }
                }
                continue
              }
              if (
                frame.type === "user" &&
                typeof frame.message === "object" &&
                frame.message !== null &&
                Array.isArray(frame.message.content)
              ) {
                for (const block of frame.message.content) {
                  if (!isRecord(block)) continue
                  if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
                    const contentText =
                      typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "")
                    if (input.onToolResult) {
                      await runEffect(
                        input.onToolResult({
                          toolUseID: block.tool_use_id,
                          content: redactSecret(contentText, secret),
                          isError: block.is_error === true,
                        }),
                        { signal: abortController.signal },
                      )
                    }
                  }
                }
                continue
              }
              if (frame.type === "result") {
                sawResult = true
                isError = frame.is_error === true
                if (frame.usage) usage = frame.usage
                if (typeof frame.total_cost_usd === "number") costUSD = frame.total_cost_usd
                if (frame.uuid) messageID = frame.uuid
                if (frame.result) finalText = redactSecret(frame.result, secret)
                if (isError && !finalText && frame.errors?.length) {
                  finalText = frame.errors.map((detail) => redactSecret(detail, secret)).join("\n")
                }
              }
            }
          }
          return {
            text: finalText || streamedText,
            isError,
            sawResult,
            sawAnyFrame,
            sessionID,
            messageID,
            usage,
            costUSD,
            timedOut: false as const,
            transportError: undefined as string | undefined,
          }
        },
        catch: (error) => new Error(redactSecret(error instanceof Error ? error.message : String(error), secret)),
      }).pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(input.timeoutMs ?? 300_000),
          orElse: () =>
            Effect.succeed({
              text: streamedText,
              isError: true,
              sawResult: false,
              sawAnyFrame: observedSessionID !== undefined,
              sessionID: observedSessionID,
              messageID: undefined,
              usage: undefined,
              costUSD: undefined,
              timedOut: true as const,
              transportError: "Claude SDK execution timed out",
            }),
        }),
        Effect.catch((error) =>
          Effect.succeed({
            text: streamedText,
            isError: true,
            sawResult: false,
            sawAnyFrame: observedSessionID !== undefined,
            sessionID: observedSessionID,
            messageID: undefined,
            usage: undefined,
            costUSD: undefined,
            timedOut: false as const,
            transportError: error.message,
          }),
        ),
      )

      if (userInterrupted) {
        return {
          status: "interrupted" as const,
          text: collected.text,
          sessionID: collected.sessionID,
          messageID: collected.messageID,
          sdkVersion: CLAUDE_SDK_PINNED_VERSION,
          cliVersion: observedCliVersion,
          resolvedModel,
          usage: collected.usage,
          costUSD: collected.costUSD,
          errorCode: "interrupted",
          errorMessage: "Claude execution interrupted",
          phase: "settled" as const,
        }
      }
      if (collected.timedOut) {
        return {
          status: "unknown" as const,
          text: collected.text,
          sessionID: collected.sessionID,
          messageID: collected.messageID,
          sdkVersion: CLAUDE_SDK_PINNED_VERSION,
          cliVersion: observedCliVersion,
          resolvedModel,
          usage: collected.usage,
          costUSD: collected.costUSD,
          errorCode: "timeout",
          errorMessage: collected.transportError,
          phase: "unknown" as const,
        }
      }
      if (collected.transportError) {
        return {
          status: collected.sawAnyFrame ? ("unknown" as const) : ("failed" as const),
          text: collected.text,
          sessionID: collected.sessionID,
          messageID: collected.messageID,
          sdkVersion: CLAUDE_SDK_PINNED_VERSION,
          cliVersion: observedCliVersion,
          resolvedModel,
          usage: collected.usage,
          costUSD: collected.costUSD,
          errorCode: collected.sawAnyFrame ? "transport_unknown" : "provider_error",
          errorMessage: collected.transportError,
          phase: collected.sawAnyFrame ? ("unknown" as const) : ("sent_no_ack" as const),
        }
      }
      if (collected.isError) {
        return {
          status: "failed" as const,
          text: collected.text,
          sessionID: collected.sessionID,
          messageID: collected.messageID,
          sdkVersion: CLAUDE_SDK_PINNED_VERSION,
          cliVersion: observedCliVersion,
          resolvedModel,
          usage: collected.usage,
          costUSD: collected.costUSD,
          errorCode: "provider_error",
          errorMessage: collected.text || "Claude Code reported an error",
          phase: "settled" as const,
        }
      }
      if (!collected.sawResult) {
        return {
          status: "unknown" as const,
          text: collected.text,
          sessionID: collected.sessionID,
          messageID: collected.messageID,
          sdkVersion: CLAUDE_SDK_PINNED_VERSION,
          cliVersion: observedCliVersion,
          resolvedModel,
          usage: collected.usage,
          costUSD: collected.costUSD,
          errorCode: "missing_result_frame",
          errorMessage: "Claude SDK stream ended without a terminal result frame",
          phase: "unknown" as const,
        }
      }
      return {
        status: "completed" as const,
        text: collected.text,
        sessionID: collected.sessionID,
        messageID: collected.messageID,
        sdkVersion: CLAUDE_SDK_PINNED_VERSION,
        cliVersion: observedCliVersion,
        resolvedModel,
        usage: collected.usage,
        costUSD: collected.costUSD,
        phase: "settled" as const,
      }
    }),
  )

export const readMainSessionHistory = (
  sdk: ClaudeSdk,
  input: { readonly sessionID: string; readonly dir?: string; readonly limit?: number; readonly offset?: number },
) =>
  Effect.gen(function* () {
    const info = sdk.getSessionInfo
      ? yield* Effect.tryPromise({
          try: () => sdk.getSessionInfo!(input.sessionID, { dir: input.dir }),
          catch: (error) => new Error(String(error)),
        })
      : undefined
    const messages = sdk.getSessionMessages
      ? yield* Effect.tryPromise({
          try: () =>
            sdk.getSessionMessages!(input.sessionID, {
              dir: input.dir,
              limit: input.limit,
              offset: input.offset,
              includeSystemMessages: false,
            }),
          catch: (error) => new Error(String(error)),
        })
      : []
    return { info, messages }
  })
