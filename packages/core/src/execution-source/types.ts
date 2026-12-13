export * as ExecutionSourceTypes from "./types.js"

import type { Effect, Redacted, Scope } from "effect"
import type { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Location } from "@omnixa/schema/location"
import type { SessionID } from "@omnixa/schema/session-id"
import type { SessionMessage } from "@omnixa/schema/session-message"

export interface ExecutionRunAttachment {
  readonly name?: string
  readonly mime: string
  readonly dataBase64?: string
  readonly serverPath?: string
  readonly mode: "inline_bytes" | "server_path" | "remote_upload" | "omitted"
  readonly reason?: string
}

export interface ExecutionPermissionRequest {
  readonly kind: "command" | "file_write" | "permissions" | "tool" | "user_input" | "mcp_elicitation" | "dynamic_tool"
  readonly toolName: string
  readonly command?: string
  readonly cwd?: string
  readonly paths?: readonly string[]
  readonly input?: Readonly<Record<string, unknown>>
  readonly requestID?: string | number
  readonly externalSessionID?: string
}

export interface ExecutionRunInput {
  readonly sessionID: SessionID
  readonly executionID: string
  readonly bindingID: string
  readonly generation: number
  readonly inputID: SessionMessage.ID
  readonly cwd: string
  readonly location: Location.Ref
  readonly selection: ExecutionSource.Selection
  readonly connectionKey: string
  readonly configDir?: string
  readonly managedCredential?: {
    readonly providerID: string
    readonly baseURL: string
    readonly apiKey: Redacted.Redacted<string>
    readonly apiModelID?: string
  }
  readonly resumeNativeID?: string
  readonly prompt: string
  readonly handoffPrompt?: string
  readonly injectItems?: readonly unknown[]
  readonly attachments?: readonly ExecutionRunAttachment[]
  readonly instructionsText?: string
  readonly readOnly: boolean
  readonly writableRoots?: readonly string[]
  readonly allowedTools?: readonly string[]
  readonly disallowedTools?: readonly string[]
  readonly mcpServers?: Readonly<Record<string, unknown>>
  readonly timeoutMs?: number
  readonly onPermission?: (request: ExecutionPermissionRequest) => Effect.Effect<"allow" | "deny", Error>
  readonly onHandshake?: (info: ExecutionSource.ProtocolIdentity) => Effect.Effect<void, Error>
  readonly onNativeBinding?: (info: {
    readonly nativeID: string
    readonly resolvedRuntime?: ExecutionSource.ResolvedRuntime
    readonly protocolIdentity: ExecutionSource.ProtocolIdentity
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

export interface ExecutionRunResult {
  readonly status: "completed" | "failed" | "interrupted" | "unknown"
  readonly phase: "not_sent" | "sent_no_ack" | "running" | "settled" | "unknown"
  readonly text: string
  readonly nativeID?: string
  readonly nativeTurnID?: string
  readonly protocolIdentity?: ExecutionSource.ProtocolIdentity
  readonly resolvedRuntime?: ExecutionSource.ResolvedRuntime
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
  readonly costUSD?: number
  readonly injectedCount?: number
  readonly errorCode?: string
  readonly errorMessage?: string
}

export interface ExecutionSourceInspection {
  readonly availability: ExecutionSource.Availability
  readonly instances: readonly ExecutionSource.InstanceDescriptor[]
  readonly models: readonly ExecutionSource.ModelDescriptor[]
  readonly cliVersion?: string
  readonly protocolVersion?: string
}

export interface ExecutionSourceContribution {
  /** Plugin-local contribution ID; combined with pluginID to form contributionID. */
  readonly localID: string
  /** Logical source ID ("builtin", "claude-code", "codex", ...). */
  readonly id: ExecutionSource.ID
  /** Explicit target contributionID or logical source ID to replace; conflicts fail without this. */
  readonly replaces?: string
  readonly name: string
  readonly description: string
  readonly kind: "builtin" | "external"
  readonly capabilities: ExecutionSource.Capabilities
  readonly sdkVersion?: string
  readonly protocolVersion?: string
  readonly defaultEnabled?: boolean
  /** Reads the current local CLI version when an existing native binding may be resumed. */
  readonly readCliVersion?: () => Effect.Effect<string, Error>
  /** Only the explicit discovery operation may call this. Never provide a command from HTTP. */
  readonly discover?: (input: {
    readonly cwd: string
    readonly instance: ExecutionSource.InstanceDescriptor
  }) => Effect.Effect<
    {
      readonly models: readonly ExecutionSource.ModelDescriptor[]
      readonly cliVersion: string
    },
    ExecutionSource.DiscoveryError
  >
  /** Pure read-only capability/installation inspection; must never log in, install, or run a model. */
  readonly inspect: () => Effect.Effect<ExecutionSourceInspection>
  /** Starts one concrete external run inside a Session-owned Scope, decoupled from plugin registration Scope. */
  readonly startRun?: (input: ExecutionRunInput) => Effect.Effect<ExecutionRunResult, Error, Scope.Scope>
  /** Optional deterministic recovery reconciliation for an existing native ID / turn ID. */
  readonly reconcile?: (input: {
    readonly cwd: string
    readonly nativeID: string
    readonly nativeTurnID?: string
    readonly connectionKey: string
    readonly configDir?: string
  }) => Effect.Effect<
    {
      readonly status: "completed" | "failed" | "running" | "unknown"
      readonly text?: string
      readonly resolvedRuntime?: ExecutionSource.ResolvedRuntime
    },
    Error
  >
}
