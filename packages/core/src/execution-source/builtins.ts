export * as ExecutionSourceBuiltins from "./builtins.js"

import { createHash } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import type { ExecutionSource } from "@omnixa/schema/execution-source"
import { Global } from "@omnixa/util/global"
import { ClaudeCodeSdkAdapter } from "../tool/claude-code-sdk.js"
import { CodexAppServer } from "../tool/codex-app-server.js"
import { which } from "../util/which.js"
import type { ExecutionRunInput, ExecutionSourceContribution } from "./types.js"

export const BUILTIN_PRODUCERS = {
  omnixa: { id: "builtin:omnixa", revision: "v2-core" },
  claudeCode: { id: "builtin:claude-code", revision: `sdk-${ClaudeCodeSdkAdapter.CLAUDE_SDK_PINNED_VERSION}` },
  codex: { id: "builtin:codex", revision: "app-server-0.162.1" },
} as const

export const builtinOmnixaContribution = (): ExecutionSourceContribution => ({
  localID: "omnixa",
  id: "builtin",
  name: "Omnixa Built-in",
  description: "Omnixa native SessionRunner and provider-routed LLM execution",
  kind: "builtin",
  capabilities: {
    persistentSession: "supported",
    resume: "supported",
    nativeInject: "unsupported",
    inlineHandoff: "supported",
    historyRead: "supported",
    historyPagination: "supported",
    attachments: {
      inlineBytes: "supported",
      serverPath: "supported",
      remoteUpload: "unsupported",
    },
    permissions: {
      command: "omnixa_intercept",
      fileWrite: "omnixa_intercept",
      permissionsApproval: "omnixa_intercept",
      userInput: "omnixa_intercept",
      mcpElicitation: "omnixa_intercept",
      dynamicTool: "omnixa_intercept",
    },
    cancel: "supported",
    steer: "supported",
    readResult: "supported",
    nativeFork: "unsupported",
    nativeDelete: "unsupported",
    usage: "supported",
  },
  inspect: () =>
    Effect.succeed({
      availability: { status: "ready" as const },
      instances: [
        {
          id: "default",
          label: "Omnixa Built-in",
          connection: { mode: "native_default" as const, instanceID: "default" },
          available: true,
        },
      ],
      models: [],
    }),
})

function isolatedProfileDir(baseDataDir: string, sourceID: string, connectionKey: string): string {
  const hash = createHash("sha256").update(`${sourceID}:${connectionKey}`).digest("hex").slice(0, 16)
  return path.join(baseDataDir, "execution-sources", sourceID, hash)
}

export const claudeCodeContribution = (options?: {
  readonly command?: string
  readonly sdk?: ClaudeCodeSdkAdapter.ClaudeSdk | ((command: string) => Promise<ClaudeCodeSdkAdapter.ClaudeSdk>)
  readonly dataDir?: string
}): ExecutionSourceContribution => {
  const command = options?.command ?? "claude"
  const sdk = options?.sdk ?? ClaudeCodeSdkAdapter.loadProductionClaudeSdk
  return {
    localID: "claude-code",
    id: "claude-code",
    name: "Claude Code",
    description: "Claude Agent SDK 0.3.220 persistent main-session execution",
    kind: "external",
    sdkVersion: ClaudeCodeSdkAdapter.CLAUDE_SDK_PINNED_VERSION,
    protocolVersion: `claude-agent-sdk@${ClaudeCodeSdkAdapter.CLAUDE_SDK_PINNED_VERSION}`,
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "unsupported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "supported",
      attachments: {
        inlineBytes: "supported",
        serverPath: "supported",
        remoteUpload: "unsupported",
      },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "unsupported",
        mcpElicitation: "unsupported",
        dynamicTool: "unsupported",
      },
      cancel: "supported",
      steer: "unsupported",
      readResult: "supported",
      nativeFork: "unverified",
      nativeDelete: "unverified",
      usage: "supported",
    },
    inspect: () =>
      Effect.sync(() => {
        const installed = options?.sdk !== undefined || which(command) !== null
        return {
          availability: installed
            ? { status: "ready" as const }
            : { status: "missing_dependency" as const, reason: `Claude Code CLI "${command}" not found on PATH` },
          instances: [
            {
              id: "native-default",
              label: "Claude Code (Local Default)",
              connection: { mode: "native_default" as const, instanceID: "native-default" },
              available: installed,
              ...(installed ? {} : { unavailableReason: "Claude Code CLI not installed" }),
            },
          ],
          models: [
            {
              id: "default",
              name: "Follow Claude Code Default",
              isDefault: true,
              supportedEfforts: ["low", "medium", "high"],
            },
            { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", supportedEfforts: ["low", "medium", "high"] },
            { id: "claude-opus-4-6", name: "Claude Opus 4.6", supportedEfforts: ["low", "medium", "high", "xhigh"] },
            { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", supportedEfforts: ["low", "medium"] },
          ],
          protocolVersion: `claude-agent-sdk@${ClaudeCodeSdkAdapter.CLAUDE_SDK_PINNED_VERSION}`,
        }
      }),
    startRun: (input: ExecutionRunInput) =>
      Effect.gen(function* () {
        const globalOpt = yield* Effect.serviceOption(Global.Service)
        const baseDir = options?.dataDir ?? (globalOpt._tag === "Some" ? globalOpt.value.data : undefined)
        const needsIsolatedDir =
          input.configDir !== undefined ||
          input.managedCredential !== undefined ||
          (input.selection.connection?.mode === "native_default" &&
            input.selection.connection.instanceID !== undefined &&
            input.selection.connection.instanceID !== "native-default")
        const configDir =
          input.configDir ??
          (needsIsolatedDir && baseDir ? isolatedProfileDir(baseDir, "claude-code", input.connectionKey) : undefined)
        if (configDir) {
          yield* Effect.tryPromise({
            try: () => mkdir(configDir, { recursive: true }),
            catch: (error) => new Error(`Cannot initialize Claude config dir: ${error}`),
          })
        }

        const promptText = input.handoffPrompt ? `${input.handoffPrompt}\n\n${input.prompt}` : input.prompt
        const attachments: ClaudeCodeSdkAdapter.ClaudeMainSessionAttachment[] = []
        for (const att of input.attachments ?? []) {
          if (att.mode === "inline_bytes" && att.dataBase64) {
            attachments.push(
              att.mime.startsWith("image/")
                ? { kind: "image_base64", mime: att.mime, data: att.dataBase64, name: att.name }
                : {
                    kind: "text",
                    text: Buffer.from(att.dataBase64, "base64").toString("utf8"),
                    name: att.name,
                  },
            )
            continue
          }
          if (att.mode === "server_path" && att.serverPath) {
            attachments.push({
              kind: "text",
              text: `[Authorized file reference: ${att.serverPath}]`,
              name: att.name,
            })
          }
        }

        const runEffect = Effect.runPromiseWith(yield* Effect.context())
        const effortOption =
          typeof input.selection.options?.effort === "string"
            ? (input.selection.options.effort as "low" | "medium" | "high" | "xhigh")
            : undefined
        const requestedModel =
          input.selection.model && input.selection.model !== "default" ? input.selection.model : undefined

        const result = yield* ClaudeCodeSdkAdapter.executeMainSession(sdk, {
          prompt: promptText,
          attachments,
          cwd: input.cwd,
          command,
          resumeId: input.resumeNativeID,
          persistSession: true,
          configDir,
          model: requestedModel,
          effort: effortOption,
          systemPrompt: input.instructionsText,
          readOnly: input.readOnly,
          allowedTools: input.allowedTools,
          disallowedTools: input.disallowedTools,
          settingSources: [],
          strictMcpConfig: true,
          mcpServers: (input.mcpServers ?? {}) as Record<string, never>,
          managedRoute: input.managedCredential
            ? {
                baseURL: input.managedCredential.baseURL,
                apiKey: input.managedCredential.apiKey,
                apiModelID: input.managedCredential.apiModelID ?? requestedModel,
              }
            : undefined,
          timeoutMs: input.timeoutMs,
          onPermission: input.onPermission
            ? (req) =>
                runEffect(
                  input.onPermission!({
                    kind:
                      req.toolName === "Bash"
                        ? "command"
                        : req.toolName === "Write" || req.toolName === "Edit"
                          ? "file_write"
                          : "tool",
                    toolName: req.toolName,
                    input: req.input,
                    requestID: req.requestId,
                    externalSessionID: req.externalSessionID,
                  }),
                )
            : undefined,
          onInit: (init) =>
            Effect.gen(function* () {
              const protocolIdentity: ExecutionSource.ProtocolIdentity = {
                transport: "claude-sdk",
                sdkVersion: ClaudeCodeSdkAdapter.CLAUDE_SDK_PINNED_VERSION,
                cliVersion: init.cliVersion,
              }
              if (input.onHandshake) yield* input.onHandshake(protocolIdentity)
              if (init.sessionID && input.onNativeBinding) {
                yield* input.onNativeBinding({
                  nativeID: init.sessionID,
                  protocolIdentity,
                  resolvedRuntime: {
                    provider: input.managedCredential?.providerID ?? "anthropic",
                    model: init.model,
                    cliVersion: init.cliVersion,
                    accountRef: input.selection.connection?.instanceID ?? "native-default",
                  },
                })
              }
            }),
          onText: input.onText,
          onToolUse: input.onToolUse,
          onToolResult: input.onToolResult,
          onActiveHandle: input.onActiveHandle,
        })

        const usageObj =
          typeof result.usage === "object" && result.usage !== null
            ? (result.usage as Record<string, unknown>)
            : undefined
        const tokens = usageObj
          ? {
              input: Number(usageObj.input_tokens ?? 0),
              output: Number(usageObj.output_tokens ?? 0),
              reasoning: 0,
              cache: {
                read: Number(usageObj.cache_read_input_tokens ?? 0),
                write: Number(usageObj.cache_creation_input_tokens ?? 0),
              },
            }
          : undefined

        return {
          status: result.status,
          phase: result.phase,
          text: result.text,
          nativeID: result.sessionID,
          nativeTurnID: result.messageID,
          protocolIdentity: {
            transport: "claude-sdk",
            sdkVersion: result.sdkVersion,
            cliVersion: result.cliVersion,
          },
          resolvedRuntime: {
            provider: input.managedCredential?.providerID ?? "anthropic",
            model: result.resolvedModel,
            cliVersion: result.cliVersion,
            accountRef: input.selection.connection?.instanceID ?? "native-default",
          },
          tokens,
          costUSD: result.costUSD,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
        }
      }),
    reconcile: ({ cwd, nativeID }) =>
      Effect.gen(function* () {
        const client =
          typeof sdk === "function"
            ? yield* Effect.tryPromise({
                try: () => sdk(command),
                catch: (error) => new Error(String(error)),
              })
            : sdk
        const history = yield* ClaudeCodeSdkAdapter.readMainSessionHistory(client, {
          sessionID: nativeID,
          dir: cwd,
        })
        if (!history.info && history.messages.length === 0) {
          return { status: "unknown" as const }
        }
        return {
          status: "completed" as const,
          text: history.info?.summary,
        }
      }),
  }
}

export const codexContribution = (options?: {
  readonly command?: string
  readonly connectionFactory?: CodexAppServer.CodexAppServerConnectionFactory
  readonly dataDir?: string
}): ExecutionSourceContribution => {
  const command = options?.command ?? "codex"
  const connectionFactory = options?.connectionFactory ?? CodexAppServer.makeCodexAppServerProcessConnection
  return {
    localID: "codex",
    id: "codex",
    name: "Codex",
    description: "Codex app-server 0.162.1 persistent main-session execution",
    kind: "external",
    protocolVersion: "codex-app-server@0.162.1",
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "supported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "supported",
      attachments: {
        inlineBytes: "supported",
        serverPath: "supported",
        remoteUpload: "unsupported",
      },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "omnixa_intercept",
        mcpElicitation: "omnixa_intercept",
        dynamicTool: "omnixa_intercept",
      },
      cancel: "supported",
      steer: "supported",
      readResult: "supported",
      nativeFork: "unverified",
      nativeDelete: "unverified",
      usage: "supported",
    },
    inspect: () =>
      Effect.sync(() => {
        const installed = options?.connectionFactory !== undefined || which(command) !== null
        return {
          availability: installed
            ? { status: "ready" as const }
            : { status: "missing_dependency" as const, reason: `Codex CLI "${command}" not found on PATH` },
          instances: [
            {
              id: "native-default",
              label: "Codex (Local Default)",
              connection: { mode: "native_default" as const, instanceID: "native-default" },
              available: installed,
              ...(installed ? {} : { unavailableReason: "Codex CLI not installed" }),
            },
          ],
          models: [
            {
              id: "default",
              name: "Follow Codex Default",
              isDefault: true,
              supportedEfforts: ["low", "medium", "high"],
            },
            { id: "gpt-5.3-codex", name: "GPT-5.3 Codex", supportedEfforts: ["low", "medium", "high"] },
            { id: "gpt-5.2-codex", name: "GPT-5.2 Codex", supportedEfforts: ["low", "medium", "high"] },
          ],
          cliVersion: "0.162.1",
          protocolVersion: "codex-app-server@0.162.1",
        }
      }),
    startRun: (input: ExecutionRunInput) =>
      Effect.gen(function* () {
        const globalOpt = yield* Effect.serviceOption(Global.Service)
        const baseDir = options?.dataDir ?? (globalOpt._tag === "Some" ? globalOpt.value.data : undefined)
        const needsIsolatedHome =
          input.configDir !== undefined ||
          (input.selection.connection?.mode === "native_default" &&
            input.selection.connection.instanceID !== undefined &&
            input.selection.connection.instanceID !== "native-default")
        const codexHome =
          input.configDir ??
          (needsIsolatedHome && baseDir ? isolatedProfileDir(baseDir, "codex", input.connectionKey) : undefined)
        if (codexHome) {
          yield* Effect.tryPromise({
            try: () => mkdir(codexHome, { recursive: true }),
            catch: (error) => new Error(`Cannot initialize CODEX_HOME: ${error}`),
          })
        }

        const promptText = input.handoffPrompt ? `${input.handoffPrompt}\n\n${input.prompt}` : input.prompt
        const turnInput: Array<
          | { readonly type: "text"; readonly text: string }
          | { readonly type: "image"; readonly url: string }
          | { readonly type: "localImage"; readonly path: string }
        > = [{ type: "text", text: promptText }]

        for (const att of input.attachments ?? []) {
          if (att.mode === "inline_bytes" && att.dataBase64) {
            turnInput.push(
              att.mime.startsWith("image/")
                ? { type: "image", url: `data:${att.mime};base64,${att.dataBase64}` }
                : {
                    type: "text",
                    text: att.name
                      ? `[Attachment: ${att.name}]\n${Buffer.from(att.dataBase64, "base64").toString("utf8")}`
                      : Buffer.from(att.dataBase64, "base64").toString("utf8"),
                  },
            )
            continue
          }
          if (att.mode === "server_path" && att.serverPath) {
            turnInput.push(
              att.mime.startsWith("image/")
                ? { type: "localImage", path: att.serverPath }
                : { type: "text", text: `[Authorized file reference: ${att.serverPath}]` },
            )
          }
        }

        const requestedModel =
          input.selection.model && input.selection.model !== "default" ? input.selection.model : undefined
        const effortOption =
          typeof input.selection.options?.effort === "string" ? input.selection.options.effort : undefined

        const result = yield* CodexAppServer.executeMainSession(connectionFactory, {
          cwd: input.cwd,
          command,
          ...(codexHome ? { env: { CODEX_HOME: codexHome } } : {}),
          resumeId: input.resumeNativeID,
          input: turnInput,
          model: requestedModel,
          modelProvider: input.selection.modelProvider,
          effort: effortOption,
          sandbox: input.readOnly ? "read-only" : "workspace-write",
          writableRoots: input.readOnly ? undefined : (input.writableRoots ?? [input.cwd]),
          networkAccess: false,
          approvalPolicy: input.onPermission ? "on-request" : "never",
          developerInstructions: input.instructionsText,
          injectItems: input.injectItems,
          timeoutMs: input.timeoutMs,
          onHandshake: (info) =>
            input.onHandshake
              ? input.onHandshake({
                  transport: "codex-app-server",
                  cliVersion: info.cliVersion,
                  handshakeVersion: info.userAgent,
                })
              : Effect.void,
          onThread: (binding) =>
            input.onNativeBinding
              ? input.onNativeBinding({
                  nativeID: binding.threadID,
                  protocolIdentity: {
                    transport: "codex-app-server",
                    cliVersion: binding.cliVersion,
                  },
                  resolvedRuntime: {
                    provider: binding.modelProvider,
                    model: binding.model,
                    cliVersion: binding.cliVersion,
                    accountRef: input.selection.connection?.instanceID ?? "native-default",
                  },
                })
              : Effect.void,
          onText: input.onText,
          onActiveHandle: input.onActiveHandle
            ? (handle) => input.onActiveHandle!({ interrupt: handle.interrupt })
            : undefined,
          onServerRequest: (req) =>
            Effect.gen(function* () {
              if (req.kind === "command") {
                if (input.readOnly) return { decision: "decline" as const }
                const decision = input.onPermission
                  ? yield* input.onPermission({
                      kind: "command",
                      toolName: "bash",
                      command: req.command ?? undefined,
                      cwd: req.cwd ?? input.cwd,
                      requestID: req.requestID,
                      externalSessionID: req.threadID,
                    })
                  : "deny"
                return { decision: decision === "allow" ? ("accept" as const) : ("decline" as const) }
              }
              if (req.kind === "file") {
                if (input.readOnly) return { decision: "decline" as const }
                const decision = input.onPermission
                  ? yield* input.onPermission({
                      kind: "file_write",
                      toolName: "edit",
                      paths: req.paths,
                      requestID: req.requestID,
                      externalSessionID: req.threadID,
                    })
                  : "deny"
                return { decision: decision === "allow" ? ("accept" as const) : ("decline" as const) }
              }
              if (req.kind === "permissions") {
                if (input.readOnly) return { permissions: {} }
                const decision = input.onPermission
                  ? yield* input.onPermission({
                      kind: "permissions",
                      toolName: "permissions",
                      input: req.permissions,
                      requestID: req.requestID,
                      externalSessionID: req.threadID,
                    })
                  : "deny"
                return decision === "allow"
                  ? { permissions: { ...req.permissions }, scope: "turn" as const }
                  : { permissions: {} }
              }
              if (req.kind === "user_input") return { answers: {} }
              if (req.kind === "mcp_elicitation") return { action: "decline" as const }
              return { contentItems: [], success: false }
            }),
        })

        const usageObj =
          typeof result.tokenUsage === "object" && result.tokenUsage !== null
            ? (result.tokenUsage as Record<string, unknown>)
            : undefined
        const tokens = usageObj
          ? {
              input: Number(usageObj.inputTokens ?? usageObj.input_tokens ?? 0),
              output: Number(usageObj.outputTokens ?? usageObj.output_tokens ?? 0),
              reasoning: Number(usageObj.reasoningTokens ?? usageObj.reasoning_tokens ?? 0),
              cache: {
                read: Number(usageObj.cachedInputTokens ?? 0),
                write: 0,
              },
            }
          : undefined

        return {
          status: result.status,
          phase: result.phase,
          text: result.text,
          nativeID: result.threadID,
          nativeTurnID: result.turnID,
          protocolIdentity: {
            transport: "codex-app-server",
            cliVersion: result.cliVersion,
            handshakeVersion: result.handshakeVersion,
          },
          resolvedRuntime: {
            provider: result.resolvedModelProvider,
            model: result.resolvedModel,
            reroutedFromModel: result.reroutedFromModel,
            cliVersion: result.cliVersion,
            handshakeVersion: result.handshakeVersion,
            accountRef: input.selection.connection?.instanceID ?? "native-default",
          },
          tokens,
          injectedCount: result.injectedCount,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
        }
      }),
    reconcile: ({ cwd, nativeID, nativeTurnID, configDir }) =>
      Effect.gen(function* () {
        const res = yield* CodexAppServer.listTurnsPaginated(connectionFactory, {
          cwd,
          command,
          ...(configDir ? { env: { CODEX_HOME: configDir } } : {}),
          threadID: nativeID,
          itemsView: "full",
        })
        const target = nativeTurnID ? res.turns.find((t) => t.id === nativeTurnID) : res.turns.at(-1)
        if (!target) return { status: "unknown" as const }
        if (target.status === "inProgress") return { status: "running" as const }
        if (target.status === "completed") {
          const text = target.items
            .flatMap((item) =>
              typeof item === "object" &&
              item !== null &&
              (item as Record<string, unknown>).type === "agentMessage" &&
              typeof (item as Record<string, unknown>).text === "string"
                ? [String((item as Record<string, unknown>).text)]
                : [],
            )
            .at(-1)
          return { status: "completed" as const, text }
        }
        return { status: "failed" as const }
      }),
  }
}
