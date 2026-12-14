import type { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Location } from "@omnixa/schema/location"
import type { SessionID } from "@omnixa/schema/session-id"
import type { SessionMessage } from "@omnixa/schema/session-message"
import type { Effect, Redacted, Scope } from "effect"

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

export interface ExecutionSourceDiscovery {
  readonly models: readonly ExecutionSource.ModelDescriptor[]
  readonly cliVersion: string
}

export interface ExecutionSourceContribution {
  readonly localID: string
  readonly id: ExecutionSource.ID
  readonly replaces?: string
  readonly name: string
  readonly description: string
  readonly kind: "builtin" | "external"
  readonly capabilities: ExecutionSource.Capabilities
  readonly sdkVersion?: string
  readonly protocolVersion?: string
  readonly inspect: () => Effect.Effect<ExecutionSourceInspection>
  /** Reads the source's current model directory only when explicitly requested. */
  readonly discover?: (input: {
    readonly cwd: string
    readonly instance: ExecutionSource.InstanceDescriptor
  }) => Effect.Effect<ExecutionSourceDiscovery, ExecutionSource.DiscoveryError>
  readonly startRun?: (input: ExecutionRunInput) => Effect.Effect<ExecutionRunResult, Error, Scope.Scope>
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

export interface ExecutionSourceDomain {
  readonly list: () => Effect.Effect<readonly ExecutionSource.CatalogEntry[]>
  readonly get: (idOrContributionID: string) => Effect.Effect<ExecutionSource.CatalogEntry | undefined>
  /** Register an execution source inside the plugin activation Scope; revokes automatically on unload. */
  readonly register: (contribution: ExecutionSourceContribution) => Effect.Effect<string, Error, Scope.Scope>
}
