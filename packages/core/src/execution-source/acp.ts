export * as AcpExecutionSource from "./acp.js"

import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { realpathSync, statSync } from "node:fs"
import path from "node:path"
import { stripVTControlCharacters } from "node:util"
import { Effect, Schema } from "effect"
import type { InitializeResponse, RequestPermissionRequest, RequestPermissionResponse } from "@agentclientprotocol/sdk"
import type { ExecutionSource } from "@omnixa/schema/execution-source"
import type { OpenSessionOptions } from "../acp-client/connection.js"
import { AcpProcessConnection } from "../acp-client/process.js"
import { AcpUpdate } from "../acp-client/update.js"
import type { AcpConnectionFactory } from "../tool/acp.js"
import { which } from "../util/which.js"
import { ExecutionSourceProcessEnv } from "./process-env.js"
import type { ExecutionPermissionRequest, ExecutionRunResult, ExecutionSourceContribution } from "./types.js"

export const versions = { agy: "1.5.30", opencode: "2.5.1" } as const

type Source = keyof typeof versions

function executable(id: Source) {
  const command = which(id)
  if (!command || id !== "opencode") return command
  // Some desktop distributions link `opencode` to Electron. Only run the adjacent CLI.
  const entry = realpathSync(command)
  return path.basename(entry) === "ai.opencode"
    ? which(path.join(path.dirname(entry), "resources", "opencode-cli"))
    : command
}

function probeEnv(id: Source, baseEnv?: Readonly<Record<string, string | undefined>>) {
  return ExecutionSourceProcessEnv.buildExecutionSourceEnv({
    baseEnv,
    overrides: id === "opencode" ? { NO_COLOR: "1", OPENCODE_DISABLE_AUTOUPDATE: "true" } : { NO_COLOR: "1" },
  })
}

function read(command: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>) {
  return Effect.tryPromise({
    try: (signal) =>
      new Promise<string>((resolve, reject) => {
        const child = execFile(
          command,
          [...args],
          {
            cwd,
            signal,
            timeout: 12_000,
            maxBuffer: 1024 * 1024,
            killSignal: "SIGKILL",
            windowsHide: true,
            env,
          },
          (error, stdout, stderr) => {
            if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return reject("output_limit")
            if (error?.killed) return reject("timeout")
            if (/please sign in|login required|not authenticated|authentication required/i.test(stderr + stdout))
              return reject("configuration_required")
            if (error) return reject("read_failed")
            resolve(stripVTControlCharacters(stdout).trim())
          },
        )
        child.stdin?.end()
      }),
    catch: (error): ExecutionSource.DiscoveryError =>
      error === "output_limit" || error === "configuration_required" || error === "timeout" ? error : "read_failed",
  })
}

function native(connection?: ExecutionSource.Connection) {
  return (
    !connection ||
    (connection.mode === "native_default" &&
      !connection.configProfile &&
      (!connection.instanceID || connection.instanceID === "native-default"))
  )
}

function permissionInput(request: RequestPermissionRequest, cwd: string): ExecutionPermissionRequest {
  const kind = request.toolCall.kind
  const rawInput = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(request.toolCall.rawInput)
  const input = rawInput._tag === "Some" ? rawInput.value : {}
  const permissionKind =
    kind === "execute"
      ? "command"
      : kind === "edit" || kind === "delete" || kind === "move"
        ? "file_write"
        : kind === "switch_mode"
          ? "permissions"
          : "tool"
  return {
    kind: permissionKind,
    toolName: permissionKind === "command" ? "bash" : permissionKind === "file_write" ? "edit" : (kind ?? "other"),
    ...(typeof input.command === "string" ? { command: input.command } : {}),
    cwd,
    ...(request.toolCall.locations?.length
      ? { paths: request.toolCall.locations.map((location) => location.path) }
      : {}),
    requestID: request.toolCall.toolCallId,
    externalSessionID: request.sessionId,
  }
}

function permissionResponse(request: RequestPermissionRequest, decision: "allow" | "deny"): RequestPermissionResponse {
  const option =
    decision === "allow"
      ? request.options.find((item) => item.kind === "allow_once")
      : (request.options.find((item) => item.kind === "reject_once") ??
        request.options.find((item) => item.kind === "reject_always"))
  return option
    ? { outcome: { outcome: "selected", optionId: option.optionId } }
    : { outcome: { outcome: "cancelled" } }
}

const AntigravitySystemPromptMeta = Schema.Struct({
  antigravity: Schema.Struct({
    systemPrompt: Schema.Struct({
      append: Schema.Literal(true),
    }),
  }),
})

function resolveSystemPromptOption(
  id: Source,
  handshake: InitializeResponse,
  instructionsText?: string,
): OpenSessionOptions | undefined {
  if (!instructionsText?.trim()) return undefined
  const capabilities = handshake.agentCapabilities
  if (capabilities?.sessionCapabilities?.systemPrompt) {
    return {
      systemPrompt: {
        mode: "append",
        content: [{ type: "text", text: instructionsText }],
      },
    }
  }
  if (id === "agy" && Schema.decodeUnknownOption(AntigravitySystemPromptMeta)(capabilities?._meta)._tag === "Some") {
    return {
      meta: {
        antigravity: {
          systemPrompt: { append: instructionsText },
        },
      },
    }
  }
  return undefined
}

function modelsOf(id: Source, output: string) {
  const models: ExecutionSource.ModelDescriptor[] = []
  for (const row of output.split(/\r?\n/)) {
    const line = row.trim()
    if (!line) continue
    if (id === "opencode") {
      const match = /^([\w.-]+)\/([\w.\-:/+@]+)$/.exec(line)
      if (!match) return undefined
      models.push({ id: line, name: match[2], modelProvider: match[1] })
      continue
    }
    if (/^(?:Fetching available models\.\.\.|Available models:|Model ID\s+Name|[- ]+)$/i.test(line)) continue
    const match = /^(?:[-*•]\s+)?([\w]+[.-][\w.\-:/]+)(?:(?:\s{2,}|\t|\s[-–]\s)([\w .()+-]+))?$/.exec(line)
    if (!match) return undefined
    models.push({ id: match[1], name: match[2]?.trim() || match[1] })
  }
  return models.length ? models : undefined
}

const VERSION_CACHE_TTL_MS = 60_000
const VERSION_CACHE_MAX_ENTRIES = 16

type CachedVersion = {
  readonly version: string
  readonly expiresAt: number
}

function normalizeVersion(raw: string) {
  return raw.replace(/^(?:opencode )?v/, "")
}

function versionCacheKey(command: string, cwd: string, env: Readonly<Record<string, string>>): string | undefined {
  try {
    const resolved = realpathSync(command)
    const stat = statSync(resolved)
    const envHash = createHash("sha256")
    const sortedKeys = Object.keys(env).toSorted()
    for (const key of sortedKeys) {
      envHash.update(key)
      envHash.update("=")
      envHash.update(env[key])
      envHash.update("\0")
    }
    return `${resolved}\0${cwd}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}\0${envHash.digest("hex")}`
  } catch {
    return undefined
  }
}

export function contribution(
  id: Source,
  options?: { command?: string; connectionFactory?: AcpConnectionFactory; versionCacheTtlMs?: number },
): ExecutionSourceContribution {
  const name = id === "agy" ? "Antigravity CLI" : "OpenCode"
  const command = () => options?.command ?? executable(id)
  const versionCacheTtlMs = options?.versionCacheTtlMs ?? VERSION_CACHE_TTL_MS
  const versionCache = new Map<string, CachedVersion>()

  const getCachedVersion = (key: string | undefined): string | undefined => {
    if (!key || versionCacheTtlMs <= 0) return undefined
    const entry = versionCache.get(key)
    if (!entry) return undefined
    if (Date.now() >= entry.expiresAt) {
      versionCache.delete(key)
      return undefined
    }
    return entry.version
  }

  const setCachedVersion = (key: string | undefined, version: string) => {
    if (!key || versionCacheTtlMs <= 0) return
    if (versionCache.size >= VERSION_CACHE_MAX_ENTRIES && !versionCache.has(key)) {
      const oldest = versionCache.keys().next().value
      if (oldest !== undefined) versionCache.delete(oldest)
    }
    versionCache.set(key, { version, expiresAt: Date.now() + versionCacheTtlMs })
  }
  return {
    id,
    localID: id,
    kind: "external",
    name,
    description: `${name} · ACP`,
    defaultEnabled: false,
    protocolVersion: "ACP 1",
    capabilities: {
      streaming: "supported",
      slashCommands: "unsupported",
      persistentSession: "unverified",
      resume: "unsupported",
      nativeInject: "unsupported",
      inlineHandoff: "supported",
      historyRead: "unsupported",
      historyPagination: "unsupported",
      attachments: { inlineBytes: "unsupported", serverPath: "unsupported", remoteUpload: "unsupported" },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "unsupported",
        mcpElicitation: "unsupported",
        dynamicTool: "unsupported",
      },
      cancel: id === "opencode" ? "supported" : "unverified",
      steer: "unsupported",
      readResult: "unsupported",
      nativeFork: "unsupported",
      nativeDelete: "unsupported",
      usage: "unverified",
    },
    inspect: () =>
      Effect.sync(() => {
        const available = Boolean(command())
        return {
          availability: available
            ? { status: "ready" as const }
            : { status: "missing_dependency" as const, reason: `${name} CLI unavailable` },
          instances: [
            {
              id: "native-default",
              label: name,
              connection: { mode: "native_default" as const, instanceID: "native-default" },
              available,
            },
          ],
          models: [],
        }
      }),
    discover: ({ cwd, instance }) =>
      Effect.gen(function* () {
        if (!native(instance.connection)) return yield* Effect.fail("configuration_required" as const)
        const binary = command()
        if (!binary) return yield* Effect.fail("not_installed" as const)
        const env = probeEnv(id)
        const key = versionCacheKey(binary, cwd, env)
        const cliVersion = normalizeVersion(yield* read(binary, ["--version"], cwd, env))
        if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(cliVersion)) {
          if (key) versionCache.delete(key)
          return yield* Effect.fail("incompatible" as const)
        }
        if (cliVersion === versions[id]) setCachedVersion(key, cliVersion)
        if (cliVersion !== versions[id] && key) versionCache.delete(key)
        const models = modelsOf(
          id,
          yield* read(binary, id === "opencode" ? ["models", "--standalone"] : ["models"], cwd, env),
        )
        if (!models) return yield* Effect.fail("incompatible" as const)
        return { cliVersion, models }
      }),
    startRun: (input) =>
      // The Session owns this scope. Its interrupt handler sends session/cancel before release closes stdio.
      Effect.gen(function* () {
        const failed = (errorMessage: string): ExecutionRunResult => ({
          status: "failed",
          phase: "not_sent",
          text: "",
          errorCode: "unsupported",
          errorMessage,
        })
        if (/^\s*\//.test(input.prompt)) return failed(`${name} slash commands are unsupported`)
        if (input.readOnly || input.allowedTools || input.disallowedTools)
          return failed(`${name} cannot enforce Omnixa tool restrictions`)
        if (!native(input.selection.connection) || input.managedCredential || input.configDir)
          return failed(`${name} requires its native default connection`)
        const binary = command()
        if (!binary) return failed(`${name} CLI unavailable`)
        const baseEnv = ExecutionSourceProcessEnv.buildExecutionSourceEnv()
        const versionEnv = probeEnv(id, baseEnv)
        const bridgeEnv = id === "opencode" ? versionEnv : baseEnv
        const cacheKey = versionCacheKey(binary, input.cwd, versionEnv)
        const cachedVersion = getCachedVersion(cacheKey)
        const version =
          cachedVersion ??
          normalizeVersion(
            yield* read(binary, ["--version"], input.cwd, versionEnv).pipe(Effect.orElseSucceed(() => "")),
          )
        if (cachedVersion === undefined && version === versions[id]) {
          setCachedVersion(cacheKey, version)
        }
        if (version !== versions[id]) return failed(`${name} requires ${versions[id]}`)
        const factory =
          options?.connectionFactory ??
          AcpProcessConnection.makeBridgeConnectionFactory({ command: binary, args: ["acp"], env: bridgeEnv })
        const run = Effect.runPromiseWith(yield* Effect.context())
        const chunks: string[] = []
        let sawResponse = false
        let model: string | undefined
        let availableModels: string[] = []
        const runtime = () => ({
          model,
          provider: id === "opencode" && model?.includes("/") ? model.split("/")[0] : undefined,
          cliVersion: versions[id],
        })
        const conn = yield* Effect.acquireRelease(
          factory({
            cwd: input.cwd,
            requestPermission: async (request) => {
              sawResponse = true
              const decision = input.onPermission
                ? await run(
                    input
                      .onPermission(permissionInput(request, input.cwd))
                      .pipe(Effect.orElseSucceed(() => "deny" as const)),
                  )
                : "deny"
              return permissionResponse(request, decision)
            },
            onUpdate: async (notification) => {
              sawResponse = true
              const update = AcpUpdate.updateOf(notification)
              if (update.sessionUpdate === "config_option_update") {
                model = AcpUpdate.selectedModel(update.configOptions, availableModels) ?? model
              }
              const text = AcpUpdate.textChunk(update)
              if (!text) return
              chunks.push(text)
              if (input.onText) await run(input.onText(text))
            },
          }),
          (connection) => Effect.promise(() => connection.close()).pipe(Effect.ignore),
        ).pipe(Effect.option)
        if (conn._tag === "None") return failed(`${name} ACP unavailable`)
        const connection = conn.value
        const handshake = yield* Effect.tryPromise(() => connection.initialize()).pipe(Effect.option)
        if (handshake._tag === "None" || handshake.value.protocolVersion !== 1 || !connection.openSession)
          return failed(`${name} ACP initialization failed`)
        const protocolIdentity = { transport: "acp", handshakeVersion: "1", cliVersion: versions[id] }
        if (input.onHandshake) yield* input.onHandshake(protocolIdentity)
        const selectedModel = input.selection.model === "default" ? undefined : input.selection.model
        const instructionsText = input.instructionsText?.trim() ? input.instructionsText : undefined
        const systemPromptOption = resolveSystemPromptOption(id, handshake.value, instructionsText)
        const opened = yield* Effect.tryPromise(() =>
          connection.openSession!(input.cwd, selectedModel, systemPromptOption),
        ).pipe(Effect.option)
        if (opened._tag === "None") return failed(`${name} session or model unavailable`)
        const nativeID = opened.value.sessionID
        availableModels = opened.value.availableModels ?? []
        model = opened.value.model
        if (input.onNativeBinding)
          yield* input.onNativeBinding({ nativeID, protocolIdentity, resolvedRuntime: runtime() })
        // Prefer negotiated native system prompt channel; fall back to inline prefix when unadvertised.
        const prompt = [
          !systemPromptOption && instructionsText && `[Omnixa instructions]\n${instructionsText}`,
          input.handoffPrompt,
          input.prompt,
        ]
          .filter(Boolean)
          .join("\n\n")
        const interrupt = () =>
          Effect.tryPromise(() => connection.cancel(nativeID)).pipe(Effect.timeout("1 second"), Effect.ignore)
        if (input.onActiveHandle) yield* input.onActiveHandle({ interrupt })
        sawResponse = false
        const promptOutcome = yield* Effect.tryPromise({
          try: () => connection.prompt(nativeID, prompt),
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }).pipe(
          Effect.map((value) => ({ kind: "ok" as const, value })),
          Effect.timeoutOrElse({
            duration: input.timeoutMs ?? 300_000,
            orElse: () => Effect.succeed({ kind: "timeout" as const }),
          }),
          Effect.orElseSucceed(() => ({ kind: "transport" as const })),
        )
        const base = { nativeID, protocolIdentity, resolvedRuntime: runtime(), text: chunks.join("") }
        if (promptOutcome.kind === "timeout") {
          yield* interrupt()
          return {
            ...base,
            status: "unknown" as const,
            phase: "unknown" as const,
            errorCode: "timeout",
            errorMessage: `${name} ACP prompt timed out`,
          }
        }
        if (promptOutcome.kind === "transport") {
          yield* interrupt()
          const sawActivity = sawResponse || chunks.length > 0
          return {
            ...base,
            status: "unknown" as const,
            phase: sawActivity ? ("unknown" as const) : ("sent_no_ack" as const),
            errorCode: sawActivity ? "transport_unknown" : "prompt_no_ack",
            errorMessage: `${name} ACP response unavailable`,
          }
        }
        const usage = promptOutcome.value.usage
        const status =
          promptOutcome.value.stopReason === "cancelled"
            ? ("interrupted" as const)
            : promptOutcome.value.stopReason === "end_turn" && base.text.trim()
              ? ("completed" as const)
              : ("failed" as const)
        const errorCode =
          status === "interrupted"
            ? "interrupted"
            : status === "failed"
              ? promptOutcome.value.stopReason === "end_turn"
                ? "empty_response"
                : "acp_incomplete"
              : undefined
        return {
          ...base,
          status,
          phase: "settled" as const,
          ...(errorCode ? { errorCode } : {}),
          ...(status === "failed" ? { errorMessage: `${name} did not complete the prompt` } : {}),
          tokens: usage && {
            input: usage.inputTokens,
            output: usage.outputTokens,
            reasoning: usage.thoughtTokens ?? 0,
            cache: { read: usage.cachedReadTokens ?? 0, write: usage.cachedWriteTokens ?? 0 },
          },
        }
      }),
  }
}
