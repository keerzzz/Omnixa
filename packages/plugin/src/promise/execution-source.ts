import type { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Location } from "@omnixa/schema/location"
import type { SessionID } from "@omnixa/schema/session-id"
import type { SessionMessage } from "@omnixa/schema/session-message"
import type {
  ExecutionPermissionRequest,
  ExecutionRunAttachment,
  ExecutionRunResult,
  ExecutionSourceDiscovery,
  ExecutionSourceInspection,
} from "../effect/execution-source.js"
import type { Registration } from "./registration.js"

export interface PromiseExecutionRunInput {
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
  readonly signal: AbortSignal
  readonly onPermission?: (request: ExecutionPermissionRequest) => Promise<"allow" | "deny">
  readonly onHandshake?: (info: ExecutionSource.ProtocolIdentity) => Promise<void> | void
  readonly onNativeBinding?: (info: {
    readonly nativeID: string
    readonly resolvedRuntime?: ExecutionSource.ResolvedRuntime
    readonly protocolIdentity: ExecutionSource.ProtocolIdentity
  }) => Promise<void> | void
  readonly onText?: (delta: string) => Promise<void> | void
  readonly onToolUse?: (event: {
    readonly id: string
    readonly name: string
    readonly input: Record<string, unknown>
  }) => Promise<void> | void
  readonly onToolResult?: (event: {
    readonly toolUseID: string
    readonly content: string
    readonly isError: boolean
  }) => Promise<void> | void
}

export interface PromiseExecutionSourceContribution {
  readonly localID: string
  readonly id: ExecutionSource.ID
  readonly replaces?: string
  readonly name: string
  readonly description: string
  readonly kind: "builtin" | "external"
  readonly capabilities: ExecutionSource.Capabilities
  readonly sdkVersion?: string
  readonly protocolVersion?: string
  readonly inspect: () => Promise<ExecutionSourceInspection> | ExecutionSourceInspection
  /** Reads the source's current model directory only when explicitly requested. */
  readonly discover?: (input: {
    readonly cwd: string
    readonly instance: ExecutionSource.InstanceDescriptor
    readonly signal: AbortSignal
  }) => Promise<ExecutionSourceDiscovery>
  readonly startRun?: (input: PromiseExecutionRunInput) => Promise<ExecutionRunResult>
  readonly reconcile?: (input: {
    readonly cwd: string
    readonly nativeID: string
    readonly nativeTurnID?: string
    readonly connectionKey: string
    readonly configDir?: string
  }) => Promise<{
    readonly status: "completed" | "failed" | "running" | "unknown"
    readonly text?: string
    readonly resolvedRuntime?: ExecutionSource.ResolvedRuntime
  }>
}

export interface ExecutionSourceDomain {
  readonly list: () => Promise<readonly ExecutionSource.CatalogEntry[]>
  readonly get: (idOrContributionID: string) => Promise<ExecutionSource.CatalogEntry | undefined>
  readonly register: (contribution: PromiseExecutionSourceContribution) => Promise<Registration>
}
