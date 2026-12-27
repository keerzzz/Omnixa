export type JsonValue = null | boolean | number | string | Array<JsonValue> | { [key: string]: JsonValue }

export type ServerInfo = {
  version: string
  pid: number
  urls: Array<string>
  paths: { tmp: string }
  capabilities?: { persistentPty?: boolean | undefined } | undefined
}

export type AbsolutePath = string

export type ProjectID = string

export type PairingCode = { code: string; expires_in: number }

export type PairingSession = { token: string }

export type AgentID = string

export type ModelID = string

export type ProviderID = string

export type CredentialID = string

export type ModelGroupID = string

export type ProviderCompaction = { type: "summary" } | { type: "native" }

export type ProviderTransport = "http" | "websocket"

export type AgentCard = { capabilities: Array<string>; constraints: Array<string>; protocol?: string }

export type AgentCardIssue = { _tag: "InvalidCard"; reason: "invalid_shape" | "empty_protocol" }

export type AgentColor = string

export type PermissionEffect = "allow" | "deny" | "ask"

export type Handoff = { label: string; agent: string; prompt: string; send?: boolean | null; model?: string | null }

export type ProductMode = "chat" | "coding" | "work" | "assistant" | "custom"

export type ExecutionSourceID = string

export type ExecutionSourceProducer = { id: string; revision: string }

export type ExecutionSourceAvailability =
  | { status: "ready" }
  | { status: "disabled"; reason: string }
  | { status: "missing_dependency"; reason: string }
  | { status: "protocol_incompatible"; reason: string; detectedVersion?: string; requiredVersion?: string }
  | { status: "unverified_producer"; reason: string }
  | { status: "unavailable"; reason: string }

export type ExecutionSourceCapabilityStatus = "supported" | "unverified" | "unsupported"

export type ExecutionSourcePermissionHandling = "native" | "omnixa_intercept" | "unsupported"

export type ExecutionSourceNativeDefaultConnection = {
  mode: "native_default"
  instanceID?: string
  configProfile?: string
}

export type ExecutionSourceManagedConnection = {
  mode: "managed"
  instanceID?: string
  providerID: string
  credentialID?: string
  modelID?: string
  baseURL?: string
}

export type ExecutionSourceDiscoveryError =
  | "not_installed"
  | "configuration_required"
  | "incompatible"
  | "read_failed"
  | "timeout"
  | "output_limit"

export type ExecutionSourceModelDescriptor = {
  id: string
  name: string
  modelProvider?: string
  isDefault?: boolean
  supportedEfforts?: Array<string>
  defaultEffort?: string
}

export type ExecutionSourcePreferences = { showInComposer: boolean }

export type PathIdentityDeviceInodeEvidence = { method: "device-inode"; device: number; inode: number }

export type PathIdentityUnknownReason =
  | "no-local-proof"
  | "stat-unavailable"
  | "inode-unavailable"
  | "not-same-realpath"
  | "recorded-relation-unverified"

export type McpScopeGrantScope = { level: "once" } | { level: "session"; sessionID: string } | { level: "location" }

export type PluginSource =
  | { type: "builtin" }
  | { type: "package"; target: string; version?: string; outdated?: true; updating?: true }
  | { type: "local"; path: string }
  | { type: "sdk" }

export type PluginFeatures = { server?: true; tui?: true; rpc?: true }

export type PluginState = { status: "active" } | { status: "failed"; error: string; ref?: string }

export type SessionID = string

export type SessionMessageID = string

export type PermissionTier = "propose" | "full"

export type WorkPresetCategory = "it-development" | "video-creation" | "academic" | "general-office"

export type WorkContractVersion = 1

export type WorkPresetRevision = string

export type WorkPresetOutputType = "markdown" | "table" | "mixed"

export type WorkPresetArtifactSpec = { title: string; filename: string; relativeDir?: string | null }

export type WorkPresetRecommendedAgent = "work-orchestrator" | "meta"

export type WorkContractCoordinator = "meta" | "work-orchestrator"

export type CompositionAgentRef = { kind: "agent"; relativePath: string; revision: string; target?: never }

export type AssetPlacementScope = "project" | "global" | "location"

export type CompositionWorkflowRef = { kind: "workflow"; relativePath: string; revision: string; target?: never }

export type CompositionMcpRef = { kind: "mcp"; relativePath: string; revision: string; target?: never }

export type WorkflowAssetRevision = string

export type AssistantContractVersion = 1

export type AssistantPresetRevision = string

export type AssistantPresetRecommendedAgent = "meta" | "build" | "plan"

export type CompositionDigest = string

export type WorkReviewState = "open" | "fix_requested" | "responded" | "resolved"

export type SessionWorkDeliveryState = "none" | "review_pending" | "applied"

export type ExecutionSourceOptionValue = string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null

export type WorkspaceID = string

export type ModelGroupStrategy =
  | "order"
  | "rotate"
  | "weight"
  | "fast"
  | "cheap"
  | "smart"
  | "usage"
  | "pace"
  | "free"
  | "expiring"
  | "drain"

export type DelegationID = string

export type DelegationParticipantID = string

export type WorkflowAssetRunID = string

export type WorkflowAssetStepRunID = string

export type MoneyUSD = number

export type TokenUsageInfo = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export type RelativePath = string

export type SessionMetadata = { [x: string]: JsonValue }

export type SnapshotID = string

export type FileDiffInfo = {
  file: string
  patch: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
}

export type SessionsCursor = string

export type SessionStatsToolTotals = { calls: number; succeeded: number; failed: number; unfinished: number }

export type SessionStatsToolUsage = {
  name: string
  calls: number
  succeeded: number
  failed: number
  unfinished: number
  durationP50?: number
}

export type SessionStatsActivity = { date: string; steps: number }

export type CompositionBuiltinRoot = { source: "builtin"; id: "build" | "plan" | "meta"; revision?: string }

export type CompositionAgentInfo = {
  id: string
  name: string
  description: string
  relativePath: string
  revision: string
  consumerKey?: string | null
}

export type WorkflowAssetStepDef = {
  id: string
  name: string
  agent: string
  input?: { [x: string]: JsonValue } | null
  next?: string | null
  branches?: { [x: string]: string } | null
  parallel?: Array<string> | null
  failurePolicy?: "abort" | "continue" | "retry" | null
  maxAttempts?: number | null
  timeoutSeconds?: number | null
}

export type CompositionInstruction = { source: string; content: string }

export type CompositionCapabilityInfo = {
  id: string
  status: "effective" | "denied" | "unsupported"
  reason?: string | null
}

export type CompositionCostPreview = {
  estimatedTokens: number
  maxConcurrency: number
  effectiveToolCount: number
  agentCount: number
}

export type CompositionMcpPlan = {
  requested: Array<{
    serverName: string
    ref: { kind: "mcp"; relativePath: string; revision: string; target?: never }
    credentialRef?: string | null
  }>
  effective: Array<{
    serverName: string
    ref: { kind: "mcp"; relativePath: string; revision: string; target?: never }
    credentialRef?: string | null
    credentialStatus: "not-required" | "available" | "missing" | "expired" | "revoked"
    health: "connecting" | "ready" | "degraded" | "offline" | "auth-required" | "revoked"
    tools: Array<string>
  }>
  denied: Array<{
    serverName: string
    ref: { kind: "mcp"; relativePath: string; revision: string; target?: never }
    credentialRef?: string | null
    reason: string
    health?: "connecting" | "ready" | "degraded" | "offline" | "auth-required" | "revoked" | null
    credentialStatus?: "not-required" | "available" | "missing" | "expired" | "revoked" | null
  }>
}

export type CompositionAdoptionGrant = { token: string }

export type EventSeq = number

export type PromptBase64 = string

export type PromptFileSource = { type: "inline" } | { type: "uri"; uri: string }

export type PromptMention = { start: number; end: number; text: string }

export type SkillID = string

export type SkillName = string

export type SessionInboxDelivery = "steer" | "queue"

export type EventID = string

export type ShellID = string

export type ExecutionSourceResolvedRuntime = {
  provider?: string
  model?: string
  reroutedFromModel?: string
  accountRef?: string
  cliVersion?: string
  handshakeVersion?: string
}

export type ExecutionSourceHandoffStrategy = "native_resume" | "native_inject" | "inline_handoff" | "fresh_session"

export type MoneyUSDPerMillionTokens = number

export type ModelSourceOrigin = "user" | "live" | "public" | "seed" | "runtime-default" | "unknown"

export type SessionGoalID = string

export type SessionAttemptDelivery = "not-sent" | "rejected" | "ambiguous" | "accepted" | "unknown"

export type SessionAttemptInputCategoryKey =
  | "messages"
  | "system"
  | "builtinTools"
  | "skills"
  | "rules"
  | "subagents"
  | "plugins"
  | "mcpTools"
  | "other"

export type SessionAttemptInputCategoryItem = { label: string; kind?: string; estimatedTokens: number }

export type SessionAttemptWindowScope = "single-iteration" | "multi-iteration" | "unknown"

export type SessionMessageProviderState = { [x: string]: JsonValue }

export type SessionMessageToolStateStreaming = { status: "streaming"; input: string }

export type SessionMessageToolStateRunning = {
  status: "running"
  input: { [x: string]: JsonValue }
  metadata: { [x: string]: JsonValue }
}

export type ToolTextContent = { type: "text"; text: string }

export type ToolFileContent = { type: "file"; uri: string; mime: string; name?: string | null }

export type SessionStructuredError = { type: string; message: string; status?: number; response?: { body: string } }

export type SessionActive = { type: "running" }

export type ExecutionSourceProtocolIdentity = {
  transport: string
  sdkVersion?: string
  cliVersion?: string
  handshakeVersion?: string
}

export type ExecutionSourceNativeBindingStatus = "active" | "superseded" | "incompatible" | "deleted" | "unknown"

export type ExecutionSourceHandoffStatus = "sent" | "accepted" | "unknown" | "failed"

export type ExecutionSourceHandoffOmission = { kind: string; reason: string; count?: number; ids?: Array<string> }

export type ExecutionSourceHandoffAttachmentRecord = {
  name?: string
  mode: "inline_bytes" | "server_path" | "remote_upload" | "omitted"
  delivered: boolean
  reason?: string
}

export type ExecutionSourceExecutionPhase =
  | "admitted"
  | "starting"
  | "sent"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "interrupted"
  | "unknown"

export type SessionInboxSyntheticPayload = { text: string; description?: string; metadata?: { [x: string]: JsonValue } }

export type InstructionEntryKey = string

export type SessionGenerateResponse = { data: { text: string } }

export type WorkPresetArtifactSpec1 = { title: string; filename: string; relativeDir?: string | undefined }

export type ExecutionSourceOptionValue1 = string | number | boolean | null

export type SessionMessageProviderState1 = { [x: string]: any }

export type SessionMessageToolStateRunning1 = {
  status: "running"
  input: { [x: string]: any }
  metadata: { [x: string]: JsonValue }
}

export type ToolFileContent1 = { type: "file"; uri: string; mime: string; name?: string | undefined }

export type SessionTaskOperationID = string

export type InstructionKey = string

export type InstructionHash = string

export type SessionInboxSyntheticPayload1 = { text: string; description?: string; metadata?: { [x: string]: any } }

export type SessionCommunicationID = string

export type DelegationTurnID = string

export type SessionCommunicationDigest = string

export type SessionTaskAcceptanceRule =
  | { kind: "command"; claim: string; command: string; cwd: string }
  | {
      kind: "verifier"
      claim: string
      files: [string, ...Array<string>]
      packages: [{ directory: string; script?: string }, ...Array<{ directory: string; script?: string }>]
    }

export type SessionTaskOperationPhase =
  | "waiting"
  | "reserved"
  | "permission_pending"
  | "prepared"
  | "created"
  | "admitted"
  | "running"
  | "settled"
  | "blocked"
  | "failed"
  | "cancelled"
  | "recovery_required"
  | "superseded"

export type SessionTaskOperationDigest = string

export type SessionInterruptResponse = { interrupted: boolean }

export type SessionAnswerSourceKind = "kb" | "notebook"

export type FormID = string

export type FormMetadata = { [x: string]: JsonValue }

export type FormWhen = {
  key: string
  op: "eq" | "neq"
  value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
}

export type FormOption = { value: string; label: string; description?: string }

export type FormExternalField = { key: string; type: "external"; url: string; title?: string; description?: string }

export type FormValue = string | number | "Infinity" | "-Infinity" | "NaN" | boolean | Array<string>

export type SessionGoalStatus = "active" | "paused" | "completed" | "cancelled"

export type SessionGoalPauseReason = "user" | "budget" | "blocked" | "recovery_required"

export type SessionGoalBudget = {
  rounds?: number
  steps?: number
  attempts?: number
  tokens?: number
  activeMilliseconds?: number
}

export type SessionGoalAttemptKind = "coordinator" | "worker" | "compaction" | "auxiliary"

export type SessionGoalDigest = string

export type SessionGoalCount = {
  steps: number
  attempts: number
  recordedTokens: number
  sharedTokens: number
  unknownAttempts: number
  pendingAttempts: number
}

export type SessionCommunicationState = "pending" | "visible" | "cancelled" | "removed" | "unavailable"

export type SessionCommunicationCapability = {
  read: boolean
  list: boolean
  send: boolean
  reply: boolean
  reasons: Array<string>
}

export type ModelGroupUnavailable = "missing" | "disabled" | "empty"

export type ModelReasoningField = "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})

export type ModelMaxTokensField = "max_completion_tokens" | "max_tokens"

export type ModelCapabilities = { tools: boolean; input: Array<string>; output: Array<string> }

export type GenerateTextResponse = { data: { text: string } }

export type IntegrationID = string

export type ModelSourceProtocol = "openai" | "anthropic" | "google"

export type ConfigModelCapabilities = { tools?: boolean; input?: Array<string>; output?: Array<string> }

export type ConfigModelLimit = { context?: number; input?: number; output?: number }

export type ConnectionStatus = { status: "needs_auth"; message: string; url?: string }

export type ProviderDefinitionCatalogResult = {
  status: "ready" | "pending" | "unavailable" | "failed"
  message?: string
}

export type ProviderDiscoveryProbeErrorKind =
  | "auth"
  | "forbidden"
  | "invalid"
  | "rate-limit"
  | "not-found"
  | "provider"
  | "timeout"
  | "transport"
  | "configuration"
  | "unknown"

export type IntegrationMethodID = string

export type IntegrationEnvMethod = { type: "env"; names: Array<string> }

export type IntegrationAttemptID = string

export type IntegrationAttemptStatus =
  | { status: "pending"; time: { created: number; expires: number } }
  | { status: "complete"; time: { created: number; expires: number } }
  | { status: "failed"; message: string; time: { created: number; expires: number } }
  | { status: "expired"; time: { created: number; expires: number } }

export type IntegrationCommandAttemptStatus =
  | {
      status: "pending"
      message?: string
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "complete"
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "failed"
      message: string
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "expired"
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }

export type McpStatusConnected = { status: "connected" }

export type McpStatusPending = { status: "pending" }

export type McpStatusDisabled = { status: "disabled" }

export type McpStatusFailed = { status: "failed"; error: string }

export type McpStatusNeedsAuth = { status: "needs_auth"; error: string }

export type McpResource = { server: string; name: string; uri: string; description?: string; mimeType?: string }

export type McpResourceTemplate = {
  server: string
  name: string
  uriTemplate: string
  description?: string
  mimeType?: string
}

export type ProjectVcs = string

export type ProjectIcon = { url?: string; override?: string; color?: string }

export type ProjectCommands = { start?: string }

export type ProjectTime = { created: number; updated: number; active: number }

export type PermissionID = string

export type PermissionToolSource = { type: "tool"; messageID: string; id: string }

export type PermissionSavedID = string

export type CommandInfo = { name: string; description?: string }

export type RpcOutput = { output?: any }

export type ScheduleID = string

export type ScheduleKind = "reminder"

export type ScheduleStatus = "pending" | "running" | "completed" | "cancelled" | "failed"

export type ScheduleKind2 = "reminder" | "prompt" | "goal" | "task"

export type TaskRecurrence = { cron: string; timezone?: string; enabled: boolean }

export type ScheduleRuleStatus = "pending" | "paused" | "completed" | "cancelled" | "failed"

export type ScheduleOccurrenceID = string

export type ScheduleOccurrenceStatus =
  | "claimed"
  | "admitted"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "blocked"
  | "skipped"
  | "recovery_required"

export type PermissionReply = "once" | "always" | "reject"

export type PtyID = string

export type FormMetadata1 = { [x: string]: any }

export type FormWhen1 = { key: string; op: "eq" | "neq"; value: string | number | boolean }

export type FormValue1 = string | number | boolean | Array<string>

export type DelegationStatus =
  | "draft"
  | "running"
  | "waiting_review"
  | "changes_requested"
  | "approved"
  | "failed"
  | "recovery_required"
  | "closing"
  | "completed"
  | "archived"
  | "cancelled"

export type ParticipantRole = "implementer" | "reviewer" | "approver" | "observer"

export type ParticipantContext = "fresh" | "fork"

export type ParticipantPhase = "provisioning" | "active" | "failed" | "closed"

export type TurnKind = "task" | "evidence" | "review" | "repair" | "close"

export type RevisionDigest = string

export type DeliveryIntent = "steer" | "queue"

export type ChangeKind = "no_change" | "no_code_change" | "formatting_only" | "rework"

export type ReviewSeverity = "blocking" | "major" | "minor" | "note"

export type TaskStatus = "pending" | "in_progress" | "completed" | "cancelled" | "scheduled" | "failed"

export type TaskPriority = "high" | "medium" | "low"

export type SessionTaskTaskExecutionPhase = "thinking" | "streaming" | "tool" | "waiting"

export type SessionStatus =
  | { type: "idle" }
  | {
      type: "retry"
      attempt: number
      message: string
      action?: { reason: string; provider: string; title: string; message: string; label: string; link?: string }
      next: number
    }
  | { type: "busy" }

export type PtyTicketConnectToken = { ticket: string; expires_in: number }

export type PersistentPtyHandoff = { directory: string; instanceID: string; ticket: string; expiresAt: number }

export type ReferenceGitSource = { type: "git"; repository: string; branch?: string }

export type VcsBranch = { current?: string; default?: string }

export type VcsBase = { name: string; ref: string; source: "reflog" | "default" }

export type VcsFileStatus = {
  file: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
}

export type VcsBranchList = Array<string>

export type WebSearchID = string

export type WebSearchResult = { url: string; title?: string; content?: string; time: { published?: number } }

export type ConfigDocumentOrigin = "wellknown" | "global" | "explicit" | "project" | "content"

export type ConfigProviderRequest = { headers?: { [x: string]: string }; body?: { [x: string]: JsonValue } }

export type ConfigV2CliAgent = {
  command: string
  description?: string | null
  args?: Array<string> | null
  output?: "claude-jsonl" | "codex-jsonl" | "plain" | null
  transport?: "jsonl" | "sdk" | "acp" | "app-server" | null
  timeout?: number | null
}

export type ConfigWatcher = { ignore?: Array<string> }

export type ConfigFormatterEntry = {
  disabled?: boolean
  command?: Array<string>
  environment?: { [x: string]: string }
  extensions?: Array<string>
}

export type ConfigLSPServer = {
  command: Array<string>
  extensions?: Array<string>
  disabled?: boolean
  env?: { [x: string]: string }
  initialization?: { [x: string]: JsonValue }
}

export type ConfigMediaImage = {
  auto_resize?: boolean
  max_width?: number
  max_height?: number
  max_base64_bytes?: number
}

export type ConfigToolOutput = { max_lines?: number; max_bytes?: number }

export type McpTimeoutConfig = { startup?: number; catalog?: number; execution?: number }

export type McpProtocol = "legacy" | "auto" | "2026-07-28"

export type McpOAuthConfig = {
  client_id?: string
  client_secret?: string
  scope?: string
  callback_port?: number
  redirect_uri?: string
  auth_server_metadata_url?: string
}

export type ConfigCompactionKeep = { tokens?: number }

export type ConfigReferenceGit = { repository: string; branch?: string; description?: string; hidden?: boolean }

export type ConfigReferenceLocal = { path: string; description?: string; hidden?: boolean }

export type ConfigPluginEntry = { package: string; options?: { [x: string]: JsonValue } }

export type ConfigWorktree = { directory: string }

export type ConfigWarming = { prompt?: string; interval?: string; duration?: string }

export type ConfigSandboxMode = "off" | "workspace-write" | "read-only"

export type ConfigSandboxFilesystem = {
  denyRead?: Array<string>
  allowRead?: Array<string>
  allowWrite?: Array<string>
  denyWrite?: Array<string>
}

export type ConfigSandboxNetworkMode = "none" | "allowlist" | "unrestricted"

export type ConfigSandboxEnvInherit = "filtered" | "minimal" | "all"

export type ConfigExperimentalInfo = {
  portable_shell_scanner?: boolean
  subagent_depth?: number
  policies?: Array<{
    action: "provider.use" | "tool.use" | "integration.use"
    resource: string
    effect: "allow" | "deny"
  }>
}

export type ConfigV2MetaMemory = { enabled?: boolean | null; top_n?: number | null }

export type ConfigV2MetaDoomLoop = { enabled?: boolean | null; threshold?: number | null }

export type ConfigV2MetaCorrectionStore = { enabled?: boolean | null; max_entries?: number | null }

export type ConfigV2MetaReferenceCheck = { enabled?: boolean | null; timeout_ms?: number | null }

export type ConfigV2MetaVerifier = {
  enabled?: boolean | null
  timeout_ms?: number | null
  max_consecutive_failures?: number | null
  escalation_enabled?: boolean | null
  escalation_threshold?: number | null
}

export type ConfigV2MetaReverseRefs = { enabled?: boolean | null }

export type ConfigShellOption = { path: string; name: string; acceptable: boolean }

export type PromptAssetName = string

export type PromptAssetDescription = string

export type PromptAssetRevision = string

export type PromptAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "bad_template" | "name_conflict"
}

export type PromptAssetTemplate = string

export type AssetPlacementSourceRevision = string

export type AssetPlacementSourceStatus = "valid" | "invalid"

export type SkillAssetRevision = string

export type SkillAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type MCPAssetName = string

export type MCPAssetDescription = string

export type MCPAssetRevision = string

export type MCPAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type MCPAssetCommand = string

export type MCPAssetConfigJson = string

export type CommandAssetName = string

export type CommandAssetDescription = string

export type CommandAssetRevision = string

export type CommandAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type CommandAssetInvocation = string

export type CommandAssetSource = string

export type AgentAssetName = string

export type AgentAssetDescription = string

export type AgentAssetRevision = string

export type AgentAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type AgentAssetConfig = string

export type AgentAssetSource = string

export type AgentAssetWarning = { code: "wildcard_allow" | "dangerous_allow"; action: string; resource: string }

export type PluginAssetName = string

export type PluginAssetDescription = string

export type PluginAssetRevision = string

export type PluginAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type PluginAssetBundledCounts = {
  commands: number | "Infinity" | "-Infinity" | "NaN"
  skills: number | "Infinity" | "-Infinity" | "NaN"
  agents: number | "Infinity" | "-Infinity" | "NaN"
  hooks: number | "Infinity" | "-Infinity" | "NaN"
  mcpServers: number | "Infinity" | "-Infinity" | "NaN"
}

export type PluginAssetContent = string

export type PluginAssetAuthor = { name: string; email?: string }

export type PluginAssetSourceDef = {
  type: "mcp" | "openapi" | "bundled"
  mcp?: { name: string }
  openapi?: { url: string }
}

export type PluginAssetHookDef = {
  event:
    | "PreToolUse"
    | "PostToolUse"
    | "Stop"
    | "UserPromptSubmit"
    | "Notification"
    | "PermissionRequest"
    | "SessionStart"
    | "SessionEnd"
  command: string
  timeout?: number | "Infinity" | "-Infinity" | "NaN"
}

export type WorkflowAssetName = string

export type WorkflowAssetDescription = string

export type WorkflowAssetInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_frontmatter" | "name_conflict"
}

export type CustomProfileSummary = {
  kind: "custom-profile"
  name: string
  description: string
  relativePath: string
  revision: string
}

export type CustomProfileInvalidEntry = {
  relativePath: string
  errorTag: "parse_error" | "bad_yaml" | "name_conflict" | "invalid_cardinality" | "disallowed_kind"
}

export type McpScopeMcpServerBinding = {
  serverName: string
  ref: { relativePath: string; revision: string }
  transport: "stdio" | "remote"
  command?: Array<string> | null
  url?: string | null
  credentialRef?: string | null
}

export type SkillAssetCandidate = {
  name: string
  description: string
  slash: boolean
  content: string
  triggers: Array<string>
  tags: Array<string>
  relativePath: string
}

export type WorkflowAssetContent = string

export type CompositionSnapshotMcpInfo = {
  bindings: Array<{
    serverName: string
    ref: { kind: "mcp"; relativePath: string; revision: string; target?: never }
    credentialRef?: string | null
    transportFingerprint?: string
  }>
  tools: Array<{
    canonicalName: string
    serverName: string
    ref: { kind: "mcp"; relativePath: string; revision: string; target?: never }
  }>
}

export type PersonalMemoryID = string

export type MemorySource = "explicit" | "derived"

export type MemoryTrustLevel = "high" | "medium" | "low"

export type MemorySensitivityLevel = "high" | "medium" | "low"

export type MemoryStatus = "pending" | "confirmed" | "rejected" | "deleted"

export type KBNoteID = string

export type KBNoteTitle = string

export type KBNoteScope = "global" | "project"

export type KBNoteFormat = "note" | "summary" | "faq" | "timeline" | "study_guide" | "briefing" | "mindmap"

export type NotebookID = string

export type NotebookSourceID = string

export type NotebookVersionID = string

export type NotebookSegmentID = string

export type NotebookNoteID = string

export type NotebookRunID = string

export type NotebookResearchKind = "ask" | "studio"

export type NotebookStudioFormat = "briefing" | "flashcards" | "audio_script"

export type NotebookResearchStatus = "pending" | "completed" | "failed" | "interrupted" | "unverified" | "shared"

export type NotebookArtifactID = string

export type ScheduleGoalResumeAuthorization = { goalRevision: number; pauseVersion: number }

export type ScheduleErrorInfo = { code: string; message: string }

export type ScheduleLegacyReminderClaim = {
  owner?: string
  expiresAt?: number | "Infinity" | "-Infinity" | "NaN"
  attempts: number
  nextAttemptAt?: number | "Infinity" | "-Infinity" | "NaN"
}

export type ImportParserCandidate = { kind: string; name: string; description: string; template: string }

export type ImportParserParseError = { section: string; reason: string }

export type WorkPresetQuestion = { key: string; prompt: string; required: boolean; options?: Array<string> | null }

export type WorkPresetOrigin = "builtin" | "global" | "project" | "location"

export type WorkPresetErrorTag = "parse_error" | "bad_frontmatter" | "bad_body" | "id_conflict"

export type AssistantPresetWorkspaceWriteMode = "ask" | "deny"

export type AssistantPresetOrigin = "builtin" | "global" | "project" | "location"

export type AssistantPresetErrorTag = "parse_error" | "bad_frontmatter" | "bad_body" | "id_conflict"

export type SyncReplayResponse = { sessionID: string }

export type QuestionID = string

export type QuestionInfo = {
  question: string
  header: string
  options: Array<{ label: string; description: string }>
  multiple?: boolean
  custom?: boolean
}

export type DeliveryStatus =
  | "admitted"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "recovery_required"

export type ParticipantRuntimeStatus = "running" | "idle" | "inactive"

export type TurnStatus =
  | "admitted"
  | "queued"
  | "running"
  | "partially_completed"
  | "completed"
  | "failed"
  | "cancelled"
  | "recovery_required"

export type ReviewVerdict = "approved" | "changes_requested" | "rejected"

export type ProjectCopyGenerateNameResponse = { name: string }

export type FindMatch = {
  path: { text: string }
  lines: { text: string }
  line_number: number
  absolute_offset: number
  submatches: Array<{ match: { text: string }; start: number; end: number }>
}

export type LSPPosition = { line: number; character: number }

export type FileNode = { name: string; path: string; absolute: string; type: "file" | "directory"; ignored: boolean }

export type FileContent = {
  type: "text" | "binary"
  content: string
  diff?: string | undefined
  patch?:
    | {
        oldFileName: string
        newFileName: string
        oldHeader?: string | undefined
        newHeader?: string | undefined
        hunks: Array<{ oldStart: number; oldLines: number; newStart: number; newLines: number; lines: Array<string> }>
        index?: string | undefined
      }
    | undefined
  encoding?: "base64" | undefined
  mimeType?: string | undefined
}

export type FileStatus = { path: string; added: number; removed: number; status: "added" | "deleted" | "modified" }

export type PtyShellItem = { path: string; name: string; acceptable: boolean }

export type ProjectInstanceTime = { created: number; updated: number; initialized?: number | null }

export type PermissionV1ID = string

export type McpInstanceAuthStartResponse = { authorizationUrl: string; oauthState: string }

export type McpInstanceAuthRemoveResponse = { success: true }

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR"

export type ServerConfig = {
  port?: number
  hostname?: string
  mdns?: boolean
  mdnsDomain?: string
  cors?: Array<string>
}

export type PermissionActionConfig = "ask" | "allow" | "deny"

export type ProviderConfig = {
  api?: string
  name?: string
  env?: Array<string>
  id?: string
  npm?: string
  whitelist?: Array<string>
  blacklist?: Array<string>
  options?: {
    apiKey?: string
    baseURL?: string
    enterpriseUrl?: string
    setCacheKey?: boolean
    timeout?: number | false
    headerTimeout?: number | false
    chunkTimeout?: number
  } & { [x: string]: any }
  models?: {
    [x: string]: {
      id?: string
      name?: string
      family?: string
      release_date?: string
      attachment?: boolean
      reasoning?: boolean
      temperature?: boolean
      tool_call?: boolean
      interleaved?: true | { field: "reasoning" | "reasoning_content" | "reasoning_details" }
      cost?: {
        input: number
        output: number
        cache_read?: number
        cache_write?: number
        context_over_200k?: { input: number; output: number; cache_read?: number; cache_write?: number }
      }
      limit?: { context: number; input?: number; output: number }
      modalities?: {
        input?: Array<"text" | "audio" | "image" | "video" | "pdf">
        output?: Array<"text" | "audio" | "image" | "video" | "pdf">
      }
      experimental?: boolean
      status?: "alpha" | "beta" | "deprecated" | "active"
      provider?: { npm?: string; api?: string }
      options?: { [x: string]: any }
      headers?: { [x: string]: string }
      variants?: { [x: string]: { disabled?: boolean } & { [x: string]: any } }
    }
  }
}

export type McpLocalConfig = {
  type: "local"
  command: Array<string>
  cwd?: string
  environment?: { [x: string]: string }
  enabled?: boolean
  timeout?: number
}

export type McpOAuthConfig2 = {
  clientId?: string
  clientSecret?: string
  scope?: string
  callbackPort?: number
  redirectUri?: string
}

export type LayoutConfig = "auto" | "stretch"

export type ImageAttachmentConfig = {
  auto_resize?: boolean
  max_width?: number
  max_height?: number
  max_base64_bytes?: number
}

export type ProviderInstanceModel = {
  id?: string | undefined
  name?: string | undefined
  family?: string | undefined
  release_date?: string | undefined
  attachment?: boolean | undefined
  reasoning?: boolean | undefined
  temperature?: boolean | undefined
  tool_call?: boolean | undefined
  interleaved?: true | { field: "reasoning" | "reasoning_content" | "reasoning_details" } | undefined
  cost?:
    | { input: number; output: number; cache_read?: number | undefined; cache_write?: number | undefined }
    | undefined
  limit?: { context: number; input?: number | undefined; output: number } | undefined
  modalities?:
    | {
        input?: Array<"text" | "audio" | "image" | "video" | "pdf"> | undefined
        output?: Array<"text" | "audio" | "image" | "video" | "pdf"> | undefined
      }
    | undefined
  experimental?: boolean | undefined
  status?: "alpha" | "beta" | "deprecated" | "active" | undefined
  provider?: { npm?: string | undefined; api?: string | undefined } | undefined
  options?: { [x: string]: any } | undefined
  headers?: { [x: string]: string } | undefined
  variants?: { [x: string]: any } | undefined
}

export type WorkspaceInstanceAdapterEntry = { type: string; name: string; description: string }

export type ProviderAuthWhen = { key: string; op: "eq" | "neq"; value: string }

export type ProviderAuthSelectOption = { label: string; value: string; hint?: string | undefined }

export type ProviderAuthAuthorization = { url: string; method: "auto" | "code"; instructions: string }

export type ProviderDiscoverDiscoveredModel = { id: string; name?: string | undefined }

export type InstancePathInfo = { home: string; state: string; config: string; worktree: string; directory: string }

export type InstanceVcsInfo = { branch?: string | undefined; default_branch?: string | undefined }

export type InstanceVcsFileStatus = {
  file: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
  staged: boolean
}

export type InstanceVcsFileDiff = {
  file: string
  patch?: string | undefined
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified" | undefined
}

export type InstanceVcsApplyResult = { applied: boolean }

export type InstanceVcsCommitEntry = { hash: string; message: string; author: string; date: string }

export type CommandInstanceInfo = {
  name: string
  description?: string | undefined
  agent?: string | undefined
  model?: string | undefined
  source?: "command" | "mcp" | "skill" | undefined
  template: string
  subtask?: boolean | undefined
  hints: Array<string>
}

export type SkillInstanceInfo = { name: string; description?: string | undefined; location: string; content: string }

export type LSPStatus = { id: string; name: string; root: string; status: "connected" | "error" }

export type FormatterStatus = { name: string; extensions: Array<string>; enabled: boolean }

export type SessionInstanceMetadata = { [x: string]: any }

export type PermissionV1Action = "allow" | "deny" | "ask"

export type SessionV1MessageID = string

export type SessionV1PartID = string

export type SessionInstanceStatusInfo =
  | { type: "idle" }
  | {
      type: "retry"
      attempt: number
      message: string
      action?:
        | { reason: string; provider: string; title: string; message: string; label: string; link?: string | undefined }
        | undefined
      next: number
    }
  | { type: "busy" }

export type SessionIdentityModel = { providerID: string; modelID: string }

export type SessionIdentityModelRefMissing = { status: "missing" }

export type SessionIdentityModelRefUnsupported = { status: "unsupported"; reason: string }

export type SessionIdentityCapabilityHealth = "ready" | "degraded" | "blocked"

export type SessionIdentityReasonSeverity = "info" | "warning" | "critical"

export type SessionIdentityCodingBranchReady = { status: "ready"; value: string }

export type SessionIdentityCodingBranchMissing = { status: "missing" }

export type SessionIdentityCodingBranchUnsupported = { status: "unsupported"; reason: string }

export type SessionIdentityCodingWorktreeReady = { status: "ready"; value: string }

export type SessionIdentityCodingWorktreeMissing = { status: "missing" }

export type SessionIdentityCodingWorktreeUnsupported = { status: "unsupported"; reason: string }

export type SessionIdentityAssetKind = "prompt" | "skill" | "mcp" | "command" | "agent" | "workflow" | "plugin"

export type SessionIdentityPresetRevisionUnsupported = { status: "unsupported"; reason: string }

export type SessionIdentityWorkContractAdHoc = { source: "ad-hoc" }

export type SessionIdentityWorkArtifactMissing = { status: "missing" }

export type SessionIdentityWorkArtifactUnsupported = { status: "unsupported"; reason: string }

export type SessionIdentityAssistantScopePersonal = { kind: "personal" }

export type SessionIdentityModeDetailAvailabilityMissing = { status: "missing"; reason: string }

export type SessionInstanceTodo = { content: string; status: string; priority: string }

export type SessionTaskOperationError = { code: string; message: string }

export type OutputFormatText = { type: "text" }

export type SessionV1JSONSchema = { [x: string]: any }

export type FileDiffLegacyInfo = {
  file?: string
  patch?: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
}

export type ProviderAuthError2 = { name: "ProviderAuthError"; data: { providerID: string; message: string } }

export type UnknownError2 = { name: "UnknownError"; data: { message: string; ref?: string | null } }

export type MessageOutputLengthError = { name: "MessageOutputLengthError"; data: {} }

export type MessageAbortedError = { name: "MessageAbortedError"; data: { message: string } }

export type StructuredOutputError = { name: "StructuredOutputError"; data: { message: string; retries: number } }

export type ContextOverflowError = {
  name: "ContextOverflowError"
  data: { message: string; responseBody?: string | null }
}

export type ContentFilterError = { name: "ContentFilterError"; data: { message: string } }

export type APIError = {
  name: "APIError"
  data: {
    message: string
    statusCode?: number | null
    isRetryable: boolean
    responseHeaders?: { [x: string]: string } | null
    responseBody?: string | null
    metadata?: { [x: string]: string } | null
  }
}

export type SessionV1FilePartSourceText = { value: string; start: number; end: number }

export type SessionV1Range = { start: { line: number; character: number }; end: { line: number; character: number } }

export type SessionV1ToolStatePending = { status: "pending"; input: { [x: string]: any }; raw: string }

export type SessionV1ToolStateRunning = {
  status: "running"
  input: { [x: string]: any }
  title?: string | null
  metadata?: { [x: string]: any } | null
  time: { start: number }
}

export type SessionV1ToolStateError = {
  status: "error"
  input: { [x: string]: any }
  error: string
  metadata?: { [x: string]: any } | null
  time: { start: number; end: number }
}

export type SessionV1ToolStateRunning1 = {
  status: "running"
  input: { [x: string]: any }
  title?: string | undefined
  metadata?: { [x: string]: any } | undefined
  time: { start: number }
}

export type SessionV1ToolStateError1 = {
  status: "error"
  input: { [x: string]: any }
  error: string
  metadata?: { [x: string]: any } | undefined
  time: { start: number; end: number }
}

export type APIError1 = {
  name: "APIError"
  data: {
    message: string
    statusCode?: number | undefined
    isRetryable: boolean
    responseHeaders?: { [x: string]: string } | undefined
    responseBody?: string | undefined
    metadata?: { [x: string]: string } | undefined
  }
}

export type SessionInstanceStepCacheStats = {
  assistantMessageID: string
  hitRate: number
  cacheRead: number
  cacheWrite: number
}

export type SessionDiagnosticsBilledSummary = {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  totalInput: number
  total: number
  reuseRate?: number
  newRate?: number
  multiIteration?: boolean
}

export type SessionDiagnosticsCalibrationStatus =
  | "calibrated"
  | "calibrated-partial"
  | "estimated-uncalibrated"
  | "unattributed-total"
  | "unavailable"

export type SessionDiagnosticsTelemetryCounts = {
  userInputs: number
  logicalSteps: number
  logicalStepCoverage: "complete" | "partial"
  physicalAttempts: number
  completedAttempts: number
  failedAttempts: number
  cancelledAttempts: number
  interruptedAttempts: number
  runningAttempts: number
  toolCalls: number
  completedToolCalls: number
  failedToolCalls: number
  historicalMessages: number
}

export type SessionDiagnosticsTelemetryCache = {
  normalizedInput: number
  cacheRead: number
  cacheWrite: number
  freshInput: number
  reuseRate?: number
  newRate?: number
  validSampleCount: number
  totalSampleCount: number
}

export type SessionDiagnosticsTelemetryTokens = {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  total: number
  thinkingShare?: number
  costUSD: number
  unknownPriceAttempts: number
  missingUsageAttempts: number
}

export type SessionDiagnosticsTelemetrySpeed = {
  latestTtftMs?: number
  ttftSampleCount: number
  avgTps?: number
  peakTps?: number
  latestTps?: number
  tpsSampleCount: number
  modelElapsedMs: number
  modelElapsedSampleCount: number
  toolDurationMs: number
  toolDurationIncludesWait?: boolean
  toolDurationSampleCount: number
}

export type SessionDiagnosticsActivityFileOperation = "read" | "write" | "edit" | "patch" | "directory"

export type SessionDiagnosticsActivityStatus = "attempted" | "completed" | "failed"

export type SessionDiagnosticsActivityTool = {
  tool: string
  count: number
  completed: number
  failed: number
  running: number
  durationMs?: number
  includesWait?: boolean
}

export type MetaAgentStats = {
  totalSessions: number
  totalTokens?: number
  recordedTokens: number
  unknownTokenSessionCount: number
  stepCount: number
  recordedOnly: true
  unknownStepCount: number
  physicalAttemptCoverage: "unknown"
}

export type MetaAgentFactCategory = "code_trap" | "protocol" | "api" | "workflow"

export type SessionInstanceToolSummaryEntry = {
  tool: string
  file?: string | null
  count: number
  duration?: number | null
  status: string
  kind?: "read" | "write" | "edit" | "patch" | "directory" | "command" | "tool"
  command?: string
  directory?: string
  includesWait?: boolean
}

export type LocationPublicRef = { directory: AbsolutePath }

export type PathIdentityRef = { path: AbsolutePath }

export type PathIdentityRealPathEvidence = { method: "realpath"; path: AbsolutePath }

export type ProviderDefinitionTargetRevision = {
  scope: "global" | "project" | "explicit"
  path: AbsolutePath
  digest: string | null
  preferred: boolean
  writable: boolean
  message?: string
}

export type ProviderDefinitionSource = { scope: "global" | "project" | "explicit" | "virtual"; path?: AbsolutePath }

export type FileSystemWrite = { path: AbsolutePath }

export type ReferenceLocalSource = { type: "local"; path: AbsolutePath }

export type WorktreeDirectory = { directory: AbsolutePath; strategy?: string }

export type WorktreeInfo = { directory: AbsolutePath }

export type ConfigDirectory = { type: "directory"; path: AbsolutePath }

export type ProjectDirectories = Array<{ directory: AbsolutePath; strategy?: string | undefined }>

export type LocationPublicInfo = {
  directory: AbsolutePath
  project: { id: ProjectID; directory: AbsolutePath; canonical: AbsolutePath }
}

export type SessionIdentityAssistantScopeProject = { kind: "project"; projectID: ProjectID }

export type CompositionAssetRoot = {
  kind: "agent"
  relativePath: string
  revision: string
  target?: never
  source: "asset"
  id: AgentID
}

export type ScheduleLegacyChildTarget = { policy: "legacy_child"; agentID?: AgentID }

export type ModelRef = { id: ModelID; providerID: ProviderID; variant?: string }

export type ModelSourceConnectionRef = { type: "credential"; id: CredentialID } | { type: "env"; name: string }

export type ConfigDelegatedModel = { providerID: ProviderID; modelID: ModelID; credentialID: CredentialID }

export type ConfigProviderAdoption = {
  phase: "draft" | "applying" | "ready"
  submissionID: string
  targetDefinitionDigest: string
  stage: "credential" | "connection" | "catalog" | "complete"
  credentialAction: "keep" | "use" | "create"
  credentialID?: CredentialID
  credentialInstanceID?: string
  credentialLabel?: string
  activate: boolean
  addedModelIDs: Array<ModelID>
}

export type ProviderDefinitionCredentialResult = {
  status: "kept" | "created" | "used" | "pending" | "failed" | "skipped"
  credentialID?: CredentialID
  message?: string
}

export type IntegrationKeyResult = {
  submissionID: string
  connection: { type: "credential"; id: CredentialID }
  stage: "complete"
}

export type ModelGroupRef = { type: "group"; groupID: ModelGroupID }

export type ModelSettings = { compaction?: ProviderCompaction } & { [x: string]: any }

export type ConfigModelSettings = { compaction?: ProviderCompaction } & { [x: string]: JsonValue | null }

export type ProviderSettings = {
  timeout?: number | false
  headerTimeout?: number | false
  chunkTimeout?: number | false
  compaction?: ProviderCompaction
  transport?: ProviderTransport
} & { [x: string]: any }

export type ConfigProviderSettings = {
  timeout?: number | false
  headerTimeout?: number | false
  chunkTimeout?: number | false
  compaction?: ProviderCompaction
  transport?: ProviderTransport
} & { [x: string]: JsonValue | null }

export type AgentCardValue = AgentCard | AgentCardIssue

export type PermissionRule = { action: string; resource: string; effect: PermissionEffect }

export type ExecutionSourceCapabilities = {
  streaming?: ExecutionSourceCapabilityStatus
  slashCommands?: ExecutionSourceCapabilityStatus
  persistentSession: ExecutionSourceCapabilityStatus
  resume: ExecutionSourceCapabilityStatus
  nativeInject: ExecutionSourceCapabilityStatus
  inlineHandoff: ExecutionSourceCapabilityStatus
  historyRead: ExecutionSourceCapabilityStatus
  historyPagination: ExecutionSourceCapabilityStatus
  attachments: {
    inlineBytes: ExecutionSourceCapabilityStatus
    serverPath: ExecutionSourceCapabilityStatus
    remoteUpload: ExecutionSourceCapabilityStatus
  }
  permissions: {
    command: ExecutionSourcePermissionHandling
    fileWrite: ExecutionSourcePermissionHandling
    permissionsApproval: ExecutionSourcePermissionHandling
    userInput: ExecutionSourcePermissionHandling
    mcpElicitation: ExecutionSourcePermissionHandling
    dynamicTool: ExecutionSourcePermissionHandling
  }
  cancel: ExecutionSourceCapabilityStatus
  steer: ExecutionSourceCapabilityStatus
  readResult: ExecutionSourceCapabilityStatus
  nativeFork: ExecutionSourceCapabilityStatus
  nativeDelete: ExecutionSourceCapabilityStatus
  usage: ExecutionSourceCapabilityStatus
}

export type ExecutionSourceConnection = ExecutionSourceNativeDefaultConnection | ExecutionSourceManagedConnection

export type ExecutionSourceModelSnapshot = {
  instanceID: string
  status: "not_checked" | "ready" | "stale" | "failed"
  checkedAt?: number
  succeededAt?: number
  cliVersion?: string
  error?: ExecutionSourceDiscoveryError
  models: Array<ExecutionSourceModelDescriptor>
}

export type PathIdentityUnknown = { status: "unknown"; reason: PathIdentityUnknownReason }

export type McpScopeScopedGrant = {
  id: string
  scope: McpScopeGrantScope
  action: string
  resources: Array<string>
  effect: "allow"
  agent?: string | undefined
  revision?: string | undefined
  issuedAt: number
  expiresAt?: number | undefined
  revokedAt?: number | undefined
}

export type PluginInfo = { id?: string; source: PluginSource; features: PluginFeatures; state: PluginState }

export type SessionControllerRoot = { kind: "root"; metaAgentID: string; rootSessionID: SessionID }

export type SessionCommunicationUserActor = { type: "user"; sessionID: SessionID }

export type ScheduleExistingTarget = { policy: "existing"; sessionID: SessionID }

export type SyncSessionPayload = { sessionID: SessionID }

export type SessionTaskOperationExistingRootTarget = { type: "existing_root"; sessionID: SessionID }

export type SessionTaskOperationUserSource = { type: "user_coordination"; sessionID: SessionID; agent: AgentID }

export type SessionTaskOperationGoalSource = {
  type: "goal_round"
  sessionID: SessionID
  agent: AgentID
  goalID: string
  roundID: string
  revision: number
}

export type SessionTaskOperationScheduleSource = {
  type: "schedule_occurrence"
  sessionID: SessionID
  agent: AgentID
  scheduleID: string
  occurrenceID: string
  revision: number
}

export type SessionForkBoundary =
  | { type: "before"; messageID: SessionMessageID }
  | { type: "through"; messageID: SessionMessageID }

export type SessionControllerSourceSubagent = {
  kind: "subagent"
  assistantMessageID: SessionMessageID
  toolCallID: string
}

export type SessionConsultationOmission = { messageID: SessionMessageID; type: string; reason: string }

export type SessionTaskOperationSource =
  | { type: "model_tool"; sessionID: SessionID; agent: AgentID; messageID: SessionMessageID; id: string }
  | { type: "user_coordination"; sessionID: SessionID; agent: AgentID }
  | { type: "goal_round"; sessionID: SessionID; agent: AgentID; goalID: string; roundID: string; revision: number }
  | {
      type: "schedule_occurrence"
      sessionID: SessionID
      agent: AgentID
      scheduleID: string
      occurrenceID: string
      revision: number
    }

export type SessionTaskVerificationClaim = {
  claim: string
  status: "passed" | "failed" | "missing_evidence"
  source?: { sessionID: SessionID; messageID: SessionMessageID; id: string }
  kind?: "command" | "verifier"
  command?: string
  exit?: number
  outputDigest?: string
  verifierStatus?: "passed" | "failed" | "unavailable" | "unchecked"
  reason?: string
}

export type SessionCommunicationToolActor = {
  type: "tool"
  sessionID: SessionID
  agent: AgentID
  messageID: SessionMessageID
  id: string
}

export type SessionCommunicationResultSource = { messageID: SessionMessageID; id: string }

export type CustomProfileProposalSource = { messageID: SessionMessageID; id: string }

export type QuestionTool = { messageID: SessionMessageID; callID: string }

export type SessionTaskOperationToolSource = {
  type: "model_tool"
  sessionID: SessionID
  agent: AgentID
  messageID: SessionMessageID
  id: string
}

export type SessionIdentityPermission = { declaredTier: PermissionTier; effect: PermissionEffect }

export type SessionIdentityPresetRevisionReady = { status: "ready"; revision: WorkPresetRevision }

export type WorkContractOutput = { outputType: WorkPresetOutputType; artifact: WorkPresetArtifactSpec }

export type AssetPlacementTarget = { scope: AssetPlacementScope; root: AbsolutePath }

export type WorkArtifactArtifactRecord = {
  id: string
  sessionID: SessionID
  messageID: SessionMessageID
  contentDigest: WorkflowAssetRevision
  fileDigest: WorkflowAssetRevision
  kind: "document"
  title: string
  mediaType: "text/markdown"
  relativePath: string
  status: "available" | "missing"
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type WorkArtifactArtifactRecord1 = {
  id: string
  sessionID: SessionID
  messageID: SessionMessageID
  contentDigest: WorkflowAssetRevision
  fileDigest: WorkflowAssetRevision
  kind: "document"
  title: string
  mediaType: "text/markdown"
  relativePath: string
  status: "available" | "missing"
  createdAt: number
  updatedAt: number
}

export type SessionIdentityWorkContractWorkflow = { source: "workflow"; revision: WorkflowAssetRevision }

export type SessionIdentityWorkArtifactReady = { status: "ready"; value: WorkflowAssetRevision }

export type WorkflowAssetAdoptedWorkflow = {
  name: string
  relativePath: string
  revision: WorkflowAssetRevision
  steps: Array<{ id: string; name: string; agent: string }>
}

export type AssistantContractSummary = {
  contractVersion: AssistantContractVersion
  source: "default" | "preset" | "ad-hoc"
  presetID?: string
  presetTitle?: string
  presetRevision?: AssistantPresetRevision
  recommendedAgent?: AssistantPresetRecommendedAgent
  snapshotDigest: CompositionDigest
}

export type CompositionSnapshotToolInfo = {
  fingerprints: Array<{ placement: string; name: string; digest: CompositionDigest; installationVersion: string }>
  catalogDigest: CompositionDigest
  catalog: Array<string>
  capture?: Array<JsonValue>
}

export type CompositionSnapshotReference = {
  sessionID: SessionID
  digest: CompositionDigest
  profilePath?: string
  title?: string
  createdAt: number
}

export type SessionIdentitySnapshotRef = { digest: CompositionDigest }

export type WorkReviewReview = {
  contractVersion: WorkContractVersion
  state: WorkReviewState
  artifactRevision: WorkflowAssetRevision
  reopenedFrom?: WorkReviewState | null
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type WorkReviewReview1 = {
  contractVersion: WorkContractVersion
  state: WorkReviewState
  artifactRevision: WorkflowAssetRevision
  reopenedFrom?: WorkReviewState | undefined
  updatedAt: number
}

export type SessionWorkSummary = {
  deliveryState: SessionWorkDeliveryState
  candidateMessageID?: SessionMessageID
  candidateDigest?: WorkflowAssetRevision
  artifactPath?: string
  artifactStatus?: "available" | "missing"
  requireReview?: boolean
}

export type LocationRef = { directory: AbsolutePath; workspaceID?: WorkspaceID }

export type WorkspaceInstanceInfo = {
  id: WorkspaceID
  type: string
  name: string
  branch?: string | null | undefined
  directory?: string | null | undefined
  extra?: any | null | undefined
  projectID: ProjectID
  timeUsed: number
}

export type WorkspaceInstanceConnectionStatus = {
  workspaceID: WorkspaceID
  status: "connected" | "connecting" | "disconnected" | "error"
}

export type SessionControllerSourceTask = {
  kind: "task"
  delegationID: DelegationID
  participantID: DelegationParticipantID
}

export type SessionControllerSourceWorkflow = {
  kind: "workflow"
  runID: WorkflowAssetRunID
  stepRunID: WorkflowAssetStepRunID
  inputID: SessionMessageID
}

export type WorkflowAssetStepRunInfo = {
  id: WorkflowAssetStepRunID
  runId: WorkflowAssetRunID
  stepId: string
  stepName?: string
  agentId: string
  status:
    | "pending"
    | "ready"
    | "dispatching"
    | "running"
    | "cancelling"
    | "completed"
    | "failed"
    | "cancelled"
    | "skipped"
    | "execution_unknown"
  attempt: number
  revision: number
  taskId?: string
  childSessionId?: string
  inputDigest?: string
  outputDigest?: string
  branchTarget?: string
  errorCategory?:
    | "invalid_branch_output"
    | "step_timeout"
    | "step_failed"
    | "step_cancelled"
    | "max_attempts_exceeded"
    | "custom_mode_disabled"
    | "agent_not_allowed"
    | "executor_unavailable"
    | "root_handoff_failed"
    | "execution_unknown"
    | "unknown_error"
  timeCreated: number
  timeStarted?: number
  timeCompleted?: number
}

export type FileSystemEntry = { path: RelativePath; type: "file" | "directory" }

export type SessionRevert = {
  messageID: SessionMessageID
  partID?: string
  snapshot?: SnapshotID
  files?: Array<FileDiffInfo>
}

export type SessionStatsTools =
  | { mode: "none" }
  | { mode: "summary"; totals: SessionStatsToolTotals }
  | { mode: "detail"; totals: SessionStatsToolTotals; usage: Array<SessionStatsToolUsage> }

export type CompositionWorkflowInfo = {
  name: string
  description: string
  relativePath: string
  revision: string
  steps: Array<WorkflowAssetStepDef>
}

export type EventLogSynced = { type: "log.synced"; aggregateID: string; seq?: EventSeq }

export type PromptFileAttachment = {
  data: PromptBase64
  mime: string
  source: PromptFileSource
  name?: string
  description?: string
  mention?: PromptMention
}

export type PromptAgentAttachment = { name: string; mention?: PromptMention }

export type PromptInputFileAttachment = { uri: string; name?: string; description?: string; mention?: PromptMention }

export type PromptSkillAttachment = { id: SkillID; name: SkillName; text?: string; mention?: PromptMention }

export type SkillInfo = {
  id: SkillID
  name: SkillName
  description?: string
  autoinvoke?: boolean
  path: AbsolutePath
  content: string
  package?: { id: string; digest: string; path: string }
}

export type SessionMessageProducedOrigin = {
  kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
  sessionID: SessionID
  id: EventID
  seq: EventSeq
}

export type SessionIdentityCoordinationSelection = {
  agent?: AgentID
  event?: { id: EventID; seq: EventSeq }
  compositionDigest?: CompositionDigest
}

export type SyncHistoryEvent = {
  id: EventID
  aggregate_id: string
  seq: number
  type: string
  data: { [x: string]: any }
}

export type SessionTaskOperationSelection = {
  agent: AgentID
  eventID?: EventID
  seq: EventSeq
  compositionDigest?: CompositionDigest
}

export type SessionTaskOperationAdmission = { eventID: EventID; seq: EventSeq }

export type ShellInfo = {
  id: ShellID
  status: "running" | "exited" | "timeout" | "killed"
  command: string
  cwd: string
  shell: string
  file: string
  pid?: number
  exit?: number
  signal?: string
  metadata: { [x: string]: any }
  time: { started: number; completed?: number }
}

export type ShellCommandResult = {
  id: ShellID
  command: string
  cwd: string
  exit?: number
  signal?: string
  timeout: boolean
  truncated: boolean
  outputDigest: string
  started: number
  completed: number
}

export type ShellInfo1 = {
  id: ShellID
  status: "running" | "exited" | "timeout" | "killed"
  command: string
  cwd: string
  shell: string
  file: string
  pid?: number
  exit?: number
  signal?: string
  metadata: { [x: string]: JsonValue }
  time: { started: number; completed?: number }
}

export type ExecutionSourceAssistantExecutionMeta = {
  sourceID: ExecutionSourceID
  contributionID: string
  executionID: string
  bindingID?: string
  generation?: number
  nativeID?: string
  nativeTurnID?: string
  requestedModel?: string
  resolvedRuntime?: ExecutionSourceResolvedRuntime
  handoffStrategy?: ExecutionSourceHandoffStrategy
  handoffReceiptID?: string
}

export type ModelCost = {
  tier?: { type: "context"; size: number }
  input: MoneyUSDPerMillionTokens
  output: MoneyUSDPerMillionTokens
  cache: { read: MoneyUSDPerMillionTokens; write: MoneyUSDPerMillionTokens }
}

export type ConfigModelCostCache = { read?: MoneyUSDPerMillionTokens; write?: MoneyUSDPerMillionTokens }

export type ModelSourceOrigins = {
  name?: ModelSourceOrigin
  family?: ModelSourceOrigin
  compatibility?: { [x: string]: ModelSourceOrigin }
  capabilities?: { tools?: ModelSourceOrigin; input?: ModelSourceOrigin; output?: ModelSourceOrigin }
  limit?: { context?: ModelSourceOrigin; input?: ModelSourceOrigin; output?: ModelSourceOrigin }
  quote?: ModelSourceOrigin
}

export type SessionGoalAttemptRef = { goalID: SessionGoalID; sessionID: SessionID; attemptID: string }

export type SessionGoalRoundRef = {
  goalID: SessionGoalID
  sessionID: SessionID
  revision: number
  roundID: string
  inputID: SessionMessageID
}

export type SessionAttemptFailure = {
  reason:
    | "InvalidRequest"
    | "UnsupportedOperation"
    | "NoRoute"
    | "Authentication"
    | "RateLimit"
    | "QuotaExceeded"
    | "ContentPolicy"
    | "ProviderInternal"
    | "Transport"
    | "InvalidProviderOutput"
    | "UnknownProvider"
    | "Timeout"
  classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
  status?: number
  transport?: "http" | "websocket"
  operation?: "request" | "read" | "write"
  phase?: "prepare" | "queue" | "connect" | "send" | "receive" | "decode" | "complete" | "fallback" | "close"
  delivery?: SessionAttemptDelivery
  recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
}

export type SessionAttemptInputCategoryEstimate = {
  category: SessionAttemptInputCategoryKey
  estimatedTokens: number
  itemCount: number
  items?: Array<SessionAttemptInputCategoryItem>
  truncated?: boolean
}

export type SessionDiagnosticsBreakdownCategory = {
  category: SessionAttemptInputCategoryKey
  estimatedTokens?: number
  calibratedTokens?: number
  share?: number
  itemCount: number
  items?: Array<SessionAttemptInputCategoryItem>
  truncated?: boolean
}

export type SessionAttemptWindowMeasurement = {
  scope?: SessionAttemptWindowScope
  inputMeasured?: boolean
  outputMeasured?: boolean
  finalInputTokens?: number
  finalOutputTokens?: number
}

export type SessionDiagnosticsWindowSummary = {
  scope: SessionAttemptWindowScope
  inputMeasured: boolean
  outputMeasured: boolean
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  lastEffectiveInputTokens?: number
}

export type SessionMessageAssistantText = { type: "text"; text: string; state?: SessionMessageProviderState }

export type SessionMessageAssistantReasoning = {
  type: "reasoning"
  text: string
  state?: SessionMessageProviderState
  time?: { created: number; completed?: number }
}

export type ToolContent = ToolTextContent | ToolFileContent

export type SessionMessageAssistantRetry = { attempt: number; at: number; error: SessionStructuredError }

export type ExecutionSourceHandoffReceipt = {
  receiptID: string
  sessionID: SessionID
  bindingID: string
  generation: number
  executionID: string
  strategy: ExecutionSourceHandoffStrategy
  status: ExecutionSourceHandoffStatus
  fromMessageSeq: number
  throughMessageSeq: number
  instructionEpoch: number
  includedMessageIDs: Array<string>
  omissions: Array<ExecutionSourceHandoffOmission>
  attachments: Array<ExecutionSourceHandoffAttachmentRecord>
  nativeID?: string
  nativeTurnID?: string
  createdAt: number
  settledAt?: number
}

export type SessionInboxSynthetic = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "synthetic"
  payload: SessionInboxSyntheticPayload
  delivery: SessionInboxDelivery
}

export type InstructionEntryInfo = { key: InstructionEntryKey; value: JsonValue }

export type InstructionEntrySnapshot = Array<{ key: InstructionEntryKey; value: JsonValue; removed: boolean }>

export type WorkContractOutput1 = { outputType: WorkPresetOutputType; artifact: WorkPresetArtifactSpec1 }

export type SessionMessageAssistantText1 = { type: "text"; text: string; state?: SessionMessageProviderState1 }

export type SessionMessageAssistantReasoning1 = {
  type: "reasoning"
  text: string
  state?: SessionMessageProviderState1
  time?: { created: number; completed?: number }
}

export type ToolContent1 = ToolTextContent | ToolFileContent1

export type SessionEventInputMembership = {
  anchorInputID: SessionMessageID
  operationRef?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
}

export type SessionTaskOperationReadonlyRef = { sourceSessionID: SessionID; operationID: SessionTaskOperationID }

export type PermissionOperationSource = { type: "operation"; sessionID: SessionID; operationID: SessionTaskOperationID }

export type SessionGoalCommandCondition1 = {
  id: string
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  kind: "command_result"
  command: string
  cwd: string
  exit: number
  outputIncludes: Array<string>
  producer?: { sessionID: SessionID; assistantMessageID: SessionMessageID; toolCallID: string }
  sourceSnapshot?: SnapshotID
}

export type SessionGoalArtifactCondition1 = {
  id: string
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  kind: "artifact"
  sessionID: SessionID
  artifactID: string
  revision: WorkflowAssetRevision
  relativePath: string
}

export type SessionGoalHumanCondition1 = {
  id: string
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  kind: "human_acceptance"
  description: string
}

export type SessionGoalArtifactEvidence1 = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  operations?: Array<{ sourceSessionID: SessionID; operationID: SessionTaskOperationID }>
  recordedAt: number
  kind: "artifact"
  producer: { sessionID: SessionID; artifactID: string; revision: WorkflowAssetRevision; relativePath: string }
}

export type ScheduleAdmission = {
  targetSessionID: SessionID
  inputID: SessionMessageID
  operationID: SessionTaskOperationID
  admittedAt: number | "Infinity" | "-Infinity" | "NaN"
  taskID?: string
  taskRevision?: number
}

export type SessionCommunicationDelegationOrigin = {
  type: "delegation_delivery"
  delegationID: DelegationID
  participantID: DelegationParticipantID
  turnID: DelegationTurnID
  deliveryOrigin: string
  senderParticipantID: DelegationParticipantID
  attempt: number
}

export type DelegationReceipt = {
  delegationID: DelegationID
  turnID: DelegationTurnID
  participantID: DelegationParticipantID
  deliveryOrigin: string
  senderParticipantID: DelegationParticipantID
  attempt: number
  childSessionID: SessionID
  inputID: SessionMessageID
}

export type SessionCommunicationBodyRef = {
  sessionID: SessionID
  inputID: SessionMessageID
  digest: SessionCommunicationDigest
}

export type SessionTaskAcceptance = [SessionTaskAcceptanceRule, ...Array<SessionTaskAcceptanceRule>]

export type SessionTaskOperationConsumer = {
  consumerSessionID: SessionID
  assistantMessageID: SessionMessageID
  eventID: EventID
  resultDigest: SessionTaskOperationDigest
}

export type SessionAnswerSourceView =
  | { status: "listed"; kinds: Array<SessionAnswerSourceKind> }
  | { status: "available"; title: string; line: number; text: string }
  | { status: "unavailable" | "deleted" | "changed" }

export type FormNumberField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "number"
  minimum?: number | "Infinity" | "-Infinity" | "NaN"
  maximum?: number | "Infinity" | "-Infinity" | "NaN"
  default?: number | "Infinity" | "-Infinity" | "NaN"
}

export type FormIntegerField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "integer"
  minimum?: number | "Infinity" | "-Infinity" | "NaN"
  maximum?: number | "Infinity" | "-Infinity" | "NaN"
  default?: number | "Infinity" | "-Infinity" | "NaN"
}

export type FormBooleanField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "boolean"
  default?: boolean
}

export type FormStringField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "string"
  format?: "email" | "uri" | "date" | "date-time"
  minLength?: number
  maxLength?: number
  pattern?: string
  placeholder?: string
  default?: string
  options?: Array<FormOption>
  custom?: boolean
}

export type FormMultiselectField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "multiselect"
  options: Array<FormOption>
  minItems?: number
  maxItems?: number
  custom?: boolean
  default?: Array<string>
}

export type FormAnswer = { [x: string]: FormValue }

export type SessionGoalHumanEvidence1 = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  operations?: Array<{ sourceSessionID: SessionID; operationID: SessionTaskOperationID }>
  recordedAt: number
  kind: "human_acceptance"
  evidenceSetDigest: SessionGoalDigest
  evidenceIDs: Array<string>
  source: "authenticated_user"
}

export type SessionGoalAccounting = {
  rounds: number
  activeMilliseconds: number
  coordinator: SessionGoalCount
  worker: SessionGoalCount
  compaction: SessionGoalCount
  auxiliary: SessionGoalCount
}

export type ModelCompatibility = {
  reasoningField?: ModelReasoningField
  requireReasoning?: boolean
  maxTokensField?: ModelMaxTokensField
  requireFinishReason?: boolean
  requireAssistantAfterTool?: boolean
  supportsPromptCacheKey?: boolean
  supportsThinkingBlockBinding?: boolean
  supportsEffortUpdates?: boolean
}

export type ModelSourceDiscovery = {
  enabled?: boolean
  autoSync?: boolean
  intervalMs?: number
  list?: { protocol?: ModelSourceProtocol; url?: string }
}

export type ConnectionCredentialInfo = {
  type: "credential"
  id: CredentialID
  label: string
  method: "key" | "oauth" | "external"
  active?: boolean
  generation?: number
  instanceID?: string
  status?: ConnectionStatus
}

export type ConnectionEnvInfo = { type: "env"; name: string; identityRevision?: string; status?: ConnectionStatus }

export type ProviderDiscoveryProbeResult = {
  ok: boolean
  latencyMs: number
  httpStatus?: number
  endpoint?: string
  errorKind?: ProviderDiscoveryProbeErrorKind
  message?: string
}

export type IntegrationCommandMethod = {
  id: IntegrationMethodID
  type: "command"
  label: string
  command: Array<string>
}

export type CredentialOAuth = {
  type: "oauth"
  methodID: IntegrationMethodID
  refresh: string
  access: string
  expires: number
  metadata?: { [x: string]: JsonValue }
}

export type CredentialExternal = {
  type: "external"
  methodID: IntegrationMethodID
  metadata?: { [x: string]: JsonValue }
}

export type IntegrationAttempt = {
  attemptID: IntegrationAttemptID
  url: string
  instructions: string
  mode: "auto" | "code"
  time: { created: number; expires: number }
}

export type IntegrationCommandAttempt = { attemptID: IntegrationAttemptID; time: { created: number; expires: number } }

export type McpServer = {
  name: string
  status: McpStatusConnected | McpStatusPending | McpStatusDisabled | McpStatusFailed | McpStatusNeedsAuth
  integrationID?: IntegrationID
}

export type McpInstanceStatusMap = {
  [x: string]: McpStatusConnected | McpStatusPending | McpStatusDisabled | McpStatusFailed | McpStatusNeedsAuth
}

export type McpResourceCatalog = { resources: Array<McpResource>; templates: Array<McpResourceTemplate> }

export type Project = {
  id: ProjectID
  canonical: AbsolutePath
  vcs?: ProjectVcs
  name?: string
  icon?: ProjectIcon
  commands?: ProjectCommands
  time: ProjectTime
  sandboxes: Array<string>
}

export type PermissionSource1 =
  | PermissionToolSource
  | { type: "operation"; sessionID: SessionID; operationID: SessionTaskOperationID }

export type PermissionSavedInfo = {
  id: PermissionSavedID
  projectID: ProjectID
  action: string
  resource: string
  time: { created: number; updated: number }
}

export type ScheduleDelivery = {
  deliveryKey: string
  scheduleID: ScheduleID
  sessionID: string
  kind: ScheduleKind
  content: string
  deliveredAt: number | "Infinity" | "-Infinity" | "NaN"
  caughtUp: boolean
  isRead?: boolean
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type ScheduleInfo = {
  id: ScheduleID
  sessionID: string
  kind: ScheduleKind
  content: string
  dueAt: number | "Infinity" | "-Infinity" | "NaN"
  timezone: string
  status: ScheduleStatus
  attempts: number | "Infinity" | "-Infinity" | "NaN"
  nextAttemptAt?: number | "Infinity" | "-Infinity" | "NaN"
  leaseOwner?: string
  leaseExpiresAt?: number | "Infinity" | "-Infinity" | "NaN"
  deliveryKey: string
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type Pty = {
  id: PtyID
  title: string
  command: string
  args: Array<string>
  cwd: string
  status: "running" | "exited"
  pid: number
  exitCode?: number
}

export type PersistentPtyInfo = {
  id: PtyID
  title: string
  command: string
  args: Array<string>
  cwd: string
  status: "running" | "exited"
  pid: number
  exitCode?: number
  sessionID: SessionID
  foregroundProcess: string | null
  size: { cols: number; rows: number }
  output: { head: number; tail: number }
}

export type PersistentPtyReadResult = {
  ptyID: PtyID
  title: string
  cwd: string
  foregroundProcess: string | null
  screen: { text: string; cols: number; rows: number; cursor: { x: number; y: number } }
}

export type FormStringField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "string"
  format?: "email" | "uri" | "date" | "date-time"
  minLength?: number
  maxLength?: number
  pattern?: string
  placeholder?: string
  default?: string
  options?: Array<FormOption>
  custom?: boolean
}

export type FormNumberField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "number"
  minimum?: number
  maximum?: number
  default?: number
}

export type FormIntegerField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "integer"
  minimum?: number
  maximum?: number
  default?: number
}

export type FormBooleanField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "boolean"
  default?: boolean
}

export type FormMultiselectField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "multiselect"
  options: Array<FormOption>
  minItems?: number
  maxItems?: number
  custom?: boolean
  default?: Array<string>
}

export type FormAnswer2 = { [x: string]: FormValue1 }

export type DelegationBarrier = {
  passed: boolean
  reason?: string
  missingRoles?: Array<ParticipantRole>
  completionEligible: boolean
}

export type DelegationInfo = {
  id: DelegationID
  parentSessionID: SessionID
  metaAgentID?: string
  title: string
  status: DelegationStatus
  latestRevisionDigest?: RevisionDigest
  rejectionBlocked: boolean
  rejectionReason?: string
  rejectionParticipantID?: DelegationParticipantID
  lastActivityAt: number | "Infinity" | "-Infinity" | "NaN"
  completedAt?: number | "Infinity" | "-Infinity" | "NaN"
  closedAt?: number | "Infinity" | "-Infinity" | "NaN"
  archivedAt?: number | "Infinity" | "-Infinity" | "NaN"
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type DelegationRevisionRecord = { revisionDigest: RevisionDigest; changeKind: ChangeKind }

export type DelegationReviewFinding = {
  file?: string
  line?: number
  severity: ReviewSeverity
  summary: string
  message?: string
}

export type VcsInfo = { provider?: string; branch: VcsBranch }

export type WebSearchProvider = { id: WebSearchID; name: string }

export type ConfigWebSearchInfo = { provider: "random" | WebSearchID }

export type WebSearchResponse = { providerID: WebSearchID; results: Array<WebSearchResult> }

export type ConfigMedia = { image?: ConfigMediaImage }

export type McpLocalConfig2 = {
  type: "local"
  command: Array<string>
  cwd?: string
  environment?: { [x: string]: string }
  disabled?: boolean
  codemode?: boolean
  timeout?: McpTimeoutConfig
  protocol?: McpProtocol
}

export type McpRemoteConfig = {
  type: "remote"
  url: string
  headers?: { [x: string]: string }
  oauth?: McpOAuthConfig | false
  disabled?: boolean
  codemode?: boolean
  timeout?: McpTimeoutConfig
  protocol?: McpProtocol
}

export type ConfigCompaction = { auto?: boolean; keep?: ConfigCompactionKeep; buffer?: number }

export type ConfigSandboxNetwork = {
  mode?: ConfigSandboxNetworkMode
  allowedDomains?: Array<string>
  deniedDomains?: Array<string>
  strictAllowlist?: boolean
}

export type ConfigSandboxEnv = {
  inherit?: ConfigSandboxEnvInherit
  allowNames?: Array<string>
  denyPatterns?: Array<string>
}

export type ConfigV2Meta = {
  memory?: ConfigV2MetaMemory | null
  doom_loop?: ConfigV2MetaDoomLoop | null
  correction_store?: ConfigV2MetaCorrectionStore | null
  reference_check?: ConfigV2MetaReferenceCheck | null
  verifier?: ConfigV2MetaVerifier | null
  reverse_refs?: ConfigV2MetaReverseRefs | null
}

export type PromptAssetSummary = {
  kind: "prompt"
  name: PromptAssetName
  description: PromptAssetDescription
  relativePath: string
  revision: PromptAssetRevision
}

export type PromptAssetCandidate = {
  name: PromptAssetName
  description: PromptAssetDescription
  template: PromptAssetTemplate
  relativePath: string
}

export type SkillAssetSummary = {
  kind: "skill"
  name: string
  description: string
  relativePath: string
  revision: SkillAssetRevision
}

export type MCPAssetSummary = {
  kind: "mcp"
  name: MCPAssetName
  description: MCPAssetDescription
  relativePath: string
  revision: MCPAssetRevision
}

export type MCPAssetInfo = {
  kind: "mcp"
  name: MCPAssetName
  description: MCPAssetDescription
  relativePath: string
  revision: MCPAssetRevision
  command: MCPAssetCommand
  args: Array<string>
  env: { [x: string]: string }
  configJson: MCPAssetConfigJson
}

export type MCPAssetCandidate = {
  name: MCPAssetName
  description: MCPAssetDescription
  command: MCPAssetCommand
  args: Array<string>
  env: { [x: string]: string }
  configJson: MCPAssetConfigJson
  relativePath: string
}

export type CommandAssetSummary = {
  kind: "command"
  name: CommandAssetName
  description: CommandAssetDescription
  relativePath: string
  revision: CommandAssetRevision
}

export type CommandAssetCandidate = {
  name: CommandAssetName
  description: CommandAssetDescription
  invocation: CommandAssetInvocation
  args?: string | null
  source: CommandAssetSource
  relativePath: string
}

export type AgentAssetSummary = {
  kind: "agent"
  name: AgentAssetName
  description: AgentAssetDescription
  relativePath: string
  revision: AgentAssetRevision
  mode?: "subagent" | "primary" | "all"
  hidden?: boolean
  disabled?: boolean
}

export type AgentAssetCandidate = {
  name: AgentAssetName
  description: AgentAssetDescription
  config: AgentAssetConfig
  source: AgentAssetSource
  relativePath: string
}

export type PluginAssetSummary = {
  kind: "plugin"
  name: PluginAssetName
  description: PluginAssetDescription
  relativePath: string
  revision: PluginAssetRevision
  source?: string
  toolCount?: number | "Infinity" | "-Infinity" | "NaN"
}

export type PluginAssetBridgeEntry = {
  name: string
  description: string
  source: "claude-code" | "codex" | "cursor" | "zcode" | "kimi-code"
  category?: string
  originPath: string
  format: string
  bundled: PluginAssetBundledCounts
}

export type PluginAssetCandidate = {
  name: PluginAssetName
  description: PluginAssetDescription
  content: PluginAssetContent
  relativePath?: string
}

export type PluginAssetInfo = {
  kind: "plugin"
  name: PluginAssetName
  description: PluginAssetDescription
  relativePath: string
  revision: PluginAssetRevision
  content: PluginAssetContent
  version: string
  category?: string
  author?: PluginAssetAuthor
  source?: PluginAssetSourceDef
  hooks?: Array<PluginAssetHookDef>
}

export type WorkflowAssetSummary = {
  kind: "workflow"
  name: WorkflowAssetName
  description: WorkflowAssetDescription
  relativePath: string
  revision: WorkflowAssetRevision
}

export type WorkflowAssetInfo = {
  kind: "workflow"
  name: WorkflowAssetName
  description: WorkflowAssetDescription
  relativePath: string
  revision: WorkflowAssetRevision
  content: string
  version: string
  triggers: Array<string>
  steps: Array<WorkflowAssetStepDef>
}

export type CustomProfileDeleteResult = { relativePath: string; referencingProfiles: Array<CustomProfileSummary> }

export type CustomProfileListResponse = {
  assets: Array<CustomProfileSummary>
  invalid: Array<CustomProfileInvalidEntry>
}

export type WorkflowAssetCandidate = {
  name: WorkflowAssetName
  description: WorkflowAssetDescription
  content: WorkflowAssetContent
  relativePath?: string
}

export type PersonalMemoryInfo = {
  id: PersonalMemoryID
  content: string
  source: MemorySource
  trustLevel: MemoryTrustLevel
  sensitivityLevel: MemorySensitivityLevel
  status: MemoryStatus
  sourceSessionID?: string | null
  sourceMessageID?: string | null
  createdBy?: string | null
  revision?: number
  confirmedAt?: number | "Infinity" | "-Infinity" | "NaN" | null
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type KBNoteDanglingLink = { sourceNoteID: KBNoteID; sourceTitle: string; targetTitle: string }

export type KBNoteNote = {
  id: KBNoteID
  title: KBNoteTitle
  content: string
  scope: KBNoteScope
  tags: Array<string>
  aliases?: Array<string> | undefined
  format: KBNoteFormat
  createdAt: number
  updatedAt: number
}

export type KBNoteBacklink = {
  id: KBNoteID
  title: KBNoteTitle
  content: string
  scope: KBNoteScope
  tags: Array<string>
  aliases?: Array<string> | undefined
  format: KBNoteFormat
  createdAt: number
  updatedAt: number
  occurrences?: Array<{ line: number; offset: number; excerpt: string }> | undefined
}

export type NotebookInfo = { id: NotebookID; title: string; createdAt: number; updatedAt: number }

export type NotebookSource = {
  id: NotebookSourceID
  notebookID: NotebookID
  title: string
  currentVersionID: NotebookVersionID
  currentVersion: number
  segmentCount: number
  createdAt: number
  updatedAt: number
}

export type NotebookSegment = { id: NotebookSegmentID; versionID: NotebookVersionID; ordinal: number; text: string }

export type NotebookSelectedSegmentRef = {
  sourceID: NotebookSourceID
  versionID: NotebookVersionID
  segmentID: NotebookSegmentID
  ordinal: number
}

export type NotebookFlashcard = { front: string; back: string; segmentID: NotebookSegmentID }

export type NotebookScriptLine = { speaker: "A" | "B"; text: string; segmentID: NotebookSegmentID }

export type NotebookCitation = {
  sourceID: NotebookSourceID
  sourceTitle: string
  versionID: NotebookVersionID
  segmentID: NotebookSegmentID
  ordinal: number
  excerpt: string
  deleted: boolean
}

export type NotebookPromoteProvenance = {
  notebookID: NotebookID
  sourceKind: "note" | "artifact"
  sourceID: string
  sourceIDs: Array<NotebookSourceID>
  segmentIDs: Array<NotebookSegmentID>
}

export type NotebookNote = {
  id: NotebookNoteID
  notebookID: NotebookID
  title: string
  content: string
  createdAt: number
  updatedAt: number
}

export type NotebookRunSummary = {
  id: NotebookRunID
  kind: NotebookResearchKind
  studioFormat?: NotebookStudioFormat
  prompt: string
}

export type ScheduleGoalTarget = {
  policy: "goal"
  goalID: string
  resumeAuthorization?: ScheduleGoalResumeAuthorization
}

export type ImportParserResult = {
  candidates: Array<ImportParserCandidate>
  warnings: Array<string>
  errors: Array<ImportParserParseError>
}

export type WorkPresetInvalidEntry = {
  scope: AssetPlacementScope
  relativePath: string
  id?: string
  errorTag: WorkPresetErrorTag
  message: string
}

export type AssistantPresetCapabilities = {
  kb?: boolean
  memory?: boolean
  reminders?: boolean
  websearch?: boolean
  workspaceWrite?: AssistantPresetWorkspaceWriteMode
}

export type AssistantPresetInvalidEntry = {
  scope: AssetPlacementScope
  relativePath: string
  id?: string
  errorTag: AssistantPresetErrorTag
  message: string
}

export type DelegationTurnInfo = {
  id: DelegationTurnID
  delegationID: DelegationID
  seq: number
  kind: TurnKind
  status: TurnStatus
  promptSummary?: string
  evidenceDigest?: string
  revisionDigest?: RevisionDigest
  participantIDs: Array<DelegationParticipantID>
  delivery: DeliveryIntent
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type LSPRange = { start: LSPPosition; end: LSPPosition }

export type ProjectInstanceInfo = {
  id: ProjectID
  worktree: string
  vcs?: "git" | null
  name?: string | null
  icon?: ProjectIcon | null
  commands?: ProjectCommands | null
  time: ProjectInstanceTime
  sandboxes: Array<string>
}

export type PermissionV1Request = {
  id: PermissionV1ID
  sessionID: SessionID
  permission: string
  patterns: Array<string>
  metadata: { [x: string]: any }
  always: Array<string>
  tool?: { messageID: string; callID: string } | undefined
}

export type PermissionObjectConfig = { [x: string]: PermissionActionConfig }

export type McpRemoteConfig2 = {
  type: "remote"
  url: string
  enabled?: boolean
  headers?: { [x: string]: string }
  oauth?: McpOAuthConfig2 | false
  timeout?: number
}

export type AttachmentConfig = { image?: ImageAttachmentConfig }

export type ProviderInstanceInfo = {
  id: ProviderID
  name: string
  source: "env" | "config" | "custom" | "api"
  env: Array<string>
  key?: string | undefined
  options: { [x: string]: any }
  models: { [x: string]: ProviderInstanceModel }
}

export type ProviderAuthTextPrompt = {
  type: "text"
  key: string
  message: string
  placeholder?: string | undefined
  when?: ProviderAuthWhen | undefined
}

export type ProviderAuthSelectPrompt = {
  type: "select"
  key: string
  message: string
  options: Array<ProviderAuthSelectOption>
  when?: ProviderAuthWhen | undefined
}

export type PermissionV1Rule = { permission: string; pattern: string; action: PermissionV1Action }

export type SessionV1TextPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "text"
  text: string
  synthetic?: boolean | null
  ignored?: boolean | null
  time?: { start: number; end?: number | null } | null
  metadata?: { [x: string]: any } | null
}

export type SessionV1SubtaskPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "subtask"
  prompt: string
  description: string
  agent: string
  model?: { providerID: ProviderID; modelID: ModelID } | null
  command?: string | null
}

export type SessionV1ReasoningPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "reasoning"
  text: string
  metadata?: { [x: string]: any } | null
  time: { start: number; end?: number | null }
}

export type SessionV1StepStartPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "step-start"
  snapshot?: string | null
}

export type SessionV1StepFinishPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "step-finish"
  reason: string
  snapshot?: string | null
  cost: number
  tokens: {
    total?: number | null
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
  }
}

export type SessionV1SnapshotPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "snapshot"
  snapshot: string
}

export type SessionV1PatchPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "patch"
  hash: string
  files: Array<string>
}

export type SessionV1AgentPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "agent"
  name: string
  source?: { value: string; start: number; end: number } | null
}

export type SessionV1CompactionPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "compaction"
  auto: boolean
  overflow?: boolean | null
  tail_start_id?: SessionV1MessageID | null
}

export type SessionV1TextPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "text"
  text: string
  synthetic?: boolean | undefined
  ignored?: boolean | undefined
  time?: { start: number; end?: number | undefined } | undefined
  metadata?: { [x: string]: any } | undefined
}

export type SessionV1SubtaskPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "subtask"
  prompt: string
  description: string
  agent: string
  model?: { providerID: ProviderID; modelID: ModelID } | undefined
  command?: string | undefined
}

export type SessionV1ReasoningPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "reasoning"
  text: string
  metadata?: { [x: string]: any } | undefined
  time: { start: number; end?: number | undefined }
}

export type SessionV1StepStartPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "step-start"
  snapshot?: string | undefined
}

export type SessionV1StepFinishPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "step-finish"
  reason: string
  snapshot?: string | undefined
  cost: number
  tokens: {
    total?: number | undefined
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
  }
}

export type SessionV1AgentPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "agent"
  name: string
  source?: { value: string; start: number; end: number } | undefined
}

export type SessionV1CompactionPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "compaction"
  auto: boolean
  overflow?: boolean | undefined
  tail_start_id?: SessionV1MessageID | undefined
}

export type SessionIdentityReason = { code: string; severity: SessionIdentityReasonSeverity; action?: string | null }

export type SessionIdentityCodingBranch =
  | SessionIdentityCodingBranchReady
  | SessionIdentityCodingBranchMissing
  | SessionIdentityCodingBranchUnsupported

export type SessionIdentityCodingWorktree =
  | SessionIdentityCodingWorktreeReady
  | SessionIdentityCodingWorktreeMissing
  | SessionIdentityCodingWorktreeUnsupported

export type SessionIdentityAssetCount = { kind: SessionIdentityAssetKind; count: number }

export type OutputFormatJsonSchema = {
  type: "json_schema"
  schema: SessionV1JSONSchema
  retryCount?: number | null | null
}

export type SessionV1AssistantMessage = {
  id: SessionV1MessageID
  sessionID: SessionID
  role: "assistant"
  time: { created: number; completed?: number | null }
  error?:
    | ProviderAuthError2
    | UnknownError2
    | MessageOutputLengthError
    | MessageAbortedError
    | StructuredOutputError
    | ContextOverflowError
    | ContentFilterError
    | APIError
    | null
  parentID: SessionV1MessageID
  modelID: ModelID
  providerID: ProviderID
  mode: string
  agent: string
  path: { cwd: string; root: string }
  summary?: boolean | null
  cost: number
  tokens: {
    total?: number | null
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
  }
  structured?: any | null
  variant?: string | null
  finish?: string | null
}

export type SessionV1RetryPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "retry"
  attempt: number
  error: APIError
  time: { created: number }
}

export type SessionV1FileSource = { text: SessionV1FilePartSourceText; type: "file"; path: string }

export type SessionV1ResourceSource = {
  text: SessionV1FilePartSourceText
  type: "resource"
  clientName: string
  uri: string
}

export type SessionV1SymbolSource = {
  text: SessionV1FilePartSourceText
  type: "symbol"
  path: string
  range: SessionV1Range
  name: string
  kind: number
}

export type SessionV1RetryPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "retry"
  attempt: number
  error: APIError1
  time: { created: number }
}

export type SessionDiagnosticsActivityFile = {
  path: string
  operations: Array<SessionDiagnosticsActivityFileOperation>
  status: SessionDiagnosticsActivityStatus
  count: number
}

export type SessionDiagnosticsActivityCommand = {
  label: string
  status: SessionDiagnosticsActivityStatus
  count: number
  durationMs?: number
  includesWait?: boolean
}

export type MetaAgentMemoryRecord = {
  id: string
  projectID: ProjectID
  metaAgentID: string
  factCategory: MetaAgentFactCategory
  content: string
  sourceSessionID?: string
  sourceStepID?: string
  timeCreated: number | "Infinity" | "-Infinity" | "NaN"
  timeUpdated: number | "Infinity" | "-Infinity" | "NaN"
}

export type SessionInboxMovePayload = { projectID: ProjectID; subpath?: RelativePath; location: LocationPublicRef }

export type V2EventLocationShutdown = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "location.shutdown"
  location?: LocationPublicRef
  data: {}
}

export type V2EventModelsDevRefreshed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "models-dev.refreshed"
  location?: LocationPublicRef
  data: {}
}

export type V2EventCredentialUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "credential.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventCredentialSwitched = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "credential.switched"
  location?: LocationPublicRef
  data: { integrationID: IntegrationID; credentialID: CredentialID | null }
}

export type V2EventIntegrationUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "integration.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventProviderUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "provider.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventModelUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "model.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventAgentUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "agent.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventSessionRenamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.renamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; title: string }
}

export type V2EventSessionMetadataUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.metadata.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; metadata: SessionMetadata }
}

export type V2EventSessionViewed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.viewed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; idle: number }
}

export type V2EventSessionUsageUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.usage.updated"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    cost: MoneyUSD
    tokens: TokenUsageInfo
    unknownPriceAttempts?: number
    missingUsageAttempts?: number
  }
}

export type V2EventSessionDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.deleted"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationPublicRef
  data: { sessionID: SessionID }
}

export type V2EventSessionInboxCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.cancelled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; inboxID: SessionMessageID }
}

export type V2EventSessionInboxDeliveryChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivery.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; inboxID: SessionMessageID; delivery: SessionInboxDelivery }
}

export type V2EventSessionExecutionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID }
}

export type V2EventSessionExecutionSucceeded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.succeeded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; resultAnchorInputID?: SessionMessageID }
}

export type V2EventSessionExecutionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; error: SessionStructuredError; resultAnchorInputID?: SessionMessageID }
}

export type V2EventSessionExecutionInterrupted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.interrupted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    reason: "user" | "shutdown" | "superseded" | "inactivity"
    resultAnchorInputID?: SessionMessageID
  }
}

export type V2EventSessionInstructionsUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.instructions.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; delta: { [x: string]: InstructionHash | "removed" }; text?: string }
}

export type V2EventSessionSynthetic = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.synthetic"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; text: string; description?: string; metadata?: { [x: string]: any } }
}

export type V2EventSessionSkillActivated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.skill.activated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; id: SkillID; name: SkillName; text: string }
}

export type V2EventSessionStepStreamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.streamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID }
}

export type V2EventSessionStepEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    needsContinuation?: boolean
    finish: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
    rawFinish?: string
    providerState?: SessionMessageProviderState1
    cost: MoneyUSD
    tokens: TokenUsageInfo
    unknownPriceAttempts?: number
    missingUsageAttempts?: number
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type V2EventSessionStepCompleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.completed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; resultAnchorInputID?: SessionMessageID }
}

export type V2EventSessionStepFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    error: SessionStructuredError
    finish?: "content-filter"
    rawFinish?: string
    providerState?: SessionMessageProviderState1
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
    unknownPriceAttempts?: number
    missingUsageAttempts?: number
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type V2EventSessionTextStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number }
}

export type V2EventSessionTextDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.delta"
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number; delta: string }
}

export type V2EventSessionTextEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    state?: SessionMessageProviderState1
  }
}

export type V2EventSessionReasoningStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    state?: SessionMessageProviderState1
  }
}

export type V2EventSessionReasoningDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.delta"
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number; delta: string }
}

export type V2EventSessionReasoningEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    state?: SessionMessageProviderState1
  }
}

export type V2EventSessionToolInputStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; name: string }
}

export type V2EventSessionToolInputDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.delta"
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; delta: string }
}

export type V2EventSessionToolInputEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; text: string }
}

export type V2EventSessionToolCalled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.called"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    input: { [x: string]: any }
    executed: boolean
    state?: SessionMessageProviderState1
  }
}

export type V2EventSessionToolProgress = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.progress"
  location?: LocationPublicRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; metadata: { [x: string]: JsonValue } }
}

export type V2EventSessionRetryScheduled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.retry.scheduled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    attempt: number
    at: number
    error: SessionStructuredError
  }
}

export type V2EventSessionCompactionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; reason: "auto" | "manual"; recent: string; inputID?: SessionMessageID }
}

export type V2EventSessionCompactionDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.delta"
  location?: LocationPublicRef
  data: { sessionID: SessionID; text: string }
}

export type V2EventSessionCompactionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    error: SessionStructuredError
    inputID?: SessionMessageID
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type V2EventSessionRevertCleared = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.cleared"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID }
}

export type V2EventSessionRevertCommitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.committed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; to: SessionMessageID; boundarySeq?: number }
}

export type V2EventSessionNextVerifyStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string }
}

export type V2EventSessionNextVerifyPassed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.passed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string; durationMs: number }
}

export type V2EventSessionNextVerifyFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string; durationMs: number; error: string }
}

export type V2EventScheduleUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.updated"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    schedules: Array<{
      id: ScheduleID
      sessionID: string
      kind: ScheduleKind
      content: string
      dueAt: number
      timezone: string
      status: ScheduleStatus
      attempts: number
      nextAttemptAt?: number
      leaseOwner?: string
      leaseExpiresAt?: number
      deliveryKey: string
      createdAt: number
      updatedAt: number
    }>
  }
}

export type V2EventScheduleDelivered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.delivered"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    delivery: {
      deliveryKey: string
      scheduleID: ScheduleID
      sessionID: string
      kind: ScheduleKind
      content: string
      deliveredAt: number
      caughtUp: boolean
      isRead?: boolean
      createdAt: number
    }
  }
}

export type V2EventScheduleDeliveryRead = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.delivery.read"
  location?: LocationPublicRef
  data: { deliveryKey: string; sessionID: SessionID; isRead: true }
}

export type V2EventFilesystemChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "filesystem.changed"
  location?: LocationPublicRef
  data: { file: string; event: "add" | "change" | "unlink" }
}

export type V2EventReferenceUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "reference.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventPermissionReplied = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "permission.replied"
  location?: LocationPublicRef
  data: { sessionID: SessionID; requestID: PermissionID; reply: PermissionReply }
}

export type V2EventPluginUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "plugin.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventProjectUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "project.updated"
  location?: LocationPublicRef
  data: {
    id: ProjectID
    canonical: AbsolutePath
    vcs?: ProjectVcs
    name?: string
    icon?: ProjectIcon
    commands?: ProjectCommands
    time: ProjectTime
    sandboxes: Array<string>
  }
}

export type V2EventWorktreeUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "worktree.updated"
  location?: LocationPublicRef
  data: { projectID: ProjectID }
}

export type V2EventWorktreeResolved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "worktree.resolved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { projectID: ProjectID; directory: AbsolutePath; previous: ProjectID; adopted?: Array<ProjectID> }
}

export type V2EventCommandUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "command.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventConfigUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "config.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventSkillUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "skill.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventPtyExited = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.exited"
  location?: LocationPublicRef
  data: { id: PtyID; exitCode: number }
}

export type V2EventPtyDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.deleted"
  location?: LocationPublicRef
  data: { id: PtyID }
}

export type V2EventPersistentPtyRemoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "persistent-pty.removed"
  location?: LocationPublicRef
  data: { sessionID: SessionID; ptyID: PtyID }
}

export type V2EventShellExited = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.exited"
  location?: LocationPublicRef
  data: { id: ShellID; exit?: number; status: "running" | "exited" | "timeout" | "killed" }
}

export type V2EventShellDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.deleted"
  location?: LocationPublicRef
  data: { id: ShellID }
}

export type V2EventFormCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.cancelled"
  location?: LocationPublicRef
  data: { id: FormID; sessionID: string }
}

export type V2EventWorkflowRunUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "workflow.run.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    runID: WorkflowAssetRunID
    sessionID: string
    status:
      | "pending"
      | "running"
      | "cancelling"
      | "completed"
      | "partial_success"
      | "failed"
      | "cancelled"
      | "recovery_required"
    revision: number
    currentStepId?: string
    errorCategory?:
      | "invalid_branch_output"
      | "step_timeout"
      | "step_failed"
      | "step_cancelled"
      | "max_attempts_exceeded"
      | "custom_mode_disabled"
      | "agent_not_allowed"
      | "executor_unavailable"
      | "root_handoff_failed"
      | "execution_unknown"
      | "unknown_error"
    timeUpdated: number
  }
}

export type V2EventDelegationCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.created"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    parentSessionID: SessionID
    metaAgentID?: string
    title: string
    status: DelegationStatus
    timestamp: number
  }
}

export type V2EventDelegationParticipantBound = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.participant_bound"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    participantID: DelegationParticipantID
    childSessionID?: SessionID
    externalThreadID?: string
    timestamp: number
  }
}

export type V2EventDelegationParticipantInterrupted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.participant_interrupted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; participantID: DelegationParticipantID; reason?: string; timestamp: number }
}

export type V2EventDelegationParticipantClosed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.participant_closed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; participantID: DelegationParticipantID; reason?: string; timestamp: number }
}

export type V2EventDelegationTurnAdmitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.turn_admitted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    seq: number
    kind: TurnKind
    promptSummary?: string
    evidenceDigest?: string
    revisionDigest?: RevisionDigest
    participantIDs: Array<DelegationParticipantID>
    delivery: DeliveryIntent
    timestamp: number
  }
}

export type V2EventDelegationTurnAppended = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.turn_appended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    seq: number
    kind: TurnKind
    promptSummary?: string
    evidenceDigest?: string
    revisionDigest?: RevisionDigest
    participantIDs: Array<DelegationParticipantID>
    delivery: DeliveryIntent
    timestamp: number
  }
}

export type V2EventDelegationDeliveryAdmitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_admitted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    status: "admitted" | "queued"
    timestamp: number
  }
}

export type V2EventDelegationDeliveryStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    timestamp: number
  }
}

export type V2EventDelegationDeliveryCompleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_completed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    externalTurnID?: string
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationDeliveryFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    errorCode?: string
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationDeliveryCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_cancelled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationDeliveryRecoveryRequired = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.delivery_recovery_required"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    deliveryOrigin: string
    senderParticipantID: DelegationParticipantID
    attempt: number
    errorCode?: string
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationRevisionRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.revision_recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    commitSha: string
    revisionDigest: RevisionDigest
    changeKind: ChangeKind
    diffSummary?: string
    timestamp: number
  }
}

export type V2EventDelegationRejectionRetracted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.rejection_retracted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; participantID?: DelegationParticipantID; reason: string; timestamp: number }
}

export type V2EventDelegationClosing = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.closing"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; reason?: string; timestamp: number }
}

export type V2EventDelegationCompleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.completed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; summary?: string; timestamp: number }
}

export type V2EventDelegationCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.cancelled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; reason?: string; timestamp: number }
}

export type V2EventDelegationArchived = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.archived"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; timestamp: number }
}

export type V2EventDelegationUnarchived = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.unarchived"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; timestamp: number }
}

export type V2EventDelegationForked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.forked"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { delegationID: DelegationID; forkedDelegationID: DelegationID; reason?: string; timestamp: number }
}

export type V2EventTaskUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.updated"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    tasks: Array<{
      id: string
      content: string
      status: TaskStatus
      priority: TaskPriority
      sessionID: string
      parentID?: string
      outputDigest?: string
      agentID?: string
      scheduledAt?: number
      recurrence?: TaskRecurrence
      nextRun?: number
      spawnedFrom?: string
      dependsOn?: Array<string>
      operationRef?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
      revision: number
      createdAt: number
      updatedAt: number
    }>
  }
}

export type V2EventTodoUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "todo.updated"
  location?: LocationPublicRef
  data: { sessionID: SessionID; todos: Array<{ content: string; status: string; priority: string }> }
}

export type V2EventTaskProgress = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.progress"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    taskID: string
    phase: SessionTaskTaskExecutionPhase
    progress?: number
    current?: number
    total?: number
    updatedAt: number
  }
}

export type V2EventExecutionSourceSettingsChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "execution_source.settings.changed"
  location?: LocationPublicRef
  data: { scope: "preferences" | "catalog" }
}

export type V2EventWebsearchUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "websearch.updated"
  location?: LocationPublicRef
  data: {}
}

export type V2EventSessionStatusUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.status"
  location?: LocationPublicRef
  data: { sessionID: SessionID; status: SessionStatus }
}

export type V2EventSessionIdle = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.idle"
  location?: LocationPublicRef
  data: { sessionID: SessionID }
}

export type V2EventTuiPromptAppend = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.prompt.append"
  location?: LocationPublicRef
  data: { text: string }
}

export type V2EventTuiCommandExecute = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.command.execute"
  location?: LocationPublicRef
  data: {
    command:
      | "session.list"
      | "session.new"
      | "session.share"
      | "session.interrupt"
      | "session.background"
      | "session.compact"
      | "session.page.up"
      | "session.page.down"
      | "session.line.up"
      | "session.line.down"
      | "session.half.page.up"
      | "session.half.page.down"
      | "session.first"
      | "session.last"
      | "prompt.clear"
      | "prompt.submit"
      | "agent.cycle"
      | (string & {})
  }
}

export type V2EventTuiToastShow = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.toast.show"
  location?: LocationPublicRef
  data: {
    title?: string
    message: string
    variant: "info" | "success" | "warning" | "error"
    duration?: number | undefined
  }
}

export type V2EventTuiSessionSelect = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.session.select"
  location?: LocationPublicRef
  data: { sessionID: SessionID }
}

export type V2EventInstallationUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "installation.updated"
  location?: LocationPublicRef
  data: { version: string }
}

export type V2EventInstallationUpdateAvailable = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "installation.update-available"
  location?: LocationPublicRef
  data: { version: string }
}

export type V2EventVcsBranchUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "vcs.branch.updated"
  location?: LocationPublicRef
  data: { branch?: string }
}

export type V2EventMcpStatusChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "mcp.status.changed"
  location?: LocationPublicRef
  data: { server: string }
}

export type V2EventMcpResourcesChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "mcp.resources.changed"
  location?: LocationPublicRef
  data: { server: string }
}

export type V2EventRpc = {
  id: EventID
  created: number
  metadata?: { [x: string]: any } | undefined
  type: `${"rpc."}${string}`
  location: LocationPublicRef
  data: { [x: string]: any }
}

export type V2EventServerConnected = {
  id: EventID
  metadata?: { [x: string]: any } | undefined
  location?: LocationPublicRef | undefined
  type: "server.connected"
  data: {}
}

export type PathIdentityCompareInput = { left: PathIdentityRef; right: PathIdentityRef }

export type PathIdentityEvidence = PathIdentityRealPathEvidence | PathIdentityDeviceInodeEvidence

export type ProviderDefinitionDefinitionResult = {
  status: "saved" | "unchanged" | "failed" | "conflict"
  target?: ProviderDefinitionTargetRevision
  message?: string
}

export type ReferenceSource = ReferenceLocalSource | ReferenceGitSource

export type WorktreeList = Array<WorktreeDirectory>

export type SessionIdentityAssistantScope = SessionIdentityAssistantScopePersonal | SessionIdentityAssistantScopeProject

export type SessionStatsModelUsage = { model: ModelRef; steps: number; tokens: TokenUsageInfo; cost: MoneyUSD }

export type V2EventSessionStepStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    agent: AgentID
    model: ModelRef
    snapshot?: SnapshotID
    started: number
  }
}

export type CompositionSnapshotProviderSDKSource = {
  model: ModelRef
  package: string
  extension: ".js" | ".mjs"
  contentDigest: CompositionDigest
  generation: CompositionDigest
}

export type SessionDiagnosticsAttemptPoint = {
  assistantMessageID: string
  attemptID: string
  ordinal: number
  status: "completed" | "failed" | "cancelled" | "interrupted"
  transition: "initial" | "retry" | "fallback" | "continuation"
  model: ModelRef
  apiModelID: string
  transport?: "http" | "websocket"
  started: number
  ended: number
  providerEndedAt?: number
  ttftMs?: number
  providerElapsedMs?: number
  tps?: number
  inputTokens?: number
  cacheRead?: number
  cacheWrite?: number
  outputTokens?: number
  reuseRate?: number
  windowScope?: SessionAttemptWindowScope
}

export type ModelDirectSelection = {
  id: ModelID
  providerID: ProviderID
  variant?: string
  connection?: ModelSourceConnectionRef
}

export type ModelGroupMember = {
  id: ModelID
  providerID: ProviderID
  variant?: string
  weight?: number
  connections?: Array<{ ref: ModelSourceConnectionRef; weight?: number }>
}

export type SessionProviderContextProvenance = {
  providerID: ProviderID
  provider: string
  modelID: string
  route: string
  protocol: string
  endpoint: string
  connection?: ModelSourceConnectionRef
  sourceRevision?: string
  deployment?: string
}

export type ModelSourceQuota = {
  status: "known" | "unknown" | "unsupported" | "error"
  source: string
  connection?: ModelSourceConnectionRef
  observedAt?: number
  freshUntil?: number
  reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
  plan?: string
  allowed?: boolean
  freeModel?: boolean
  freePlan?: boolean
  credits?: { balance?: number; unlimited?: boolean; expiresAt?: number }
  windows: Array<{
    id: string
    unit: string
    scope: "account" | "model"
    modelIDs?: Array<string>
    usedRatio?: number
    total?: number
    remaining?: number
    unlimited?: boolean
    resetAt?: number
    spanMs?: number
  }>
}

export type ModelSourceIdentity = {
  providerID: ProviderID
  connection?: ModelSourceConnectionRef
  connectionRevision?: string
  listURL: string
  protocol: ModelSourceProtocol
  auth: "none" | "bearer" | "api-key"
  configurationDigest: string
}

export type V2EventProviderDiscoveryUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "provider.discovery.updated"
  location?: LocationPublicRef
  data: { providerID: ProviderID; connection?: ModelSourceConnectionRef }
}

export type V2EventSessionModelBindingSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.model.binding.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; providerID: ProviderID; connection: ModelSourceConnectionRef }
}

export type ConfigCommand = {
  template: string
  description?: string
  agent?: string
  model?:
    | string
    | string
    | { providerID: string; model: string; variant?: string; connection?: ModelSourceConnectionRef }
    | { type: "group"; groupID: ModelGroupID }
  subagent?: boolean
  subtask?: boolean
}

export type SessionIdentityModelRefReady = { status: "ready"; value: SessionIdentityModel | ModelGroupRef }

export type ModelVariant = {
  id: string
  settings?: ModelSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
}

export type ProviderRequest = {
  settings: ProviderSettings
  headers: { [x: string]: string }
  body: { [x: string]: any }
}

export type ProviderInfo = {
  id: ProviderID
  canonical?: ProviderID
  integrationID?: IntegrationID
  name: string
  activation: "auto" | "enabled" | "disabled"
  package: string
  settings?: ProviderSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
}

export type AgentAssetInfo = {
  kind: "agent"
  name: AgentAssetName
  description: AgentAssetDescription
  relativePath: string
  revision: AgentAssetRevision
  config: AgentAssetConfig
  source: AgentAssetSource
  handoffs?: Array<Handoff>
  card?: AgentCardValue
}

export type PermissionRuleset = Array<PermissionRule>

export type ExecutionSourceInstanceDescriptor = {
  id: string
  label: string
  connection: ExecutionSourceConnection
  accountLabel?: string
  endpointLabel?: string
  available: boolean
  unavailableReason?: string
}

export type ExecutionSourceFrozenCompositionSource = {
  sourceID: ExecutionSourceID
  contributionID: string
  producer: ExecutionSourceProducer
  connection?: ExecutionSourceConnection
  model?: string
  modelProvider?: string
  options?: { [x: string]: ExecutionSourceOptionValue }
  requiredCapabilities: Array<string>
}

export type McpScopeScopedGrantInfo = {
  grant: McpScopeScopedGrant
  status: "active" | "consumed" | "revoked" | "expired"
  consumedAt?: number | undefined
  grantRevision: number
}

export type SessionTaskOperationReference = { sourceSessionID: SessionID; boundary: SessionForkBoundary }

export type V2EventScheduleOccurrenceChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.occurrence.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    occurrenceID: ScheduleOccurrenceID
    change: {
      status?: ScheduleOccurrenceStatus
      cancelRequested?: boolean
      targetSessionID?: SessionID
      taskID?: string
      taskRevision?: number
      admission?: {
        targetSessionID: SessionID
        inputID: SessionMessageID
        operationID: SessionTaskOperationID
        admittedAt: number
        taskID?: string
        taskRevision?: number
      }
      actorAgent?: AgentID
      receipt?: {
        delegationID: DelegationID
        turnID: DelegationTurnID
        participantID: DelegationParticipantID
        deliveryOrigin: string
        senderParticipantID: DelegationParticipantID
        attempt: number
        childSessionID: SessionID
        inputID: SessionMessageID
      }
      goalID?: string
      roundID?: string
      goalInputID?: SessionMessageID
      result?: {
        sessionID: SessionID
        inputID: SessionMessageID
        messageIDs?: Array<SessionMessageID>
        sharedInputs?: Array<SessionMessageID>
        resultEventID?: EventID
        text?: string
        digest?: SessionTaskOperationDigest
        verification?: {
          status: "passed" | "failed" | "missing_evidence"
          claims: Array<SessionTaskVerificationClaim>
          compositionDigest?: CompositionDigest
        }
      }
      output?: string
      sourceSettlement?: "pending" | "completed" | "conflict" | "cancelled" | "unavailable"
      error?: { code: string; message: string } | null
      completedAt?: number
    }
  }
}

export type SessionTaskOperationVerification = {
  status: "passed" | "failed" | "missing_evidence"
  claims: Array<SessionTaskVerificationClaim>
  compositionDigest?: CompositionDigest
}

export type SessionCommunicationContentSource = {
  sessionID: SessionID
  scope: "text" | "reference" | "output" | "full" | "result"
  result_source?: SessionCommunicationResultSource
  basis?: "summary" | "summary_partial" | "original"
}

export type QuestionRequest = {
  id: QuestionID
  sessionID: SessionID
  questions: Array<QuestionInfo>
  tool?: QuestionTool
}

export type SessionTaskOperationSource1 =
  | SessionTaskOperationToolSource
  | SessionTaskOperationUserSource
  | SessionTaskOperationGoalSource
  | SessionTaskOperationScheduleSource

export type SessionIdentityPresetRevision =
  | SessionIdentityPresetRevisionReady
  | SessionIdentityPresetRevisionUnsupported

export type CompositionPromptRef = {
  kind: "prompt"
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
}

export type CompositionSkillRef = {
  kind: "skill"
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
}

export type CompositionCommandRef = {
  kind: "command"
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
}

export type CompositionSkillInfo = {
  name: string
  description: string
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
}

export type PromptAssetInfo = {
  kind: "prompt"
  name: PromptAssetName
  description: PromptAssetDescription
  relativePath: string
  revision: PromptAssetRevision
  template: PromptAssetTemplate
  target?: AssetPlacementTarget
}

export type AssetPlacementSourceSnapshot = {
  relativePath: string
  revision: AssetPlacementSourceRevision
  content: string
  status: AssetPlacementSourceStatus
  errorTag?: string
  target?: AssetPlacementTarget
}

export type PromptAssetInspection = {
  relativePath: string
  exists: boolean
  revision: null | PromptAssetRevision
  nameConflict: boolean
  pathConflict: boolean
  target: AssetPlacementTarget
}

export type SkillAssetInfo = {
  kind: "skill"
  name: string
  description: string
  relativePath: string
  revision: SkillAssetRevision
  slash: boolean
  content: string
  triggers: Array<string>
  tags: Array<string>
  target?: AssetPlacementTarget
}

export type SkillAssetInspection = {
  relativePath: string
  exists: boolean
  revision: null | SkillAssetRevision
  nameConflict: boolean
  pathConflict: boolean
  target: AssetPlacementTarget
}

export type CommandAssetInfo = {
  kind: "command"
  name: CommandAssetName
  description: CommandAssetDescription
  relativePath: string
  revision: CommandAssetRevision
  invocation: CommandAssetInvocation
  args?: string
  source: CommandAssetSource
  target?: AssetPlacementTarget
}

export type CommandAssetInspection = {
  relativePath: string
  exists: boolean
  revision: null | CommandAssetRevision
  nameConflict: boolean
  pathConflict: boolean
  target: AssetPlacementTarget
}

export type CompositionSnapshotPromptData = {
  relativePath: string
  revision: string
  content: string
  target?: AssetPlacementTarget
}

export type CompositionSnapshotSkillData = {
  name: string
  description: string
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
  content?: string
}

export type CompositionCommandInfo = {
  name: string
  description: string
  relativePath: string
  revision: string
  target?: AssetPlacementTarget
  invocation?: string
  args?: string | null
  source?: string | null
}

export type CompositionStaleRevision = {
  kind: string
  relativePath: string
  expectedRevision: string
  currentRevision: string
  target?: AssetPlacementTarget
}

export type WorkPresetPreset = {
  id: string
  revision: WorkPresetRevision
  title: string
  category: WorkPresetCategory
  description: string
  guided: boolean
  guidance: string
  questions: Array<WorkPresetQuestion>
  outputType: WorkPresetOutputType
  artifact: WorkPresetArtifactSpec
  recommendedAgent?: WorkPresetRecommendedAgent
  requireReview?: boolean
  linkedAssets?: Array<
    | { kind: "agent"; relativePath: string; revision: string; target?: never }
    | { kind: "prompt"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "workflow"; relativePath: string; revision: string; target?: never }
    | { kind: "command"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "mcp"; relativePath: string; revision: string; target?: never }
  >
  origin?: WorkPresetOrigin
  relativePath?: string
  pinned?: boolean
  enabled?: boolean
  content?: string
}

export type AssistantPresetLinkedAssetRef =
  | { kind: "prompt"; relativePath: string; revision: string; target?: AssetPlacementTarget }
  | { kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }
  | { kind: "mcp"; relativePath: string; revision: string; target?: never }

export type SessionIdentityWorkArtifact =
  | SessionIdentityWorkArtifactReady
  | SessionIdentityWorkArtifactMissing
  | SessionIdentityWorkArtifactUnsupported

export type CustomCompositionReferencesResponse = {
  profiles: Array<CustomProfileSummary>
  snapshots: Array<CompositionSnapshotReference>
  snapshotsComplete: boolean
}

export type WorkArtifactStatusResult = {
  artifact?: WorkArtifactArtifactRecord
  review?: WorkReviewReview
  requireReview: boolean
}

export type ExecutionSourceSourceAdoptionConfirmation = {
  planDigest: string
  executionDigest: string
  location: LocationRef
  selectionKey: string
  sourceID: ExecutionSourceID
  contributionID: string
  producer: ExecutionSourceProducer
  connectionKey: string
  token: string
}

export type ExecutionSourceNativeBinding = {
  bindingID: string
  sessionID: SessionID
  generation: number
  sourceID: ExecutionSourceID
  contributionID: string
  producer?: ExecutionSourceProducer
  location: LocationRef
  connectionKey: string
  credentialID?: string
  nativeID: string
  protocolIdentity: ExecutionSourceProtocolIdentity
  resolvedRuntime?: ExecutionSourceResolvedRuntime
  status: ExecutionSourceNativeBindingStatus
  lastExecutionID?: string
  lastTurnID?: string
  createdAt: number
  updatedAt: number
}

export type SessionInboxMovePayload1 = { location: LocationRef; projectID: ProjectID; subpath?: RelativePath }

export type V2EventSessionMoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.moved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; location: LocationRef; projectID: ProjectID; subpath?: RelativePath }
}

export type V2EventExecutionSourceCatalogChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "execution_source.catalog.changed"
  location?: LocationPublicRef
  data: { location: LocationRef; revision: string }
}

export type SessionModelBindingSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.model.binding.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; providerID: ProviderID; connection: ModelSourceConnectionRef }
}

export type SessionMoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.moved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; location: LocationRef; projectID: ProjectID; subpath?: RelativePath }
}

export type SessionRenamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.renamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; title: string }
}

export type SessionMetadataUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.metadata.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; metadata: SessionMetadata }
}

export type SessionViewed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.viewed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; idle: number }
}

export type SessionDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.deleted"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionInboxCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.cancelled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID }
}

export type SessionInboxDeliveryChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivery.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID; delivery: SessionInboxDelivery }
}

export type SessionExecutionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionExecutionSucceeded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.succeeded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; resultAnchorInputID?: SessionMessageID }
}

export type SessionExecutionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; error: SessionStructuredError; resultAnchorInputID?: SessionMessageID }
}

export type SessionExecutionInterrupted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.interrupted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    reason: "user" | "shutdown" | "superseded" | "inactivity"
    resultAnchorInputID?: SessionMessageID
  }
}

export type SessionInstructionsUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.instructions.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: { sessionID: SessionID; delta: { [x: string]: InstructionHash | "removed" }; text?: string }
}

export type SessionSynthetic = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.synthetic"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; text: string; description?: string; metadata?: { [x: string]: any } }
}

export type SessionSkillActivated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.skill.activated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; id: SkillID; name: SkillName; text: string }
}

export type SessionStepStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    agent: AgentID
    model: ModelRef
    snapshot?: SnapshotID
    started: number
  }
}

export type SessionStepStreamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.streamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID }
}

export type SessionStepEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    needsContinuation?: boolean
    finish: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
    rawFinish?: string
    providerState?: SessionMessageProviderState1
    cost: MoneyUSD
    tokens: TokenUsageInfo
    unknownPriceAttempts?: number
    missingUsageAttempts?: number
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type SessionStepCompleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.completed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; resultAnchorInputID?: SessionMessageID }
}

export type SessionStepFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    error: SessionStructuredError
    finish?: "content-filter"
    rawFinish?: string
    providerState?: SessionMessageProviderState1
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
    unknownPriceAttempts?: number
    missingUsageAttempts?: number
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type SessionTextStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number }
}

export type SessionTextEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    state?: SessionMessageProviderState1
  }
}

export type SessionReasoningStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    state?: SessionMessageProviderState1
  }
}

export type SessionReasoningEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    state?: SessionMessageProviderState1
  }
}

export type SessionToolInputStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; name: string }
}

export type SessionToolInputEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; text: string }
}

export type SessionToolCalled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.called"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    input: { [x: string]: any }
    executed: boolean
    state?: SessionMessageProviderState1
  }
}

export type SessionRetryScheduled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.retry.scheduled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    attempt: number
    at: number
    error: SessionStructuredError
  }
}

export type SessionCompactionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; reason: "auto" | "manual"; recent: string; inputID?: SessionMessageID }
}

export type SessionCompactionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    error: SessionStructuredError
    inputID?: SessionMessageID
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type SessionRevertCleared = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.cleared"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionRevertCommitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.committed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; to: SessionMessageID; boundarySeq?: number }
}

export type SessionNextVerifyStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string }
}

export type SessionNextVerifyPassed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.passed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string; durationMs: number }
}

export type SessionNextVerifyFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.next.verify.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; tool: string; packageDirectory: string; durationMs: number; error: string }
}

export type SessionUsageRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.usage.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; source: "title" | "compaction"; cost: MoneyUSD; tokens: TokenUsageInfo }
}

export type SessionControllerSource =
  | SessionControllerSourceTask
  | SessionControllerSourceSubagent
  | SessionControllerSourceWorkflow

export type SessionRevertStaged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.staged"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; revert: SessionRevert }
}

export type V2EventSessionRevertStaged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.staged"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; revert: SessionRevert }
}

export type SessionConsultationReference = {
  sourceSessionID: SessionID
  boundary: SessionForkBoundary
  boundarySeq: EventSeq
  sourceMessageIDs: Array<SessionMessageID>
  digest: string
  omissions: Array<SessionConsultationOmission>
  file: PromptFileAttachment
}

export type SessionMessageOrigin = SessionMessageProducedOrigin | { kind: "historical" }

export type SessionGoalRound = {
  goalID: SessionGoalID
  sessionID: SessionID
  revision: number
  roundID: string
  inputID: SessionMessageID
  selection: SessionIdentityCoordinationSelection
  trigger: string
  createdAt: number
  settledAt?: number
  outcome?: "completed" | "failed" | "interrupted" | "unverified"
}

export type SessionShellStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; shell: ShellInfo }
}

export type SessionShellEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    shell: ShellInfo
    output: { output: string; cursor: number; size: number; truncated: boolean }
  }
}

export type V2EventSessionShellStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; shell: ShellInfo }
}

export type V2EventSessionShellEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    shell: ShellInfo
    output: { output: string; cursor: number; size: number; truncated: boolean }
  }
}

export type V2EventShellCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.created"
  location?: LocationPublicRef
  data: { info: ShellInfo }
}

export type SessionGoalCommandEvidence1 = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  operations?: Array<{ sourceSessionID: SessionID; operationID: SessionTaskOperationID }>
  recordedAt: number
  kind: "command_result"
  producer: {
    eventID: EventID
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    toolCallID: string
    sourceSnapshot?: SnapshotID
  }
  result: ShellCommandResult
  outputIncludes: Array<string>
}

export type SessionExternalMessageStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_message.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    messageID: SessionMessageID
    executionID: string
    agent: AgentID
    model: ModelRef
    executionMeta: ExecutionSourceAssistantExecutionMeta
  }
}

export type V2EventSessionExternalMessageStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_message.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    messageID: SessionMessageID
    executionID: string
    agent: AgentID
    model: ModelRef
    executionMeta: ExecutionSourceAssistantExecutionMeta
  }
}

export type ModelSourceQuote =
  | { status: "unknown" }
  | {
      status: "known" | "free"
      prices: Array<ModelCost>
      observedAt?: number
      source?: string
      validFrom?: number
      validUntil?: number
    }

export type ConfigModelCost = {
  tier?: { type: "context"; size: number }
  input: MoneyUSDPerMillionTokens
  output: MoneyUSDPerMillionTokens
  cache?: ConfigModelCostCache
}

export type SessionCommunicationSystemOrigin =
  | { type: "task_operation"; operation: { sourceSessionID: SessionID; operationID: SessionTaskOperationID } }
  | { type: "goal_round"; round: SessionGoalRoundRef }
  | {
      type: "delegation_delivery"
      delegationID: DelegationID
      participantID: DelegationParticipantID
      turnID: DelegationTurnID
      deliveryOrigin: string
      senderParticipantID: DelegationParticipantID
      attempt: number
    }

export type SessionCommunicationGoalOrigin = { type: "goal_round"; round: SessionGoalRoundRef }

export type SessionGoalAttempt1 = {
  id: string
  sessionID: SessionID
  assistantMessageID?: SessionMessageID
  kind: SessionGoalAttemptKind
  rounds: [SessionGoalRoundRef, ...Array<SessionGoalRoundRef>]
  operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
  operations?: Array<{ sourceSessionID: SessionID; operationID: SessionTaskOperationID }>
  dispatchedAt: number
  settledAt?: number
  usage?: TokenUsageInfo
}

export type SessionAttemptInputEstimate = {
  categories: Array<SessionAttemptInputCategoryEstimate>
  hasOpaqueWindow?: boolean
  hasMedia?: boolean
  hookModified?: boolean
}

export type SessionDiagnosticsBreakdown = {
  assistantMessageID: string
  attemptID?: string
  ordinal?: number
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted" | "legacy"
  model: ModelRef
  apiModelID?: string
  deploymentObserved: boolean
  window: SessionDiagnosticsWindowSummary
  billed?: SessionDiagnosticsBilledSummary
  calibration: SessionDiagnosticsCalibrationStatus
  categories: Array<SessionDiagnosticsBreakdownCategory>
  rawEstimatedTotal?: number
  hasOpaqueWindow?: boolean
  hasMedia?: boolean
  hookModified?: boolean
}

export type MetaAgentAttachedSession = {
  sessionID: SessionID
  role: "orchestrator" | "worker" | "tool"
  effort?: string
  tokensUsed?: number
  resultSummary?: string
  parentID?: SessionID
  title?: string
  agent?: AgentID
  model?: ModelRef
  cost?: number
  unknownPriceAttempts?: number
  missingUsageAttempts?: number
  latestWindow?: SessionDiagnosticsWindowSummary
  latestCacheReuseRate?: number
  recordedTokensTotal?: number
  hasRecordedUsage?: boolean
}

export type SessionMessageToolStateCompleted = {
  status: "completed"
  input: { [x: string]: JsonValue }
  content: [ToolContent, ...Array<ToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageToolStateError = {
  status: "error"
  input: { [x: string]: JsonValue }
  error: SessionStructuredError
  content?: [ToolContent, ...Array<ToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionHandoffReceiptRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.handoff_receipt.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; receipt: ExecutionSourceHandoffReceipt }
}

export type V2EventSessionHandoffReceiptRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.handoff_receipt.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; receipt: ExecutionSourceHandoffReceipt }
}

export type WorkContractPreset1 = {
  source: "preset"
  contractVersion: WorkContractVersion
  presetID: string
  revision: WorkPresetRevision
  output: WorkContractOutput1
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | { kind: "agent"; relativePath: string; revision: string; target?: never }
    | { kind: "prompt"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "workflow"; relativePath: string; revision: string; target?: never }
    | { kind: "command"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "mcp"; relativePath: string; revision: string; target?: never }
  >
}

export type WorkContractWorkflow1 = {
  source: "workflow"
  contractVersion: WorkContractVersion
  workflowID: string
  revision: WorkflowAssetRevision
  output?: WorkContractOutput1 | undefined
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | { kind: "agent"; relativePath: string; revision: string; target?: never }
    | { kind: "prompt"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "workflow"; relativePath: string; revision: string; target?: never }
    | { kind: "command"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "mcp"; relativePath: string; revision: string; target?: never }
  >
}

export type WorkContractAdHoc1 = {
  source: "ad-hoc"
  contractVersion: WorkContractVersion
  output?: WorkContractOutput1 | undefined
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | { kind: "agent"; relativePath: string; revision: string; target?: never }
    | { kind: "prompt"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "workflow"; relativePath: string; revision: string; target?: never }
    | { kind: "command"; relativePath: string; revision: string; target?: AssetPlacementTarget }
    | { kind: "mcp"; relativePath: string; revision: string; target?: never }
  >
}

export type SessionMessageToolStateCompleted1 = {
  status: "completed"
  input: { [x: string]: any }
  content: [ToolContent1, ...Array<ToolContent1>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageToolStateError1 = {
  status: "error"
  input: { [x: string]: any }
  error: SessionStructuredError
  content?: [ToolContent1, ...Array<ToolContent1>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionToolSuccess = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.success"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    content: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    resultState?: SessionMessageProviderState1
  }
}

export type SessionToolFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    error: SessionStructuredError
    content?: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    resultState?: SessionMessageProviderState1
  }
}

export type V2EventSessionToolSuccess = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.success"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    content: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    resultState?: SessionMessageProviderState1
  }
}

export type V2EventSessionToolFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    error: SessionStructuredError
    content?: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    resultState?: SessionMessageProviderState1
  }
}

export type SessionGoalCommandCondition = {
  id: string
  operation?: SessionTaskOperationReadonlyRef
  kind: "command_result"
  command: string
  cwd: string
  exit: number
  outputIncludes: Array<string>
  producer?: { sessionID: SessionID; assistantMessageID: SessionMessageID; toolCallID: string }
  sourceSnapshot?: SnapshotID
}

export type SessionGoalArtifactCondition = {
  id: string
  operation?: SessionTaskOperationReadonlyRef
  kind: "artifact"
  sessionID: SessionID
  artifactID: string
  revision: WorkflowAssetRevision
  relativePath: string
}

export type SessionGoalHumanCondition = {
  id: string
  operation?: SessionTaskOperationReadonlyRef
  kind: "human_acceptance"
  description: string
}

export type SessionTaskInfo = {
  id: string
  content: string
  status: TaskStatus
  priority: TaskPriority
  sessionID: string
  parentID?: string
  outputDigest?: string
  agentID?: string
  scheduledAt?: number | "Infinity" | "-Infinity" | "NaN"
  recurrence?: TaskRecurrence
  nextRun?: number | "Infinity" | "-Infinity" | "NaN"
  spawnedFrom?: string
  dependsOn?: Array<string>
  operationRef?: SessionTaskOperationReadonlyRef
  revision: number | "Infinity" | "-Infinity" | "NaN"
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type SessionGoalAttempt = {
  id: string
  sessionID: SessionID
  assistantMessageID?: SessionMessageID
  kind: SessionGoalAttemptKind
  rounds: [SessionGoalRoundRef, ...Array<SessionGoalRoundRef>]
  operation?: SessionTaskOperationReadonlyRef
  operations?: Array<SessionTaskOperationReadonlyRef>
  dispatchedAt: number
  settledAt?: number
  usage?: TokenUsageInfo
}

export type SessionGoalCommandEvidence = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: SessionTaskOperationReadonlyRef
  operations?: Array<SessionTaskOperationReadonlyRef>
  recordedAt: number
  kind: "command_result"
  producer: {
    eventID: EventID
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    toolCallID: string
    sourceSnapshot?: SnapshotID
  }
  result: ShellCommandResult
  outputIncludes: Array<string>
}

export type SessionGoalArtifactEvidence = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: SessionTaskOperationReadonlyRef
  operations?: Array<SessionTaskOperationReadonlyRef>
  recordedAt: number
  kind: "artifact"
  producer: { sessionID: SessionID; artifactID: string; revision: WorkflowAssetRevision; relativePath: string }
}

export type SessionGoalHumanEvidence = {
  id: string
  conditionID: string
  revision: number
  acceptedRevisions: Array<number>
  operation?: SessionTaskOperationReadonlyRef
  operations?: Array<SessionTaskOperationReadonlyRef>
  recordedAt: number
  kind: "human_acceptance"
  evidenceSetDigest: SessionGoalDigest
  evidenceIDs: Array<string>
  source: "authenticated_user"
}

export type SessionCommunicationTaskOrigin = { type: "task_operation"; operation: SessionTaskOperationReadonlyRef }

export type PermissionSource = PermissionToolSource | PermissionOperationSource

export type SessionGoalCondition1 =
  | SessionGoalCommandCondition1
  | SessionGoalArtifactCondition1
  | SessionGoalHumanCondition1

export type ScheduleExecutionPolicy = {
  delivery: "queue" | "steer"
  missed: "catch_up" | "skip"
  acceptance?: SessionTaskAcceptance
}

export type FormField =
  | FormStringField
  | FormNumberField
  | FormIntegerField
  | FormBooleanField
  | FormMultiselectField
  | FormExternalField

export type FormState =
  | { status: "pending" }
  | { status: "answered"; answer: FormAnswer }
  | { status: "cancelled"; message?: string }

export type CredentialKey = {
  type: "key"
  key: string
  metadata?: { [x: string]: JsonValue }
  configuration?: FormAnswer
}

export type ConnectionInfo = ConnectionCredentialInfo | ConnectionEnvInfo

export type V2EventPermissionAsked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "permission.asked"
  location?: LocationPublicRef
  data: {
    id: PermissionID
    sessionID: SessionID
    action: string
    resources: Array<string>
    save?: Array<string>
    metadata?: { [x: string]: any }
    source?: PermissionSource1
    message?: string
  }
}

export type V2EventPtyCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.created"
  location?: LocationPublicRef
  data: { info: Pty }
}

export type V2EventPtyUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.updated"
  location?: LocationPublicRef
  data: { info: Pty }
}

export type V2EventPersistentPtyAdded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "persistent-pty.added"
  location?: LocationPublicRef
  data: { sessionID: SessionID; terminal: PersistentPtyInfo }
}

export type PersistentPtySnapshot = {
  info: PersistentPtyInfo
  text: string
  checkpoint: string
  cursor: { x: number; y: number }
}

export type FormField1 =
  | FormStringField1
  | FormNumberField1
  | FormIntegerField1
  | FormBooleanField1
  | FormMultiselectField1
  | FormExternalField

export type V2EventFormReplied = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.replied"
  location?: LocationPublicRef
  data: { id: FormID; sessionID: string; answer: FormAnswer2 }
}

export type V2EventDelegationReviewApproved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.review_approved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    reviewedRevisionDigest: RevisionDigest
    findings: Array<DelegationReviewFinding>
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationReviewChangesRequested = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.review_changes_requested"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    reviewedRevisionDigest: RevisionDigest
    findings: Array<DelegationReviewFinding>
    summary?: string
    timestamp: number
  }
}

export type V2EventDelegationReviewRejected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.review_rejected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    turnID: DelegationTurnID
    participantID: DelegationParticipantID
    reviewedRevisionDigest: RevisionDigest
    findings: Array<DelegationReviewFinding>
    summary?: string
    timestamp: number
  }
}

export type DelegationReviewRecord = {
  participantID: DelegationParticipantID
  reviewedRevisionDigest: RevisionDigest
  verdict: ReviewVerdict
  findings: Array<DelegationReviewFinding>
  summary?: string
}

export type ConfigMCP = { timeout?: McpTimeoutConfig; servers?: { [x: string]: McpLocalConfig2 | McpRemoteConfig } }

export type ConfigSandboxInfo = {
  mode?: ConfigSandboxMode
  bwrapPath?: string
  allowHostFallback?: boolean
  filesystem?: ConfigSandboxFilesystem
  network?: ConfigSandboxNetwork
  env?: ConfigSandboxEnv
}

export type PromptAssetListResponse = {
  assets: Array<PromptAssetSummary>
  invalid: Array<PromptAssetInvalidEntry>
  target?: AssetPlacementTarget
}

export type SkillAssetListResponse = {
  assets: Array<SkillAssetSummary>
  invalid: Array<SkillAssetInvalidEntry>
  target?: AssetPlacementTarget
}

export type McpAssetListResponse = { assets: Array<MCPAssetSummary>; invalid: Array<MCPAssetInvalidEntry> }

export type CommandAssetListResponse = {
  assets: Array<CommandAssetSummary>
  invalid: Array<CommandAssetInvalidEntry>
  target?: AssetPlacementTarget
}

export type AgentAssetListResponse = { assets: Array<AgentAssetSummary>; invalid: Array<AgentAssetInvalidEntry> }

export type PluginAssetListResponse = {
  assets: Array<PluginAssetSummary>
  invalid: Array<PluginAssetInvalidEntry>
  bridged: Array<PluginAssetBridgeEntry>
}

export type WorkflowAssetListResponse = {
  assets: Array<WorkflowAssetSummary>
  invalid: Array<WorkflowAssetInvalidEntry>
}

export type CustomProfileProposalPendingDependency = {
  dependency:
    | {
        kind: "prompt"
        candidate: PromptAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "skill"
        candidate: SkillAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "command"
        candidate: CommandAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "agent"
        candidate: AgentAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "workflow"
        candidate: WorkflowAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "mcp"
        candidate: MCPAssetCandidate
        binding?: {
          serverName: string
          transport: "stdio" | "remote"
          command?: Array<string> | null
          url?: string | null
          credentialRef?: string | null
        } & { [x: string]: JsonValue }
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "plugin"
        candidate: PluginAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
  reason: "proposal_unavailable" | "proposal_mismatch" | "not_saved" | "readback_mismatch"
}

export type NotebookSourceVersion = {
  id: NotebookVersionID
  sourceID: NotebookSourceID
  notebookID: NotebookID
  version: number
  content: string
  segments: Array<NotebookSegment>
  createdAt: number
}

export type NotebookFlashcards = Array<NotebookFlashcard>

export type NotebookAudioScript = Array<NotebookScriptLine>

export type NotebookPromotePreview = {
  revision: string
  unavailableSourceCount: number
  title: string
  scope: "global" | "project"
  content: string
  wikilinks: Array<string>
  conflict: boolean
  provenance: NotebookPromoteProvenance
}

export type NotebookPromoteResult = {
  intentID: string
  kbNoteID: string
  title: string
  scope: "global" | "project"
  created: boolean
  provenance: NotebookPromoteProvenance
}

export type LSPSymbol = { name: string; kind: number; location: { uri: string; range: LSPRange } }

export type PermissionRuleConfig = PermissionActionConfig | PermissionObjectConfig

export type ProviderInstanceConfigProvidersResult = {
  providers: Array<ProviderInstanceInfo>
  default: { [x: string]: string }
}

export type ProviderInstanceListResult = {
  all: Array<ProviderInstanceInfo>
  default: { [x: string]: string }
  connected: Array<string>
}

export type ProviderAuthPrompt = ProviderAuthTextPrompt | ProviderAuthSelectPrompt

export type PermissionV1Ruleset = Array<PermissionV1Rule>

export type SessionIdentityCapability = {
  health: SessionIdentityCapabilityHealth
  reasons: Array<SessionIdentityReason>
}

export type SessionIdentityCoordination = {
  available: boolean
  reasons: Array<SessionIdentityReason>
  selection: SessionIdentityCoordinationSelection
}

export type SessionIdentityCodingVcs = { branch: SessionIdentityCodingBranch; worktree: SessionIdentityCodingWorktree }

export type SessionIdentityModeDetailChat = { source: "chat"; assetCounts: Array<SessionIdentityAssetCount> }

export type SessionV1OutputFormat = OutputFormatText | OutputFormatJsonSchema

export type SessionV1FilePartSource = SessionV1FileSource | SessionV1SymbolSource | SessionV1ResourceSource

export type SessionDiagnosticsActivitySummary = {
  totalCalls: number
  completedCalls: number
  failedCalls: number
  runningCalls: number
  totalDurationMs: number
  durationIncludesWait?: boolean
  files: Array<SessionDiagnosticsActivityFile>
  filesTruncated?: boolean
  commands: Array<SessionDiagnosticsActivityCommand>
  commandsTruncated?: boolean
  tools: Array<SessionDiagnosticsActivityTool>
  toolsTruncated?: boolean
}

export type SessionInboxMove = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "move"
  delivery: SessionInboxDelivery
  payload: SessionInboxMovePayload
}

export type PathIdentitySame = { status: "same"; refs: PathIdentityCompareInput; evidence: PathIdentityEvidence }

export type ProviderDefinitionRemoveResult = {
  providerID: ProviderID
  definition: ProviderDefinitionDefinitionResult
  inherited: Array<ProviderDefinitionSource>
}

export type ReferenceInfo = {
  name: string
  path: AbsolutePath
  description?: string
  hidden?: boolean
  source: ReferenceSource
}

export type SessionStatsInfo = {
  range: { from: number; to: number }
  sessions: number
  subagents: number
  prompts: number
  steps: number
  tokens: TokenUsageInfo
  cost: MoneyUSD
  tools: SessionStatsTools
  activeDays: number
  streak: number
  activity: Array<SessionStatsActivity>
  models: Array<SessionStatsModelUsage>
}

export type ModelSelection = ModelDirectSelection | ModelGroupRef

export type ModelSelection2 = ModelDirectSelection | { type: "group"; groupID: ModelGroupID }

export type ModelGroupBehaviorSnapshot = {
  groupID: ModelGroupID
  members: Array<ModelGroupMember>
  strategy: ModelGroupStrategy
  affinity: "turn" | "session" | "off"
  behaviorDigest: string
}

export type ModelGroupDefinition = {
  name: string
  enabled: boolean
  members: Array<ModelGroupMember>
  strategy: ModelGroupStrategy
  affinity: "turn" | "session" | "off"
}

export type SessionAttemptRecordedObservation = {
  observedAt: number
  deployment?: SessionProviderContextProvenance
  transport?: "http" | "websocket"
  delivery?: SessionAttemptDelivery
  outputStarted?: true
  firstOutputAt?: number
  firstTokenAt?: number
  requestBodyModified?: true
  requestBodyPreservesInput?: true
  gatewayReport?: {
    source: "response-headers" | "response-stream" | "route-trace"
    provider?: string
    model?: string
    session?: string
    attempt?: string
    routeID?: string
  }
  event: { id: EventID; seq: EventSeq }
}

export type SessionAttemptObserved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.observed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    observation: {
      observedAt: number
      deployment?: SessionProviderContextProvenance
      transport?: "http" | "websocket"
      delivery?: SessionAttemptDelivery
      outputStarted?: true
      firstOutputAt?: number
      firstTokenAt?: number
      requestBodyModified?: true
      requestBodyPreservesInput?: true
      gatewayReport?: {
        source: "response-headers" | "response-stream" | "route-trace"
        provider?: string
        model?: string
        session?: string
        attempt?: string
        routeID?: string
      }
    }
  }
}

export type V2EventSessionAttemptObserved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.observed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    observation: {
      observedAt: number
      deployment?: SessionProviderContextProvenance
      transport?: "http" | "websocket"
      delivery?: SessionAttemptDelivery
      outputStarted?: true
      firstOutputAt?: number
      firstTokenAt?: number
      requestBodyModified?: true
      requestBodyPreservesInput?: true
      gatewayReport?: {
        source: "response-headers" | "response-stream" | "route-trace"
        provider?: string
        model?: string
        session?: string
        attempt?: string
        routeID?: string
      }
    }
  }
}

export type SessionProviderContext = { version: 1; provenance: SessionProviderContextProvenance; messages: JsonValue }

export type ProviderDiscoveryStatus = {
  providerID: ProviderID
  identity?: ModelSourceIdentity
  phase: "idle" | "fetching" | "ready" | "failed" | "partial" | "disabled"
  lastAttemptAt?: number
  lastSuccessAt?: number
  latencyMs?: number
  cachePersisted: boolean
  error?: {
    kind: "auth" | "network" | "timeout" | "invalid" | "incomplete" | "cache"
    message: string
    httpStatus?: number
  }
  generation: number
}

export type SessionIdentityModelRef =
  | SessionIdentityModelRefReady
  | SessionIdentityModelRefMissing
  | SessionIdentityModelRefUnsupported

export type AgentAssetApplyResult = { asset: AgentAssetInfo; warnings: Array<AgentAssetWarning> }

export type SessionPermissions = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.permissions"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; permissions: PermissionRuleset }
}

export type V2EventSessionPermissions = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.permissions"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; permissions: PermissionRuleset }
}

export type ConfigAgent = {
  model?:
    | string
    | string
    | { providerID: string; model: string; variant?: string; connection?: ModelSourceConnectionRef }
    | { type: "group"; groupID: ModelGroupID }
  request?: ConfigProviderRequest
  system?: string
  description?: string
  card?: AgentCardValue
  mode?: "subagent" | "primary" | "all"
  hidden?: boolean
  color?: string
  steps?: number
  disabled?: boolean
  permissions?: PermissionRuleset
  handoffs?: Array<Handoff>
}

export type ExecutionSourceCatalogEntry = {
  id: ExecutionSourceID
  contributionID: string
  pluginID: string
  localID: string
  name: string
  description: string
  kind: "builtin" | "external"
  enabled: boolean
  producer?: ExecutionSourceProducer
  verifiedProducer: boolean
  activationRevision: string
  availability: ExecutionSourceAvailability
  capabilities: ExecutionSourceCapabilities
  instances: Array<ExecutionSourceInstanceDescriptor>
  snapshots?: Array<ExecutionSourceModelSnapshot>
  models: Array<ExecutionSourceModelDescriptor>
  sdkVersion?: string
  cliVersion?: string
  protocolVersion?: string
}

export type SessionTaskOperationResultRef = {
  sessionID: SessionID
  inputID: SessionMessageID
  messageIDs?: Array<SessionMessageID>
  sharedInputs?: Array<SessionMessageID>
  resultEventID?: EventID
  text?: string
  digest?: SessionTaskOperationDigest
  verification?: SessionTaskOperationVerification
}

export type SessionIdentityWorkContractPreset = { source: "preset"; revision: SessionIdentityPresetRevision }

export type CompositionBinding = {
  prompts: Array<CompositionPromptRef>
  skills: Array<CompositionSkillRef>
  commands?: Array<{ kind: "command"; relativePath: string; revision: string; target?: AssetPlacementTarget }>
}

export type WorkContractPreset = {
  source: "preset"
  contractVersion: WorkContractVersion
  presetID: string
  revision: WorkPresetRevision
  output: WorkContractOutput
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | CompositionAgentRef
    | CompositionPromptRef
    | CompositionSkillRef
    | CompositionWorkflowRef
    | CompositionCommandRef
    | CompositionMcpRef
  >
}

export type WorkContractWorkflow = {
  source: "workflow"
  contractVersion: WorkContractVersion
  workflowID: string
  revision: WorkflowAssetRevision
  output?: WorkContractOutput | null
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | CompositionAgentRef
    | CompositionPromptRef
    | CompositionSkillRef
    | CompositionWorkflowRef
    | CompositionCommandRef
    | CompositionMcpRef
  >
}

export type WorkContractAdHoc = {
  source: "ad-hoc"
  contractVersion: WorkContractVersion
  output?: WorkContractOutput | null
  recommendedAgent?: WorkPresetRecommendedAgent
  coordinator?: WorkContractCoordinator
  requireReview?: boolean
  linkedAssets?: Array<
    | CompositionAgentRef
    | CompositionPromptRef
    | CompositionSkillRef
    | CompositionWorkflowRef
    | CompositionCommandRef
    | CompositionMcpRef
  >
}

export type CompositionDiagnostic = {
  severity: "info" | "warning" | "error" | "blocking"
  code: string
  message: string
  path?: string | null
  asset?:
    | CompositionAgentRef
    | CompositionPromptRef
    | CompositionSkillRef
    | CompositionWorkflowRef
    | CompositionCommandRef
    | CompositionMcpRef
    | null
}

export type CompositionSnapshotDataV1 = {
  sourceLocation?: LocationRef
  agentID: string
  instructions: Array<CompositionInstruction>
  prompts: Array<CompositionSnapshotPromptData>
  skills: Array<CompositionSnapshotSkillData>
  tools: CompositionSnapshotToolInfo
}

export type CompositionSnapshotBindingData = {
  instructions?: Array<{ source: string; content: string }>
  prompts: Array<CompositionSnapshotPromptData>
  skills: Array<CompositionSnapshotSkillData>
  commands: Array<CompositionCommandInfo>
}

export type WorkPresetListResult = { presets: Array<WorkPresetPreset>; invalid: Array<WorkPresetInvalidEntry> }

export type AssistantPresetPreset = {
  id: string
  revision: AssistantPresetRevision
  title: string
  description: string
  icon?: string
  guidance: string
  recommendedAgent?: AssistantPresetRecommendedAgent
  capabilities?: AssistantPresetCapabilities
  linkedAssets?: Array<AssistantPresetLinkedAssetRef>
  origin?: AssistantPresetOrigin
  relativePath?: string
  pinned?: boolean
  enabled?: boolean
  content?: string
}

export type ExecutionSourceSelection = {
  source: ExecutionSourceID
  contributionID?: string
  connection?: ExecutionSourceConnection
  model?: string
  modelProvider?: string
  options?: { [x: string]: ExecutionSourceOptionValue }
  adoption?: ExecutionSourceSourceAdoptionConfirmation
}

export type ExecutionSourceSourceAdoptionPreview = {
  sessionID: SessionID
  requiresConfirmation: boolean
  planDigest?: string
  executionDigest: string
  location: LocationRef
  selectionKey: string
  sourceID: ExecutionSourceID
  contributionID: string
  producer?: ExecutionSourceProducer
  connectionKey: string
  requiredCapabilities: Array<string>
  compatible: boolean
  diagnostics: Array<string>
  confirmation?: ExecutionSourceSourceAdoptionConfirmation
}

export type ExecutionSourceSelection2 = {
  source: ExecutionSourceID
  contributionID?: string
  connection?: ExecutionSourceConnection
  model?: string
  modelProvider?: string
  options?: { [x: string]: ExecutionSourceOptionValue1 }
  adoption?: ExecutionSourceSourceAdoptionConfirmation
}

export type SessionNativeBindingRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.native_binding.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; binding: ExecutionSourceNativeBinding }
}

export type V2EventSessionNativeBindingRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.native_binding.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; binding: ExecutionSourceNativeBinding }
}

export type SessionMessageAgentSelected = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "agent-switched"
  agent: AgentID
  previous?: AgentID
}

export type SessionMessageLocationSwitched = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "location-switched"
  projectID?: ProjectID
  subpath?: RelativePath
  location: LocationPublicRef
  previous?: { location: LocationPublicRef; projectID?: ProjectID; subpath?: RelativePath } | null
}

export type SessionMessageSynthetic = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  text: string
  description?: string
  type: "synthetic"
}

export type SessionMessageSystem = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "system"
  text: string
  description?: string
}

export type SessionMessageSkill = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "skill"
  skill: SkillID
  name: SkillName
  text: string
}

export type SessionMessageShell = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number; completed?: number }
  type: "shell"
  shellID: ShellID
  command: string
  status: "running" | "exited" | "timeout" | "killed"
  exit?: number | "Infinity" | "-Infinity" | "NaN"
  output?: { output: string; cursor: number; size: number; truncated: boolean }
}

export type SessionMessageCompactionRunning = {
  type: "compaction"
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "running"
  reason: "auto" | "manual"
  summary: string
  recent: string
}

export type SessionMessageCompactionFailed = {
  type: "compaction"
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "failed"
  reason: "auto" | "manual"
  error: SessionStructuredError
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
}

export type SessionMessageIdle = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "idle"
  outcome: "succeeded" | "failed" | "interrupted"
  error?: SessionStructuredError
}

export type SessionGoalEvidence1 =
  | SessionGoalCommandEvidence1
  | SessionGoalArtifactEvidence1
  | SessionGoalHumanEvidence1

export type SessionAttemptGatewayAttempt = {
  ordinal: number
  correlationID?: string
  provider?: string
  model?: string
  account?: string
  endpoint?: string
  status?: number
  durationMs?: number
  usage?: TokenUsageInfo
  quote?: ModelSourceQuote
  cost?: MoneyUSD
  error?: string
}

export type SessionAttemptEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    terminal: {
      status: "completed" | "failed" | "cancelled" | "interrupted"
      ended: number
      providerEndedAt?: number
      outputStarted: boolean
      finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
      rawFinish?: string
      usage?: TokenUsageInfo
      window?: {
        scope?: SessionAttemptWindowScope
        inputMeasured?: boolean
        outputMeasured?: boolean
        finalInputTokens?: number
        finalOutputTokens?: number
      }
      cost?: MoneyUSD
      gatewayAttempts?: Array<{
        ordinal: number
        correlationID?: string
        provider?: string
        model?: string
        account?: string
        endpoint?: string
        status?: number
        durationMs?: number
        usage?: TokenUsageInfo
        quote?: ModelSourceQuote
        cost?: MoneyUSD
        error?: string
      }>
      failure?: {
        reason:
          | "InvalidRequest"
          | "UnsupportedOperation"
          | "NoRoute"
          | "Authentication"
          | "RateLimit"
          | "QuotaExceeded"
          | "ContentPolicy"
          | "ProviderInternal"
          | "Transport"
          | "InvalidProviderOutput"
          | "UnknownProvider"
          | "Timeout"
        classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
        status?: number
        transport?: "http" | "websocket"
        operation?: "request" | "read" | "write"
        phase?: "prepare" | "queue" | "connect" | "send" | "receive" | "decode" | "complete" | "fallback" | "close"
        delivery?: SessionAttemptDelivery
        recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
      }
      delivery?: SessionAttemptDelivery
    }
  }
}

export type ModelSourceMetadata = {
  name?: string
  family?: string
  compatibility?: ModelCompatibility
  capabilities?: { tools?: boolean; input?: Array<string>; output?: Array<string> }
  limit?: { context?: number; input?: number; output?: number }
  quote?: ModelSourceQuote
  quota?: ModelSourceQuota
}

export type V2EventSessionAttemptEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    terminal: {
      status: "completed" | "failed" | "cancelled" | "interrupted"
      ended: number
      providerEndedAt?: number
      outputStarted: boolean
      finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
      rawFinish?: string
      usage?: TokenUsageInfo
      window?: {
        scope?: SessionAttemptWindowScope
        inputMeasured?: boolean
        outputMeasured?: boolean
        finalInputTokens?: number
        finalOutputTokens?: number
      }
      cost?: MoneyUSD
      gatewayAttempts?: Array<{
        ordinal: number
        correlationID?: string
        provider?: string
        model?: string
        account?: string
        endpoint?: string
        status?: number
        durationMs?: number
        usage?: TokenUsageInfo
        quote?: ModelSourceQuote
        cost?: MoneyUSD
        error?: string
      }>
      failure?: {
        reason:
          | "InvalidRequest"
          | "UnsupportedOperation"
          | "NoRoute"
          | "Authentication"
          | "RateLimit"
          | "QuotaExceeded"
          | "ContentPolicy"
          | "ProviderInternal"
          | "Transport"
          | "InvalidProviderOutput"
          | "UnknownProvider"
          | "Timeout"
        classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
        status?: number
        transport?: "http" | "websocket"
        operation?: "request" | "read" | "write"
        phase?: "prepare" | "queue" | "connect" | "send" | "receive" | "decode" | "complete" | "fallback" | "close"
        delivery?: SessionAttemptDelivery
        recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
      }
      delivery?: SessionAttemptDelivery
    }
  }
}

export type SessionCommunicationActor =
  | { type: "user"; sessionID: SessionID }
  | { type: "tool"; sessionID: SessionID; agent: AgentID; messageID: SessionMessageID; id: string }
  | { type: "system"; sessionID: SessionID; origin: SessionCommunicationSystemOrigin }

export type SessionMessageAssistantTool = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  providerState?: SessionMessageProviderState
  providerResultState?: SessionMessageProviderState
  state:
    | SessionMessageToolStateStreaming
    | SessionMessageToolStateRunning
    | SessionMessageToolStateCompleted
    | SessionMessageToolStateError
  time: { created: number; ran?: number; completed?: number }
}

export type WorkContractSnapshot1 = WorkContractPreset1 | WorkContractWorkflow1 | WorkContractAdHoc1

export type SessionMessageAssistantTool1 = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  providerState?: SessionMessageProviderState1
  providerResultState?: SessionMessageProviderState1
  state:
    | SessionMessageToolStateStreaming
    | SessionMessageToolStateRunning1
    | SessionMessageToolStateCompleted1
    | SessionMessageToolStateError1
  time: { created: number; ran?: number; completed?: number }
}

export type SessionGoalCondition =
  | SessionGoalCommandCondition
  | SessionGoalArtifactCondition
  | SessionGoalHumanCondition

export type SessionGoalEvidence = SessionGoalCommandEvidence | SessionGoalArtifactEvidence | SessionGoalHumanEvidence

export type SessionCommunicationSystemOrigin1 =
  | SessionCommunicationTaskOrigin
  | SessionCommunicationGoalOrigin
  | SessionCommunicationDelegationOrigin

export type PermissionRequest = {
  id: PermissionID
  sessionID: SessionID
  action: string
  resources: Array<string>
  save?: Array<string>
  metadata?: { [x: string]: JsonValue }
  source?: PermissionSource
  message?: string
}

export type DelegationDeliveryInfo = {
  delegationID: DelegationID
  turnID: DelegationTurnID
  participantID: DelegationParticipantID
  deliveryOrigin: string
  senderParticipantID: DelegationParticipantID
  attempt: number
  provider: string
  status: DeliveryStatus
  current: boolean
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
  summary?: string
  errorCode?: string
  receipt?: DelegationReceipt
  source?: PermissionSource
  parentTaskID?: string
  externalThreadID?: string
  externalTurnID?: string
}

export type WorkflowAssetWorkflowRunInfo = {
  id: WorkflowAssetRunID
  sessionID: string
  snapshotDigest: string
  workflowName: string
  workflowRevision: string
  status:
    | "pending"
    | "running"
    | "cancelling"
    | "completed"
    | "partial_success"
    | "failed"
    | "cancelled"
    | "recovery_required"
  revision: number
  parentRunID?: WorkflowAssetRunID
  rootRunID?: WorkflowAssetRunID
  retryOfStepRunID?: WorkflowAssetStepRunID
  source?: PermissionSource
  parentTaskID?: string
  currentStepId?: string
  errorCategory?:
    | "invalid_branch_output"
    | "step_timeout"
    | "step_failed"
    | "step_cancelled"
    | "max_attempts_exceeded"
    | "custom_mode_disabled"
    | "agent_not_allowed"
    | "executor_unavailable"
    | "root_handoff_failed"
    | "execution_unknown"
    | "unknown_error"
  timeCreated: number
  timeUpdated: number
  timeCompleted?: number
}

export type FormFields = [FormField, ...Array<FormField>]

export type CredentialValue = CredentialOAuth | CredentialKey | CredentialExternal

export type FormFields2 = [FormField1, ...Array<FormField1>]

export type NotebookSourceDetail = { source: NotebookSource; version: NotebookSourceVersion }

export type NotebookResearchRun = {
  id: NotebookRunID
  notebookID: NotebookID
  intentID: string
  kind: NotebookResearchKind
  studioFormat?: NotebookStudioFormat
  prompt: string
  sessionID: SessionID
  inputID: SessionMessageID
  selectedRefs: Array<NotebookSelectedSegmentRef>
  status: NotebookResearchStatus
  resultText?: string
  cards?: NotebookFlashcards
  scriptLines?: NotebookAudioScript
  artifactID?: NotebookArtifactID
  citations: Array<NotebookCitation>
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type NotebookStudioArtifact = {
  id: NotebookArtifactID
  notebookID: NotebookID
  runID: NotebookRunID
  format: NotebookStudioFormat
  title: string
  content: string
  cards?: NotebookFlashcards
  scriptLines?: NotebookAudioScript
  citations: Array<NotebookCitation>
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type Config = {
  $schema?: string
  shell?: string
  logLevel?: LogLevel
  server?: ServerConfig
  command?: {
    [x: string]: {
      template: string
      description?: string
      agent?: string
      model?: string
      variant?: string
      subtask?: boolean
    }
  }
  skills?: { paths?: Array<string>; urls?: Array<string> }
  references?: { [x: string]: string | ConfigReferenceGit | ConfigReferenceLocal }
  reference?: { [x: string]: string | ConfigReferenceGit | ConfigReferenceLocal }
  watcher?: { ignore?: Array<string> }
  snapshot?: boolean
  plugin?: Array<string | [string, { [x: string]: JsonValue }]>
  share?: "manual" | "auto" | "disabled"
  autoshare?: boolean
  autoupdate?: boolean | "notify"
  disabled_providers?: Array<string>
  enabled_providers?: Array<string>
  model?: string
  small_model?: string
  default_agent?: string
  username?: string
  mode?: {
    build?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    plan?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
  } & {
    [x: string]: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
  }
  agent?: {
    plan?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    build?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    general?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    explore?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    title?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    summary?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
    compaction?: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
  } & {
    [x: string]: {
      model?: string
      variant?: string
      temperature?: number
      top_p?: number
      prompt?: string
      tools?: { [x: string]: boolean }
      disable?: boolean
      description?: string
      mode?: "subagent" | "primary" | "all"
      hidden?: boolean
      options?: { [x: string]: any }
      color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
      steps?: number
      maxSteps?: number
      permission?:
        | PermissionActionConfig
        | ({
            read?: PermissionRuleConfig
            edit?: PermissionRuleConfig
            glob?: PermissionRuleConfig
            grep?: PermissionRuleConfig
            list?: PermissionRuleConfig
            bash?: PermissionRuleConfig
            task?: PermissionRuleConfig
            external_directory?: PermissionRuleConfig
            todowrite?: PermissionActionConfig
            question?: PermissionActionConfig
            webfetch?: PermissionActionConfig
            websearch?: PermissionActionConfig
            lsp?: PermissionRuleConfig
            doom_loop?: PermissionActionConfig
            skill?: PermissionRuleConfig
          } & { [x: string]: PermissionRuleConfig })
    } & { [x: string]: any }
  }
  provider?: { [x: string]: ProviderConfig }
  mcp?: { [x: string]: McpLocalConfig | McpRemoteConfig2 | { enabled: boolean } }
  cli_agents?: { [x: string]: ConfigV2CliAgent }
  formatter?:
    | boolean
    | {
        [x: string]: {
          disabled?: boolean
          command?: Array<string>
          environment?: { [x: string]: string }
          extensions?: Array<string>
        }
      }
  lsp?:
    | boolean
    | {
        [x: string]:
          | { disabled: true }
          | {
              command: Array<string>
              extensions?: Array<string>
              disabled?: boolean
              env?: { [x: string]: string }
              initialization?: { [x: string]: JsonValue }
            }
      }
  instructions?: Array<string>
  layout?: LayoutConfig
  permission?:
    | PermissionActionConfig
    | ({
        read?: PermissionRuleConfig
        edit?: PermissionRuleConfig
        glob?: PermissionRuleConfig
        grep?: PermissionRuleConfig
        list?: PermissionRuleConfig
        bash?: PermissionRuleConfig
        task?: PermissionRuleConfig
        external_directory?: PermissionRuleConfig
        todowrite?: PermissionActionConfig
        question?: PermissionActionConfig
        webfetch?: PermissionActionConfig
        websearch?: PermissionActionConfig
        lsp?: PermissionRuleConfig
        doom_loop?: PermissionActionConfig
        skill?: PermissionRuleConfig
      } & { [x: string]: PermissionRuleConfig })
  tools?: { [x: string]: boolean }
  attachment?: AttachmentConfig
  enterprise?: { url?: string }
  tool_output?: { max_lines?: number; max_bytes?: number }
  compaction?: {
    auto?: boolean
    prune?: boolean
    tail_turns?: number
    preserve_recent_tokens?: number
    reserved?: number
  }
  experimental?: {
    disable_paste_summary?: boolean
    batch_tool?: boolean
    openTelemetry?: boolean
    primary_tools?: Array<string>
    continue_loop_on_deny?: boolean
    mcp_timeout?: number
    policies?: Array<{
      action: "provider.use" | "tool.use" | "integration.use"
      resource: string
      effect: "allow" | "deny"
    }>
  }
  subagent_attended_default?: boolean
}

export type ProviderAuthMethod = {
  type: "oauth" | "api"
  label: string
  prompts?: Array<ProviderAuthPrompt> | undefined
}

export type SessionInstanceInfo = {
  id: SessionID
  mode?: ProductMode
  presetCategoryId?: WorkPresetCategory | null
  slug: string
  projectID: string
  workspaceID?: WorkspaceID
  directory: string
  path?: string
  parentID?: SessionID
  summary?: { additions: number; deletions: number; files: number; diffs?: Array<FileDiffInfo> }
  cost?: number
  tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
  share?: { url: string }
  title: string
  agent?: string
  model?: { id: ModelID; providerID: ProviderID; variant?: string }
  version: string
  metadata?: SessionInstanceMetadata
  time: { created: number; updated: number; compacting?: number; archived?: number }
  permission?: PermissionV1Ruleset
  permissionTier?: PermissionTier
  attended?: boolean
  revert?: { messageID: SessionV1MessageID; partID?: SessionV1PartID; snapshot?: string; diff?: string }
}

export type SessionIdentityModeDetailAssistant = {
  source: "assistant"
  scope: SessionIdentityAssistantScope
  reminders: SessionIdentityCapability
  memory: SessionIdentityCapability
  knowledge: SessionIdentityCapability
}

export type SessionIdentityModeDetailCustom = {
  source: "custom"
  snapshot: SessionIdentitySnapshotRef
  policy: SessionIdentityCapability
}

export type SessionIdentityModeDetailCoding = { source: "coding"; vcs: SessionIdentityCodingVcs }

export type SessionV1UserMessage = {
  id: SessionV1MessageID
  sessionID: SessionID
  role: "user"
  time: { created: number }
  format?: SessionV1OutputFormat | null
  summary?: { title?: string | null; body?: string | null; diffs: Array<FileDiffLegacyInfo> } | null
  agent: string
  model: { providerID: ProviderID; modelID: ModelID; variant?: string | null }
  system?: string | null
  tools?: { [x: string]: boolean } | null
}

export type SessionV1FilePart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "file"
  mime: string
  filename?: string | null
  url: string
  source?: SessionV1FilePartSource | null
}

export type SessionV1FilePart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "file"
  mime: string
  filename?: string | undefined
  url: string
  source?: SessionV1FilePartSource | undefined
}

export type SessionDiagnosticsTelemetry = {
  source: "messages" | "retained-events" | "mixed"
  counts: SessionDiagnosticsTelemetryCounts
  cache: SessionDiagnosticsTelemetryCache
  tokens: SessionDiagnosticsTelemetryTokens
  speed: SessionDiagnosticsTelemetrySpeed
  recentAttempts: Array<SessionDiagnosticsAttemptPoint>
  activity?: SessionDiagnosticsActivitySummary
}

export type SessionInstanceToolSummary = {
  agent: string
  engine: string
  tools: Array<SessionInstanceToolSummaryEntry>
  totalDuration: number
  totalTokens?: number | null
  totalCalls?: number
  truncated?: boolean
  activity?: SessionDiagnosticsActivitySummary
}

export type PathIdentityResult = PathIdentitySame | PathIdentityUnknown

export type AgentInfo = {
  id: AgentID
  name: string
  model?: ModelSelection
  request: ProviderRequest
  system?: string
  description?: string
  card?: AgentCardValue
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: AgentColor
  steps?: number
  permissions: PermissionRuleset
  attended?: boolean
  handoffs: Array<Handoff>
  originKind?: "builtin" | "user"
  ordinaryModes?: Array<ProductMode>
  originRelativePath?: string
  originRevision?: string
}

export type SessionExecutorPreference = { agent: AgentID; model?: ModelSelection }

export type InstanceAgentInfo = {
  id: AgentID
  name: string
  model?: ModelSelection
  request: ProviderRequest
  system?: string
  description?: string
  card?: AgentCardValue
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: AgentColor
  steps?: number
  permissions: PermissionRuleset
  attended?: boolean
  handoffs: Array<Handoff>
  originKind?: "builtin" | "user"
  ordinaryModes?: Array<ProductMode>
  originRelativePath?: string
  originRevision?: string
  primaryModes: Array<ProductMode>
}

export type ModelIntent = { model: ModelSelection; selectionRevision?: number; sourceRevision?: string }

export type SessionMessageModelSelected = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "model-switched"
  model: ModelSelection
  previous?: ModelSelection
}

export type SessionExecutorPreference1 = { agent: AgentID; model?: ModelSelection2 }

export type SessionAgentSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.agent.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    agent: AgentID
    previous?: AgentID
    model?: ModelSelection2
    controller?: SessionControllerRoot
  }
}

export type V2EventSessionAgentSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.agent.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    agent: AgentID
    previous?: AgentID
    model?: ModelSelection2
    controller?: SessionControllerRoot
  }
}

export type SessionExecutorBinding1 = {
  agent: AgentID
  model: ModelSelection2
  groupBehavior?: {
    groupID: ModelGroupID
    members: Array<ModelGroupMember>
    strategy: ModelGroupStrategy
    affinity: "turn" | "session" | "off"
    behaviorDigest: string
  }
  source: "tool" | "preference" | "agent" | "session"
}

export type SessionModelSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.model.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    model: ModelSelection2
    previous?: ModelSelection2
    apply?: "future" | "current"
    anchorInputID?: SessionMessageID
    sourceRevision?: string
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
  }
}

export type ModelIntent1 = { model: ModelSelection2; selectionRevision?: number; sourceRevision?: string }

export type SessionAttemptStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    attemptID: string
    agent: AgentID
    selection: ModelSelection2
    behaviorDigest?: string
    groupMemberIndex?: number
    model: ModelRef
    apiModelID: string
    connection?: ModelSourceConnectionRef
    connectionAlias?: string
    sourceRevision?: string
    selectionRevision?: number
    step?: number
    logicalStepID?: SessionMessageID
    resultAnchorInputID?: SessionMessageID
    preparedDeployment?: SessionProviderContextProvenance
    quote: ModelSourceQuote
    quoteOrigin?: ModelSourceOrigin
    quota?: ModelSourceQuota
    goalRefs: Array<SessionGoalAttemptRef>
    transition: "initial" | "retry" | "fallback" | "continuation"
    reason?: {
      reason:
        | "InvalidRequest"
        | "UnsupportedOperation"
        | "NoRoute"
        | "Authentication"
        | "RateLimit"
        | "QuotaExceeded"
        | "ContentPolicy"
        | "ProviderInternal"
        | "Transport"
        | "InvalidProviderOutput"
        | "UnknownProvider"
        | "Timeout"
      classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
      status?: number
      transport?: "http" | "websocket"
      operation?: "request" | "read" | "write"
      phase?: "prepare" | "queue" | "connect" | "send" | "receive" | "decode" | "complete" | "fallback" | "close"
      delivery?: SessionAttemptDelivery
      recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
    }
    inputEstimate?: {
      categories: Array<{
        category: SessionAttemptInputCategoryKey
        estimatedTokens: number
        itemCount: number
        items?: Array<{ label: string; kind?: string; estimatedTokens: number }>
        truncated?: boolean
      }>
      hasOpaqueWindow?: boolean
      hasMedia?: boolean
      hookModified?: boolean
    }
    started: number
  }
}

export type V2EventSessionModelSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.model.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    model: ModelSelection2
    previous?: ModelSelection2
    apply?: "future" | "current"
    anchorInputID?: SessionMessageID
    sourceRevision?: string
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
  }
}

export type V2EventSessionAttemptStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.attempt.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    attemptID: string
    agent: AgentID
    selection: ModelSelection2
    behaviorDigest?: string
    groupMemberIndex?: number
    model: ModelRef
    apiModelID: string
    connection?: ModelSourceConnectionRef
    connectionAlias?: string
    sourceRevision?: string
    selectionRevision?: number
    step?: number
    logicalStepID?: SessionMessageID
    resultAnchorInputID?: SessionMessageID
    preparedDeployment?: SessionProviderContextProvenance
    quote: ModelSourceQuote
    quoteOrigin?: ModelSourceOrigin
    quota?: ModelSourceQuota
    goalRefs: Array<SessionGoalAttemptRef>
    transition: "initial" | "retry" | "fallback" | "continuation"
    reason?: {
      reason:
        | "InvalidRequest"
        | "UnsupportedOperation"
        | "NoRoute"
        | "Authentication"
        | "RateLimit"
        | "QuotaExceeded"
        | "ContentPolicy"
        | "ProviderInternal"
        | "Transport"
        | "InvalidProviderOutput"
        | "UnknownProvider"
        | "Timeout"
      classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
      status?: number
      transport?: "http" | "websocket"
      operation?: "request" | "read" | "write"
      phase?: "prepare" | "queue" | "connect" | "send" | "receive" | "decode" | "complete" | "fallback" | "close"
      delivery?: SessionAttemptDelivery
      recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
    }
    inputEstimate?: {
      categories: Array<{
        category: SessionAttemptInputCategoryKey
        estimatedTokens: number
        itemCount: number
        items?: Array<{ label: string; kind?: string; estimatedTokens: number }>
        truncated?: boolean
      }>
      hasOpaqueWindow?: boolean
      hasMedia?: boolean
      hookModified?: boolean
    }
    started: number
  }
}

export type SessionExecutorBinding = {
  agent: AgentID
  model: ModelSelection
  groupBehavior?: ModelGroupBehaviorSnapshot
  source: "tool" | "preference" | "agent" | "session"
}

export type MetaAgentInfo = {
  id: string
  title: string
  agent: AgentID
  model: ModelSelection
  groupBehavior?: ModelGroupBehaviorSnapshot
  time: { created: number; updated: number; archived?: number | null }
}

export type ModelGroupAuthored = {
  groupID: ModelGroupID
  definition: ModelGroupDefinition
  source: ProviderDefinitionSource
  target?: ProviderDefinitionTargetRevision
  inherited: Array<ProviderDefinitionSource>
}

export type ModelGroupCurrent = {
  groupID: ModelGroupID
  definition?: ModelGroupDefinition
  source?: ProviderDefinitionSource
  behavior?: ModelGroupBehaviorSnapshot
  unavailable?: ModelGroupUnavailable
}

export type SessionMessageCompactionCompleted = {
  type: "compaction"
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "completed"
  reason: "auto" | "manual"
  model?: ModelRef
  providerState?: SessionMessageProviderState
  summary: string
  recent: string
  providerContext?: SessionProviderContext
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
}

export type SessionCompactionEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    model?: ModelRef
    providerState?: SessionMessageProviderState1
    providerContext?: SessionProviderContext
    text: string
    recent: string
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type V2EventSessionCompactionEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    model?: ModelRef
    providerState?: SessionMessageProviderState1
    providerContext?: SessionProviderContext
    text: string
    recent: string
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type SessionIdentityWorkContract =
  | SessionIdentityWorkContractWorkflow
  | SessionIdentityWorkContractPreset
  | SessionIdentityWorkContractAdHoc

export type CustomProfileProfile = {
  kind: "custom-profile"
  name: string
  description: string
  root?: CompositionBuiltinRoot | CompositionAssetRoot
  agents: Array<CompositionAgentRef>
  workflow?: CompositionWorkflowRef | null
  bindings: { [x: string]: CompositionBinding }
  presentation: "native"
  requestedCapabilities: Array<string>
  mcpBindings?: Array<McpScopeMcpServerBinding>
}

export type CustomProfileProposalDraft = {
  root?: CompositionBuiltinRoot | CompositionAssetRoot
  agents: Array<CompositionAgentRef>
  workflow?: CompositionWorkflowRef
  bindings: { [x: string]: CompositionBinding }
  presentation: "native"
  requestedCapabilities: Array<string>
  mcpBindings: Array<McpScopeMcpServerBinding>
}

export type WorkContractSnapshot = WorkContractPreset | WorkContractWorkflow | WorkContractAdHoc

export type CompositionHealth = {
  status: "healthy" | "degraded" | "broken"
  diagnostics: Array<CompositionDiagnostic>
  staleRevisions: Array<CompositionStaleRevision>
}

export type CompositionSnapshotV1 = {
  version: 1
  digest: CompositionDigest
  sessionID?: string
  profilePath?: string
  profileRevision?: string
  createdAt: number
  data: CompositionSnapshotDataV1
}

export type AssistantPresetListResult = {
  presets: Array<AssistantPresetPreset>
  invalid: Array<AssistantPresetInvalidEntry>
}

export type CompositionTemporaryInput = {
  source: "temporary"
  model?: ModelSelection
  executionSource?: ExecutionSourceSelection
  profilePath?: string | null
  profileRevision?: string | null
  root?: CompositionBuiltinRoot | CompositionAssetRoot
  agents: Array<CompositionAgentRef>
  workflow?: CompositionWorkflowRef | null
  bindings: { [x: string]: CompositionBinding }
  presentation: "native"
  requestedCapabilities: Array<string>
}

export type CompositionProfileInput = {
  source: "profile"
  model?: ModelSelection
  executionSource?: ExecutionSourceSelection
  profilePath: string
  profileRevision: string
}

export type ExecutionSourceExternalExecutionRecord = {
  executionID: string
  sessionID: SessionID
  bindingID?: string
  generation?: number
  inputID: SessionMessageID
  sourceID: ExecutionSourceID
  contributionID: string
  producer?: ExecutionSourceProducer
  requestedSelection: ExecutionSourceSelection
  resolvedRuntime?: ExecutionSourceResolvedRuntime
  phase: ExecutionSourceExecutionPhase
  nativeID?: string
  nativeTurnID?: string
  assistantMessageID?: SessionMessageID
  errorCode?: string
  errorMessage?: string
  recoveryReason?: string
  createdAt: number
  updatedAt: number
}

export type SessionExecutionSourceSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution_source.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; executionSource: ExecutionSourceSelection2; previous?: ExecutionSourceSelection2 }
}

export type ExecutionSourceExternalExecutionRecord1 = {
  executionID: string
  sessionID: SessionID
  bindingID?: string
  generation?: number
  inputID: SessionMessageID
  sourceID: ExecutionSourceID
  contributionID: string
  producer?: ExecutionSourceProducer
  requestedSelection: ExecutionSourceSelection2
  resolvedRuntime?: ExecutionSourceResolvedRuntime
  phase: ExecutionSourceExecutionPhase
  nativeID?: string
  nativeTurnID?: string
  assistantMessageID?: SessionMessageID
  errorCode?: string
  errorMessage?: string
  recoveryReason?: string
  createdAt: number
  updatedAt: number
}

export type V2EventSessionExecutionSourceSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution_source.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; executionSource: ExecutionSourceSelection2; previous?: ExecutionSourceSelection2 }
}

export type SessionGoalInfo1 = {
  id: SessionGoalID
  sessionID: SessionID
  metaAgentID: string
  agent: AgentID
  selection: SessionIdentityCoordinationSelection
  objective: string
  conditions: [SessionGoalCondition1, ...Array<SessionGoalCondition1>]
  taskRefs: Array<{ sourceSessionID: SessionID; operationID: SessionTaskOperationID }>
  revision: number
  status: SessionGoalStatus
  revisionCreatedAt: number
  pauseReason?: SessionGoalPauseReason
  pauseCode?: string
  pauseVersion: number
  budget: SessionGoalBudget
  rounds: Array<SessionGoalRound>
  attempts: Array<SessionGoalAttempt1>
  evidence: Array<SessionGoalEvidence1>
  currentEvidenceIDs?: Array<string>
  evidenceSetDigest: SessionGoalDigest
  satisfiedConditionIDs: Array<string>
  lastRoundInputID?: SessionMessageID
  activeSince?: number
  activeMilliseconds: number
  accounting: SessionGoalAccounting
  createdAt: number
  updatedAt: number
}

export type SessionAttemptTerminal = {
  status: "completed" | "failed" | "cancelled" | "interrupted"
  ended: number
  providerEndedAt?: number
  outputStarted: boolean
  finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
  rawFinish?: string
  usage?: TokenUsageInfo
  window?: SessionAttemptWindowMeasurement
  cost?: MoneyUSD
  gatewayAttempts?: Array<SessionAttemptGatewayAttempt>
  failure?: SessionAttemptFailure
  delivery?: SessionAttemptDelivery
}

export type ModelInfo = {
  id: ModelID
  modelID: ModelID
  providerID: ProviderID
  canonical?: ProviderID
  family?: string
  name: string
  compatibility?: ModelCompatibility
  metadata?: ModelSourceMetadata
  origins?: ModelSourceOrigins
  package?: string
  sourceRevision?: string
  settings?: ModelSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
  capabilities: ModelCapabilities
  variants: Array<ModelVariant>
  time: { released: number }
  cost: Array<ModelCost>
  status: "alpha" | "beta" | "deprecated" | "active"
  enabled: boolean
  limit: { context: number; input?: number; output: number }
}

export type ProviderDiscoveryInventory = {
  identity: ModelSourceIdentity
  complete: boolean
  digest: string
  observedAt: number
  models: Array<{ id: ModelID; metadata: ModelSourceMetadata }>
  proofID?: string
}

export type ModelSourceSeed = {
  identity: ModelSourceIdentity
  inventoryDigest: string
  observedAt: number
  metadata: ModelSourceMetadata
  proofID?: string
}

export type SessionMessageAssistantContentEncoded =
  | SessionMessageAssistantText1
  | SessionMessageAssistantReasoning1
  | SessionMessageAssistantTool1

export type SessionGoalInfo = {
  id: SessionGoalID
  sessionID: SessionID
  metaAgentID: string
  agent: AgentID
  selection: SessionIdentityCoordinationSelection
  objective: string
  conditions: [SessionGoalCondition, ...Array<SessionGoalCondition>]
  taskRefs: Array<SessionTaskOperationReadonlyRef>
  revision: number
  status: SessionGoalStatus
  revisionCreatedAt: number
  pauseReason?: SessionGoalPauseReason
  pauseCode?: string
  pauseVersion: number
  budget: SessionGoalBudget
  rounds: Array<SessionGoalRound>
  attempts: Array<SessionGoalAttempt>
  evidence: Array<SessionGoalEvidence>
  currentEvidenceIDs?: Array<string>
  evidenceSetDigest: SessionGoalDigest
  satisfiedConditionIDs: Array<string>
  lastRoundInputID?: SessionMessageID
  activeSince?: number
  activeMilliseconds: number
  accounting: SessionGoalAccounting
  createdAt: number
  updatedAt: number
}

export type SessionCommunicationSystemActor = {
  type: "system"
  sessionID: SessionID
  origin: SessionCommunicationSystemOrigin1
}

export type DelegationResult = { delivery: DelegationDeliveryInfo; available: boolean; text?: string }

export type WorkflowAssetWorkflowStatusResponse = {
  run?: WorkflowAssetWorkflowRunInfo
  steps: Array<WorkflowAssetStepRunInfo>
  adoptedWorkflow?: WorkflowAssetAdoptedWorkflow
}

export type FormInfo = { id: FormID; sessionID: string; title: string; metadata?: FormMetadata; fields: FormFields }

export type FormDetail = {
  id: FormID
  sessionID: string
  title: string
  metadata?: FormMetadata
  fields: FormFields
  state: FormState
}

export type IntegrationOAuthMethod = { id: IntegrationMethodID; type: "oauth"; label: string; form?: FormFields }

export type IntegrationKeyMethod = { type: "key"; label?: string; form?: FormFields }

export type IntegrationExternalMethod = { id: IntegrationMethodID; type: "external"; label: string; form?: FormFields }

export type CredentialEntry = {
  id: CredentialID
  integrationID: IntegrationID
  label: string
  active: boolean
  value: CredentialValue
}

export type FormInfo1 = { id: FormID; sessionID: string; title: string; metadata?: FormMetadata1; fields: FormFields2 }

export type ProviderAuthMethods = { [x: string]: Array<ProviderAuthMethod> }

export type SessionInstanceMessage = SessionV1UserMessage | SessionV1AssistantMessage

export type SessionV1ToolStateCompleted = {
  status: "completed"
  input: { [x: string]: any }
  output: string
  title: string
  metadata: { [x: string]: any }
  time: { start: number; end: number; compacted?: number | null }
  attachments?: Array<SessionV1FilePart> | null
}

export type SessionV1ToolStateCompleted1 = {
  status: "completed"
  input: { [x: string]: any }
  output: string
  title: string
  metadata: { [x: string]: any }
  time: { start: number; end: number; compacted?: number | undefined }
  attachments?: Array<SessionV1FilePart1> | undefined
}

export type SessionInstanceCacheDiagnostics = {
  sessionHitRate: number
  sessionCacheRead: number
  sessionCacheWrite: number
  sessionTotalInput: number
  confidence: "high" | "estimated" | "unavailable"
  perStep: Array<SessionInstanceStepCacheStats>
  globalTotalCalls?: number | null
  globalHitRate?: number | null
  globalTotalTokens?: number | null
  breakdown?: SessionDiagnosticsBreakdown
  telemetry?: SessionDiagnosticsTelemetry
}

export type CompositionSnapshotExecutorData = {
  id: AgentID
  relativePath: string
  revision: string
  info: AgentInfo
  groupBehavior?: ModelGroupBehaviorSnapshot
}

export type SessionInboxUserPayload = {
  text: string
  context?: Array<string>
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  executionSource?: ExecutionSourceSelection
  selection?: ModelIntent
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageUser = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  text: string
  context?: Array<string>
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  executionSource?: ExecutionSourceSelection
  selection?: ModelIntent
  type: "user"
}

export type SessionInboxCompactionPayload = { selection?: ModelIntent }

export type SessionTaskOperationTarget =
  | {
      type: "new_root"
      mode: ProductMode
      location?: LocationRef
      agent?: AgentID
      model?: ModelSelection2
      executorPreference?: SessionExecutorPreference1
      composition?:
        | {
            source: "temporary"
            model?: ModelSelection2
            executionSource?: ExecutionSourceSelection2
            profilePath?: string | undefined
            profileRevision?: string | undefined
            root?:
              | { source: "builtin"; id: "build" | "plan" | "meta"; revision?: string }
              | { kind: "agent"; relativePath: string; revision: string; target?: never; source: "asset"; id: AgentID }
            agents: Array<{ kind: "agent"; relativePath: string; revision: string; target?: never }>
            workflow?: { kind: "workflow"; relativePath: string; revision: string; target?: never } | undefined
            bindings: {
              [x: string]: {
                prompts: Array<{
                  kind: "prompt"
                  relativePath: string
                  revision: string
                  target?: AssetPlacementTarget
                }>
                skills: Array<{ kind: "skill"; relativePath: string; revision: string; target?: AssetPlacementTarget }>
                commands?: Array<{
                  kind: "command"
                  relativePath: string
                  revision: string
                  target?: AssetPlacementTarget
                }>
              }
            }
            presentation: "native"
            requestedCapabilities: Array<string>
          }
        | {
            source: "profile"
            model?: ModelSelection2
            executionSource?: ExecutionSourceSelection2
            profilePath: string
            profileRevision: string
          }
      expectedPlanDigest?: CompositionDigest
      title?: string
    }
  | { type: "existing_root"; sessionID: SessionID }

export type ScheduleTarget =
  | { policy: "existing"; sessionID: SessionID }
  | {
      policy: "new_once"
      template: {
        type: "new_root"
        mode: ProductMode
        location?: LocationRef
        agent?: AgentID
        model?: ModelSelection2
        executorPreference?: SessionExecutorPreference1
        composition?:
          | {
              source: "temporary"
              model?: ModelSelection2
              executionSource?: ExecutionSourceSelection2
              profilePath?: string | undefined
              profileRevision?: string | undefined
              root?:
                | { source: "builtin"; id: "build" | "plan" | "meta"; revision?: string }
                | {
                    kind: "agent"
                    relativePath: string
                    revision: string
                    target?: never
                    source: "asset"
                    id: AgentID
                  }
              agents: Array<{ kind: "agent"; relativePath: string; revision: string; target?: never }>
              workflow?: { kind: "workflow"; relativePath: string; revision: string; target?: never } | undefined
              bindings: {
                [x: string]: {
                  prompts: Array<{
                    kind: "prompt"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                  skills: Array<{
                    kind: "skill"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                  commands?: Array<{
                    kind: "command"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                }
              }
              presentation: "native"
              requestedCapabilities: Array<string>
            }
          | {
              source: "profile"
              model?: ModelSelection2
              executionSource?: ExecutionSourceSelection2
              profilePath: string
              profileRevision: string
            }
        expectedPlanDigest?: CompositionDigest
        title?: string
      }
    }
  | {
      policy: "new"
      template: {
        type: "new_root"
        mode: ProductMode
        location?: LocationRef
        agent?: AgentID
        model?: ModelSelection2
        executorPreference?: SessionExecutorPreference1
        composition?:
          | {
              source: "temporary"
              model?: ModelSelection2
              executionSource?: ExecutionSourceSelection2
              profilePath?: string | undefined
              profileRevision?: string | undefined
              root?:
                | { source: "builtin"; id: "build" | "plan" | "meta"; revision?: string }
                | {
                    kind: "agent"
                    relativePath: string
                    revision: string
                    target?: never
                    source: "asset"
                    id: AgentID
                  }
              agents: Array<{ kind: "agent"; relativePath: string; revision: string; target?: never }>
              workflow?: { kind: "workflow"; relativePath: string; revision: string; target?: never } | undefined
              bindings: {
                [x: string]: {
                  prompts: Array<{
                    kind: "prompt"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                  skills: Array<{
                    kind: "skill"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                  commands?: Array<{
                    kind: "command"
                    relativePath: string
                    revision: string
                    target?: AssetPlacementTarget
                  }>
                }
              }
              presentation: "native"
              requestedCapabilities: Array<string>
            }
          | {
              source: "profile"
              model?: ModelSelection2
              executionSource?: ExecutionSourceSelection2
              profilePath: string
              profileRevision: string
            }
        expectedPlanDigest?: CompositionDigest
        title?: string
      }
    }
  | { policy: "goal"; goalID: string; resumeAuthorization?: { goalRevision: number; pauseVersion: number } }
  | { policy: "legacy_child"; agentID?: AgentID }

export type SessionExecutorSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.executor.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; executorPreference: SessionExecutorPreference1 }
}

export type V2EventSessionExecutorSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.executor.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; executorPreference: SessionExecutorPreference1 }
}

export type SessionControllerChild1 = {
  kind: "child"
  metaAgentID: string
  rootSessionID: SessionID
  executor: SessionExecutorBinding1
  source: SessionControllerSource
}

export type SessionInboxDelivered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivered"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    inboxID: SessionMessageID
    selection?: ModelIntent1
    membership?: SessionEventInputMembership
    correctionSourceVersion?: 1
  }
}

export type SessionInboxUserPayload1 = {
  text: string
  context?: Array<string>
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  executionSource?: ExecutionSourceSelection2
  selection?: ModelIntent1
  metadata?: { [x: string]: any }
}

export type SessionInboxCompactionPayload1 = { selection?: ModelIntent1 }

export type V2EventSessionInboxDelivered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivered"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    inboxID: SessionMessageID
    selection?: ModelIntent1
    membership?: SessionEventInputMembership
    correctionSourceVersion?: 1
  }
}

export type V2EventDelegationParticipantAdded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "delegation.participant_added"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    delegationID: DelegationID
    participantID: DelegationParticipantID
    provider: string
    target: string
    role: ParticipantRole
    context: ParticipantContext
    phase: ParticipantPhase
    childSessionID?: SessionID
    executor?: SessionExecutorBinding1
    externalThreadID?: string
    timestamp: number
  }
}

export type SessionControllerChild = {
  kind: "child"
  metaAgentID: string
  rootSessionID: SessionID
  executor: SessionExecutorBinding
  source: SessionControllerSource
}

export type DelegationParticipantInfo = {
  id: DelegationParticipantID
  delegationID: DelegationID
  provider: string
  target: string
  role: ParticipantRole
  context: ParticipantContext
  phase: ParticipantPhase
  runtimeStatus?: ParticipantRuntimeStatus
  childSessionID?: SessionID
  executor?: SessionExecutorBinding
  externalThreadID?: string
  lastActivityAt: number | "Infinity" | "-Infinity" | "NaN"
  closedAt?: number | "Infinity" | "-Infinity" | "NaN"
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type ModelGroupRead = {
  targets: Array<ProviderDefinitionTargetRevision>
  definitions: Array<ModelGroupAuthored>
  effective: Array<ModelGroupCurrent>
  defaultSelection?: ModelSelection
}

export type SessionMessageCompaction =
  | SessionMessageCompactionRunning
  | SessionMessageCompactionCompleted
  | SessionMessageCompactionFailed

export type SessionIdentityModeDetailWork = {
  source: "work"
  contract: SessionIdentityWorkContract
  artifact: SessionIdentityWorkArtifact
}

export type CustomProfileInfo = {
  kind: "custom-profile"
  name: string
  description: string
  relativePath: string
  revision: string
  profile: CustomProfileProfile
  rawYaml?: string | null
}

export type CustomProfileProposalPending = {
  name: string
  description: string
  relativePath: string
  goal: string
  inputs: Array<string>
  deliverables: Array<string>
  acceptance: Array<string>
  draft: CustomProfileProposalDraft
  dependencies: Array<
    | {
        kind: "prompt"
        candidate: PromptAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "skill"
        candidate: SkillAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "command"
        candidate: CommandAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "agent"
        candidate: AgentAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "workflow"
        candidate: WorkflowAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "mcp"
        candidate: MCPAssetCandidate
        binding?: {
          serverName: string
          transport: "stdio" | "remote"
          command?: Array<string> | null
          url?: string | null
          credentialRef?: string | null
        } & { [x: string]: JsonValue }
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "plugin"
        candidate: PluginAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
  >
  pendingDependencies: Array<CustomProfileProposalPendingDependency>
  diagnostics: Array<CompositionDiagnostic>
  status: "pending"
}

export type CustomProfileCandidate = {
  name: string
  description: string
  relativePath: string
  profile: CustomProfileProfile
}

export type CompositionPlan = {
  version: 1 | 2
  digest: CompositionDigest
  executionDigest?: CompositionDigest
  valid: boolean
  input: CompositionTemporaryInput | CompositionProfileInput
  executionSource?: ExecutionSourceFrozenCompositionSource
  agent?: CompositionAgentInfo | null
  orchestrator?: AgentInfo
  agents?: Array<{
    id: string
    name: string
    description: string
    relativePath: string
    revision: string
    consumerKey?: string | null
  }> | null
  workflow?: CompositionWorkflowInfo | null | null
  commands?: Array<{
    name: string
    description: string
    relativePath: string
    revision: string
    target?: AssetPlacementTarget
    invocation?: string
    args?: string | null
    source?: string | null
  }>
  instructions: Array<CompositionInstruction>
  skills: Array<CompositionSkillInfo>
  capabilities: Array<CompositionCapabilityInfo>
  costPreview?: CompositionCostPreview | null
  mcp?: CompositionMcpPlan
  diagnostics: Array<CompositionDiagnostic>
  adoption?: CompositionAdoptionGrant
}

export type SessionTaskOperationNewRootTarget = {
  type: "new_root"
  mode: ProductMode
  location?: LocationRef
  agent?: AgentID
  model?: ModelSelection
  executorPreference?: SessionExecutorPreference
  composition?: CompositionTemporaryInput | CompositionProfileInput
  expectedPlanDigest?: CompositionDigest
  title?: string
}

export type ExecutionSourceSessionBindingsSnapshot = {
  sessionID: SessionID
  defaultSelection?: ExecutionSourceSelection
  bindings: Array<ExecutionSourceNativeBinding>
  receipts: Array<ExecutionSourceHandoffReceipt>
  executions: Array<ExecutionSourceExternalExecutionRecord>
}

export type SessionExternalExecutionUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_execution.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; execution: ExecutionSourceExternalExecutionRecord1 }
}

export type V2EventSessionExternalExecutionUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_execution.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: { sessionID: SessionID; execution: ExecutionSourceExternalExecutionRecord1 }
}

export type V2EventSessionGoalUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.goal.updated"
  location?: LocationPublicRef
  data: { sessionID: SessionID; goal: SessionGoalInfo1 }
}

export type SessionAttemptInfo = {
  ordinal: number
  attemptID: string
  agent: AgentID
  selection: ModelSelection
  behaviorDigest?: string
  groupMemberIndex?: number
  model: ModelRef
  apiModelID: string
  connection?: ModelSourceConnectionRef
  connectionAlias?: string
  sourceRevision?: string
  selectionRevision?: number
  step?: number
  logicalStepID?: SessionMessageID
  resultAnchorInputID?: SessionMessageID
  preparedDeployment?: SessionProviderContextProvenance
  quote: ModelSourceQuote
  quoteOrigin?: ModelSourceOrigin
  quota?: ModelSourceQuota
  goalRefs: Array<SessionGoalAttemptRef>
  transition: "initial" | "retry" | "fallback" | "continuation"
  reason?: SessionAttemptFailure
  inputEstimate?: SessionAttemptInputEstimate
  started: number
  observations: Array<SessionAttemptRecordedObservation>
  terminal?: SessionAttemptTerminal
}

export type ProviderDiscoveryManaged = {
  ref: ModelRef
  modelID: ModelID
  metadata: ModelSourceMetadata
  origins: ModelSourceOrigins
  seed?: ModelSourceSeed
  membership: "present" | "absent" | "unknown"
}

export type ConfigModel = {
  modelID?: ModelID
  family?: string
  name?: string
  compatibility?: ModelCompatibility
  package?: string
  settings?: ConfigModelSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: JsonValue }
  capabilities?: ConfigModelCapabilities
  variants?: Array<{
    id: string
    settings?: ConfigModelSettings
    headers?: { [x: string]: string }
    body?: { [x: string]: JsonValue }
  }>
  variantsMode?: "merge" | "replace"
  cost?: ConfigModelCost | Array<ConfigModelCost>
  quote?: ModelSourceQuote
  disabled?: boolean
  limit?: ConfigModelLimit
  seed?: ModelSourceSeed
}

export type SessionExternalMessageRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_message.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    messageID: SessionMessageID
    executionID: string
    agent: AgentID
    model: ModelRef
    executionMeta: ExecutionSourceAssistantExecutionMeta
    content: Array<SessionMessageAssistantContentEncoded>
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
    error?: SessionStructuredError
    completed?: number
    needsContinuation?: boolean
    inputMembership?: SessionEventInputMembership
  }
}

export type SessionMessageContentUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.message.content.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; messageID: SessionMessageID; content: Array<SessionMessageAssistantContentEncoded> }
}

export type V2EventSessionExternalMessageRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.external_message.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    messageID: SessionMessageID
    executionID: string
    agent: AgentID
    model: ModelRef
    executionMeta: ExecutionSourceAssistantExecutionMeta
    content: Array<SessionMessageAssistantContentEncoded>
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
    error?: SessionStructuredError
    completed?: number
    needsContinuation?: boolean
    inputMembership?: SessionEventInputMembership
  }
}

export type SessionCommunicationActor1 =
  | SessionCommunicationUserActor
  | SessionCommunicationToolActor
  | SessionCommunicationSystemActor

export type IntegrationMethod =
  | IntegrationOAuthMethod
  | IntegrationCommandMethod
  | IntegrationKeyMethod
  | IntegrationExternalMethod
  | IntegrationEnvMethod

export type V2EventFormCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.created"
  location?: LocationPublicRef
  data: { form: FormInfo1 }
}

export type SessionV1ToolState =
  | SessionV1ToolStatePending
  | SessionV1ToolStateRunning
  | SessionV1ToolStateCompleted
  | SessionV1ToolStateError

export type SessionV1ToolState1 =
  | SessionV1ToolStatePending
  | SessionV1ToolStateRunning1
  | SessionV1ToolStateCompleted1
  | SessionV1ToolStateError1

export type CompositionSnapshotDataV2 = {
  sourceLocation?: LocationRef
  adoptionReceipt?: { sessionID: SessionID; confirmationDigest: CompositionDigest }
  root?: CompositionBuiltinRoot | CompositionAssetRoot
  agents: Array<CompositionAgentInfo>
  orchestrator?: AgentInfo
  groupBehavior?: ModelGroupBehaviorSnapshot
  executors?: Array<CompositionSnapshotExecutorData>
  workflow?: CompositionWorkflowInfo | null | null
  bindings?: { [x: string]: CompositionSnapshotBindingData } | null
  maxConcurrency?: number
  commands?: Array<{
    name: string
    description: string
    relativePath: string
    revision: string
    target?: AssetPlacementTarget
    invocation?: string
    args?: string | null
    source?: string | null
  }>
  instructions: Array<CompositionInstruction>
  prompts: Array<CompositionSnapshotPromptData>
  skills: Array<CompositionSnapshotSkillData>
  tools: CompositionSnapshotToolInfo
  sdkSources?: Array<CompositionSnapshotProviderSDKSource>
  executionSource?: ExecutionSourceFrozenCompositionSource
  mcp?: CompositionSnapshotMcpInfo
}

export type SessionInboxUser = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "user"
  payload: SessionInboxUserPayload
  delivery: SessionInboxDelivery
}

export type SessionTaskOperationPrepared = {
  payload: SessionInboxUserPayload
  delivery: SessionInboxDelivery
  digest: SessionTaskOperationDigest
  reference?: SessionConsultationReference
}

export type SessionInboxCompaction = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "compaction"
  payload: SessionInboxCompactionPayload
  delivery: SessionInboxDelivery
}

export type TaskOperationReserved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.operation.reserved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    request: {
      operationID: SessionTaskOperationID
      inputID: SessionMessageID
      replacesOperationID?: SessionTaskOperationID
      taskID?: string
      expectedRevision?: number
      target: SessionTaskOperationTarget
      description?: string
      prompt: string
      files?: Array<PromptInputFileAttachment>
      reference?: { sourceSessionID: SessionID; boundary: SessionForkBoundary }
      delivery: SessionInboxDelivery
      resume: boolean
      background?: boolean
      acceptance?: SessionTaskAcceptance
    }
    source: SessionTaskOperationSource
    selection: { agent: AgentID; eventID?: EventID; seq: EventSeq; compositionDigest?: CompositionDigest }
    sourceLocation: LocationRef
    sourceMode: ProductMode
    targetSessionID: SessionID
    taskRevision?: number
    predecessorID?: SessionTaskOperationID
    goalRounds?: Array<SessionGoalRoundRef>
  }
}

export type V2EventTaskOperationReserved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.operation.reserved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    request: {
      operationID: SessionTaskOperationID
      inputID: SessionMessageID
      replacesOperationID?: SessionTaskOperationID
      taskID?: string
      expectedRevision?: number
      target: SessionTaskOperationTarget
      description?: string
      prompt: string
      files?: Array<PromptInputFileAttachment>
      reference?: { sourceSessionID: SessionID; boundary: SessionForkBoundary }
      delivery: SessionInboxDelivery
      resume: boolean
      background?: boolean
      acceptance?: SessionTaskAcceptance
    }
    source: SessionTaskOperationSource
    selection: { agent: AgentID; eventID?: EventID; seq: EventSeq; compositionDigest?: CompositionDigest }
    sourceLocation: LocationRef
    sourceMode: ProductMode
    targetSessionID: SessionID
    taskRevision?: number
    predecessorID?: SessionTaskOperationID
    goalRounds?: Array<SessionGoalRoundRef>
  }
}

export type V2EventScheduleRuleUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.rule.updated"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    rule: {
      id: ScheduleID
      sessionID: SessionID
      kind: ScheduleKind2
      content: string
      dueAt: number
      recurrence?: TaskRecurrence
      timezone: string
      target?: ScheduleTarget
      executionPolicy: { delivery: "queue" | "steer"; missed: "catch_up" | "skip"; acceptance?: SessionTaskAcceptance }
      sourceAgent?: AgentID
      taskID?: string
      revision: number
      status: ScheduleRuleStatus
      nextDueAt?: number
      activeOccurrenceID?: ScheduleOccurrenceID
      boundTargetSessionID?: SessionID
      error?: { code: string; message: string }
      createdAt: number
      updatedAt: number
    }
  }
}

export type V2EventScheduleOccurrenceUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.occurrence.updated"
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    occurrence: {
      id: ScheduleOccurrenceID
      scheduleID: ScheduleID
      sessionID: SessionID
      ruleRevision: number
      snapshot: {
        id: ScheduleID
        sessionID: SessionID
        kind: ScheduleKind2
        content: string
        dueAt: number
        recurrence?: TaskRecurrence
        timezone: string
        target?: ScheduleTarget
        executionPolicy: {
          delivery: "queue" | "steer"
          missed: "catch_up" | "skip"
          acceptance?: SessionTaskAcceptance
        }
        sourceAgent?: AgentID
        taskID?: string
        revision: number
        status: ScheduleRuleStatus
        nextDueAt?: number
        activeOccurrenceID?: ScheduleOccurrenceID
        boundTargetSessionID?: SessionID
        error?: { code: string; message: string }
        createdAt: number
        updatedAt: number
      }
      scheduledAt: number
      claimedAt: number
      claimOwner: string
      caughtUp: boolean
      missedUntil?: number
      status: ScheduleOccurrenceStatus
      cancelRequested?: boolean
      inputID: SessionMessageID
      operationID: SessionTaskOperationID
      targetSessionID?: SessionID
      taskID?: string
      taskRevision?: number
      admission?: {
        targetSessionID: SessionID
        inputID: SessionMessageID
        operationID: SessionTaskOperationID
        admittedAt: number
        taskID?: string
        taskRevision?: number
      }
      actorAgent?: AgentID
      receipt?: {
        delegationID: DelegationID
        turnID: DelegationTurnID
        participantID: DelegationParticipantID
        deliveryOrigin: string
        senderParticipantID: DelegationParticipantID
        attempt: number
        childSessionID: SessionID
        inputID: SessionMessageID
      }
      deliveryKey?: string
      legacyDelivery?: boolean
      legacyClaim?: { owner?: string; expiresAt?: number; attempts: number; nextAttemptAt?: number }
      goalID?: string
      roundID?: string
      goalInputID?: SessionMessageID
      result?: {
        sessionID: SessionID
        inputID: SessionMessageID
        messageIDs?: Array<SessionMessageID>
        sharedInputs?: Array<SessionMessageID>
        resultEventID?: EventID
        text?: string
        digest?: SessionTaskOperationDigest
        verification?: {
          status: "passed" | "failed" | "missing_evidence"
          claims: Array<SessionTaskVerificationClaim>
          compositionDigest?: CompositionDigest
        }
      }
      output?: string
      sourceSettlement?: "pending" | "completed" | "conflict" | "cancelled" | "unavailable"
      error?: { code: string; message: string }
      completedAt?: number
      createdAt: number
      updatedAt: number
    }
  }
}

export type V2EventScheduleRuleCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.rule.created"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    rule: {
      id: ScheduleID
      sessionID: SessionID
      kind: ScheduleKind2
      content: string
      dueAt: number
      recurrence?: TaskRecurrence
      timezone: string
      target?: ScheduleTarget
      executionPolicy: { delivery: "queue" | "steer"; missed: "catch_up" | "skip"; acceptance?: SessionTaskAcceptance }
      sourceAgent?: AgentID
      taskID?: string
      revision: number
      status: ScheduleRuleStatus
      nextDueAt?: number
      activeOccurrenceID?: ScheduleOccurrenceID
      boundTargetSessionID?: SessionID
      error?: { code: string; message: string }
      createdAt: number
      updatedAt: number
    }
  }
}

export type V2EventScheduleOccurrenceClaimed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.occurrence.claimed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    occurrence: {
      id: ScheduleOccurrenceID
      scheduleID: ScheduleID
      sessionID: SessionID
      ruleRevision: number
      snapshot: {
        id: ScheduleID
        sessionID: SessionID
        kind: ScheduleKind2
        content: string
        dueAt: number
        recurrence?: TaskRecurrence
        timezone: string
        target?: ScheduleTarget
        executionPolicy: {
          delivery: "queue" | "steer"
          missed: "catch_up" | "skip"
          acceptance?: SessionTaskAcceptance
        }
        sourceAgent?: AgentID
        taskID?: string
        revision: number
        status: ScheduleRuleStatus
        nextDueAt?: number
        activeOccurrenceID?: ScheduleOccurrenceID
        boundTargetSessionID?: SessionID
        error?: { code: string; message: string }
        createdAt: number
        updatedAt: number
      }
      scheduledAt: number
      claimedAt: number
      claimOwner: string
      caughtUp: boolean
      missedUntil?: number
      status: ScheduleOccurrenceStatus
      cancelRequested?: boolean
      inputID: SessionMessageID
      operationID: SessionTaskOperationID
      targetSessionID?: SessionID
      taskID?: string
      taskRevision?: number
      admission?: {
        targetSessionID: SessionID
        inputID: SessionMessageID
        operationID: SessionTaskOperationID
        admittedAt: number
        taskID?: string
        taskRevision?: number
      }
      actorAgent?: AgentID
      receipt?: {
        delegationID: DelegationID
        turnID: DelegationTurnID
        participantID: DelegationParticipantID
        deliveryOrigin: string
        senderParticipantID: DelegationParticipantID
        attempt: number
        childSessionID: SessionID
        inputID: SessionMessageID
      }
      deliveryKey?: string
      legacyDelivery?: boolean
      legacyClaim?: { owner?: string; expiresAt?: number; attempts: number; nextAttemptAt?: number }
      goalID?: string
      roundID?: string
      goalInputID?: SessionMessageID
      result?: {
        sessionID: SessionID
        inputID: SessionMessageID
        messageIDs?: Array<SessionMessageID>
        sharedInputs?: Array<SessionMessageID>
        resultEventID?: EventID
        text?: string
        digest?: SessionTaskOperationDigest
        verification?: {
          status: "passed" | "failed" | "missing_evidence"
          claims: Array<SessionTaskVerificationClaim>
          compositionDigest?: CompositionDigest
        }
      }
      output?: string
      sourceSettlement?: "pending" | "completed" | "conflict" | "cancelled" | "unavailable"
      error?: { code: string; message: string }
      completedAt?: number
      createdAt: number
      updatedAt: number
    }
  }
}

export type V2EventScheduleRuleChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "schedule.rule.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    scheduleID: ScheduleID
    revision: number
    change: {
      content?: string
      dueAt?: number
      recurrence?: TaskRecurrence | null
      timezone?: string
      target?: ScheduleTarget | null
      executionPolicy?: { delivery: "queue" | "steer"; missed: "catch_up" | "skip"; acceptance?: SessionTaskAcceptance }
      status?: ScheduleRuleStatus
      nextDueAt?: number | null
      activeOccurrenceID?: ScheduleOccurrenceID | null
      boundTargetSessionID?: SessionID | null
      taskID?: string | null
      error?: { code: string; message: string } | null
    }
  }
}

export type SessionController1 = SessionControllerRoot | SessionControllerChild1

export type TaskOperationChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.operation.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    operationID: SessionTaskOperationID
    change: {
      phase?: SessionTaskOperationPhase
      taskID?: string
      taskRevision?: number
      targetSessionID?: SessionID
      prepared?: {
        payload: SessionInboxUserPayload1
        delivery: SessionInboxDelivery
        digest: SessionTaskOperationDigest
        reference?: SessionConsultationReference
      }
      result?: {
        sessionID: SessionID
        inputID: SessionMessageID
        messageIDs?: Array<SessionMessageID>
        sharedInputs?: Array<SessionMessageID>
        resultEventID?: EventID
        text?: string
        digest?: SessionTaskOperationDigest
        verification?: {
          status: "passed" | "failed" | "missing_evidence"
          claims: Array<SessionTaskVerificationClaim>
          compositionDigest?: CompositionDigest
        }
      }
      consumers?: Array<{
        consumerSessionID: SessionID
        assistantMessageID: SessionMessageID
        eventID: EventID
        resultDigest: SessionTaskOperationDigest
      }>
      error?: { code: string; message: string } | null
      cancelIntent?: boolean
    }
  }
}

export type V2EventTaskOperationChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "task.operation.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    operationID: SessionTaskOperationID
    change: {
      phase?: SessionTaskOperationPhase
      taskID?: string
      taskRevision?: number
      targetSessionID?: SessionID
      prepared?: {
        payload: SessionInboxUserPayload1
        delivery: SessionInboxDelivery
        digest: SessionTaskOperationDigest
        reference?: SessionConsultationReference
      }
      result?: {
        sessionID: SessionID
        inputID: SessionMessageID
        messageIDs?: Array<SessionMessageID>
        sharedInputs?: Array<SessionMessageID>
        resultEventID?: EventID
        text?: string
        digest?: SessionTaskOperationDigest
        verification?: {
          status: "passed" | "failed" | "missing_evidence"
          claims: Array<SessionTaskVerificationClaim>
          compositionDigest?: CompositionDigest
        }
      }
      consumers?: Array<{
        consumerSessionID: SessionID
        assistantMessageID: SessionMessageID
        eventID: EventID
        resultDigest: SessionTaskOperationDigest
      }>
      error?: { code: string; message: string } | null
      cancelIntent?: boolean
    }
  }
}

export type SessionInboxItem =
  | { type: "user"; payload: SessionInboxUserPayload1; delivery: SessionInboxDelivery }
  | { type: "synthetic"; payload: SessionInboxSyntheticPayload1; delivery: SessionInboxDelivery }
  | { type: "compaction"; payload: SessionInboxCompactionPayload1; delivery: SessionInboxDelivery }
  | { type: "move"; payload: SessionInboxMovePayload1; delivery: SessionInboxDelivery }

export type SessionController = SessionControllerRoot | SessionControllerChild

export type DelegationLegacyState = {
  delegation: DelegationInfo
  participants: Array<DelegationParticipantInfo>
  turns: Array<DelegationTurnInfo>
  softExpired: boolean
  deliveries?: Array<DelegationDeliveryInfo>
  reviews?: Array<DelegationReviewRecord>
  revisions?: Array<DelegationRevisionRecord>
  archivedFrom?: "completed" | "cancelled"
  barrier?: DelegationBarrier
}

export type ModelGroupSaveResult = {
  groupID: ModelGroupID
  definition: ProviderDefinitionDefinitionResult
  readback?: ModelGroupRead
}

export type ModelGroupRemoveResult = {
  groupID: ModelGroupID
  definition: ProviderDefinitionDefinitionResult
  inherited: Array<ProviderDefinitionSource>
  readback?: ModelGroupRead
}

export type SessionIdentityModeDetail =
  | SessionIdentityModeDetailCoding
  | SessionIdentityModeDetailChat
  | SessionIdentityModeDetailWork
  | SessionIdentityModeDetailAssistant
  | SessionIdentityModeDetailCustom

export type CustomProfileProposalReady = {
  name: string
  description: string
  relativePath: string
  goal: string
  inputs: Array<string>
  deliverables: Array<string>
  acceptance: Array<string>
  draft: CustomProfileProposalDraft
  dependencies: Array<
    | {
        kind: "prompt"
        candidate: PromptAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "skill"
        candidate: SkillAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "command"
        candidate: CommandAssetCandidate
        scope: AssetPlacementScope
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "agent"
        candidate: AgentAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "workflow"
        candidate: WorkflowAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "mcp"
        candidate: MCPAssetCandidate
        binding?: {
          serverName: string
          transport: "stdio" | "remote"
          command?: Array<string> | null
          url?: string | null
          credentialRef?: string | null
        } & { [x: string]: JsonValue }
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
    | {
        kind: "plugin"
        candidate: PluginAssetCandidate
        source: CustomProfileProposalSource
        consumer?: string
        root?: boolean
      }
  >
  pendingDependencies: Array<CustomProfileProposalPendingDependency>
  diagnostics: Array<CompositionDiagnostic>
  status: "ready"
  candidate: CustomProfileCandidate
  plan: CompositionPlan
  proposed: {
    relativePath: string
    exists: boolean
    revision: string | null
    nameConflict: boolean
    pathConflict: boolean
  }
}

export type ScheduleNewOnceTarget = { policy: "new_once"; template: SessionTaskOperationNewRootTarget }

export type ScheduleNewTarget = { policy: "new"; template: SessionTaskOperationNewRootTarget }

export type SessionTaskOperationTarget1 = SessionTaskOperationNewRootTarget | SessionTaskOperationExistingRootTarget

export type SessionMessageAssistant = {
  id: SessionMessageID
  origin?: SessionMessageOrigin
  metadata?: { [x: string]: JsonValue }
  time: { created: number; streamed?: number; completed?: number }
  type: "assistant"
  agent: AgentID
  model: ModelRef
  executionMeta?: ExecutionSourceAssistantExecutionMeta
  attempts?: Array<SessionAttemptInfo>
  unknownPriceAttempts?: number
  missingUsageAttempts?: number
  content: Array<SessionMessageAssistantText | SessionMessageAssistantReasoning | SessionMessageAssistantTool>
  snapshot?: { start?: SnapshotID; end?: SnapshotID; files?: Array<RelativePath> }
  finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
  needsContinuation?: boolean
  completion?: { id: EventID; seq: EventSeq }
  rawFinish?: string
  providerState?: SessionMessageProviderState
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
  error?: SessionStructuredError
  retry?: SessionMessageAssistantRetry
}

export type ProviderDiscoveryRead = {
  status: ProviderDiscoveryStatus
  inventory?: ProviderDiscoveryInventory
  candidates: Array<{
    id: ModelID
    metadata: ModelSourceMetadata
    managedRefs: Array<ModelRef>
    membership: "present" | "absent" | "unknown"
  }>
  managed: Array<ProviderDiscoveryManaged>
}

export type ConfigProviderConnection = {
  modelsMode?: "inherit" | "explicit"
  models?: { [x: string]: ConfigModel }
  disabled?: boolean
  discovery?: ModelSourceDiscovery
  adoption?: ConfigProviderAdoption
}

export type SessionCommunicationReceipt = {
  id: SessionCommunicationID
  actor: SessionCommunicationActor1
  contentSource: SessionCommunicationContentSource
  targetSessionID: SessionID
  replyTo?: SessionCommunicationID
  body: SessionCommunicationBodyRef
  requestDigest: SessionCommunicationDigest
  delivery: "queue" | "steer"
  trigger: boolean
  createdAt: number
  text: string
  state: SessionCommunicationState
  admission: "admitted" | "retained" | "suppressed"
  wake: "requested" | "not_requested" | "suppressed"
}

export type SessionCommunicationMessage = {
  id: SessionCommunicationID
  actor: SessionCommunicationActor1
  contentSource: SessionCommunicationContentSource
  targetSessionID: SessionID
  replyTo?: SessionCommunicationID
  body: SessionCommunicationBodyRef
  requestDigest: SessionCommunicationDigest
  delivery: "queue" | "steer"
  trigger: boolean
  createdAt: number
  text: string
  state: SessionCommunicationState
}

export type IntegrationInfo = {
  id: IntegrationID
  name: string
  metadata?: { [x: string]: any }
  methods: Array<IntegrationMethod>
  connections: Array<ConnectionInfo>
}

export type SessionV1ToolPart = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "tool"
  callID: string
  tool: string
  state: SessionV1ToolState
  metadata?: { [x: string]: any } | null
}

export type SessionV1ToolPart1 = {
  id: SessionV1PartID
  sessionID: SessionID
  messageID: SessionV1MessageID
  type: "tool"
  callID: string
  tool: string
  state: SessionV1ToolState1
  metadata?: { [x: string]: any } | undefined
}

export type CompositionSnapshotV2 = {
  version: 2
  digest: CompositionDigest
  sessionID?: string
  profilePath?: string
  profileRevision?: string
  createdAt: number
  data: CompositionSnapshotDataV2
}

export type SessionConsultationAdmission =
  | { state: "pending"; input: SessionInboxUser }
  | { state: "promoted"; input: SessionMessageUser }
  | { state: "cancelled"; id: SessionMessageID }

export type SessionInboxInfo = SessionInboxUser | SessionInboxSynthetic | SessionInboxCompaction | SessionInboxMove

export type SessionCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.created"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    projectID: ProjectID
    location: LocationRef
    subpath?: RelativePath
    parentID?: SessionID
    mode?: ProductMode
    presetCategoryId?: WorkPresetCategory
    workContract?: WorkContractSnapshot1
    assistantContract?: AssistantContractSummary
    slug: string
    title?: string
    agent?: AgentID
    model?: ModelSelection2
    modelBindings?: { [x: ProviderID]: ModelSourceConnectionRef }
    executionSource?: ExecutionSourceSelection2
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
    controller?: SessionController1
    executorPreference?: SessionExecutorPreference1
    metadata?: SessionMetadata
    permissions?: PermissionRuleset
    consultation?: { firstMessageID: SessionMessageID; reference: SessionConsultationReference }
    version: string
  }
}

export type SessionForked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.forked"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    parentID: SessionID
    boundary: SessionForkBoundary
    child?: boolean
    agent?: AgentID
    instructions?: { [x: InstructionKey]: InstructionHash }
    controller?: SessionController1
    model?: ModelSelection2
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
    executorPreference?: SessionExecutorPreference1
    instructionEntries?: InstructionEntrySnapshot
    presetCategoryId?: WorkPresetCategory
    workContract?: WorkContractSnapshot1
    assistantContract?: AssistantContractSummary
  }
}

export type V2EventSessionCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.created"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    projectID: ProjectID
    location: LocationRef
    subpath?: RelativePath
    parentID?: SessionID
    mode?: ProductMode
    presetCategoryId?: WorkPresetCategory
    workContract?: WorkContractSnapshot1
    assistantContract?: AssistantContractSummary
    slug: string
    title?: string
    agent?: AgentID
    model?: ModelSelection2
    modelBindings?: { [x: ProviderID]: ModelSourceConnectionRef }
    executionSource?: ExecutionSourceSelection2
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
    controller?: SessionController1
    executorPreference?: SessionExecutorPreference1
    metadata?: SessionMetadata
    permissions?: PermissionRuleset
    consultation?: { firstMessageID: SessionMessageID; reference: SessionConsultationReference }
    version: string
  }
}

export type V2EventSessionForked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.forked"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    parentID: SessionID
    boundary: SessionForkBoundary
    child?: boolean
    agent?: AgentID
    instructions?: { [x: InstructionKey]: InstructionHash }
    controller?: SessionController1
    model?: ModelSelection2
    groupBehavior?: {
      groupID: ModelGroupID
      members: Array<ModelGroupMember>
      strategy: ModelGroupStrategy
      affinity: "turn" | "session" | "off"
      behaviorDigest: string
    }
    executorPreference?: SessionExecutorPreference1
    instructionEntries?: InstructionEntrySnapshot
    presetCategoryId?: WorkPresetCategory
    workContract?: WorkContractSnapshot1
    assistantContract?: AssistantContractSummary
  }
}

export type SessionInboxEnqueued = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.enqueued"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    inboxID: SessionMessageID
    item: SessionInboxItem
    operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
    communication?: {
      id: SessionCommunicationID
      actor: SessionCommunicationActor
      contentSource: {
        sessionID: SessionID
        scope: "text" | "reference" | "output" | "full" | "result"
        result_source?: { messageID: SessionMessageID; id: string }
        basis?: "summary" | "summary_partial" | "original"
      }
      targetSessionID: SessionID
      replyTo?: SessionCommunicationID
      body: { sessionID: SessionID; inputID: SessionMessageID; digest: SessionCommunicationDigest }
      requestDigest: SessionCommunicationDigest
      delivery: "queue" | "steer"
      trigger: boolean
      createdAt: number
    }
    consultation?: { sourceSessionID: SessionID; firstMessageID: SessionMessageID }
  }
}

export type V2EventSessionInboxEnqueued = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.enqueued"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationPublicRef
  data: {
    sessionID: SessionID
    inboxID: SessionMessageID
    item: SessionInboxItem
    operation?: { sourceSessionID: SessionID; operationID: SessionTaskOperationID }
    communication?: {
      id: SessionCommunicationID
      actor: SessionCommunicationActor
      contentSource: {
        sessionID: SessionID
        scope: "text" | "reference" | "output" | "full" | "result"
        result_source?: { messageID: SessionMessageID; id: string }
        basis?: "summary" | "summary_partial" | "original"
      }
      targetSessionID: SessionID
      replyTo?: SessionCommunicationID
      body: { sessionID: SessionID; inputID: SessionMessageID; digest: SessionCommunicationDigest }
      requestDigest: SessionCommunicationDigest
      delivery: "queue" | "steer"
      trigger: boolean
      createdAt: number
    }
    consultation?: { sourceSessionID: SessionID; firstMessageID: SessionMessageID }
  }
}

export type SessionInfo = {
  id: SessionID
  parentID?: SessionID
  fork?: { sessionID: SessionID; boundary: SessionForkBoundary }
  projectID: ProjectID
  mode?: ProductMode
  attended?: boolean
  permissionTier?: PermissionTier
  presetCategoryId?: WorkPresetCategory
  workContract?: WorkContractSnapshot
  assistantContract?: AssistantContractSummary
  workReview?: WorkReviewReview
  workSummary?: SessionWorkSummary
  agent?: AgentID
  model?: ModelSelection
  selectionRevision?: number
  modelBindings?: { [x: ProviderID]: ModelSourceConnectionRef }
  executionSource?: ExecutionSourceSelection
  requiresAdoptionConfirmation?: boolean
  controller?: SessionController
  executorPreference?: SessionExecutorPreference
  cost: MoneyUSD
  tokens: TokenUsageInfo
  unknownPriceAttempts?: number
  missingUsageAttempts?: number
  outcome?: "succeeded" | "failed" | "interrupted"
  time: { created: number; updated: number; message?: number; idle?: number; viewed?: number; archived?: number }
  title?: string
  subpath?: RelativePath
  metadata?: SessionMetadata
  permissions?: PermissionRuleset
  revert?: SessionRevert
  location: LocationPublicRef
}

export type SessionInfo1 = {
  id: SessionID
  parentID?: SessionID
  fork?: { sessionID: SessionID; boundary: SessionForkBoundary }
  projectID: ProjectID
  mode?: ProductMode
  attended?: boolean
  permissionTier?: PermissionTier
  presetCategoryId?: WorkPresetCategory
  workContract?: WorkContractSnapshot
  assistantContract?: AssistantContractSummary
  workReview?: WorkReviewReview
  workSummary?: SessionWorkSummary
  agent?: AgentID
  model?: ModelSelection
  selectionRevision?: number
  modelBindings?: { [x: ProviderID]: ModelSourceConnectionRef }
  executionSource?: ExecutionSourceSelection
  requiresAdoptionConfirmation?: boolean
  controller?: SessionController
  executorPreference?: SessionExecutorPreference
  cost: MoneyUSD
  tokens: TokenUsageInfo
  unknownPriceAttempts?: number
  missingUsageAttempts?: number
  outcome?: "succeeded" | "failed" | "interrupted"
  time: { created: number; updated: number; message?: number; idle?: number; viewed?: number; archived?: number }
  title?: string
  location: LocationRef
  subpath?: RelativePath
  metadata?: SessionMetadata
  permissions?: PermissionRuleset
  revert?: SessionRevert
}

export type MetaAgentRead = {
  owner?: MetaAgentInfo
  controller?: SessionController
  sessions: Array<MetaAgentAttachedSession>
  stats?: MetaAgentStats
}

export type SessionIdentityModeDetailAvailabilityReady = { status: "ready"; detail: SessionIdentityModeDetail }

export type ScheduleTarget2 =
  | ScheduleExistingTarget
  | ScheduleNewOnceTarget
  | ScheduleNewTarget
  | ScheduleGoalTarget
  | ScheduleLegacyChildTarget

export type SessionTaskOperationRequest = {
  operationID: SessionTaskOperationID
  inputID: SessionMessageID
  replacesOperationID?: SessionTaskOperationID
  taskID?: string
  expectedRevision?: number
  target: SessionTaskOperationTarget1
  description?: string
  prompt: string
  files?: Array<PromptInputFileAttachment>
  reference?: SessionTaskOperationReference
  delivery: SessionInboxDelivery
  resume: boolean
  background?: boolean
  acceptance?: SessionTaskAcceptance
}

export type SessionMessageInfo =
  | SessionMessageAgentSelected
  | SessionMessageModelSelected
  | SessionMessageLocationSwitched
  | SessionMessageUser
  | SessionMessageSynthetic
  | SessionMessageSystem
  | SessionMessageSkill
  | SessionMessageShell
  | SessionMessageAssistant
  | SessionMessageCompaction
  | SessionMessageIdle

export type ConfigProvider = {
  canonical?: ProviderID
  name?: string
  env?: Array<string>
  package?: string
  disabled?: boolean
  adoption?: ConfigProviderAdoption
  discovery?: ModelSourceDiscovery
  settings?: ConfigProviderSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: JsonValue }
  models?: { [x: string]: ConfigModel }
  connections?: { [x: string]: ConfigProviderConnection }
}

export type SessionCommunicationPage = {
  items: Array<SessionCommunicationMessage>
  next?: string
  capability: SessionCommunicationCapability
}

export type SessionV1Part =
  | SessionV1TextPart
  | SessionV1SubtaskPart
  | SessionV1ReasoningPart
  | SessionV1FilePart
  | SessionV1ToolPart
  | SessionV1StepStartPart
  | SessionV1StepFinishPart
  | SessionV1SnapshotPart
  | SessionV1PatchPart
  | SessionV1AgentPart
  | SessionV1RetryPart
  | SessionV1CompactionPart

export type SessionV1Part1 =
  | SessionV1TextPart1
  | SessionV1SubtaskPart1
  | SessionV1ReasoningPart1
  | SessionV1FilePart1
  | SessionV1ToolPart1
  | SessionV1StepStartPart1
  | SessionV1StepFinishPart1
  | SessionV1SnapshotPart
  | SessionV1PatchPart
  | SessionV1AgentPart1
  | SessionV1RetryPart1
  | SessionV1CompactionPart1

export type SessionConsultationRead = {
  reference: SessionConsultationReference
  admission: { state: "reserved"; id: SessionMessageID } | SessionConsultationAdmission
}

export type SessionEventDurable =
  | SessionCreated
  | SessionAgentSelected
  | SessionModelSelected
  | SessionModelBindingSelected
  | SessionExecutorSelected
  | SessionExecutionSourceSelected
  | SessionNativeBindingRecorded
  | SessionHandoffReceiptRecorded
  | SessionExternalExecutionUpdated
  | SessionExternalMessageStarted
  | SessionExternalMessageRecorded
  | SessionMoved
  | SessionRenamed
  | SessionMetadataUpdated
  | SessionPermissions
  | SessionViewed
  | SessionDeleted
  | SessionForked
  | SessionInboxDelivered
  | SessionInboxEnqueued
  | SessionInboxCancelled
  | SessionInboxDeliveryChanged
  | SessionExecutionStarted
  | SessionExecutionSucceeded
  | SessionExecutionFailed
  | SessionExecutionInterrupted
  | SessionInstructionsUpdated
  | SessionSynthetic
  | SessionSkillActivated
  | SessionShellStarted
  | SessionShellEnded
  | SessionAttemptStarted
  | SessionAttemptObserved
  | SessionAttemptEnded
  | SessionStepStarted
  | SessionStepStreamed
  | SessionStepEnded
  | SessionStepCompleted
  | SessionStepFailed
  | SessionTextStarted
  | SessionTextEnded
  | SessionReasoningStarted
  | SessionReasoningEnded
  | SessionToolInputStarted
  | SessionToolInputEnded
  | SessionToolCalled
  | SessionToolSuccess
  | SessionToolFailed
  | SessionRetryScheduled
  | SessionCompactionStarted
  | SessionCompactionEnded
  | SessionCompactionFailed
  | SessionRevertStaged
  | SessionRevertCleared
  | SessionRevertCommitted
  | SessionNextVerifyStarted
  | SessionNextVerifyPassed
  | SessionNextVerifyFailed
  | SessionUsageRecorded
  | SessionMessageContentUpdated

export type V2Event =
  | V2EventLocationShutdown
  | V2EventModelsDevRefreshed
  | V2EventCredentialUpdated
  | V2EventCredentialSwitched
  | V2EventIntegrationUpdated
  | V2EventProviderUpdated
  | V2EventProviderDiscoveryUpdated
  | V2EventModelUpdated
  | V2EventAgentUpdated
  | V2EventSessionCreated
  | V2EventSessionAgentSelected
  | V2EventSessionModelSelected
  | V2EventSessionModelBindingSelected
  | V2EventSessionExecutorSelected
  | V2EventSessionExecutionSourceSelected
  | V2EventSessionNativeBindingRecorded
  | V2EventSessionHandoffReceiptRecorded
  | V2EventSessionExternalExecutionUpdated
  | V2EventSessionExternalMessageStarted
  | V2EventSessionExternalMessageRecorded
  | V2EventSessionMoved
  | V2EventSessionRenamed
  | V2EventSessionMetadataUpdated
  | V2EventSessionPermissions
  | V2EventSessionViewed
  | V2EventSessionUsageUpdated
  | V2EventSessionDeleted
  | V2EventSessionForked
  | V2EventSessionInboxDelivered
  | V2EventSessionInboxEnqueued
  | V2EventSessionInboxCancelled
  | V2EventSessionInboxDeliveryChanged
  | V2EventSessionExecutionStarted
  | V2EventSessionExecutionSucceeded
  | V2EventSessionExecutionFailed
  | V2EventSessionExecutionInterrupted
  | V2EventSessionInstructionsUpdated
  | V2EventSessionSynthetic
  | V2EventSessionSkillActivated
  | V2EventSessionShellStarted
  | V2EventSessionShellEnded
  | V2EventSessionAttemptStarted
  | V2EventSessionAttemptObserved
  | V2EventSessionAttemptEnded
  | V2EventSessionStepStarted
  | V2EventSessionStepStreamed
  | V2EventSessionStepEnded
  | V2EventSessionStepCompleted
  | V2EventSessionStepFailed
  | V2EventSessionTextStarted
  | V2EventSessionTextDelta
  | V2EventSessionTextEnded
  | V2EventSessionReasoningStarted
  | V2EventSessionReasoningDelta
  | V2EventSessionReasoningEnded
  | V2EventSessionToolInputStarted
  | V2EventSessionToolInputDelta
  | V2EventSessionToolInputEnded
  | V2EventSessionToolCalled
  | V2EventSessionToolProgress
  | V2EventSessionToolSuccess
  | V2EventSessionToolFailed
  | V2EventSessionRetryScheduled
  | V2EventSessionCompactionStarted
  | V2EventSessionCompactionDelta
  | V2EventSessionCompactionEnded
  | V2EventSessionCompactionFailed
  | V2EventSessionRevertStaged
  | V2EventSessionRevertCleared
  | V2EventSessionRevertCommitted
  | V2EventSessionNextVerifyStarted
  | V2EventSessionNextVerifyPassed
  | V2EventSessionNextVerifyFailed
  | V2EventSessionGoalUpdated
  | V2EventScheduleUpdated
  | V2EventScheduleDelivered
  | V2EventScheduleDeliveryRead
  | V2EventScheduleRuleUpdated
  | V2EventScheduleOccurrenceUpdated
  | V2EventScheduleRuleCreated
  | V2EventScheduleRuleChanged
  | V2EventScheduleOccurrenceClaimed
  | V2EventScheduleOccurrenceChanged
  | V2EventFilesystemChanged
  | V2EventReferenceUpdated
  | V2EventPermissionAsked
  | V2EventPermissionReplied
  | V2EventPluginUpdated
  | V2EventProjectUpdated
  | V2EventWorktreeUpdated
  | V2EventWorktreeResolved
  | V2EventCommandUpdated
  | V2EventConfigUpdated
  | V2EventSkillUpdated
  | V2EventPtyCreated
  | V2EventPtyUpdated
  | V2EventPtyExited
  | V2EventPtyDeleted
  | V2EventPersistentPtyAdded
  | V2EventPersistentPtyRemoved
  | V2EventShellCreated
  | V2EventShellExited
  | V2EventShellDeleted
  | V2EventFormCreated
  | V2EventFormReplied
  | V2EventFormCancelled
  | V2EventWorkflowRunUpdated
  | V2EventDelegationCreated
  | V2EventDelegationParticipantAdded
  | V2EventDelegationParticipantBound
  | V2EventDelegationParticipantInterrupted
  | V2EventDelegationParticipantClosed
  | V2EventDelegationTurnAdmitted
  | V2EventDelegationTurnAppended
  | V2EventDelegationDeliveryAdmitted
  | V2EventDelegationDeliveryStarted
  | V2EventDelegationDeliveryCompleted
  | V2EventDelegationDeliveryFailed
  | V2EventDelegationDeliveryCancelled
  | V2EventDelegationDeliveryRecoveryRequired
  | V2EventDelegationRevisionRecorded
  | V2EventDelegationReviewApproved
  | V2EventDelegationReviewChangesRequested
  | V2EventDelegationReviewRejected
  | V2EventDelegationRejectionRetracted
  | V2EventDelegationClosing
  | V2EventDelegationCompleted
  | V2EventDelegationCancelled
  | V2EventDelegationArchived
  | V2EventDelegationUnarchived
  | V2EventDelegationForked
  | V2EventTaskUpdated
  | V2EventTodoUpdated
  | V2EventTaskProgress
  | V2EventTaskOperationReserved
  | V2EventTaskOperationChanged
  | V2EventExecutionSourceCatalogChanged
  | V2EventExecutionSourceSettingsChanged
  | V2EventWebsearchUpdated
  | V2EventSessionStatusUpdated
  | V2EventSessionIdle
  | V2EventTuiPromptAppend
  | V2EventTuiCommandExecute
  | V2EventTuiToastShow
  | V2EventTuiSessionSelect
  | V2EventInstallationUpdated
  | V2EventInstallationUpdateAvailable
  | V2EventVcsBranchUpdated
  | V2EventMcpStatusChanged
  | V2EventMcpResourcesChanged
  | V2EventRpc
  | V2EventServerConnected

export type SessionsResponse = {
  data: Array<SessionInfo>
  cursor: { previous?: SessionsCursor | null; next?: SessionsCursor | null }
}

export type SessionConsultationData = {
  session: SessionInfo
  reference: SessionConsultationReference
  admission: SessionConsultationAdmission
}

export type CompositionStartResponse = {
  session: SessionInfo1
  snapshot: CompositionSnapshotV1 | CompositionSnapshotV2
}

export type SessionIdentityModeDetailAvailability =
  | SessionIdentityModeDetailAvailabilityReady
  | SessionIdentityModeDetailAvailabilityMissing

export type ScheduleRule = {
  id: ScheduleID
  sessionID: SessionID
  kind: ScheduleKind2
  content: string
  dueAt: number | "Infinity" | "-Infinity" | "NaN"
  recurrence?: TaskRecurrence
  timezone: string
  target?: ScheduleTarget2
  executionPolicy: ScheduleExecutionPolicy
  sourceAgent?: AgentID
  taskID?: string
  revision: number
  status: ScheduleRuleStatus
  nextDueAt?: number | "Infinity" | "-Infinity" | "NaN"
  activeOccurrenceID?: ScheduleOccurrenceID
  boundTargetSessionID?: SessionID
  error?: ScheduleErrorInfo
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type SessionTaskOperationInfo = {
  sourceSessionID: SessionID
  sourceLocation: LocationRef
  sourceMode: ProductMode
  operationID: SessionTaskOperationID
  taskID?: string
  taskRevision?: number
  inputID: SessionMessageID
  targetSessionID?: SessionID
  requestDigest: SessionTaskOperationDigest
  request: SessionTaskOperationRequest
  source: SessionTaskOperationSource1
  selection: SessionTaskOperationSelection
  reservationSeq?: EventSeq
  goalRounds?: Array<SessionGoalRoundRef>
  phase: SessionTaskOperationPhase
  cancelIntent: boolean
  predecessorID?: SessionTaskOperationID
  prepared?: SessionTaskOperationPrepared
  admission?: SessionTaskOperationAdmission
  result?: SessionTaskOperationResultRef
  consumers?: Array<SessionTaskOperationConsumer>
  sourceSettlement?: "pending" | "settled" | "conflict"
  error?: SessionTaskOperationError
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type SessionTransferData = { info: SessionInfo; messages: Array<SessionMessageInfo> }

export type SessionMessagesResponse = {
  data: Array<SessionMessageInfo>
  cursor: { previous?: string | null; next?: string | null }
}

export type ProviderDefinitionInfo = {
  providerID: ProviderID
  source: ProviderDefinitionSource
  target?: ProviderDefinitionTargetRevision
  definition: ConfigProvider
  redactedPaths: Array<Array<string>>
  inherited: Array<ProviderDefinitionSource>
  connections: Array<ConnectionInfo>
  activeConnection?: ConnectionInfo
  delegatedModelIDs?: Array<ModelID>
}

export type ConfigInfo = {
  $schema?: string
  shell?: string
  model?:
    | string
    | string
    | { providerID: string; model: string; variant?: string; connection?: ModelSourceConnectionRef }
    | { type: "group"; groupID: ModelGroupID }
  delegated_cli_model?: ConfigDelegatedModel | null
  modelGroups?: { [x: ModelGroupID]: ModelGroupDefinition }
  default_agent?: string
  update?: "disable" | "notify" | "auto"
  share?: "manual" | "auto" | "disabled"
  enterprise?: { url?: string }
  username?: string
  permissions?: PermissionRuleset
  agents?: { [x: string]: ConfigAgent }
  cli_agents?: { [x: string]: ConfigV2CliAgent }
  subagent_attended_default?: boolean
  snapshots?: boolean
  watcher?: ConfigWatcher
  formatter?: boolean | { [x: string]: ConfigFormatterEntry }
  lsp?: boolean | { [x: string]: { disabled: true } | ConfigLSPServer }
  media?: ConfigMedia
  tool_output?: ConfigToolOutput
  mcp?: ConfigMCP
  compaction?: ConfigCompaction
  skills?: Array<string>
  commands?: { [x: string]: ConfigCommand }
  instructions?: Array<string>
  references?: { [x: string]: string | ConfigReferenceGit | ConfigReferenceLocal }
  websearch?: false | ConfigWebSearchInfo
  plugins?: Array<string | ConfigPluginEntry>
  worktree?: ConfigWorktree
  warming?: boolean | ConfigWarming
  providers?: { [x: string]: ConfigProvider }
  sandbox?: ConfigSandboxInfo
  experimental?: ConfigExperimentalInfo
  meta?: ConfigV2Meta | null
}

export type SessionInstanceWithParts = { info: SessionInstanceMessage; parts: Array<SessionV1Part> }

export type SessionLogItem = SessionEventDurable | TaskOperationReserved | TaskOperationChanged | EventLogSynced

export type SessionIdentityIdentity = {
  sessionID: SessionID
  mode: ProductMode
  location: LocationRef
  projectID: ProjectID
  agent: string
  model: SessionIdentityModelRef
  permission: SessionIdentityPermission
  capability: SessionIdentityCapability
  coordination?: SessionIdentityCoordination
  detail: SessionIdentityModeDetailAvailability
}

export type ScheduleOccurrence = {
  id: ScheduleOccurrenceID
  scheduleID: ScheduleID
  sessionID: SessionID
  ruleRevision: number
  snapshot: ScheduleRule
  scheduledAt: number | "Infinity" | "-Infinity" | "NaN"
  claimedAt: number | "Infinity" | "-Infinity" | "NaN"
  claimOwner: string
  caughtUp: boolean
  missedUntil?: number | "Infinity" | "-Infinity" | "NaN"
  status: ScheduleOccurrenceStatus
  cancelRequested?: boolean
  inputID: SessionMessageID
  operationID: SessionTaskOperationID
  targetSessionID?: SessionID
  taskID?: string
  taskRevision?: number
  admission?: ScheduleAdmission
  actorAgent?: AgentID
  receipt?: DelegationReceipt
  deliveryKey?: string
  legacyDelivery?: boolean
  legacyClaim?: ScheduleLegacyReminderClaim
  goalID?: string
  roundID?: string
  goalInputID?: SessionMessageID
  result?: SessionTaskOperationResultRef
  output?: string
  sourceSettlement?: "pending" | "completed" | "conflict" | "cancelled" | "unavailable"
  error?: ScheduleErrorInfo
  completedAt?: number | "Infinity" | "-Infinity" | "NaN"
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
  updatedAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type ProviderDefinitionList = {
  delegatedModel?: ConfigDelegatedModel | null
  targets: Array<ProviderDefinitionTargetRevision>
  definitions: Array<ProviderDefinitionInfo>
}

export type ProviderDefinitionSaveResult = {
  providerID: ProviderID
  submissionID: string
  definition: ProviderDefinitionDefinitionResult
  credential: ProviderDefinitionCredentialResult
  catalog: ProviderDefinitionCatalogResult
  connection?: ModelSourceConnectionRef
  info?: ProviderDefinitionInfo
  addedModelIDs: Array<ModelID>
}

export type ConfigDocument = { type: "document"; path?: AbsolutePath; origin?: ConfigDocumentOrigin; info: ConfigInfo }

export type ConfigEntry = ConfigDocument | ConfigDirectory

export type InvalidRequestError = {
  readonly _tag: "InvalidRequestError"
  readonly message: string
  readonly kind?: string | undefined
  readonly field?: string | undefined
}
export const isInvalidRequestError = (value: unknown): value is InvalidRequestError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidRequestError"

export type UnauthorizedError = { readonly _tag: "UnauthorizedError"; readonly message: string }
export const isUnauthorizedError = (value: unknown): value is UnauthorizedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnauthorizedError"

export type LocationNotFoundError = {
  readonly _tag: "LocationNotFoundError"
  readonly location: { readonly directory: string }
  readonly message: string
}
export const isLocationNotFoundError = (value: unknown): value is LocationNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "LocationNotFoundError"

export type ServiceUnavailableError = {
  readonly _tag: "ServiceUnavailableError"
  readonly message: string
  readonly service?: string | undefined
}
export const isServiceUnavailableError = (value: unknown): value is ServiceUnavailableError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ServiceUnavailableError"

export type AgentNotFoundError = {
  readonly _tag: "AgentNotFoundError"
  readonly agentID: string
  readonly message: string
}
export const isAgentNotFoundError = (value: unknown): value is AgentNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "AgentNotFoundError"

export type GrantNotFoundError = {
  readonly _tag: "GrantNotFoundError"
  readonly grantID: string
  readonly message: string
}
export const isGrantNotFoundError = (value: unknown): value is GrantNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "GrantNotFoundError"

export type ConflictError = {
  readonly _tag: "ConflictError"
  readonly message: string
  readonly resource?: string | undefined
  readonly kind?: string | undefined
}
export const isConflictError = (value: unknown): value is ConflictError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ConflictError"

export type SessionNotFoundError = {
  readonly _tag: "SessionNotFoundError"
  readonly sessionID: string
  readonly message: string
}
export const isSessionNotFoundError = (value: unknown): value is SessionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SessionNotFoundError"

export type PermissionNotFoundError = {
  readonly _tag: "PermissionNotFoundError"
  readonly requestID: string
  readonly message: string
}
export const isPermissionNotFoundError = (value: unknown): value is PermissionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PermissionNotFoundError"

export type InvalidCursorError = { readonly _tag: "InvalidCursorError"; readonly message: string }
export const isInvalidCursorError = (value: unknown): value is InvalidCursorError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidCursorError"

export type UnsupportedProductModeError = {
  readonly _tag: "UnsupportedProductModeError"
  readonly mode: string
  readonly message: string
}
export const isUnsupportedProductModeError = (value: unknown): value is UnsupportedProductModeError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnsupportedProductModeError"

export type CompositionResolveError = {
  readonly _tag: "CompositionResolveError"
  readonly code: string
  readonly message: string
  readonly diagnostics?:
    | ReadonlyArray<{
        readonly severity: "info" | "warning" | "error" | "blocking"
        readonly code: string
        readonly message: string
        readonly path?: string | undefined
        readonly asset?:
          | {
              readonly kind: "agent"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
            }
          | {
              readonly kind: "prompt"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }
          | {
              readonly kind: "skill"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }
          | {
              readonly kind: "workflow"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
            }
          | {
              readonly kind: "command"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }
          | { readonly kind: "mcp"; readonly relativePath: string; readonly revision: string; readonly target?: never }
          | undefined
      }>
    | undefined
}
export const isCompositionResolveError = (value: unknown): value is CompositionResolveError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "CompositionResolveError"

export type MessageNotFoundError = {
  readonly _tag: "MessageNotFoundError"
  readonly sessionID: string
  readonly messageID: string
  readonly message: string
}
export const isMessageNotFoundError = (value: unknown): value is MessageNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MessageNotFoundError"

export type UnknownError = {
  readonly _tag: "UnknownError"
  readonly message: string
  readonly ref?: string | undefined
}
export const isUnknownError = (value: unknown): value is UnknownError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnknownError"

export type CommandNotFoundError = {
  readonly _tag: "CommandNotFoundError"
  readonly command: string
  readonly message: string
}
export const isCommandNotFoundError = (value: unknown): value is CommandNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "CommandNotFoundError"

export type CommandExecutionError = {
  readonly _tag: "CommandExecutionError"
  readonly command: string
  readonly message: string
}
export const isCommandExecutionError = (value: unknown): value is CommandExecutionError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "CommandExecutionError"

export type SkillNotFoundError = {
  readonly _tag: "SkillNotFoundError"
  readonly skill: string
  readonly message: string
}
export const isSkillNotFoundError = (value: unknown): value is SkillNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SkillNotFoundError"

export type SessionBusyError = {
  readonly _tag: "SessionBusyError"
  readonly sessionID: string
  readonly message: string
}
export const isSessionBusyError = (value: unknown): value is SessionBusyError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SessionBusyError"

export type InstructionEntryValueTooLargeError = {
  readonly _tag: "InstructionEntryValueTooLargeError"
  readonly actualBytes: number
  readonly maxBytes: number
  readonly message: string
}
export const isInstructionEntryValueTooLargeError = (value: unknown): value is InstructionEntryValueTooLargeError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  value["_tag"] === "InstructionEntryValueTooLargeError"

export type FormNotFoundError = { readonly _tag: "FormNotFoundError"; readonly id: string; readonly message: string }
export const isFormNotFoundError = (value: unknown): value is FormNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormNotFoundError"

export type FormInvalidAnswerError = {
  readonly _tag: "FormInvalidAnswerError"
  readonly id: string
  readonly message: string
}
export const isFormInvalidAnswerError = (value: unknown): value is FormInvalidAnswerError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormInvalidAnswerError"

export type FormAlreadySettledError = {
  readonly _tag: "FormAlreadySettledError"
  readonly id: string
  readonly message: string
}
export const isFormAlreadySettledError = (value: unknown): value is FormAlreadySettledError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormAlreadySettledError"

export type ForbiddenError = { readonly _tag: "ForbiddenError"; readonly message: string }
export const isForbiddenError = (value: unknown): value is ForbiddenError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ForbiddenError"

export type ProviderNotFoundError = {
  readonly _tag: "ProviderNotFoundError"
  readonly providerID: string
  readonly message: string
}
export const isProviderNotFoundError = (value: unknown): value is ProviderNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderNotFoundError"

export type IntegrationNotFoundError = {
  readonly _tag: "IntegrationNotFoundError"
  readonly integrationID: string
  readonly message: string
}
export const isIntegrationNotFoundError = (value: unknown): value is IntegrationNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationNotFoundError"

export type IntegrationAttemptNotFoundError = {
  readonly _tag: "IntegrationAttemptNotFoundError"
  readonly integrationID: string
  readonly attemptID: string
  readonly message: string
}
export const isIntegrationAttemptNotFoundError = (value: unknown): value is IntegrationAttemptNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationAttemptNotFoundError"

export type IntegrationMethodNotFoundError = {
  readonly _tag: "IntegrationMethodNotFoundError"
  readonly integrationID: string
  readonly methodID: string
  readonly message: string
}
export const isIntegrationMethodNotFoundError = (value: unknown): value is IntegrationMethodNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationMethodNotFoundError"

export type McpServerNotFoundError = {
  readonly _tag: "McpServerNotFoundError"
  readonly server: string
  readonly message: string
}
export const isMcpServerNotFoundError = (value: unknown): value is McpServerNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "McpServerNotFoundError"

export type ProjectNotFoundError = {
  readonly _tag: "ProjectNotFoundError"
  readonly projectID: string
  readonly message: string
}
export const isProjectNotFoundError = (value: unknown): value is ProjectNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProjectNotFoundError"

export type FileNotFoundError = { readonly _tag: "FileNotFoundError"; readonly path: string; readonly message: string }
export const isFileNotFoundError = (value: unknown): value is FileNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FileNotFoundError"

export type RpcError = {
  readonly _tag: "RpcError"
  readonly type: string
  readonly message: string
  readonly data?: unknown | undefined
}
export const isRpcError = (value: unknown): value is RpcError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "RpcError"

export type RpcInternalError = {
  readonly _tag: "RpcInternalError"
  readonly type: "rpc.internal" | "rpc.invalid_output"
  readonly message: string
  readonly data?: unknown | undefined
}
export const isRpcInternalError = (value: unknown): value is RpcInternalError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "RpcInternalError"

export type PtyNotFoundError = { readonly _tag: "PtyNotFoundError"; readonly ptyID: string; readonly message: string }
export const isPtyNotFoundError = (value: unknown): value is PtyNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PtyNotFoundError"

export type ShellNotFoundError = { readonly _tag: "ShellNotFoundError"; readonly id: string; readonly message: string }
export const isShellNotFoundError = (value: unknown): value is ShellNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ShellNotFoundError"

export type WorktreeError = {
  readonly _tag: "WorktreeError"
  readonly name: "WorktreeError"
  readonly data: { readonly message: string; readonly forceRequired?: boolean | undefined }
}
export const isWorktreeError = (value: unknown): value is WorktreeError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "WorktreeError"

export type VcsInitNotSupportedError = {
  readonly _tag: "VcsInitNotSupportedError"
  readonly providerID: string
  readonly message: string
}
export const isVcsInitNotSupportedError = (value: unknown): value is VcsInitNotSupportedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "VcsInitNotSupportedError"

export type NotFoundError = {
  readonly _tag: "NotFoundError"
  readonly name: "NotFoundError"
  readonly data: { readonly message: string }
}
export const isNotFoundError = (value: unknown): value is NotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "NotFoundError"

export type MoveSessionError = {
  readonly _tag: "MoveSessionError"
  readonly name: "MoveSessionError"
  readonly data: { readonly message: string }
}
export const isMoveSessionError = (value: unknown): value is MoveSessionError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MoveSessionError"

export type QuestionNotFoundError = {
  readonly _tag: "QuestionNotFoundError"
  readonly requestID: string
  readonly message: string
}
export const isQuestionNotFoundError = (value: unknown): value is QuestionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "QuestionNotFoundError"

export type McpUnsupportedOAuthError = { readonly _tag: "McpUnsupportedOAuthError"; readonly error: string }
export const isMcpUnsupportedOAuthError = (value: unknown): value is McpUnsupportedOAuthError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "McpUnsupportedOAuthError"

export type WorkspaceCreateError = {
  readonly _tag: "WorkspaceCreateError"
  readonly name: "WorkspaceCreateError"
  readonly data: { readonly message: string }
}
export const isWorkspaceCreateError = (value: unknown): value is WorkspaceCreateError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "WorkspaceCreateError"

export type WorkspaceWarpError = {
  readonly _tag: "WorkspaceWarpError"
  readonly name: "WorkspaceWarpError"
  readonly data: { readonly message: string }
}
export const isWorkspaceWarpError = (value: unknown): value is WorkspaceWarpError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "WorkspaceWarpError"

export type VcsApplyError = {
  readonly _tag: "VcsApplyError"
  readonly name: "VcsApplyError"
  readonly data: {
    readonly message: string
    readonly reason: "non-git" | "not-clean" | "stage-failed" | "unstage-failed" | "commit-failed"
  }
}
export const isVcsApplyError = (value: unknown): value is VcsApplyError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "VcsApplyError"

export type ProviderAuthError = {
  readonly _tag: "ProviderAuthError"
  readonly name:
    | "BadRequest"
    | "ProviderAuthOauthMissing"
    | "ProviderAuthOauthCodeMissing"
    | "ProviderAuthOauthCallbackFailed"
    | "ProviderAuthValidationFailed"
  readonly data: {
    readonly providerID?: string | undefined
    readonly field?: string | undefined
    readonly message?: string | undefined
    readonly kind?: string | undefined
  }
}
export const isProviderAuthError = (value: unknown): value is ProviderAuthError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderAuthError"

export type ProviderDiscoverError = {
  readonly _tag: "ProviderDiscoverError"
  readonly name: "Auth" | "Unreachable" | "Parse"
  readonly data: { readonly status?: number | undefined; readonly message: string }
}
export const isProviderDiscoverError = (value: unknown): value is ProviderDiscoverError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderDiscoverError"

export type ServerInfoOutput = ServerInfo

export type ServerLocalPackageInput = {
  readonly directory: string
  readonly instance: string
  readonly command?:
    | {
        readonly id: string
        readonly version: string
        readonly digest: string
        readonly action: "install" | "enable" | "disable" | "switch" | "restore" | "remove"
        readonly operation: string
        readonly window: number
        readonly port: number
        readonly confirmed: number
        readonly location: {
          readonly directory: string
          readonly project: { readonly id: string; readonly directory: string; readonly canonical: string }
        }
        readonly before: {
          readonly selected: {
            readonly id: string
            readonly version: string
            readonly digest: string
            readonly name: string
            readonly capabilities: ReadonlyArray<string>
            readonly management?: { readonly rpc: string; readonly page?: string }
            readonly origin?:
              | { readonly kind: "archive" }
              | { readonly kind: "directory"; readonly builtFromSource: boolean }
              | {
                  readonly kind: "git"
                  readonly repository: string
                  readonly ref: string
                  readonly commit: string
                  readonly objectFormat?: "sha1" | "sha256"
                  readonly builtFromSource: boolean
                }
          }
          readonly candidate?: {
            readonly id: string
            readonly version: string
            readonly digest: string
            readonly name: string
            readonly capabilities: ReadonlyArray<string>
            readonly management?: { readonly rpc: string; readonly page?: string }
            readonly origin?:
              | { readonly kind: "archive" }
              | { readonly kind: "directory"; readonly builtFromSource: boolean }
              | {
                  readonly kind: "git"
                  readonly repository: string
                  readonly ref: string
                  readonly commit: string
                  readonly objectFormat?: "sha1" | "sha256"
                  readonly builtFromSource: boolean
                }
          }
          readonly recovery?: {
            readonly id: string
            readonly version: string
            readonly digest: string
            readonly name: string
            readonly capabilities: ReadonlyArray<string>
            readonly management?: { readonly rpc: string; readonly page?: string }
            readonly origin?:
              | { readonly kind: "archive" }
              | { readonly kind: "directory"; readonly builtFromSource: boolean }
              | {
                  readonly kind: "git"
                  readonly repository: string
                  readonly ref: string
                  readonly commit: string
                  readonly objectFormat?: "sha1" | "sha256"
                  readonly builtFromSource: boolean
                }
          }
          readonly enabled: boolean
        } | null
        readonly origin?:
          | { readonly kind: "archive" }
          | { readonly kind: "directory"; readonly builtFromSource: boolean }
          | {
              readonly kind: "git"
              readonly repository: string
              readonly ref: string
              readonly commit: string
              readonly objectFormat?: "sha1" | "sha256"
              readonly builtFromSource: boolean
            }
        readonly phase?: "backend" | "window"
        readonly error?: string
      }
    | undefined
  readonly source?: string | undefined
}

export type ServerLocalPackageOutput = {
  instance: string
  location: LocationPublicInfo
  packages: Array<{
    selected: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    candidate?: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    recovery?: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    enabled: boolean
  }>
  active?: Array<string>
  serverPackages?: Array<{
    id: string
    serverID: string
    digest: string
    activationGeneration?: string
    registrationID?: string
    managementRpc?: string
    methods?: Array<string>
    status: "active" | "failed" | "policy_blocked"
    error?: string
  }>
}

export type ServerLocalPackageBindingInput = { readonly directory: string; readonly instance: string }

export type ServerLocalPackageBindingOutput = {
  instance: string
  location: LocationPublicInfo
  packages: Array<{
    selected: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    candidate?: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    recovery?: {
      id: string
      version: string
      digest: string
      name: string
      capabilities: Array<string>
      management?: { rpc: string; page?: string }
      origin?:
        | { kind: "archive" }
        | { kind: "directory"; builtFromSource: boolean }
        | {
            kind: "git"
            repository: string
            ref: string
            commit: string
            objectFormat?: "sha1" | "sha256"
            builtFromSource: boolean
          }
    }
    enabled: boolean
  }>
  active?: Array<string>
  serverPackages?: Array<{
    id: string
    serverID: string
    digest: string
    activationGeneration?: string
    registrationID?: string
    managementRpc?: string
    methods?: Array<string>
    status: "active" | "failed" | "policy_blocked"
    error?: string
  }>
}

export type ServerPairOutput = PairingCode

export type ServerConnectInput = { readonly code: string }

export type ServerConnectOutput = PairingSession

export type LocationGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type LocationGetOutput = LocationPublicInfo

export type LocationReloadOutput = void

export type AgentListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type AgentListOutput = { location: LocationPublicRef; data: Array<AgentInfo> }

export type AgentGetInput = {
  readonly agentID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type AgentGetOutput = { location: LocationPublicRef; data: AgentInfo }

export type ServerExecutionSourceListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ServerExecutionSourceListOutput = { location: LocationPublicRef; data: Array<ExecutionSourceCatalogEntry> }

export type ServerExecutionSourceDiscoverInput = {
  readonly sourceID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly instanceID: string
}

export type ServerExecutionSourceDiscoverOutput = { location: LocationPublicRef; data: ExecutionSourceModelSnapshot }

export type ServerExecutionSourceGetPreferencesOutput = { data: ExecutionSourcePreferences }["data"]

export type ServerExecutionSourceSetPreferencesInput = { readonly showInComposer: boolean }

export type ServerExecutionSourceSetPreferencesOutput = { data: ExecutionSourcePreferences }["data"]

export type ServerExecutionSourceSetEnabledInput = {
  readonly sourceID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly enabled: boolean
}

export type ServerExecutionSourceSetEnabledOutput = {
  location: LocationPublicRef
  data: Array<ExecutionSourceCatalogEntry>
}

export type ServerExecutionSourceUpsertInstanceInput = {
  readonly sourceID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly label: string
  readonly connection:
    | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
    | {
        readonly mode: "managed"
        readonly instanceID?: string
        readonly providerID: string
        readonly credentialID?: string
        readonly modelID?: string
        readonly baseURL?: string
      }
  readonly accountLabel?: string | undefined
  readonly endpointLabel?: string | undefined
  readonly available: boolean
  readonly unavailableReason?: string | undefined
}

export type ServerExecutionSourceUpsertInstanceOutput = {
  location: LocationPublicRef
  data: Array<ExecutionSourceCatalogEntry>
}

export type ServerExecutionSourceRemoveInstanceInput = {
  readonly sourceID: string
  readonly instanceID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ServerExecutionSourceRemoveInstanceOutput = void

export type ServerPathIdentityCompareInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly payload: { readonly left: { readonly path: string }; readonly right: { readonly path: string } }
}

export type ServerPathIdentityCompareOutput = PathIdentityResult

export type ServerGrantListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ServerGrantListOutput = Array<McpScopeScopedGrantInfo>

export type ServerGrantRevokeInput = {
  readonly grantID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly expectedRevision: number
}

export type ServerGrantRevokeOutput = McpScopeScopedGrantInfo

export type ServerGrantSessionPermissionGrantInput = {
  readonly sessionID: string
  readonly requestID: string
  readonly level: "session" | "location"
}

export type ServerGrantSessionPermissionGrantOutput = McpScopeScopedGrantInfo

export type PluginListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PluginListOutput = { location: LocationPublicRef; data: Array<PluginInfo> }

export type PluginCheckInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly target?: string | undefined
}

export type PluginCheckOutput = { location: LocationPublicRef; data: Array<PluginInfo> }

export type PluginUpdateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly targets: ReadonlyArray<string>
}

export type PluginUpdateOutput = void

export type SessionListInput = {
  readonly limit?: number | undefined
  readonly order?: "asc" | "desc" | undefined
  readonly search?: string | undefined
  readonly mode?: ("chat" | "coding" | "work" | "assistant" | "custom") | undefined
  readonly parentID?: string | null | undefined
  readonly directory?: string | undefined
  readonly project?: string | undefined
  readonly subpath?: string | undefined
  readonly cursor?: string | undefined
}

export type SessionListOutput = SessionsResponse

export type SessionStatsInput = {
  readonly from?: number | undefined
  readonly to?: number | undefined
  readonly project?: string | undefined
  readonly timezone?: string | undefined
  readonly tools?: "none" | "summary" | "detail" | undefined
}

export type SessionStatsOutput = { data: SessionStatsInfo }["data"]

export type SessionCreateInput = {
  readonly id?: string | null | undefined
  readonly parentID?: string | null | undefined
  readonly title?: string | null | undefined
  readonly mode?: ("chat" | "coding" | "work" | "assistant" | "custom") | null | undefined
  readonly agent?: string | null | undefined
  readonly model?:
    | (
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      )
    | null
    | undefined
  readonly modelBindings?:
    | {
        readonly [x: string]:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
      }
    | undefined
  readonly location?: { readonly directory: string } | null | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | null | undefined
  readonly permissions?:
    | ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: "allow" | "deny" | "ask" }>
    | null
    | undefined
  readonly agentAdoption?:
    | {
        readonly root: {
          readonly kind: "agent"
          readonly relativePath: string
          readonly revision: string
          readonly target?: never
          readonly source: "asset"
          readonly id: string
        }
        readonly expectedPlanDigest: string
        readonly adoption?: { readonly token: string }
      }
    | null
    | undefined
  readonly control?: "meta" | null | undefined
  readonly executorPreference?:
    | {
        readonly agent: string
        readonly model?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
      }
    | null
    | undefined
  readonly presetCategoryId?: ("it-development" | "video-creation" | "academic" | "general-office") | null | undefined
  readonly workContract?:
    | (
        | {
            readonly source: "preset"
            readonly contractVersion: 1
            readonly presetID: string
            readonly revision: string
            readonly output: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            }
            readonly recommendedAgent?: "work-orchestrator" | "meta"
            readonly coordinator?: "meta" | "work-orchestrator"
            readonly requireReview?: boolean
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
        | {
            readonly source: "workflow"
            readonly contractVersion: 1
            readonly workflowID: string
            readonly revision: string
            readonly output?: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            } | null
            readonly recommendedAgent?: "work-orchestrator" | "meta"
            readonly coordinator?: "meta" | "work-orchestrator"
            readonly requireReview?: boolean
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
        | {
            readonly source: "ad-hoc"
            readonly contractVersion: 1
            readonly output?: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            } | null
            readonly recommendedAgent?: "work-orchestrator" | "meta"
            readonly coordinator?: "meta" | "work-orchestrator"
            readonly requireReview?: boolean
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
      )
    | null
    | undefined
  readonly workAdoption?:
    | (
        | {
            readonly source: "preset"
            readonly presetID: string
            readonly presetRevision?: string
            readonly output?: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            }
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
        | {
            readonly source: "workflow"
            readonly workflow: {
              readonly kind: "workflow"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
            }
            readonly output?: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            }
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
        | {
            readonly source: "ad-hoc"
            readonly output?: {
              readonly outputType: "markdown" | "table" | "mixed"
              readonly artifact: {
                readonly title: string
                readonly filename: string
                readonly relativeDir?: string | null
              }
            }
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
              | {
                  readonly kind: "command"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
      )
    | null
    | undefined
  readonly assistantAdoption?:
    | (
        | {
            readonly source: "preset"
            readonly presetID: string
            readonly presetRevision?: string
            readonly capabilities?: {
              readonly kb?: boolean
              readonly memory?: boolean
              readonly reminders?: boolean
              readonly websearch?: boolean
              readonly workspaceWrite?: "ask" | "deny"
            }
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
        | {
            readonly source: "ad-hoc"
            readonly guidance?: string
            readonly capabilities?: {
              readonly kb?: boolean
              readonly memory?: boolean
              readonly reminders?: boolean
              readonly websearch?: boolean
              readonly workspaceWrite?: "ask" | "deny"
            }
            readonly linkedAssets?: ReadonlyArray<
              | {
                  readonly kind: "prompt"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "skill"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                }
              | {
                  readonly kind: "mcp"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }
            >
          }
      )
    | null
    | undefined
  readonly linkedAssets?:
    | ReadonlyArray<
        | { readonly kind: "agent"; readonly relativePath: string; readonly revision: string; readonly target?: never }
        | {
            readonly kind: "prompt"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }
        | {
            readonly kind: "skill"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }
        | {
            readonly kind: "workflow"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          }
        | {
            readonly kind: "command"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }
        | { readonly kind: "mcp"; readonly relativePath: string; readonly revision: string; readonly target?: never }
      >
    | null
    | undefined
}

export type SessionCreateOutput = { data: SessionInfo }["data"]

export type SessionPlanAgentInput = {
  readonly location: { readonly directory: string }
  readonly root: {
    readonly kind: "agent"
    readonly relativePath: string
    readonly revision: string
    readonly target?: never
    readonly source: "asset"
    readonly id: string
  }
  readonly model?:
    | (
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      )
    | null
    | undefined
}

export type SessionPlanAgentOutput = { data: CompositionPlan }["data"]

export type SessionGetConsultationInput = { readonly sessionID: string }

export type SessionGetConsultationOutput = { data: SessionConsultationRead }["data"]

export type SessionCreateConsultationInput = {
  readonly sourceSessionID: string
  readonly id: string
  readonly boundary:
    | { readonly type: "before"; readonly messageID: string }
    | { readonly type: "through"; readonly messageID: string }
  readonly agent: string
  readonly model?:
    | (
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      )
    | undefined
  readonly title?: string | undefined
  readonly prompt: {
    readonly id: string
    readonly text: string
    readonly context?: ReadonlyArray<string>
    readonly files?: ReadonlyArray<{
      readonly uri: string
      readonly name?: string
      readonly description?: string
      readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
    }>
    readonly agents?: ReadonlyArray<{
      readonly name: string
      readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
    }>
    readonly skills?: ReadonlyArray<{
      readonly id: string
      readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
    }>
    readonly workWorkflow?:
      | {
          readonly kind: "run"
          readonly workflow: {
            readonly kind: "workflow"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          }
          readonly description?: string
        }
      | {
          readonly kind: "retry"
          readonly runID: string
          readonly stepRunID: string
          readonly expectedRunRevision: number
          readonly expectedStepRevision: number
          readonly description?: string
        }
    readonly executionSource?: {
      readonly source: string
      readonly contributionID?: string
      readonly connection?:
        | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
        | {
            readonly mode: "managed"
            readonly instanceID?: string
            readonly providerID: string
            readonly credentialID?: string
            readonly modelID?: string
            readonly baseURL?: string
          }
      readonly model?: string
      readonly modelProvider?: string
      readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
      readonly adoption?: {
        readonly planDigest: string
        readonly executionDigest: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly selectionKey: string
        readonly sourceID: string
        readonly contributionID: string
        readonly producer: { readonly id: string; readonly revision: string }
        readonly connectionKey: string
        readonly token: string
      }
    }
    readonly selection?: {
      readonly model:
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      readonly selectionRevision?: number
      readonly sourceRevision?: string
    }
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly delivery?: "steer" | "queue"
  }
  readonly resume?: boolean | undefined
}

export type SessionCreateConsultationOutput = { data: SessionConsultationData }["data"]

export type SessionImportInput = {
  readonly info: {
    readonly id: string
    readonly parentID?: string
    readonly fork?: {
      readonly sessionID: string
      readonly boundary:
        | { readonly type: "before"; readonly messageID: string }
        | { readonly type: "through"; readonly messageID: string }
    }
    readonly projectID: string
    readonly mode?: "chat" | "coding" | "work" | "assistant" | "custom"
    readonly attended?: boolean
    readonly permissionTier?: "propose" | "full"
    readonly presetCategoryId?: "it-development" | "video-creation" | "academic" | "general-office"
    readonly workContract?:
      | {
          readonly source: "preset"
          readonly contractVersion: 1
          readonly presetID: string
          readonly revision: string
          readonly output: {
            readonly outputType: "markdown" | "table" | "mixed"
            readonly artifact: {
              readonly title: string
              readonly filename: string
              readonly relativeDir?: string | null
            }
          }
          readonly recommendedAgent?: "work-orchestrator" | "meta"
          readonly coordinator?: "meta" | "work-orchestrator"
          readonly requireReview?: boolean
          readonly linkedAssets?: ReadonlyArray<
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "workflow"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "mcp"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
          >
        }
      | {
          readonly source: "workflow"
          readonly contractVersion: 1
          readonly workflowID: string
          readonly revision: string
          readonly output?: {
            readonly outputType: "markdown" | "table" | "mixed"
            readonly artifact: {
              readonly title: string
              readonly filename: string
              readonly relativeDir?: string | null
            }
          } | null
          readonly recommendedAgent?: "work-orchestrator" | "meta"
          readonly coordinator?: "meta" | "work-orchestrator"
          readonly requireReview?: boolean
          readonly linkedAssets?: ReadonlyArray<
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "workflow"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "mcp"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
          >
        }
      | {
          readonly source: "ad-hoc"
          readonly contractVersion: 1
          readonly output?: {
            readonly outputType: "markdown" | "table" | "mixed"
            readonly artifact: {
              readonly title: string
              readonly filename: string
              readonly relativeDir?: string | null
            }
          } | null
          readonly recommendedAgent?: "work-orchestrator" | "meta"
          readonly coordinator?: "meta" | "work-orchestrator"
          readonly requireReview?: boolean
          readonly linkedAssets?: ReadonlyArray<
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "workflow"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
            | {
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }
            | {
                readonly kind: "mcp"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
              }
          >
        }
    readonly assistantContract?: {
      readonly contractVersion: 1
      readonly source: "default" | "preset" | "ad-hoc"
      readonly presetID?: string
      readonly presetTitle?: string
      readonly presetRevision?: string
      readonly recommendedAgent?: "meta" | "build" | "plan"
      readonly snapshotDigest: string
    }
    readonly workReview?: {
      readonly contractVersion: 1
      readonly state: "open" | "fix_requested" | "responded" | "resolved"
      readonly artifactRevision: string
      readonly reopenedFrom?: ("open" | "fix_requested" | "responded" | "resolved") | null
      readonly updatedAt: number | "Infinity" | "-Infinity" | "NaN"
    }
    readonly workSummary?: {
      readonly deliveryState: "none" | "review_pending" | "applied"
      readonly candidateMessageID?: string
      readonly candidateDigest?: string
      readonly artifactPath?: string
      readonly artifactStatus?: "available" | "missing"
      readonly requireReview?: boolean
    }
    readonly agent?: string
    readonly model?:
      | {
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
        }
      | { readonly type: "group"; readonly groupID: string }
    readonly selectionRevision?: number
    readonly modelBindings?: {
      readonly [x: string]:
        | { readonly type: "credential"; readonly id: string }
        | { readonly type: "env"; readonly name: string }
    }
    readonly executionSource?: {
      readonly source: string
      readonly contributionID?: string
      readonly connection?:
        | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
        | {
            readonly mode: "managed"
            readonly instanceID?: string
            readonly providerID: string
            readonly credentialID?: string
            readonly modelID?: string
            readonly baseURL?: string
          }
      readonly model?: string
      readonly modelProvider?: string
      readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
      readonly adoption?: {
        readonly planDigest: string
        readonly executionDigest: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly selectionKey: string
        readonly sourceID: string
        readonly contributionID: string
        readonly producer: { readonly id: string; readonly revision: string }
        readonly connectionKey: string
        readonly token: string
      }
    }
    readonly requiresAdoptionConfirmation?: boolean
    readonly controller?:
      | { readonly kind: "root"; readonly metaAgentID: string; readonly rootSessionID: string }
      | {
          readonly kind: "child"
          readonly metaAgentID: string
          readonly rootSessionID: string
          readonly executor: {
            readonly agent: string
            readonly model:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
            readonly groupBehavior?: {
              readonly groupID: string
              readonly members: ReadonlyArray<{
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly weight?: number
                readonly connections?: ReadonlyArray<{
                  readonly ref:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                  readonly weight?: number
                }>
              }>
              readonly strategy:
                | "order"
                | "rotate"
                | "weight"
                | "fast"
                | "cheap"
                | "smart"
                | "usage"
                | "pace"
                | "free"
                | "expiring"
                | "drain"
              readonly affinity: "turn" | "session" | "off"
              readonly behaviorDigest: string
            }
            readonly source: "tool" | "preference" | "agent" | "session"
          }
          readonly source:
            | { readonly kind: "task"; readonly delegationID: string; readonly participantID: string }
            | { readonly kind: "subagent"; readonly assistantMessageID: string; readonly toolCallID: string }
            | {
                readonly kind: "workflow"
                readonly runID: string
                readonly stepRunID: string
                readonly inputID: string
              }
        }
    readonly executorPreference?: {
      readonly agent: string
      readonly model?:
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
    }
    readonly cost: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly unknownPriceAttempts?: number
    readonly missingUsageAttempts?: number
    readonly outcome?: "succeeded" | "failed" | "interrupted"
    readonly time: {
      readonly created: number
      readonly updated: number
      readonly message?: number
      readonly idle?: number
      readonly viewed?: number
      readonly archived?: number
    }
    readonly title?: string
    readonly subpath?: string
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly permissions?: ReadonlyArray<{
      readonly action: string
      readonly resource: string
      readonly effect: "allow" | "deny" | "ask"
    }>
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly files?: ReadonlyArray<{
        readonly file: string
        readonly patch: string
        readonly additions: number
        readonly deletions: number
        readonly status: "added" | "deleted" | "modified"
      }>
    }
    readonly location: { readonly directory: string }
  }
  readonly messages: ReadonlyArray<
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "agent-switched"
        readonly agent: string
        readonly previous?: string
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "model-switched"
        readonly model:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly previous?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "location-switched"
        readonly projectID?: string
        readonly subpath?: string
        readonly location: { readonly directory: string }
        readonly previous?: {
          readonly location: { readonly directory: string }
          readonly projectID?: string
          readonly subpath?: string
        } | null
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly text: string
        readonly context?: ReadonlyArray<string>
        readonly files?: ReadonlyArray<{
          readonly data: string
          readonly mime: string
          readonly source: { readonly type: "inline" } | { readonly type: "uri"; readonly uri: string }
          readonly name?: string
          readonly description?: string
          readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly agents?: ReadonlyArray<{
          readonly name: string
          readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly skills?: ReadonlyArray<{
          readonly id: string
          readonly name: string
          readonly text?: string
          readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
        }>
        readonly executionSource?: {
          readonly source: string
          readonly contributionID?: string
          readonly connection?:
            | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
            | {
                readonly mode: "managed"
                readonly instanceID?: string
                readonly providerID: string
                readonly credentialID?: string
                readonly modelID?: string
                readonly baseURL?: string
              }
          readonly model?: string
          readonly modelProvider?: string
          readonly options?: {
            readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
          }
          readonly adoption?: {
            readonly planDigest: string
            readonly executionDigest: string
            readonly location: { readonly directory: string; readonly workspaceID?: string }
            readonly selectionKey: string
            readonly sourceID: string
            readonly contributionID: string
            readonly producer: { readonly id: string; readonly revision: string }
            readonly connectionKey: string
            readonly token: string
          }
        }
        readonly selection?: {
          readonly model:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly selectionRevision?: number
          readonly sourceRevision?: string
        }
        readonly type: "user"
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly text: string
        readonly description?: string
        readonly type: "synthetic"
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "system"
        readonly text: string
        readonly description?: string
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "skill"
        readonly skill: string
        readonly name: string
        readonly text: string
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly completed?: number }
        readonly type: "shell"
        readonly shellID: string
        readonly command: string
        readonly status: "running" | "exited" | "timeout" | "killed"
        readonly exit?: number | "Infinity" | "-Infinity" | "NaN"
        readonly output?: {
          readonly output: string
          readonly cursor: number
          readonly size: number
          readonly truncated: boolean
        }
      }
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number; readonly streamed?: number; readonly completed?: number }
        readonly type: "assistant"
        readonly agent: string
        readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
        readonly executionMeta?: {
          readonly sourceID: string
          readonly contributionID: string
          readonly executionID: string
          readonly bindingID?: string
          readonly generation?: number
          readonly nativeID?: string
          readonly nativeTurnID?: string
          readonly requestedModel?: string
          readonly resolvedRuntime?: {
            readonly provider?: string
            readonly model?: string
            readonly reroutedFromModel?: string
            readonly accountRef?: string
            readonly cliVersion?: string
            readonly handshakeVersion?: string
          }
          readonly handoffStrategy?: "native_resume" | "native_inject" | "inline_handoff" | "fresh_session"
          readonly handoffReceiptID?: string
        }
        readonly attempts?: ReadonlyArray<{
          readonly ordinal: number
          readonly attemptID: string
          readonly agent: string
          readonly selection:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly behaviorDigest?: string
          readonly groupMemberIndex?: number
          readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
          readonly apiModelID: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
          readonly connectionAlias?: string
          readonly sourceRevision?: string
          readonly selectionRevision?: number
          readonly step?: number
          readonly logicalStepID?: string
          readonly resultAnchorInputID?: string
          readonly preparedDeployment?: {
            readonly providerID: string
            readonly provider: string
            readonly modelID: string
            readonly route: string
            readonly protocol: string
            readonly endpoint: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
            readonly sourceRevision?: string
            readonly deployment?: string
          }
          readonly quote:
            | { readonly status: "unknown" }
            | {
                readonly status: "known" | "free"
                readonly prices: ReadonlyArray<{
                  readonly tier?: { readonly type: "context"; readonly size: number }
                  readonly input: number
                  readonly output: number
                  readonly cache: { readonly read: number; readonly write: number }
                }>
                readonly observedAt?: number
                readonly source?: string
                readonly validFrom?: number
                readonly validUntil?: number
              }
          readonly quoteOrigin?: "user" | "live" | "public" | "seed" | "runtime-default" | "unknown"
          readonly quota?: {
            readonly status: "known" | "unknown" | "unsupported" | "error"
            readonly source: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
            readonly observedAt?: number
            readonly freshUntil?: number
            readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
            readonly plan?: string
            readonly allowed?: boolean
            readonly freeModel?: boolean
            readonly freePlan?: boolean
            readonly credits?: { readonly balance?: number; readonly unlimited?: boolean; readonly expiresAt?: number }
            readonly windows: ReadonlyArray<{
              readonly id: string
              readonly unit: string
              readonly scope: "account" | "model"
              readonly modelIDs?: ReadonlyArray<string>
              readonly usedRatio?: number
              readonly total?: number
              readonly remaining?: number
              readonly unlimited?: boolean
              readonly resetAt?: number
              readonly spanMs?: number
            }>
          }
          readonly goalRefs: ReadonlyArray<{
            readonly goalID: string
            readonly sessionID: string
            readonly attemptID: string
          }>
          readonly transition: "initial" | "retry" | "fallback" | "continuation"
          readonly reason?: {
            readonly reason:
              | "InvalidRequest"
              | "UnsupportedOperation"
              | "NoRoute"
              | "Authentication"
              | "RateLimit"
              | "QuotaExceeded"
              | "ContentPolicy"
              | "ProviderInternal"
              | "Transport"
              | "InvalidProviderOutput"
              | "UnknownProvider"
              | "Timeout"
            readonly classification?: "context-overflow" | "payload-too-large" | "model-not-found" | "incomplete-stream"
            readonly status?: number
            readonly transport?: "http" | "websocket"
            readonly operation?: "request" | "read" | "write"
            readonly phase?:
              | "prepare"
              | "queue"
              | "connect"
              | "send"
              | "receive"
              | "decode"
              | "complete"
              | "fallback"
              | "close"
            readonly delivery?: "not-sent" | "rejected" | "ambiguous" | "accepted" | "unknown"
            readonly recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
          }
          readonly inputEstimate?: {
            readonly categories: ReadonlyArray<{
              readonly category:
                | "messages"
                | "system"
                | "builtinTools"
                | "skills"
                | "rules"
                | "subagents"
                | "plugins"
                | "mcpTools"
                | "other"
              readonly estimatedTokens: number
              readonly itemCount: number
              readonly items?: ReadonlyArray<{
                readonly label: string
                readonly kind?: string
                readonly estimatedTokens: number
              }>
              readonly truncated?: boolean
            }>
            readonly hasOpaqueWindow?: boolean
            readonly hasMedia?: boolean
            readonly hookModified?: boolean
          }
          readonly started: number
          readonly observations: ReadonlyArray<{
            readonly observedAt: number
            readonly deployment?: {
              readonly providerID: string
              readonly provider: string
              readonly modelID: string
              readonly route: string
              readonly protocol: string
              readonly endpoint: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
              readonly sourceRevision?: string
              readonly deployment?: string
            }
            readonly transport?: "http" | "websocket"
            readonly delivery?: "not-sent" | "rejected" | "ambiguous" | "accepted" | "unknown"
            readonly outputStarted?: true
            readonly firstOutputAt?: number
            readonly firstTokenAt?: number
            readonly requestBodyModified?: true
            readonly requestBodyPreservesInput?: true
            readonly gatewayReport?: {
              readonly source: "response-headers" | "response-stream" | "route-trace"
              readonly provider?: string
              readonly model?: string
              readonly session?: string
              readonly attempt?: string
              readonly routeID?: string
            }
            readonly event: { readonly id: string; readonly seq: number }
          }>
          readonly terminal?: {
            readonly status: "completed" | "failed" | "cancelled" | "interrupted"
            readonly ended: number
            readonly providerEndedAt?: number
            readonly outputStarted: boolean
            readonly finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
            readonly rawFinish?: string
            readonly usage?: {
              readonly input: number
              readonly output: number
              readonly reasoning: number
              readonly cache: { readonly read: number; readonly write: number }
            }
            readonly window?: {
              readonly scope?: "single-iteration" | "multi-iteration" | "unknown"
              readonly inputMeasured?: boolean
              readonly outputMeasured?: boolean
              readonly finalInputTokens?: number
              readonly finalOutputTokens?: number
            }
            readonly cost?: number
            readonly gatewayAttempts?: ReadonlyArray<{
              readonly ordinal: number
              readonly correlationID?: string
              readonly provider?: string
              readonly model?: string
              readonly account?: string
              readonly endpoint?: string
              readonly status?: number
              readonly durationMs?: number
              readonly usage?: {
                readonly input: number
                readonly output: number
                readonly reasoning: number
                readonly cache: { readonly read: number; readonly write: number }
              }
              readonly quote?:
                | { readonly status: "unknown" }
                | {
                    readonly status: "known" | "free"
                    readonly prices: ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly observedAt?: number
                    readonly source?: string
                    readonly validFrom?: number
                    readonly validUntil?: number
                  }
              readonly cost?: number
              readonly error?: string
            }>
            readonly failure?: {
              readonly reason:
                | "InvalidRequest"
                | "UnsupportedOperation"
                | "NoRoute"
                | "Authentication"
                | "RateLimit"
                | "QuotaExceeded"
                | "ContentPolicy"
                | "ProviderInternal"
                | "Transport"
                | "InvalidProviderOutput"
                | "UnknownProvider"
                | "Timeout"
              readonly classification?:
                | "context-overflow"
                | "payload-too-large"
                | "model-not-found"
                | "incomplete-stream"
              readonly status?: number
              readonly transport?: "http" | "websocket"
              readonly operation?: "request" | "read" | "write"
              readonly phase?:
                | "prepare"
                | "queue"
                | "connect"
                | "send"
                | "receive"
                | "decode"
                | "complete"
                | "fallback"
                | "close"
              readonly delivery?: "not-sent" | "rejected" | "ambiguous" | "accepted" | "unknown"
              readonly recovery?: "retry-connect" | "retry-full" | "rotate-and-retry-full" | "fallback-http" | "fail"
            }
            readonly delivery?: "not-sent" | "rejected" | "ambiguous" | "accepted" | "unknown"
          }
        }>
        readonly unknownPriceAttempts?: number
        readonly missingUsageAttempts?: number
        readonly content: ReadonlyArray<
          | { readonly type: "text"; readonly text: string; readonly state?: { readonly [x: string]: JsonValue } }
          | {
              readonly type: "reasoning"
              readonly text: string
              readonly state?: { readonly [x: string]: JsonValue }
              readonly time?: { readonly created: number; readonly completed?: number }
            }
          | {
              readonly type: "tool"
              readonly id: string
              readonly name: string
              readonly executed?: boolean
              readonly providerState?: { readonly [x: string]: JsonValue }
              readonly providerResultState?: { readonly [x: string]: JsonValue }
              readonly state:
                | { readonly status: "streaming"; readonly input: string }
                | {
                    readonly status: "running"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly metadata: { readonly [x: string]: JsonValue }
                  }
                | {
                    readonly status: "completed"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly content: readonly [
                      (
                        | { readonly type: "text"; readonly text: string }
                        | {
                            readonly type: "file"
                            readonly uri: string
                            readonly mime: string
                            readonly name?: string | null
                          }
                      ),
                      ...Array<
                        | { readonly type: "text"; readonly text: string }
                        | {
                            readonly type: "file"
                            readonly uri: string
                            readonly mime: string
                            readonly name?: string | null
                          }
                      >,
                    ]
                    readonly metadata?: { readonly [x: string]: JsonValue }
                  }
                | {
                    readonly status: "error"
                    readonly input: { readonly [x: string]: JsonValue }
                    readonly error: {
                      readonly type: string
                      readonly message: string
                      readonly status?: number
                      readonly response?: { readonly body: string }
                    }
                    readonly content?: readonly [
                      (
                        | { readonly type: "text"; readonly text: string }
                        | {
                            readonly type: "file"
                            readonly uri: string
                            readonly mime: string
                            readonly name?: string | null
                          }
                      ),
                      ...Array<
                        | { readonly type: "text"; readonly text: string }
                        | {
                            readonly type: "file"
                            readonly uri: string
                            readonly mime: string
                            readonly name?: string | null
                          }
                      >,
                    ]
                    readonly metadata?: { readonly [x: string]: JsonValue }
                  }
              readonly time: { readonly created: number; readonly ran?: number; readonly completed?: number }
            }
        >
        readonly snapshot?: { readonly start?: string; readonly end?: string; readonly files?: ReadonlyArray<string> }
        readonly finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
        readonly needsContinuation?: boolean
        readonly completion?: { readonly id: string; readonly seq: number }
        readonly rawFinish?: string
        readonly providerState?: { readonly [x: string]: JsonValue }
        readonly cost?: number
        readonly tokens?: {
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
        readonly error?: {
          readonly type: string
          readonly message: string
          readonly status?: number
          readonly response?: { readonly body: string }
        }
        readonly retry?: {
          readonly attempt: number
          readonly at: number
          readonly error: {
            readonly type: string
            readonly message: string
            readonly status?: number
            readonly response?: { readonly body: string }
          }
        }
      }
    | (
        | {
            readonly type: "compaction"
            readonly id: string
            readonly origin?:
              | {
                  readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
                  readonly sessionID: string
                  readonly id: string
                  readonly seq: number
                }
              | { readonly kind: "historical" }
            readonly metadata?: { readonly [x: string]: JsonValue }
            readonly time: { readonly created: number }
            readonly status: "running"
            readonly reason: "auto" | "manual"
            readonly summary: string
            readonly recent: string
          }
        | {
            readonly type: "compaction"
            readonly id: string
            readonly origin?:
              | {
                  readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
                  readonly sessionID: string
                  readonly id: string
                  readonly seq: number
                }
              | { readonly kind: "historical" }
            readonly metadata?: { readonly [x: string]: JsonValue }
            readonly time: { readonly created: number }
            readonly status: "completed"
            readonly reason: "auto" | "manual"
            readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
            readonly providerState?: { readonly [x: string]: JsonValue }
            readonly summary: string
            readonly recent: string
            readonly providerContext?: {
              readonly version: 1
              readonly provenance: {
                readonly providerID: string
                readonly provider: string
                readonly modelID: string
                readonly route: string
                readonly protocol: string
                readonly endpoint: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
                readonly sourceRevision?: string
                readonly deployment?: string
              }
              readonly messages: JsonValue
            }
            readonly cost?: number
            readonly tokens?: {
              readonly input: number
              readonly output: number
              readonly reasoning: number
              readonly cache: { readonly read: number; readonly write: number }
            }
          }
        | {
            readonly type: "compaction"
            readonly id: string
            readonly origin?:
              | {
                  readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
                  readonly sessionID: string
                  readonly id: string
                  readonly seq: number
                }
              | { readonly kind: "historical" }
            readonly metadata?: { readonly [x: string]: JsonValue }
            readonly time: { readonly created: number }
            readonly status: "failed"
            readonly reason: "auto" | "manual"
            readonly error: {
              readonly type: string
              readonly message: string
              readonly status?: number
              readonly response?: { readonly body: string }
            }
            readonly cost?: number
            readonly tokens?: {
              readonly input: number
              readonly output: number
              readonly reasoning: number
              readonly cache: { readonly read: number; readonly write: number }
            }
          }
      )
    | {
        readonly id: string
        readonly origin?:
          | {
              readonly kind: "inbox-user" | "inbox-synthetic" | "core-synthetic" | "step"
              readonly sessionID: string
              readonly id: string
              readonly seq: number
            }
          | { readonly kind: "historical" }
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly time: { readonly created: number }
        readonly type: "idle"
        readonly outcome: "succeeded" | "failed" | "interrupted"
        readonly error?: {
          readonly type: string
          readonly message: string
          readonly status?: number
          readonly response?: { readonly body: string }
        }
      }
  >
  readonly location?: { readonly directory: string } | null | undefined
}

export type SessionImportOutput = { data: SessionInfo }["data"]

export type SessionExportInput = { readonly sessionID: string; readonly sanitize?: boolean | undefined }

export type SessionExportOutput = { data: SessionTransferData }["data"]

export type SessionActiveOutput = { data: { [x: SessionID]: SessionActive } }["data"]

export type SessionGetInput = { readonly sessionID: string }

export type SessionGetOutput = { data: SessionInfo }["data"]

export type SessionRemoveInput = { readonly sessionID: string }

export type SessionRemoveOutput = void

export type SessionForkInput = {
  readonly sessionID: string
  readonly before?: string | null | undefined
  readonly through?: string | null | undefined
  readonly control?: "meta" | null | undefined
  readonly model?:
    | (
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      )
    | null
    | undefined
  readonly executorPreference?:
    | {
        readonly agent: string
        readonly model?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
      }
    | null
    | undefined
  readonly expectedSource?:
    | {
        readonly sourceSessionID: string
        readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
        readonly agent?: string
        readonly controller?:
          | { readonly kind: "root"; readonly metaAgentID: string; readonly rootSessionID: string }
          | {
              readonly kind: "child"
              readonly metaAgentID: string
              readonly rootSessionID: string
              readonly executor: {
                readonly agent: string
                readonly model:
                  | {
                      readonly id: string
                      readonly providerID: string
                      readonly variant?: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                    }
                  | { readonly type: "group"; readonly groupID: string }
                readonly groupBehavior?: {
                  readonly groupID: string
                  readonly members: ReadonlyArray<{
                    readonly id: string
                    readonly providerID: string
                    readonly variant?: string
                    readonly weight?: number
                    readonly connections?: ReadonlyArray<{
                      readonly ref:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                      readonly weight?: number
                    }>
                  }>
                  readonly strategy:
                    | "order"
                    | "rotate"
                    | "weight"
                    | "fast"
                    | "cheap"
                    | "smart"
                    | "usage"
                    | "pace"
                    | "free"
                    | "expiring"
                    | "drain"
                  readonly affinity: "turn" | "session" | "off"
                  readonly behaviorDigest: string
                }
                readonly source: "tool" | "preference" | "agent" | "session"
              }
              readonly source:
                | { readonly kind: "task"; readonly delegationID: string; readonly participantID: string }
                | { readonly kind: "subagent"; readonly assistantMessageID: string; readonly toolCallID: string }
                | {
                    readonly kind: "workflow"
                    readonly runID: string
                    readonly stepRunID: string
                    readonly inputID: string
                  }
            }
        readonly model?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly compositionDigest?: string
      }
    | null
    | undefined
}

export type SessionForkOutput = { data: SessionInfo }["data"]

export type SessionSelectExecutorInput = {
  readonly sessionID: string
  readonly payload: {
    readonly agent: string
    readonly model?:
      | {
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
        }
      | { readonly type: "group"; readonly groupID: string }
  }
}

export type SessionSelectExecutorOutput = { data: SessionInfo }["data"]

export type SessionSwitchAgentInput = {
  readonly sessionID: string
  readonly agent: string
  readonly model?:
    | (
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
      )
    | undefined
}

export type SessionSwitchAgentOutput = void

export type SessionSwitchModelInput = {
  readonly sessionID: string
  readonly model:
    | {
        readonly id: string
        readonly providerID: string
        readonly variant?: string
        readonly connection?:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
      }
    | { readonly type: "group"; readonly groupID: string }
  readonly apply?: "future" | "current" | undefined
  readonly selectionRevision?: number | undefined
  readonly anchorInputID?: string | undefined
  readonly sourceRevision?: string | undefined
}

export type SessionSwitchModelOutput = void

export type SessionBindConnectionInput = {
  readonly sessionID: string
  readonly providerID: string
  readonly connection:
    | { readonly type: "credential"; readonly id: string }
    | { readonly type: "env"; readonly name: string }
  readonly selectionRevision?: number | undefined
}

export type SessionBindConnectionOutput = void

export type SessionPreviewExecutionSourceInput = {
  readonly sessionID: string
  readonly executionSource: {
    readonly source: string
    readonly contributionID?: string
    readonly connection?:
      | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
      | {
          readonly mode: "managed"
          readonly instanceID?: string
          readonly providerID: string
          readonly credentialID?: string
          readonly modelID?: string
          readonly baseURL?: string
        }
    readonly model?: string
    readonly modelProvider?: string
    readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
    readonly adoption?: {
      readonly planDigest: string
      readonly executionDigest: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly selectionKey: string
      readonly sourceID: string
      readonly contributionID: string
      readonly producer: { readonly id: string; readonly revision: string }
      readonly connectionKey: string
      readonly token: string
    }
  }
}

export type SessionPreviewExecutionSourceOutput = { data: ExecutionSourceSourceAdoptionPreview }["data"]

export type SessionSwitchExecutionSourceInput = {
  readonly sessionID: string
  readonly executionSource: {
    readonly source: string
    readonly contributionID?: string
    readonly connection?:
      | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
      | {
          readonly mode: "managed"
          readonly instanceID?: string
          readonly providerID: string
          readonly credentialID?: string
          readonly modelID?: string
          readonly baseURL?: string
        }
    readonly model?: string
    readonly modelProvider?: string
    readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
    readonly adoption?: {
      readonly planDigest: string
      readonly executionDigest: string
      readonly location: { readonly directory: string; readonly workspaceID?: string }
      readonly selectionKey: string
      readonly sourceID: string
      readonly contributionID: string
      readonly producer: { readonly id: string; readonly revision: string }
      readonly connectionKey: string
      readonly token: string
    }
  }
}

export type SessionSwitchExecutionSourceOutput = { data: SessionInfo1 }["data"]

export type SessionBindingsInput = { readonly sessionID: string }

export type SessionBindingsOutput = { data: ExecutionSourceSessionBindingsSnapshot }["data"]

export type SessionUpdateInput = {
  readonly sessionID: string
  readonly title?: string | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly permissions?:
    | ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: "allow" | "deny" | "ask" }>
    | undefined
}

export type SessionUpdateOutput = void

export type SessionMoveInput = {
  readonly sessionID: string
  readonly directory: string
  readonly delivery?: ("steer" | "queue") | undefined
}

export type SessionMoveOutput = void

export type SessionPromptInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly text: string
  readonly context?: ReadonlyArray<string> | undefined
  readonly files?:
    | ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly agents?:
    | ReadonlyArray<{
        readonly name: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly skills?:
    | ReadonlyArray<{
        readonly id: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly workWorkflow?:
    | (
        | {
            readonly kind: "run"
            readonly workflow: {
              readonly kind: "workflow"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
            }
            readonly description?: string
          }
        | {
            readonly kind: "retry"
            readonly runID: string
            readonly stepRunID: string
            readonly expectedRunRevision: number
            readonly expectedStepRevision: number
            readonly description?: string
          }
      )
    | undefined
  readonly executionSource?:
    | {
        readonly source: string
        readonly contributionID?: string
        readonly connection?:
          | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
          | {
              readonly mode: "managed"
              readonly instanceID?: string
              readonly providerID: string
              readonly credentialID?: string
              readonly modelID?: string
              readonly baseURL?: string
            }
        readonly model?: string
        readonly modelProvider?: string
        readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
        readonly adoption?: {
          readonly planDigest: string
          readonly executionDigest: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly selectionKey: string
          readonly sourceID: string
          readonly contributionID: string
          readonly producer: { readonly id: string; readonly revision: string }
          readonly connectionKey: string
          readonly token: string
        }
      }
    | undefined
  readonly selection?:
    | {
        readonly model:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly selectionRevision?: number
        readonly sourceRevision?: string
      }
    | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
  readonly resume?: boolean | null | undefined
}

export type SessionPromptOutput = { data: SessionInboxUser }["data"]

export type SessionCommandInput = {
  readonly sessionID: string
  readonly name: string
  readonly text: string
  readonly context?: ReadonlyArray<string> | undefined
  readonly files?:
    | ReadonlyArray<{
        readonly uri: string
        readonly name?: string
        readonly description?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly agents?:
    | ReadonlyArray<{
        readonly name: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly skills?:
    | ReadonlyArray<{
        readonly id: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly workWorkflow?:
    | (
        | {
            readonly kind: "run"
            readonly workflow: {
              readonly kind: "workflow"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
            }
            readonly description?: string
          }
        | {
            readonly kind: "retry"
            readonly runID: string
            readonly stepRunID: string
            readonly expectedRunRevision: number
            readonly expectedStepRevision: number
            readonly description?: string
          }
      )
    | undefined
  readonly executionSource?:
    | {
        readonly source: string
        readonly contributionID?: string
        readonly connection?:
          | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
          | {
              readonly mode: "managed"
              readonly instanceID?: string
              readonly providerID: string
              readonly credentialID?: string
              readonly modelID?: string
              readonly baseURL?: string
            }
        readonly model?: string
        readonly modelProvider?: string
        readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
        readonly adoption?: {
          readonly planDigest: string
          readonly executionDigest: string
          readonly location: { readonly directory: string; readonly workspaceID?: string }
          readonly selectionKey: string
          readonly sourceID: string
          readonly contributionID: string
          readonly producer: { readonly id: string; readonly revision: string }
          readonly connectionKey: string
          readonly token: string
        }
      }
    | undefined
  readonly selection?:
    | {
        readonly model:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly selectionRevision?: number
        readonly sourceRevision?: string
      }
    | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
}

export type SessionCommandOutput = void

export type SessionSkillInput = {
  readonly sessionID: string
  readonly id: string
  readonly resume?: boolean | undefined
}

export type SessionSkillOutput = void

export type SessionSyntheticInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly text: string
  readonly description?: string | null | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
  readonly resume?: boolean | null | undefined
}

export type SessionSyntheticOutput = { data: SessionInboxSynthetic }["data"]

export type SessionShellInput = {
  readonly sessionID: string
  readonly id?: string | undefined
  readonly command: string
}

export type SessionShellOutput = void

export type SessionCompactInput = {
  readonly sessionID: string
  readonly id?: string | undefined
  readonly delivery?: ("steer" | "queue") | undefined
}

export type SessionCompactOutput = { data: SessionInboxCompaction }["data"]

export type SessionWaitInput = { readonly sessionID: string }

export type SessionWaitOutput = void

export type SessionRevertStageInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly files?: boolean | undefined
}

export type SessionRevertStageOutput = { data: SessionRevert }["data"]

export type SessionRevertClearInput = { readonly sessionID: string }

export type SessionRevertClearOutput = void

export type SessionRevertCommitInput = { readonly sessionID: string }

export type SessionRevertCommitOutput = void

export type SessionContextInput = { readonly sessionID: string }

export type SessionContextOutput = { data: Array<SessionMessageInfo> }["data"]

export type SessionDiffInput = {
  readonly sessionID: string
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly context?: number | undefined
}

export type SessionDiffOutput = { data: Array<FileDiffInfo> }["data"]

export type SessionInboxListInput = { readonly sessionID: string }

export type SessionInboxListOutput = { data: Array<SessionInboxInfo> }["data"]

export type SessionInboxCancelInput = { readonly sessionID: string; readonly inboxID: string }

export type SessionInboxCancelOutput = void

export type SessionInboxUpdateInput = {
  readonly sessionID: string
  readonly inboxID: string
  readonly delivery: "steer" | "queue"
}

export type SessionInboxUpdateOutput = void

export type SessionInstructionsEntryListInput = { readonly sessionID: string }

export type SessionInstructionsEntryListOutput = { data: Array<InstructionEntryInfo> }["data"]

export type SessionInstructionsEntryPutInput = {
  readonly sessionID: string
  readonly key: string
  readonly value: JsonValue
}

export type SessionInstructionsEntryPutOutput = void

export type SessionInstructionsEntryRemoveInput = { readonly sessionID: string; readonly key: string }

export type SessionInstructionsEntryRemoveOutput = void

export type SessionGenerateInput = { readonly sessionID: string; readonly prompt: string }

export type SessionGenerateOutput = SessionGenerateResponse["data"]

export type SessionLogInput = {
  readonly sessionID: string
  readonly after?: number | undefined
  readonly follow?: boolean | undefined
}

export type SessionLogOutput = SessionLogItem

export type SessionInterruptInput = { readonly sessionID: string; readonly resume?: boolean | undefined }

export type SessionInterruptOutput = SessionInterruptResponse

export type SessionBackgroundInput = { readonly sessionID: string }

export type SessionBackgroundOutput = void

export type SessionAnswerSourceInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly userMessageID: string
  readonly readMessageID: string
  readonly callID: string
  readonly contentIndex: number
  readonly kind?: ("kb" | "notebook") | undefined
}

export type SessionAnswerSourceOutput = SessionAnswerSourceView

export type SessionMessageGetInput = { readonly sessionID: string; readonly messageID: string }

export type SessionMessageGetOutput = { data: SessionMessageInfo }["data"]

export type SessionFormListInput = { readonly sessionID: string }

export type SessionFormListOutput = { data: Array<FormInfo> }["data"]

export type SessionFormCreateInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly title: string
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly fields: readonly [
    (
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "string"
          readonly format?: "email" | "uri" | "date" | "date-time"
          readonly minLength?: number
          readonly maxLength?: number
          readonly pattern?: string
          readonly placeholder?: string
          readonly default?: string
          readonly options?: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly custom?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "number"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "integer"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "boolean"
          readonly default?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "multiselect"
          readonly options: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly minItems?: number
          readonly maxItems?: number
          readonly custom?: boolean
          readonly default?: ReadonlyArray<string>
        }
      | {
          readonly key: string
          readonly type: "external"
          readonly url: string
          readonly title?: string
          readonly description?: string
        }
    ),
    ...Array<
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "string"
          readonly format?: "email" | "uri" | "date" | "date-time"
          readonly minLength?: number
          readonly maxLength?: number
          readonly pattern?: string
          readonly placeholder?: string
          readonly default?: string
          readonly options?: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly custom?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "number"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "integer"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "boolean"
          readonly default?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "multiselect"
          readonly options: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly minItems?: number
          readonly maxItems?: number
          readonly custom?: boolean
          readonly default?: ReadonlyArray<string>
        }
      | {
          readonly key: string
          readonly type: "external"
          readonly url: string
          readonly title?: string
          readonly description?: string
        }
    >,
  ]
}

export type SessionFormCreateOutput = { data: FormInfo }["data"]

export type SessionFormGetInput = { readonly sessionID: string; readonly formID: string }

export type SessionFormGetOutput = { data: FormDetail }["data"]

export type SessionFormReplyInput = {
  readonly sessionID: string
  readonly formID: string
  readonly answer: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> }
}

export type SessionFormReplyOutput = void

export type SessionFormCancelInput = {
  readonly sessionID: string
  readonly formID: string
  readonly message?: string | undefined
}

export type SessionFormCancelOutput = void

export type SessionEnvironmentInput = {
  readonly sessionID: string
  readonly variables: { readonly [x: string]: string }
}

export type SessionEnvironmentOutput = void

export type SessionViewInput = { readonly sessionID: string; readonly idle: number }

export type SessionViewOutput = void

export type SessionGoalListInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionGoalListOutput = { data: Array<SessionGoalInfo> }["data"]

export type SessionGoalGetInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionGoalGetOutput = { data: SessionGoalInfo | null }["data"]

export type SessionGoalSetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly goalID?: string | undefined
  readonly objective: string
  readonly conditions: readonly [
    (
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "command_result"
          readonly command: string
          readonly cwd: string
          readonly exit: number
          readonly outputIncludes: ReadonlyArray<string>
          readonly producer?: {
            readonly sessionID: string
            readonly assistantMessageID: string
            readonly toolCallID: string
          }
          readonly sourceSnapshot?: string
        }
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "artifact"
          readonly sessionID: string
          readonly artifactID: string
          readonly revision: string
          readonly relativePath: string
        }
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "human_acceptance"
          readonly description: string
        }
    ),
    ...Array<
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "command_result"
          readonly command: string
          readonly cwd: string
          readonly exit: number
          readonly outputIncludes: ReadonlyArray<string>
          readonly producer?: {
            readonly sessionID: string
            readonly assistantMessageID: string
            readonly toolCallID: string
          }
          readonly sourceSnapshot?: string
        }
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "artifact"
          readonly sessionID: string
          readonly artifactID: string
          readonly revision: string
          readonly relativePath: string
        }
      | {
          readonly id: string
          readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
          readonly kind: "human_acceptance"
          readonly description: string
        }
    >,
  ]
  readonly budget: {
    readonly rounds?: number
    readonly steps?: number
    readonly attempts?: number
    readonly tokens?: number
    readonly activeMilliseconds?: number
  }
}

export type SessionGoalSetOutput = { data: SessionGoalInfo }["data"]

export type SessionGoalEditInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRevision: number
  readonly objective?: string | undefined
  readonly conditions?:
    | readonly [
        (
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "command_result"
              readonly command: string
              readonly cwd: string
              readonly exit: number
              readonly outputIncludes: ReadonlyArray<string>
              readonly producer?: {
                readonly sessionID: string
                readonly assistantMessageID: string
                readonly toolCallID: string
              }
              readonly sourceSnapshot?: string
            }
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "artifact"
              readonly sessionID: string
              readonly artifactID: string
              readonly revision: string
              readonly relativePath: string
            }
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "human_acceptance"
              readonly description: string
            }
        ),
        ...Array<
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "command_result"
              readonly command: string
              readonly cwd: string
              readonly exit: number
              readonly outputIncludes: ReadonlyArray<string>
              readonly producer?: {
                readonly sessionID: string
                readonly assistantMessageID: string
                readonly toolCallID: string
              }
              readonly sourceSnapshot?: string
            }
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "artifact"
              readonly sessionID: string
              readonly artifactID: string
              readonly revision: string
              readonly relativePath: string
            }
          | {
              readonly id: string
              readonly operation?: { readonly sourceSessionID: string; readonly operationID: string }
              readonly kind: "human_acceptance"
              readonly description: string
            }
        >,
      ]
    | undefined
  readonly budget?:
    | {
        readonly rounds?: number
        readonly steps?: number
        readonly attempts?: number
        readonly tokens?: number
        readonly activeMilliseconds?: number
      }
    | undefined
}

export type SessionGoalEditOutput = { data: SessionGoalInfo }["data"]

export type SessionGoalPauseInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRevision: number
}

export type SessionGoalPauseOutput = { data: SessionGoalInfo }["data"]

export type SessionGoalResumeInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRevision: number
}

export type SessionGoalResumeOutput = { data: SessionGoalInfo }["data"]

export type SessionGoalCancelInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRevision: number
}

export type SessionGoalCancelOutput = { data: SessionGoalInfo }["data"]

export type SessionGoalConfirmInput = {
  readonly sessionID: string
  readonly goalID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRevision: number
  readonly evidenceIDs: ReadonlyArray<string>
  readonly evidenceSetDigest: string
}

export type SessionGoalConfirmOutput = { data: SessionGoalInfo }["data"]

export type SessionCommunicationSendInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly id: string
    readonly targetSessionID: string
    readonly content:
      | { readonly type: "text"; readonly text: string }
      | { readonly type: "session"; readonly sessionID: string; readonly scope: "reference" | "output" | "full" }
    readonly delivery?: "queue" | "steer"
    readonly trigger?: boolean
  }
}

export type SessionCommunicationSendOutput = { data: SessionCommunicationReceipt }["data"]

export type SessionCommunicationReplyInput = {
  readonly sessionID: string
  readonly communicationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly id: string
    readonly content:
      | { readonly type: "text"; readonly text: string }
      | { readonly type: "session"; readonly sessionID: string; readonly scope: "reference" | "output" | "full" }
    readonly delivery?: "queue" | "steer"
    readonly trigger?: boolean
  }
}

export type SessionCommunicationReplyOutput = { data: SessionCommunicationReceipt }["data"]

export type SessionCommunicationReadInput = {
  readonly sessionID: string
  readonly communicationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionCommunicationReadOutput = { data: SessionCommunicationMessage | null }["data"]

export type SessionCommunicationListInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
}

export type SessionCommunicationListOutput = { data: SessionCommunicationPage }["data"]

export type MessageListInput = {
  readonly sessionID: string
  readonly limit?: number | undefined
  readonly order?: "asc" | "desc" | undefined
  readonly cursor?: string | undefined
  readonly type?:
    | "agent-switched"
    | "model-switched"
    | "location-switched"
    | "user"
    | "synthetic"
    | "system"
    | "skill"
    | "shell"
    | "assistant"
    | "compaction"
    | undefined
}

export type MessageListOutput = SessionMessagesResponse

export type ModelGroupDefinitionGetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly groupID?: string | undefined
}

export type ModelGroupDefinitionGetOutput = { location: LocationPublicRef; data: ModelGroupRead }

export type ModelGroupDefinitionSaveInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly payload: {
    readonly groupID: string
    readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
    readonly expectedDigest: string | null
    readonly patch: {
      readonly set?: {
        readonly name?: string
        readonly enabled?: boolean
        readonly members?: ReadonlyArray<{
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly weight?: number
          readonly connections?: ReadonlyArray<{
            readonly ref:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
            readonly weight?: number
          }>
        }>
        readonly strategy?:
          | "order"
          | "rotate"
          | "weight"
          | "fast"
          | "cheap"
          | "smart"
          | "usage"
          | "pace"
          | "free"
          | "expiring"
          | "drain"
        readonly affinity?: "turn" | "session" | "off"
      }
    }
  }
}

export type ModelGroupDefinitionSaveOutput = { location: LocationPublicRef; data: ModelGroupSaveResult }

export type ModelGroupDefinitionRemoveInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly payload: {
    readonly groupID: string
    readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
    readonly expectedDigest: string | null
  }
}

export type ModelGroupDefinitionRemoveOutput = { location: LocationPublicRef; data: ModelGroupRemoveResult }

export type ModelListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly scope?:
    | {
        readonly providerID: string
        readonly connection:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
      }
    | undefined
}

export type ModelListOutput = { location: LocationPublicRef; data: Array<ModelInfo> }

export type ModelDefaultInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ModelDefaultOutput = { location: LocationPublicRef; data: ModelInfo | null }

export type GenerateTextInput = {
  readonly prompt: string
  readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null | undefined
}

export type GenerateTextOutput = GenerateTextResponse["data"]

export type ProviderListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ProviderListOutput = { location: LocationPublicRef; data: Array<ProviderInfo> }

export type ProviderDiscoveryGetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly connection?:
    | ({ readonly type: "credential"; readonly id: string } | { readonly type: "env"; readonly name: string })
    | undefined
}

export type ProviderDiscoveryGetOutput = { location: LocationPublicRef; data: ProviderDiscoveryRead }

export type ProviderDiscoveryPreviewInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly definition:
    | {
        readonly type: "new"
        readonly definition: {
          readonly canonical?: string
          readonly name?: string
          readonly env?: ReadonlyArray<string>
          readonly package?: string
          readonly disabled?: boolean
          readonly discovery?: {
            readonly enabled?: boolean
            readonly autoSync?: boolean
            readonly intervalMs?: number
            readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
          }
          readonly settings?: {
            readonly timeout?: number | false
            readonly headerTimeout?: number | false
            readonly chunkTimeout?: number | false
            readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
            readonly transport?: "http" | "websocket"
          } & { readonly [x: string]: JsonValue | null }
          readonly headers?: { readonly [x: string]: string }
          readonly body?: { readonly [x: string]: JsonValue }
          readonly models?: {
            readonly [x: string]: {
              readonly modelID?: string
              readonly family?: string
              readonly name?: string
              readonly compatibility?: {
                readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                readonly requireReasoning?: boolean
                readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                readonly requireFinishReason?: boolean
                readonly requireAssistantAfterTool?: boolean
                readonly supportsPromptCacheKey?: boolean
                readonly supportsThinkingBlockBinding?: boolean
                readonly supportsEffortUpdates?: boolean
              }
              readonly package?: string
              readonly settings?: {
                readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
              } & { readonly [x: string]: JsonValue | null }
              readonly headers?: { readonly [x: string]: string }
              readonly body?: { readonly [x: string]: JsonValue }
              readonly capabilities?: {
                readonly tools?: boolean
                readonly input?: ReadonlyArray<string>
                readonly output?: ReadonlyArray<string>
              }
              readonly variants?: ReadonlyArray<{
                readonly id: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
              }>
              readonly variantsMode?: "merge" | "replace"
              readonly cost?:
                | {
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }
                | ReadonlyArray<{
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }>
              readonly quote?:
                | { readonly status: "unknown" }
                | {
                    readonly status: "known" | "free"
                    readonly prices: ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly observedAt?: number
                    readonly source?: string
                    readonly validFrom?: number
                    readonly validUntil?: number
                  }
              readonly disabled?: boolean
              readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
              readonly seed?: {
                readonly identity: {
                  readonly providerID: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                  readonly connectionRevision?: string
                  readonly listURL: string
                  readonly protocol: "openai" | "anthropic" | "google"
                  readonly auth: "none" | "bearer" | "api-key"
                  readonly configurationDigest: string
                }
                readonly inventoryDigest: string
                readonly observedAt: number
                readonly metadata: {
                  readonly name?: string
                  readonly family?: string
                  readonly compatibility?: {
                    readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                    readonly requireReasoning?: boolean
                    readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                    readonly requireFinishReason?: boolean
                    readonly requireAssistantAfterTool?: boolean
                    readonly supportsPromptCacheKey?: boolean
                    readonly supportsThinkingBlockBinding?: boolean
                    readonly supportsEffortUpdates?: boolean
                  }
                  readonly capabilities?: {
                    readonly tools?: boolean
                    readonly input?: ReadonlyArray<string>
                    readonly output?: ReadonlyArray<string>
                  }
                  readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                  readonly quote?:
                    | { readonly status: "unknown" }
                    | {
                        readonly status: "known" | "free"
                        readonly prices: ReadonlyArray<{
                          readonly tier?: { readonly type: "context"; readonly size: number }
                          readonly input: number
                          readonly output: number
                          readonly cache: { readonly read: number; readonly write: number }
                        }>
                        readonly observedAt?: number
                        readonly source?: string
                        readonly validFrom?: number
                        readonly validUntil?: number
                      }
                  readonly quota?: {
                    readonly status: "known" | "unknown" | "unsupported" | "error"
                    readonly source: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly observedAt?: number
                    readonly freshUntil?: number
                    readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                    readonly plan?: string
                    readonly allowed?: boolean
                    readonly freeModel?: boolean
                    readonly freePlan?: boolean
                    readonly credits?: {
                      readonly balance?: number
                      readonly unlimited?: boolean
                      readonly expiresAt?: number
                    }
                    readonly windows: ReadonlyArray<{
                      readonly id: string
                      readonly unit: string
                      readonly scope: "account" | "model"
                      readonly modelIDs?: ReadonlyArray<string>
                      readonly usedRatio?: number
                      readonly total?: number
                      readonly remaining?: number
                      readonly unlimited?: boolean
                      readonly resetAt?: number
                      readonly spanMs?: number
                    }>
                  }
                }
                readonly proofID?: string
              }
            }
          }
        }
      }
    | {
        readonly type: "stored"
        readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
        readonly expectedDigest: string | null
        readonly patch: {
          readonly set?: {
            readonly canonical?: string
            readonly name?: string
            readonly env?: ReadonlyArray<string>
            readonly package?: string
            readonly disabled?: boolean
            readonly discovery?: {
              readonly enabled?: boolean
              readonly autoSync?: boolean
              readonly intervalMs?: number
              readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
            }
            readonly settings?: {
              readonly timeout?: number | false
              readonly headerTimeout?: number | false
              readonly chunkTimeout?: number | false
              readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
              readonly transport?: "http" | "websocket"
            } & { readonly [x: string]: JsonValue | null }
            readonly headers?: { readonly [x: string]: string }
            readonly body?: { readonly [x: string]: JsonValue }
            readonly models?: {
              readonly [x: string]: {
                readonly modelID?: string
                readonly family?: string
                readonly name?: string
                readonly compatibility?: {
                  readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                  readonly requireReasoning?: boolean
                  readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                  readonly requireFinishReason?: boolean
                  readonly requireAssistantAfterTool?: boolean
                  readonly supportsPromptCacheKey?: boolean
                  readonly supportsThinkingBlockBinding?: boolean
                  readonly supportsEffortUpdates?: boolean
                }
                readonly package?: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
                readonly capabilities?: {
                  readonly tools?: boolean
                  readonly input?: ReadonlyArray<string>
                  readonly output?: ReadonlyArray<string>
                }
                readonly variants?: ReadonlyArray<{
                  readonly id: string
                  readonly settings?: {
                    readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                  } & { readonly [x: string]: JsonValue | null }
                  readonly headers?: { readonly [x: string]: string }
                  readonly body?: { readonly [x: string]: JsonValue }
                }>
                readonly variantsMode?: "merge" | "replace"
                readonly cost?:
                  | {
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }
                  | ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }>
                readonly quote?:
                  | { readonly status: "unknown" }
                  | {
                      readonly status: "known" | "free"
                      readonly prices: ReadonlyArray<{
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly observedAt?: number
                      readonly source?: string
                      readonly validFrom?: number
                      readonly validUntil?: number
                    }
                readonly disabled?: boolean
                readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                readonly seed?: {
                  readonly identity: {
                    readonly providerID: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly connectionRevision?: string
                    readonly listURL: string
                    readonly protocol: "openai" | "anthropic" | "google"
                    readonly auth: "none" | "bearer" | "api-key"
                    readonly configurationDigest: string
                  }
                  readonly inventoryDigest: string
                  readonly observedAt: number
                  readonly metadata: {
                    readonly name?: string
                    readonly family?: string
                    readonly compatibility?: {
                      readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                      readonly requireReasoning?: boolean
                      readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                      readonly requireFinishReason?: boolean
                      readonly requireAssistantAfterTool?: boolean
                      readonly supportsPromptCacheKey?: boolean
                      readonly supportsThinkingBlockBinding?: boolean
                      readonly supportsEffortUpdates?: boolean
                    }
                    readonly capabilities?: {
                      readonly tools?: boolean
                      readonly input?: ReadonlyArray<string>
                      readonly output?: ReadonlyArray<string>
                    }
                    readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                    readonly quote?:
                      | { readonly status: "unknown" }
                      | {
                          readonly status: "known" | "free"
                          readonly prices: ReadonlyArray<{
                            readonly tier?: { readonly type: "context"; readonly size: number }
                            readonly input: number
                            readonly output: number
                            readonly cache: { readonly read: number; readonly write: number }
                          }>
                          readonly observedAt?: number
                          readonly source?: string
                          readonly validFrom?: number
                          readonly validUntil?: number
                        }
                    readonly quota?: {
                      readonly status: "known" | "unknown" | "unsupported" | "error"
                      readonly source: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                      readonly observedAt?: number
                      readonly freshUntil?: number
                      readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                      readonly plan?: string
                      readonly allowed?: boolean
                      readonly freeModel?: boolean
                      readonly freePlan?: boolean
                      readonly credits?: {
                        readonly balance?: number
                        readonly unlimited?: boolean
                        readonly expiresAt?: number
                      }
                      readonly windows: ReadonlyArray<{
                        readonly id: string
                        readonly unit: string
                        readonly scope: "account" | "model"
                        readonly modelIDs?: ReadonlyArray<string>
                        readonly usedRatio?: number
                        readonly total?: number
                        readonly remaining?: number
                        readonly unlimited?: boolean
                        readonly resetAt?: number
                        readonly spanMs?: number
                      }>
                    }
                  }
                  readonly proofID?: string
                }
              }
            }
          }
          readonly unset?: ReadonlyArray<
            | readonly [
                | "canonical"
                | "name"
                | "env"
                | "package"
                | "disabled"
                | "settings"
                | "headers"
                | "body"
                | "models"
                | "discovery",
              ]
            | readonly ["settings" | "headers" | "body" | "discovery", string]
            | readonly ["discovery", "list", "protocol" | "url"]
            | readonly ["models", string]
            | readonly [
                "models",
                string,
                (
                  | "modelID"
                  | "family"
                  | "name"
                  | "compatibility"
                  | "package"
                  | "settings"
                  | "headers"
                  | "body"
                  | "capabilities"
                  | "variants"
                  | "variantsMode"
                  | "cost"
                  | "quote"
                  | "disabled"
                  | "limit"
                  | "seed"
                ),
              ]
            | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
            | readonly [
                "models",
                string,
                "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
                string,
              ]
          >
        }
        readonly connection?:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
        readonly connectionPatch?: {
          readonly set?: {
            readonly modelsMode?: "inherit" | "explicit"
            readonly models?: {
              readonly [x: string]: {
                readonly modelID?: string
                readonly family?: string
                readonly name?: string
                readonly compatibility?: {
                  readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                  readonly requireReasoning?: boolean
                  readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                  readonly requireFinishReason?: boolean
                  readonly requireAssistantAfterTool?: boolean
                  readonly supportsPromptCacheKey?: boolean
                  readonly supportsThinkingBlockBinding?: boolean
                  readonly supportsEffortUpdates?: boolean
                }
                readonly package?: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
                readonly capabilities?: {
                  readonly tools?: boolean
                  readonly input?: ReadonlyArray<string>
                  readonly output?: ReadonlyArray<string>
                }
                readonly variants?: ReadonlyArray<{
                  readonly id: string
                  readonly settings?: {
                    readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                  } & { readonly [x: string]: JsonValue | null }
                  readonly headers?: { readonly [x: string]: string }
                  readonly body?: { readonly [x: string]: JsonValue }
                }>
                readonly variantsMode?: "merge" | "replace"
                readonly cost?:
                  | {
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }
                  | ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }>
                readonly quote?:
                  | { readonly status: "unknown" }
                  | {
                      readonly status: "known" | "free"
                      readonly prices: ReadonlyArray<{
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly observedAt?: number
                      readonly source?: string
                      readonly validFrom?: number
                      readonly validUntil?: number
                    }
                readonly disabled?: boolean
                readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                readonly seed?: {
                  readonly identity: {
                    readonly providerID: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly connectionRevision?: string
                    readonly listURL: string
                    readonly protocol: "openai" | "anthropic" | "google"
                    readonly auth: "none" | "bearer" | "api-key"
                    readonly configurationDigest: string
                  }
                  readonly inventoryDigest: string
                  readonly observedAt: number
                  readonly metadata: {
                    readonly name?: string
                    readonly family?: string
                    readonly compatibility?: {
                      readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                      readonly requireReasoning?: boolean
                      readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                      readonly requireFinishReason?: boolean
                      readonly requireAssistantAfterTool?: boolean
                      readonly supportsPromptCacheKey?: boolean
                      readonly supportsThinkingBlockBinding?: boolean
                      readonly supportsEffortUpdates?: boolean
                    }
                    readonly capabilities?: {
                      readonly tools?: boolean
                      readonly input?: ReadonlyArray<string>
                      readonly output?: ReadonlyArray<string>
                    }
                    readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                    readonly quote?:
                      | { readonly status: "unknown" }
                      | {
                          readonly status: "known" | "free"
                          readonly prices: ReadonlyArray<{
                            readonly tier?: { readonly type: "context"; readonly size: number }
                            readonly input: number
                            readonly output: number
                            readonly cache: { readonly read: number; readonly write: number }
                          }>
                          readonly observedAt?: number
                          readonly source?: string
                          readonly validFrom?: number
                          readonly validUntil?: number
                        }
                    readonly quota?: {
                      readonly status: "known" | "unknown" | "unsupported" | "error"
                      readonly source: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                      readonly observedAt?: number
                      readonly freshUntil?: number
                      readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                      readonly plan?: string
                      readonly allowed?: boolean
                      readonly freeModel?: boolean
                      readonly freePlan?: boolean
                      readonly credits?: {
                        readonly balance?: number
                        readonly unlimited?: boolean
                        readonly expiresAt?: number
                      }
                      readonly windows: ReadonlyArray<{
                        readonly id: string
                        readonly unit: string
                        readonly scope: "account" | "model"
                        readonly modelIDs?: ReadonlyArray<string>
                        readonly usedRatio?: number
                        readonly total?: number
                        readonly remaining?: number
                        readonly unlimited?: boolean
                        readonly resetAt?: number
                        readonly spanMs?: number
                      }>
                    }
                  }
                  readonly proofID?: string
                }
              }
            }
            readonly disabled?: boolean
            readonly discovery?: {
              readonly enabled?: boolean
              readonly autoSync?: boolean
              readonly intervalMs?: number
              readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
            }
          }
          readonly unset?: ReadonlyArray<
            | readonly ["modelsMode" | "models" | "disabled" | "discovery"]
            | readonly ["discovery", "enabled" | "autoSync" | "intervalMs" | "list"]
            | readonly ["discovery", "list", "protocol" | "url"]
            | readonly ["models", string]
            | readonly [
                "models",
                string,
                (
                  | "modelID"
                  | "family"
                  | "name"
                  | "compatibility"
                  | "package"
                  | "settings"
                  | "headers"
                  | "body"
                  | "capabilities"
                  | "variants"
                  | "variantsMode"
                  | "cost"
                  | "quote"
                  | "disabled"
                  | "limit"
                  | "seed"
                ),
              ]
            | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
            | readonly [
                "models",
                string,
                "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
                string,
              ]
          >
        }
      }
  readonly credential:
    | { readonly type: "none" }
    | { readonly type: "key"; readonly key: string }
    | {
        readonly type: "connection"
        readonly connection:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
      }
    | { readonly type: "active" }
  readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string } | undefined
}

export type ProviderDiscoveryPreviewOutput = { location: LocationPublicRef; data: ProviderDiscoveryRead }

export type ProviderDiscoveryRefreshInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly connection?:
    | ({ readonly type: "credential"; readonly id: string } | { readonly type: "env"; readonly name: string })
    | undefined
  readonly force?: boolean | undefined
}

export type ProviderDiscoveryRefreshOutput = { location: LocationPublicRef; data: ProviderDiscoveryRead }

export type ProviderDefinitionGetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID?: string | undefined
}

export type ProviderDefinitionGetOutput = { location: LocationPublicRef; data: ProviderDefinitionList }

export type ProviderDefinitionSaveInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly submissionID: string
  readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
  readonly expectedDigest: string | null
  readonly patch: {
    readonly set?: {
      readonly canonical?: string
      readonly name?: string
      readonly env?: ReadonlyArray<string>
      readonly package?: string
      readonly disabled?: boolean
      readonly discovery?: {
        readonly enabled?: boolean
        readonly autoSync?: boolean
        readonly intervalMs?: number
        readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
      }
      readonly settings?: {
        readonly timeout?: number | false
        readonly headerTimeout?: number | false
        readonly chunkTimeout?: number | false
        readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
        readonly transport?: "http" | "websocket"
      } & { readonly [x: string]: JsonValue | null }
      readonly headers?: { readonly [x: string]: string }
      readonly body?: { readonly [x: string]: JsonValue }
      readonly models?: {
        readonly [x: string]: {
          readonly modelID?: string
          readonly family?: string
          readonly name?: string
          readonly compatibility?: {
            readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
            readonly requireReasoning?: boolean
            readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
            readonly requireFinishReason?: boolean
            readonly requireAssistantAfterTool?: boolean
            readonly supportsPromptCacheKey?: boolean
            readonly supportsThinkingBlockBinding?: boolean
            readonly supportsEffortUpdates?: boolean
          }
          readonly package?: string
          readonly settings?: { readonly compaction?: { readonly type: "summary" } | { readonly type: "native" } } & {
            readonly [x: string]: JsonValue | null
          }
          readonly headers?: { readonly [x: string]: string }
          readonly body?: { readonly [x: string]: JsonValue }
          readonly capabilities?: {
            readonly tools?: boolean
            readonly input?: ReadonlyArray<string>
            readonly output?: ReadonlyArray<string>
          }
          readonly variants?: ReadonlyArray<{
            readonly id: string
            readonly settings?: { readonly compaction?: { readonly type: "summary" } | { readonly type: "native" } } & {
              readonly [x: string]: JsonValue | null
            }
            readonly headers?: { readonly [x: string]: string }
            readonly body?: { readonly [x: string]: JsonValue }
          }>
          readonly variantsMode?: "merge" | "replace"
          readonly cost?:
            | {
                readonly tier?: { readonly type: "context"; readonly size: number }
                readonly input: number
                readonly output: number
                readonly cache?: { readonly read?: number; readonly write?: number }
              }
            | ReadonlyArray<{
                readonly tier?: { readonly type: "context"; readonly size: number }
                readonly input: number
                readonly output: number
                readonly cache?: { readonly read?: number; readonly write?: number }
              }>
          readonly quote?:
            | { readonly status: "unknown" }
            | {
                readonly status: "known" | "free"
                readonly prices: ReadonlyArray<{
                  readonly tier?: { readonly type: "context"; readonly size: number }
                  readonly input: number
                  readonly output: number
                  readonly cache: { readonly read: number; readonly write: number }
                }>
                readonly observedAt?: number
                readonly source?: string
                readonly validFrom?: number
                readonly validUntil?: number
              }
          readonly disabled?: boolean
          readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
          readonly seed?: {
            readonly identity: {
              readonly providerID: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
              readonly connectionRevision?: string
              readonly listURL: string
              readonly protocol: "openai" | "anthropic" | "google"
              readonly auth: "none" | "bearer" | "api-key"
              readonly configurationDigest: string
            }
            readonly inventoryDigest: string
            readonly observedAt: number
            readonly metadata: {
              readonly name?: string
              readonly family?: string
              readonly compatibility?: {
                readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                readonly requireReasoning?: boolean
                readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                readonly requireFinishReason?: boolean
                readonly requireAssistantAfterTool?: boolean
                readonly supportsPromptCacheKey?: boolean
                readonly supportsThinkingBlockBinding?: boolean
                readonly supportsEffortUpdates?: boolean
              }
              readonly capabilities?: {
                readonly tools?: boolean
                readonly input?: ReadonlyArray<string>
                readonly output?: ReadonlyArray<string>
              }
              readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
              readonly quote?:
                | { readonly status: "unknown" }
                | {
                    readonly status: "known" | "free"
                    readonly prices: ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly observedAt?: number
                    readonly source?: string
                    readonly validFrom?: number
                    readonly validUntil?: number
                  }
              readonly quota?: {
                readonly status: "known" | "unknown" | "unsupported" | "error"
                readonly source: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
                readonly observedAt?: number
                readonly freshUntil?: number
                readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                readonly plan?: string
                readonly allowed?: boolean
                readonly freeModel?: boolean
                readonly freePlan?: boolean
                readonly credits?: {
                  readonly balance?: number
                  readonly unlimited?: boolean
                  readonly expiresAt?: number
                }
                readonly windows: ReadonlyArray<{
                  readonly id: string
                  readonly unit: string
                  readonly scope: "account" | "model"
                  readonly modelIDs?: ReadonlyArray<string>
                  readonly usedRatio?: number
                  readonly total?: number
                  readonly remaining?: number
                  readonly unlimited?: boolean
                  readonly resetAt?: number
                  readonly spanMs?: number
                }>
              }
            }
            readonly proofID?: string
          }
        }
      }
    }
    readonly unset?: ReadonlyArray<
      | readonly [
          | "canonical"
          | "name"
          | "env"
          | "package"
          | "disabled"
          | "settings"
          | "headers"
          | "body"
          | "models"
          | "discovery",
        ]
      | readonly ["settings" | "headers" | "body" | "discovery", string]
      | readonly ["discovery", "list", "protocol" | "url"]
      | readonly ["models", string]
      | readonly [
          "models",
          string,
          (
            | "modelID"
            | "family"
            | "name"
            | "compatibility"
            | "package"
            | "settings"
            | "headers"
            | "body"
            | "capabilities"
            | "variants"
            | "variantsMode"
            | "cost"
            | "quote"
            | "disabled"
            | "limit"
            | "seed"
          ),
        ]
      | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
      | readonly [
          "models",
          string,
          "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
          string,
        ]
    >
  }
  readonly connection?:
    | ({ readonly type: "credential"; readonly id: string } | { readonly type: "env"; readonly name: string })
    | undefined
  readonly connectionPatch?:
    | {
        readonly set?: {
          readonly modelsMode?: "inherit" | "explicit"
          readonly models?: {
            readonly [x: string]: {
              readonly modelID?: string
              readonly family?: string
              readonly name?: string
              readonly compatibility?: {
                readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                readonly requireReasoning?: boolean
                readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                readonly requireFinishReason?: boolean
                readonly requireAssistantAfterTool?: boolean
                readonly supportsPromptCacheKey?: boolean
                readonly supportsThinkingBlockBinding?: boolean
                readonly supportsEffortUpdates?: boolean
              }
              readonly package?: string
              readonly settings?: {
                readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
              } & { readonly [x: string]: JsonValue | null }
              readonly headers?: { readonly [x: string]: string }
              readonly body?: { readonly [x: string]: JsonValue }
              readonly capabilities?: {
                readonly tools?: boolean
                readonly input?: ReadonlyArray<string>
                readonly output?: ReadonlyArray<string>
              }
              readonly variants?: ReadonlyArray<{
                readonly id: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
              }>
              readonly variantsMode?: "merge" | "replace"
              readonly cost?:
                | {
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }
                | ReadonlyArray<{
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }>
              readonly quote?:
                | { readonly status: "unknown" }
                | {
                    readonly status: "known" | "free"
                    readonly prices: ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly observedAt?: number
                    readonly source?: string
                    readonly validFrom?: number
                    readonly validUntil?: number
                  }
              readonly disabled?: boolean
              readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
              readonly seed?: {
                readonly identity: {
                  readonly providerID: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                  readonly connectionRevision?: string
                  readonly listURL: string
                  readonly protocol: "openai" | "anthropic" | "google"
                  readonly auth: "none" | "bearer" | "api-key"
                  readonly configurationDigest: string
                }
                readonly inventoryDigest: string
                readonly observedAt: number
                readonly metadata: {
                  readonly name?: string
                  readonly family?: string
                  readonly compatibility?: {
                    readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                    readonly requireReasoning?: boolean
                    readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                    readonly requireFinishReason?: boolean
                    readonly requireAssistantAfterTool?: boolean
                    readonly supportsPromptCacheKey?: boolean
                    readonly supportsThinkingBlockBinding?: boolean
                    readonly supportsEffortUpdates?: boolean
                  }
                  readonly capabilities?: {
                    readonly tools?: boolean
                    readonly input?: ReadonlyArray<string>
                    readonly output?: ReadonlyArray<string>
                  }
                  readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                  readonly quote?:
                    | { readonly status: "unknown" }
                    | {
                        readonly status: "known" | "free"
                        readonly prices: ReadonlyArray<{
                          readonly tier?: { readonly type: "context"; readonly size: number }
                          readonly input: number
                          readonly output: number
                          readonly cache: { readonly read: number; readonly write: number }
                        }>
                        readonly observedAt?: number
                        readonly source?: string
                        readonly validFrom?: number
                        readonly validUntil?: number
                      }
                  readonly quota?: {
                    readonly status: "known" | "unknown" | "unsupported" | "error"
                    readonly source: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly observedAt?: number
                    readonly freshUntil?: number
                    readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                    readonly plan?: string
                    readonly allowed?: boolean
                    readonly freeModel?: boolean
                    readonly freePlan?: boolean
                    readonly credits?: {
                      readonly balance?: number
                      readonly unlimited?: boolean
                      readonly expiresAt?: number
                    }
                    readonly windows: ReadonlyArray<{
                      readonly id: string
                      readonly unit: string
                      readonly scope: "account" | "model"
                      readonly modelIDs?: ReadonlyArray<string>
                      readonly usedRatio?: number
                      readonly total?: number
                      readonly remaining?: number
                      readonly unlimited?: boolean
                      readonly resetAt?: number
                      readonly spanMs?: number
                    }>
                  }
                }
                readonly proofID?: string
              }
            }
          }
          readonly disabled?: boolean
          readonly discovery?: {
            readonly enabled?: boolean
            readonly autoSync?: boolean
            readonly intervalMs?: number
            readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
          }
        }
        readonly unset?: ReadonlyArray<
          | readonly ["modelsMode" | "models" | "disabled" | "discovery"]
          | readonly ["discovery", "enabled" | "autoSync" | "intervalMs" | "list"]
          | readonly ["discovery", "list", "protocol" | "url"]
          | readonly ["models", string]
          | readonly [
              "models",
              string,
              (
                | "modelID"
                | "family"
                | "name"
                | "compatibility"
                | "package"
                | "settings"
                | "headers"
                | "body"
                | "capabilities"
                | "variants"
                | "variantsMode"
                | "cost"
                | "quote"
                | "disabled"
                | "limit"
                | "seed"
              ),
            ]
          | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
          | readonly [
              "models",
              string,
              "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
              string,
            ]
        >
      }
    | undefined
  readonly credential:
    | { readonly type: "keep" }
    | { readonly type: "use"; readonly credentialID: string }
    | { readonly type: "create"; readonly key?: string; readonly label?: string; readonly activate?: boolean }
}

export type ProviderDefinitionSaveOutput = { location: LocationPublicRef; data: ProviderDefinitionSaveResult }

export type ProviderDefinitionRemoveInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
  readonly expectedDigest: string | null
}

export type ProviderDefinitionRemoveOutput = { location: LocationPublicRef; data: ProviderDefinitionRemoveResult }

export type ProviderDefinitionProbeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly providerID: string
  readonly definition:
    | {
        readonly type: "new"
        readonly definition: {
          readonly canonical?: string
          readonly name?: string
          readonly env?: ReadonlyArray<string>
          readonly package?: string
          readonly disabled?: boolean
          readonly discovery?: {
            readonly enabled?: boolean
            readonly autoSync?: boolean
            readonly intervalMs?: number
            readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
          }
          readonly settings?: {
            readonly timeout?: number | false
            readonly headerTimeout?: number | false
            readonly chunkTimeout?: number | false
            readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
            readonly transport?: "http" | "websocket"
          } & { readonly [x: string]: JsonValue | null }
          readonly headers?: { readonly [x: string]: string }
          readonly body?: { readonly [x: string]: JsonValue }
          readonly models?: {
            readonly [x: string]: {
              readonly modelID?: string
              readonly family?: string
              readonly name?: string
              readonly compatibility?: {
                readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                readonly requireReasoning?: boolean
                readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                readonly requireFinishReason?: boolean
                readonly requireAssistantAfterTool?: boolean
                readonly supportsPromptCacheKey?: boolean
                readonly supportsThinkingBlockBinding?: boolean
                readonly supportsEffortUpdates?: boolean
              }
              readonly package?: string
              readonly settings?: {
                readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
              } & { readonly [x: string]: JsonValue | null }
              readonly headers?: { readonly [x: string]: string }
              readonly body?: { readonly [x: string]: JsonValue }
              readonly capabilities?: {
                readonly tools?: boolean
                readonly input?: ReadonlyArray<string>
                readonly output?: ReadonlyArray<string>
              }
              readonly variants?: ReadonlyArray<{
                readonly id: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
              }>
              readonly variantsMode?: "merge" | "replace"
              readonly cost?:
                | {
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }
                | ReadonlyArray<{
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }>
              readonly quote?:
                | { readonly status: "unknown" }
                | {
                    readonly status: "known" | "free"
                    readonly prices: ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache: { readonly read: number; readonly write: number }
                    }>
                    readonly observedAt?: number
                    readonly source?: string
                    readonly validFrom?: number
                    readonly validUntil?: number
                  }
              readonly disabled?: boolean
              readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
              readonly seed?: {
                readonly identity: {
                  readonly providerID: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                  readonly connectionRevision?: string
                  readonly listURL: string
                  readonly protocol: "openai" | "anthropic" | "google"
                  readonly auth: "none" | "bearer" | "api-key"
                  readonly configurationDigest: string
                }
                readonly inventoryDigest: string
                readonly observedAt: number
                readonly metadata: {
                  readonly name?: string
                  readonly family?: string
                  readonly compatibility?: {
                    readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                    readonly requireReasoning?: boolean
                    readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                    readonly requireFinishReason?: boolean
                    readonly requireAssistantAfterTool?: boolean
                    readonly supportsPromptCacheKey?: boolean
                    readonly supportsThinkingBlockBinding?: boolean
                    readonly supportsEffortUpdates?: boolean
                  }
                  readonly capabilities?: {
                    readonly tools?: boolean
                    readonly input?: ReadonlyArray<string>
                    readonly output?: ReadonlyArray<string>
                  }
                  readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                  readonly quote?:
                    | { readonly status: "unknown" }
                    | {
                        readonly status: "known" | "free"
                        readonly prices: ReadonlyArray<{
                          readonly tier?: { readonly type: "context"; readonly size: number }
                          readonly input: number
                          readonly output: number
                          readonly cache: { readonly read: number; readonly write: number }
                        }>
                        readonly observedAt?: number
                        readonly source?: string
                        readonly validFrom?: number
                        readonly validUntil?: number
                      }
                  readonly quota?: {
                    readonly status: "known" | "unknown" | "unsupported" | "error"
                    readonly source: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly observedAt?: number
                    readonly freshUntil?: number
                    readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                    readonly plan?: string
                    readonly allowed?: boolean
                    readonly freeModel?: boolean
                    readonly freePlan?: boolean
                    readonly credits?: {
                      readonly balance?: number
                      readonly unlimited?: boolean
                      readonly expiresAt?: number
                    }
                    readonly windows: ReadonlyArray<{
                      readonly id: string
                      readonly unit: string
                      readonly scope: "account" | "model"
                      readonly modelIDs?: ReadonlyArray<string>
                      readonly usedRatio?: number
                      readonly total?: number
                      readonly remaining?: number
                      readonly unlimited?: boolean
                      readonly resetAt?: number
                      readonly spanMs?: number
                    }>
                  }
                }
                readonly proofID?: string
              }
            }
          }
        }
      }
    | {
        readonly type: "stored"
        readonly target: { readonly scope: "global" | "project" | "explicit"; readonly path: string }
        readonly expectedDigest: string | null
        readonly patch: {
          readonly set?: {
            readonly canonical?: string
            readonly name?: string
            readonly env?: ReadonlyArray<string>
            readonly package?: string
            readonly disabled?: boolean
            readonly discovery?: {
              readonly enabled?: boolean
              readonly autoSync?: boolean
              readonly intervalMs?: number
              readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
            }
            readonly settings?: {
              readonly timeout?: number | false
              readonly headerTimeout?: number | false
              readonly chunkTimeout?: number | false
              readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
              readonly transport?: "http" | "websocket"
            } & { readonly [x: string]: JsonValue | null }
            readonly headers?: { readonly [x: string]: string }
            readonly body?: { readonly [x: string]: JsonValue }
            readonly models?: {
              readonly [x: string]: {
                readonly modelID?: string
                readonly family?: string
                readonly name?: string
                readonly compatibility?: {
                  readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                  readonly requireReasoning?: boolean
                  readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                  readonly requireFinishReason?: boolean
                  readonly requireAssistantAfterTool?: boolean
                  readonly supportsPromptCacheKey?: boolean
                  readonly supportsThinkingBlockBinding?: boolean
                  readonly supportsEffortUpdates?: boolean
                }
                readonly package?: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
                readonly capabilities?: {
                  readonly tools?: boolean
                  readonly input?: ReadonlyArray<string>
                  readonly output?: ReadonlyArray<string>
                }
                readonly variants?: ReadonlyArray<{
                  readonly id: string
                  readonly settings?: {
                    readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                  } & { readonly [x: string]: JsonValue | null }
                  readonly headers?: { readonly [x: string]: string }
                  readonly body?: { readonly [x: string]: JsonValue }
                }>
                readonly variantsMode?: "merge" | "replace"
                readonly cost?:
                  | {
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }
                  | ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }>
                readonly quote?:
                  | { readonly status: "unknown" }
                  | {
                      readonly status: "known" | "free"
                      readonly prices: ReadonlyArray<{
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly observedAt?: number
                      readonly source?: string
                      readonly validFrom?: number
                      readonly validUntil?: number
                    }
                readonly disabled?: boolean
                readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                readonly seed?: {
                  readonly identity: {
                    readonly providerID: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly connectionRevision?: string
                    readonly listURL: string
                    readonly protocol: "openai" | "anthropic" | "google"
                    readonly auth: "none" | "bearer" | "api-key"
                    readonly configurationDigest: string
                  }
                  readonly inventoryDigest: string
                  readonly observedAt: number
                  readonly metadata: {
                    readonly name?: string
                    readonly family?: string
                    readonly compatibility?: {
                      readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                      readonly requireReasoning?: boolean
                      readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                      readonly requireFinishReason?: boolean
                      readonly requireAssistantAfterTool?: boolean
                      readonly supportsPromptCacheKey?: boolean
                      readonly supportsThinkingBlockBinding?: boolean
                      readonly supportsEffortUpdates?: boolean
                    }
                    readonly capabilities?: {
                      readonly tools?: boolean
                      readonly input?: ReadonlyArray<string>
                      readonly output?: ReadonlyArray<string>
                    }
                    readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                    readonly quote?:
                      | { readonly status: "unknown" }
                      | {
                          readonly status: "known" | "free"
                          readonly prices: ReadonlyArray<{
                            readonly tier?: { readonly type: "context"; readonly size: number }
                            readonly input: number
                            readonly output: number
                            readonly cache: { readonly read: number; readonly write: number }
                          }>
                          readonly observedAt?: number
                          readonly source?: string
                          readonly validFrom?: number
                          readonly validUntil?: number
                        }
                    readonly quota?: {
                      readonly status: "known" | "unknown" | "unsupported" | "error"
                      readonly source: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                      readonly observedAt?: number
                      readonly freshUntil?: number
                      readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                      readonly plan?: string
                      readonly allowed?: boolean
                      readonly freeModel?: boolean
                      readonly freePlan?: boolean
                      readonly credits?: {
                        readonly balance?: number
                        readonly unlimited?: boolean
                        readonly expiresAt?: number
                      }
                      readonly windows: ReadonlyArray<{
                        readonly id: string
                        readonly unit: string
                        readonly scope: "account" | "model"
                        readonly modelIDs?: ReadonlyArray<string>
                        readonly usedRatio?: number
                        readonly total?: number
                        readonly remaining?: number
                        readonly unlimited?: boolean
                        readonly resetAt?: number
                        readonly spanMs?: number
                      }>
                    }
                  }
                  readonly proofID?: string
                }
              }
            }
          }
          readonly unset?: ReadonlyArray<
            | readonly [
                | "canonical"
                | "name"
                | "env"
                | "package"
                | "disabled"
                | "settings"
                | "headers"
                | "body"
                | "models"
                | "discovery",
              ]
            | readonly ["settings" | "headers" | "body" | "discovery", string]
            | readonly ["discovery", "list", "protocol" | "url"]
            | readonly ["models", string]
            | readonly [
                "models",
                string,
                (
                  | "modelID"
                  | "family"
                  | "name"
                  | "compatibility"
                  | "package"
                  | "settings"
                  | "headers"
                  | "body"
                  | "capabilities"
                  | "variants"
                  | "variantsMode"
                  | "cost"
                  | "quote"
                  | "disabled"
                  | "limit"
                  | "seed"
                ),
              ]
            | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
            | readonly [
                "models",
                string,
                "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
                string,
              ]
          >
        }
        readonly connection?:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
        readonly connectionPatch?: {
          readonly set?: {
            readonly modelsMode?: "inherit" | "explicit"
            readonly models?: {
              readonly [x: string]: {
                readonly modelID?: string
                readonly family?: string
                readonly name?: string
                readonly compatibility?: {
                  readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                  readonly requireReasoning?: boolean
                  readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                  readonly requireFinishReason?: boolean
                  readonly requireAssistantAfterTool?: boolean
                  readonly supportsPromptCacheKey?: boolean
                  readonly supportsThinkingBlockBinding?: boolean
                  readonly supportsEffortUpdates?: boolean
                }
                readonly package?: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
                readonly capabilities?: {
                  readonly tools?: boolean
                  readonly input?: ReadonlyArray<string>
                  readonly output?: ReadonlyArray<string>
                }
                readonly variants?: ReadonlyArray<{
                  readonly id: string
                  readonly settings?: {
                    readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                  } & { readonly [x: string]: JsonValue | null }
                  readonly headers?: { readonly [x: string]: string }
                  readonly body?: { readonly [x: string]: JsonValue }
                }>
                readonly variantsMode?: "merge" | "replace"
                readonly cost?:
                  | {
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }
                  | ReadonlyArray<{
                      readonly tier?: { readonly type: "context"; readonly size: number }
                      readonly input: number
                      readonly output: number
                      readonly cache?: { readonly read?: number; readonly write?: number }
                    }>
                readonly quote?:
                  | { readonly status: "unknown" }
                  | {
                      readonly status: "known" | "free"
                      readonly prices: ReadonlyArray<{
                        readonly tier?: { readonly type: "context"; readonly size: number }
                        readonly input: number
                        readonly output: number
                        readonly cache: { readonly read: number; readonly write: number }
                      }>
                      readonly observedAt?: number
                      readonly source?: string
                      readonly validFrom?: number
                      readonly validUntil?: number
                    }
                readonly disabled?: boolean
                readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                readonly seed?: {
                  readonly identity: {
                    readonly providerID: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                    readonly connectionRevision?: string
                    readonly listURL: string
                    readonly protocol: "openai" | "anthropic" | "google"
                    readonly auth: "none" | "bearer" | "api-key"
                    readonly configurationDigest: string
                  }
                  readonly inventoryDigest: string
                  readonly observedAt: number
                  readonly metadata: {
                    readonly name?: string
                    readonly family?: string
                    readonly compatibility?: {
                      readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                      readonly requireReasoning?: boolean
                      readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                      readonly requireFinishReason?: boolean
                      readonly requireAssistantAfterTool?: boolean
                      readonly supportsPromptCacheKey?: boolean
                      readonly supportsThinkingBlockBinding?: boolean
                      readonly supportsEffortUpdates?: boolean
                    }
                    readonly capabilities?: {
                      readonly tools?: boolean
                      readonly input?: ReadonlyArray<string>
                      readonly output?: ReadonlyArray<string>
                    }
                    readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
                    readonly quote?:
                      | { readonly status: "unknown" }
                      | {
                          readonly status: "known" | "free"
                          readonly prices: ReadonlyArray<{
                            readonly tier?: { readonly type: "context"; readonly size: number }
                            readonly input: number
                            readonly output: number
                            readonly cache: { readonly read: number; readonly write: number }
                          }>
                          readonly observedAt?: number
                          readonly source?: string
                          readonly validFrom?: number
                          readonly validUntil?: number
                        }
                    readonly quota?: {
                      readonly status: "known" | "unknown" | "unsupported" | "error"
                      readonly source: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                      readonly observedAt?: number
                      readonly freshUntil?: number
                      readonly reason?: "unsupported" | "authentication" | "rate-limit" | "transport" | "invalid-output"
                      readonly plan?: string
                      readonly allowed?: boolean
                      readonly freeModel?: boolean
                      readonly freePlan?: boolean
                      readonly credits?: {
                        readonly balance?: number
                        readonly unlimited?: boolean
                        readonly expiresAt?: number
                      }
                      readonly windows: ReadonlyArray<{
                        readonly id: string
                        readonly unit: string
                        readonly scope: "account" | "model"
                        readonly modelIDs?: ReadonlyArray<string>
                        readonly usedRatio?: number
                        readonly total?: number
                        readonly remaining?: number
                        readonly unlimited?: boolean
                        readonly resetAt?: number
                        readonly spanMs?: number
                      }>
                    }
                  }
                  readonly proofID?: string
                }
              }
            }
            readonly disabled?: boolean
            readonly discovery?: {
              readonly enabled?: boolean
              readonly autoSync?: boolean
              readonly intervalMs?: number
              readonly list?: { readonly protocol?: "openai" | "anthropic" | "google"; readonly url?: string }
            }
          }
          readonly unset?: ReadonlyArray<
            | readonly ["modelsMode" | "models" | "disabled" | "discovery"]
            | readonly ["discovery", "enabled" | "autoSync" | "intervalMs" | "list"]
            | readonly ["discovery", "list", "protocol" | "url"]
            | readonly ["models", string]
            | readonly [
                "models",
                string,
                (
                  | "modelID"
                  | "family"
                  | "name"
                  | "compatibility"
                  | "package"
                  | "settings"
                  | "headers"
                  | "body"
                  | "capabilities"
                  | "variants"
                  | "variantsMode"
                  | "cost"
                  | "quote"
                  | "disabled"
                  | "limit"
                  | "seed"
                ),
              ]
            | readonly ["models", string, "quote", "validFrom" | "validUntil" | "source" | "observedAt"]
            | readonly [
                "models",
                string,
                "settings" | "headers" | "body" | "capabilities" | "limit" | "compatibility",
                string,
              ]
          >
        }
      }
  readonly credential:
    | { readonly type: "none" }
    | { readonly type: "key"; readonly key: string }
    | {
        readonly type: "connection"
        readonly connection:
          | { readonly type: "credential"; readonly id: string }
          | { readonly type: "env"; readonly name: string }
      }
    | { readonly type: "active" }
  readonly modelID: string
  readonly variant?: string | undefined
}

export type ProviderDefinitionProbeOutput = { location: LocationPublicRef; data: ProviderDiscoveryProbeResult }

export type ProviderGetInput = {
  readonly providerID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ProviderGetOutput = { location: LocationPublicRef; data: ProviderInfo }

export type IntegrationListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type IntegrationListOutput = { location: LocationPublicRef; data: Array<IntegrationInfo> }

export type IntegrationGetInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationGetOutput = { location: LocationPublicRef; data: IntegrationInfo }

export type IntegrationWellknownAddInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly url: string
}

export type IntegrationWellknownAddOutput = void

export type IntegrationConnectKeyInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly submissionID: string
  readonly key: string
  readonly answer?:
    | { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | ReadonlyArray<string> }
    | undefined
  readonly label?: string | undefined
  readonly activate?: boolean | undefined
}

export type IntegrationConnectKeyOutput = { location: LocationPublicRef; data: IntegrationKeyResult }

export type IntegrationConnectExternalInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly answer?: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> } | undefined
  readonly label?: string | undefined
}

export type IntegrationConnectExternalOutput = void

export type IntegrationOauthConnectInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly answer?: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> } | undefined
  readonly label?: string | undefined
}

export type IntegrationOauthConnectOutput = { location: LocationPublicRef; data: IntegrationAttempt }

export type IntegrationOauthStatusInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationOauthStatusOutput = { location: LocationPublicRef; data: IntegrationAttemptStatus }

export type IntegrationOauthCompleteInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly code?: string | undefined
}

export type IntegrationOauthCompleteOutput = void

export type IntegrationOauthCancelInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationOauthCancelOutput = void

export type IntegrationCommandConnectInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly label?: string | undefined
}

export type IntegrationCommandConnectOutput = { location: LocationPublicRef; data: IntegrationCommandAttempt }

export type IntegrationCommandStatusInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationCommandStatusOutput = { location: LocationPublicRef; data: IntegrationCommandAttemptStatus }

export type IntegrationCommandCancelInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationCommandCancelOutput = void

export type McpListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type McpListOutput = { location: LocationPublicRef; data: Array<McpServer> }

export type McpAddInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly config:
    | {
        readonly type: "local"
        readonly command: ReadonlyArray<string>
        readonly cwd?: string
        readonly environment?: { readonly [x: string]: string }
        readonly disabled?: boolean
        readonly codemode?: boolean
        readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly protocol?: "legacy" | "auto" | "2026-07-28"
      }
    | {
        readonly type: "remote"
        readonly url: string
        readonly headers?: { readonly [x: string]: string }
        readonly oauth?:
          | {
              readonly client_id?: string
              readonly client_secret?: string
              readonly scope?: string
              readonly callback_port?: number
              readonly redirect_uri?: string
              readonly auth_server_metadata_url?: string
            }
          | false
        readonly disabled?: boolean
        readonly codemode?: boolean
        readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly protocol?: "legacy" | "auto" | "2026-07-28"
      }
}

export type McpAddOutput = void

export type McpRemoveInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type McpRemoveOutput = void

export type McpConnectInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type McpConnectOutput = void

export type McpDisconnectInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type McpDisconnectOutput = void

export type McpResourceCatalogInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type McpResourceCatalogOutput = { location: LocationPublicRef; data: McpResourceCatalog }

export type CredentialListOutput = { data: Array<CredentialEntry> }["data"]

export type CredentialCreateInput = {
  readonly id?: string | undefined
  readonly integrationID: string
  readonly label?: string | undefined
  readonly value:
    | {
        readonly type: "oauth"
        readonly methodID: string
        readonly refresh: string
        readonly access: string
        readonly expires: number
        readonly metadata?: { readonly [x: string]: JsonValue }
      }
    | {
        readonly type: "key"
        readonly key: string
        readonly metadata?: { readonly [x: string]: JsonValue }
        readonly configuration?: {
          readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | ReadonlyArray<string>
        }
      }
    | { readonly type: "external"; readonly methodID: string; readonly metadata?: { readonly [x: string]: JsonValue } }
  readonly activate?: boolean | undefined
}

export type CredentialCreateOutput = { data: CredentialEntry }["data"]

export type CredentialUpdateInput = { readonly credentialID: string; readonly label: string }

export type CredentialUpdateOutput = void

export type CredentialActivateInput = { readonly credentialID: string }

export type CredentialActivateOutput = void

export type CredentialRemoveInput = { readonly credentialID: string }

export type CredentialRemoveOutput = void

export type ProjectListOutput = Array<Project>

export type ProjectUpdateInput = {
  readonly projectID: string
  readonly canonical?: string | undefined
  readonly name?: string | undefined
  readonly icon?: { readonly url?: string; readonly override?: string; readonly color?: string } | undefined
  readonly commands?: { readonly start?: string } | undefined
}

export type ProjectUpdateOutput = Project

export type FormListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type FormListOutput = { location: LocationPublicRef; data: Array<FormInfo> }

export type PermissionRequestListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PermissionRequestListOutput = { location: LocationPublicRef; data: Array<PermissionRequest> }

export type PermissionSavedListInput = { readonly projectID?: string | undefined }

export type PermissionSavedListOutput = { data: Array<PermissionSavedInfo> }["data"]

export type PermissionSavedRemoveInput = { readonly id: string }

export type PermissionSavedRemoveOutput = void

export type PermissionCreateInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly save?: ReadonlyArray<string> | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly source?: { readonly type: "tool"; readonly messageID: string; readonly id: string } | undefined
  readonly agent?: string | null | undefined
}

export type PermissionCreateOutput = { data: { id: PermissionID; effect: PermissionEffect } }["data"]

export type PermissionListInput = { readonly sessionID: string }

export type PermissionListOutput = { data: Array<PermissionRequest> }["data"]

export type PermissionGetInput = { readonly sessionID: string; readonly requestID: string }

export type PermissionGetOutput = { data: PermissionRequest }["data"]

export type PermissionReplyInput = {
  readonly sessionID: string
  readonly requestID: string
  readonly decision: "once" | "always" | "reject"
  readonly message?: string | undefined
}

export type PermissionReplyOutput = void

export type FileReadInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type FileReadOutput = globalThis.Uint8Array

export type FileListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path?: string | undefined
}

export type FileListOutput = { location: LocationPublicRef; data: Array<FileSystemEntry> }

export type FileFindInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly query: string
  readonly type?: "file" | "directory" | undefined
  readonly limit?: number | undefined
}

export type FileFindOutput = { location: LocationPublicRef; data: Array<FileSystemEntry> }

export type FileWriteInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
  readonly payload: globalThis.Uint8Array
}

export type FileWriteOutput = { location: LocationPublicRef; data: FileSystemWrite }

export type CommandListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type CommandListOutput = { location: LocationPublicRef; data: Array<CommandInfo> }

export type SkillListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type SkillListOutput = { location: LocationPublicRef; data: Array<SkillInfo> }

export type RpcCallInput = {
  readonly rpcID: string
  readonly method: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly input?: JsonValue | undefined
  readonly managed?:
    | {
        readonly packageID: string
        readonly digest: string
        readonly pluginID?: string
        readonly activationGeneration: string
      }
    | undefined
}

export type RpcCallOutput = RpcOutput

export type EventSubscribeOutput = V2Event

export type PtyListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PtyListOutput = { location: LocationPublicRef; data: Array<Pty> }

export type PtyCreateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly command?: string | undefined
  readonly args?: ReadonlyArray<string> | undefined
  readonly cwd?: string | undefined
  readonly title?: string | undefined
  readonly env?: { readonly [x: string]: string } | undefined
}

export type PtyCreateOutput = { location: LocationPublicRef; data: Pty }

export type PtyGetInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type PtyGetOutput = { location: LocationPublicRef; data: Pty }

export type PtyUpdateInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly title?: string | undefined
  readonly size?: { readonly rows: number; readonly cols: number } | undefined
}

export type PtyUpdateOutput = { location: LocationPublicRef; data: Pty }

export type PtyRemoveInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type PtyRemoveOutput = void

export type PtyConnectTokenInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly "x-omnixa-ticket"?: string | undefined
}

export type PtyConnectTokenOutput = { location: LocationPublicRef; data: PtyTicketConnectToken }

export type ExperimentalPersistentPtyReadInput = { readonly sessionID: string; readonly lines?: number | undefined }

export type ExperimentalPersistentPtyReadOutput = { data: PersistentPtyReadResult | null }["data"]

export type ExperimentalPersistentPtyListInput = { readonly sessionID: string }

export type ExperimentalPersistentPtyListOutput = { data: Array<PersistentPtyInfo> }["data"]

export type ExperimentalPersistentPtyCreateInput = {
  readonly sessionID: string
  readonly command?: string | undefined
  readonly args: ReadonlyArray<string>
  readonly cwd?: string | undefined
  readonly title: string
  readonly env: { readonly [x: string]: string }
  readonly size?: { readonly cols: number; readonly rows: number } | undefined
}

export type ExperimentalPersistentPtyCreateOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtyShutdownOutput = void

export type ExperimentalPersistentPtyHandoffOutput = { handoff: PersistentPtyHandoff | null }

export type ExperimentalPersistentPtyGetInput = { readonly ptyID: string }

export type ExperimentalPersistentPtyGetOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtyUpdateInput = {
  readonly ptyID: string
  readonly attachmentID?: string | undefined
  readonly size: { readonly cols: number; readonly rows: number }
}

export type ExperimentalPersistentPtyUpdateOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtySnapshotInput = { readonly ptyID: string }

export type ExperimentalPersistentPtySnapshotOutput = { data: PersistentPtySnapshot }["data"]

export type ExperimentalPersistentPtyRemoveInput = { readonly ptyID: string }

export type ExperimentalPersistentPtyRemoveOutput = void

export type ExperimentalPersistentPtyConnectTokenInput = {
  readonly ptyID: string
  readonly "x-omnixa-ticket"?: string | undefined
}

export type ExperimentalPersistentPtyConnectTokenOutput = { data: PtyTicketConnectToken }["data"]

export type ShellListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ShellListOutput = { location: LocationPublicRef; data: Array<ShellInfo1> }

export type ShellCreateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly command: string
  readonly cwd?: string | undefined
  readonly timeout?: number | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
}

export type ShellCreateOutput = { location: LocationPublicRef; data: ShellInfo1 }

export type ShellGetInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ShellGetOutput = { location: LocationPublicRef; data: ShellInfo1 }

export type ShellOutputInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly cursor?: number | undefined
  readonly limit?: number | undefined
}

export type ShellOutputOutput = {
  location: LocationPublicRef
  data: { output: string; cursor: number; size: number; truncated: boolean }
}

export type ShellRemoveInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ShellRemoveOutput = void

export type ReferenceListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ReferenceListOutput = { location: LocationPublicRef; data: Array<ReferenceInfo> }

export type WorktreeListInput = { readonly projectID: string }

export type WorktreeListOutput = WorktreeList

export type WorktreeCreateInput = {
  readonly projectID: string
  readonly from?: string | undefined
  readonly branch?: string | undefined
  readonly directory?: string | undefined
  readonly name?: string | undefined
}

export type WorktreeCreateOutput = WorktreeInfo

export type WorktreeRemoveInput = { readonly projectID: string; readonly directory: string; readonly force: boolean }

export type WorktreeRemoveOutput = void

export type WorktreeRefreshInput = { readonly projectID: string }

export type WorktreeRefreshOutput = void

export type VcsInitInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly provider?: string | undefined
}

export type VcsInitOutput = void

export type VcsGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsGetOutput = { location: LocationPublicRef; data: VcsInfo }

export type VcsBaseInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsBaseOutput = { location: LocationPublicRef; data: VcsBase | null }

export type VcsStatusInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsStatusOutput = { location: LocationPublicRef; data: Array<VcsFileStatus> }

export type VcsBranchListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly search?: string | undefined
  readonly limit?: number | undefined
}

export type VcsBranchListOutput = { location: LocationPublicRef; data: VcsBranchList }

export type VcsDiffInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly mode: "working" | "branch" | "committed"
  readonly base?: string | undefined
  readonly context?: number | undefined
}

export type VcsDiffOutput = { location: LocationPublicRef; data: Array<FileDiffInfo> }

export type DebugLocationListOutput = Array<LocationPublicRef>

export type DebugLocationEvictInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type DebugLocationEvictOutput = void

export type MigrationV1StatusOutput =
  | { status: "required" | "completed" }
  | { status: "running"; progress: { label: string; numerator?: number | undefined; denominator?: number | undefined } }
  | { status: "error"; error: string }

export type WebsearchProvidersInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type WebsearchProvidersOutput = { location: LocationPublicRef; data: Array<WebSearchProvider> }

export type WebsearchQueryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly query: string
  readonly providerID?: string | undefined
}

export type WebsearchQueryOutput = { location: LocationPublicRef; data: WebSearchResponse }

export type ConfigGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ConfigGetOutput = Array<ConfigEntry>

export type ConfigShellsOutput = Array<ConfigShellOption>

export type ConfigUpdateInput = {
  readonly shell?: string | null | undefined
  readonly delegated_cli_model?:
    | { readonly providerID: string; readonly modelID: string; readonly credentialID: string }
    | null
    | undefined
}

export type ConfigUpdateOutput = void

export type PromptAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type PromptAssetListOutput = PromptAssetListResponse

export type PromptAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type PromptAssetContentOutput = PromptAssetInfo

export type PromptAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type PromptAssetSourceOutput = AssetPlacementSourceSnapshot

export type PromptAssetInspectInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly template: string
    readonly relativePath: string
  }
  readonly scope: "project" | "global" | "location"
}

export type PromptAssetInspectOutput = PromptAssetInspection

export type PromptAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly template: string
    readonly relativePath: string
  }
  readonly baseRevision?: string | null | undefined
  readonly overwrite: boolean
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type PromptAssetApplyOutput = PromptAssetInfo

export type PromptAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | null | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type PromptAssetDeleteOutput = void

export type PromptAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | null | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type PromptAssetRemoveOutput = void

export type SkillAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type SkillAssetListOutput = SkillAssetListResponse

export type SkillAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type SkillAssetContentOutput = SkillAssetInfo

export type SkillAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type SkillAssetSourceOutput = AssetPlacementSourceSnapshot

export type SkillAssetInspectInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly slash: boolean
    readonly content: string
    readonly triggers: ReadonlyArray<string>
    readonly tags: ReadonlyArray<string>
    readonly relativePath: string
  }
  readonly scope: "project" | "global" | "location"
}

export type SkillAssetInspectOutput = SkillAssetInspection

export type SkillAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly slash: boolean
    readonly content: string
    readonly triggers: ReadonlyArray<string>
    readonly tags: ReadonlyArray<string>
    readonly relativePath: string
  }
  readonly baseRevision?: string | null | undefined
  readonly overwrite: boolean
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type SkillAssetApplyOutput = SkillAssetInfo

export type SkillAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | null | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type SkillAssetDeleteOutput = void

export type SkillAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | null | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type SkillAssetRemoveOutput = void

export type McpAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type McpAssetListOutput = McpAssetListResponse

export type McpAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type McpAssetContentOutput = MCPAssetInfo

export type McpAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type McpAssetSourceOutput = AssetPlacementSourceSnapshot

export type McpAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly command: string
    readonly args: ReadonlyArray<string>
    readonly env: { readonly [x: string]: string }
    readonly configJson: string
    readonly relativePath: string
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
}

export type McpAssetApplyOutput = MCPAssetInfo

export type McpAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type McpAssetDeleteOutput = void

export type McpAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type McpAssetRemoveOutput = void

export type CommandAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type CommandAssetListOutput = CommandAssetListResponse

export type CommandAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type CommandAssetContentOutput = CommandAssetInfo

export type CommandAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
}

export type CommandAssetSourceOutput = AssetPlacementSourceSnapshot

export type CommandAssetInspectInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly invocation: string
    readonly args?: string | undefined
    readonly source: string
    readonly relativePath: string
  }
  readonly scope: "project" | "global" | "location"
}

export type CommandAssetInspectOutput = CommandAssetInspection

export type CommandAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly invocation: string
    readonly args?: string | null
    readonly source: string
    readonly relativePath: string
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type CommandAssetApplyOutput = CommandAssetInfo

export type CommandAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type CommandAssetDeleteOutput = void

export type CommandAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
  readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string } | undefined
}

export type CommandAssetRemoveOutput = void

export type AgentAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type AgentAssetListOutput = AgentAssetListResponse

export type AgentAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type AgentAssetContentOutput = AgentAssetInfo

export type AgentAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type AgentAssetSourceOutput = AssetPlacementSourceSnapshot

export type AgentAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly config: string
    readonly source: string
    readonly relativePath: string
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
}

export type AgentAssetApplyOutput = AgentAssetApplyResult

export type AgentAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type AgentAssetDeleteOutput = void

export type AgentAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type AgentAssetRemoveOutput = void

export type PluginAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type PluginAssetListOutput = PluginAssetListResponse

export type PluginAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type PluginAssetContentOutput = PluginAssetInfo

export type PluginAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type PluginAssetSourceOutput = AssetPlacementSourceSnapshot

export type PluginAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly content: string
    readonly relativePath?: string
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
}

export type PluginAssetApplyOutput = PluginAssetInfo

export type PluginAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type PluginAssetDeleteOutput = void

export type PluginAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type PluginAssetRemoveOutput = void

export type WorkflowAssetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type WorkflowAssetListOutput = WorkflowAssetListResponse

export type WorkflowAssetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type WorkflowAssetContentOutput = WorkflowAssetInfo

export type WorkflowAssetSourceInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type WorkflowAssetSourceOutput = AssetPlacementSourceSnapshot

export type WorkflowAssetApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly content: string
    readonly relativePath?: string
  }
  readonly baseRevision?: string | null | undefined
  readonly overwrite: boolean
}

export type WorkflowAssetApplyOutput = WorkflowAssetInfo

export type WorkflowAssetDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type WorkflowAssetDeleteOutput = void

export type WorkflowAssetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type WorkflowAssetRemoveOutput = void

export type CustomProfileListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type CustomProfileListOutput = CustomProfileListResponse

export type CustomProfileContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type CustomProfileContentOutput = CustomProfileInfo

export type CustomProfileProposalInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID: string
  readonly id: string
}

export type CustomProfileProposalOutput = CustomProfileProposalPending | CustomProfileProposalReady

export type CustomProfileApplyInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly candidate: {
    readonly name: string
    readonly description: string
    readonly relativePath: string
    readonly profile: {
      readonly kind: "custom-profile"
      readonly name: string
      readonly description: string
      readonly root?:
        | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
        | {
            readonly kind: "agent"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
            readonly source: "asset"
            readonly id: string
          }
      readonly agents: ReadonlyArray<{
        readonly kind: "agent"
        readonly relativePath: string
        readonly revision: string
        readonly target?: never
      }>
      readonly workflow?: {
        readonly kind: "workflow"
        readonly relativePath: string
        readonly revision: string
        readonly target?: never
      } | null
      readonly bindings: {
        readonly [x: string]: {
          readonly prompts: ReadonlyArray<{
            readonly kind: "prompt"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }>
          readonly skills: ReadonlyArray<{
            readonly kind: "skill"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }>
          readonly commands?: ReadonlyArray<{
            readonly kind: "command"
            readonly relativePath: string
            readonly revision: string
            readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
          }>
        }
      }
      readonly presentation: "native"
      readonly requestedCapabilities: ReadonlyArray<string>
      readonly mcpBindings?: ReadonlyArray<{
        readonly serverName: string
        readonly ref: { readonly relativePath: string; readonly revision: string }
        readonly transport: "stdio" | "remote"
        readonly command?: ReadonlyArray<string> | null
        readonly url?: string | null
        readonly credentialRef?: string | null
      }>
    }
  }
  readonly baseRevision?: string | null | undefined
  readonly overwrite: boolean
}

export type CustomProfileApplyOutput = CustomProfileInfo

export type CustomProfileDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type CustomProfileDeleteOutput = CustomProfileDeleteResult

export type CustomProfileRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type CustomProfileRemoveOutput = CustomProfileDeleteResult

export type CustomCompositionPlanInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload:
    | {
        readonly source: "temporary"
        readonly model?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly executionSource?: {
          readonly source: string
          readonly contributionID?: string
          readonly connection?:
            | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
            | {
                readonly mode: "managed"
                readonly instanceID?: string
                readonly providerID: string
                readonly credentialID?: string
                readonly modelID?: string
                readonly baseURL?: string
              }
          readonly model?: string
          readonly modelProvider?: string
          readonly options?: {
            readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
          }
          readonly adoption?: {
            readonly planDigest: string
            readonly executionDigest: string
            readonly location: { readonly directory: string; readonly workspaceID?: string }
            readonly selectionKey: string
            readonly sourceID: string
            readonly contributionID: string
            readonly producer: { readonly id: string; readonly revision: string }
            readonly connectionKey: string
            readonly token: string
          }
        }
        readonly profilePath?: string | null
        readonly profileRevision?: string | null
        readonly root?:
          | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
          | {
              readonly kind: "agent"
              readonly relativePath: string
              readonly revision: string
              readonly target?: never
              readonly source: "asset"
              readonly id: string
            }
        readonly agents: ReadonlyArray<{
          readonly kind: "agent"
          readonly relativePath: string
          readonly revision: string
          readonly target?: never
        }>
        readonly workflow?: {
          readonly kind: "workflow"
          readonly relativePath: string
          readonly revision: string
          readonly target?: never
        } | null
        readonly bindings: {
          readonly [x: string]: {
            readonly prompts: ReadonlyArray<{
              readonly kind: "prompt"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }>
            readonly skills: ReadonlyArray<{
              readonly kind: "skill"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }>
            readonly commands?: ReadonlyArray<{
              readonly kind: "command"
              readonly relativePath: string
              readonly revision: string
              readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
            }>
          }
        }
        readonly presentation: "native"
        readonly requestedCapabilities: ReadonlyArray<string>
      }
    | {
        readonly source: "profile"
        readonly model?:
          | {
              readonly id: string
              readonly providerID: string
              readonly variant?: string
              readonly connection?:
                | { readonly type: "credential"; readonly id: string }
                | { readonly type: "env"; readonly name: string }
            }
          | { readonly type: "group"; readonly groupID: string }
        readonly executionSource?: {
          readonly source: string
          readonly contributionID?: string
          readonly connection?:
            | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
            | {
                readonly mode: "managed"
                readonly instanceID?: string
                readonly providerID: string
                readonly credentialID?: string
                readonly modelID?: string
                readonly baseURL?: string
              }
          readonly model?: string
          readonly modelProvider?: string
          readonly options?: {
            readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
          }
          readonly adoption?: {
            readonly planDigest: string
            readonly executionDigest: string
            readonly location: { readonly directory: string; readonly workspaceID?: string }
            readonly selectionKey: string
            readonly sourceID: string
            readonly contributionID: string
            readonly producer: { readonly id: string; readonly revision: string }
            readonly connectionKey: string
            readonly token: string
          }
        }
        readonly profilePath: string
        readonly profileRevision: string
      }
}

export type CustomCompositionPlanOutput = CompositionPlan

export type CustomCompositionStartInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly sessionID?: string | null
    readonly composition:
      | {
          readonly source: "temporary"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath?: string | null
          readonly profileRevision?: string | null
          readonly root?:
            | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
                readonly source: "asset"
                readonly id: string
              }
          readonly agents: ReadonlyArray<{
            readonly kind: "agent"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          }>
          readonly workflow?: {
            readonly kind: "workflow"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          } | null
          readonly bindings: {
            readonly [x: string]: {
              readonly prompts: ReadonlyArray<{
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly skills: ReadonlyArray<{
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly commands?: ReadonlyArray<{
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
            }
          }
          readonly presentation: "native"
          readonly requestedCapabilities: ReadonlyArray<string>
        }
      | {
          readonly source: "profile"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath: string
          readonly profileRevision: string
        }
    readonly expectedPlanDigest?: string | null
    readonly title?: string | null
    readonly model?:
      | {
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
        }
      | { readonly type: "group"; readonly groupID: string }
    readonly executionSource?: {
      readonly source: string
      readonly contributionID?: string
      readonly connection?:
        | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
        | {
            readonly mode: "managed"
            readonly instanceID?: string
            readonly providerID: string
            readonly credentialID?: string
            readonly modelID?: string
            readonly baseURL?: string
          }
      readonly model?: string
      readonly modelProvider?: string
      readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
      readonly adoption?: {
        readonly planDigest: string
        readonly executionDigest: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly selectionKey: string
        readonly sourceID: string
        readonly contributionID: string
        readonly producer: { readonly id: string; readonly revision: string }
        readonly connectionKey: string
        readonly token: string
      }
    }
    readonly executorPreference?: {
      readonly agent: string
      readonly model?:
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
    } | null
  }
}

export type CustomCompositionStartOutput = CompositionStartResponse

export type CustomCompositionAdoptInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly sessionID?: string | null
    readonly composition:
      | {
          readonly source: "temporary"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath?: string | null
          readonly profileRevision?: string | null
          readonly root?:
            | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
                readonly source: "asset"
                readonly id: string
              }
          readonly agents: ReadonlyArray<{
            readonly kind: "agent"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          }>
          readonly workflow?: {
            readonly kind: "workflow"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          } | null
          readonly bindings: {
            readonly [x: string]: {
              readonly prompts: ReadonlyArray<{
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly skills: ReadonlyArray<{
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly commands?: ReadonlyArray<{
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
            }
          }
          readonly presentation: "native"
          readonly requestedCapabilities: ReadonlyArray<string>
        }
      | {
          readonly source: "profile"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath: string
          readonly profileRevision: string
        }
    readonly expectedPlanDigest?: string | null
    readonly title?: string | null
    readonly model?:
      | {
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
        }
      | { readonly type: "group"; readonly groupID: string }
    readonly executionSource?: {
      readonly source: string
      readonly contributionID?: string
      readonly connection?:
        | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
        | {
            readonly mode: "managed"
            readonly instanceID?: string
            readonly providerID: string
            readonly credentialID?: string
            readonly modelID?: string
            readonly baseURL?: string
          }
      readonly model?: string
      readonly modelProvider?: string
      readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
      readonly adoption?: {
        readonly planDigest: string
        readonly executionDigest: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly selectionKey: string
        readonly sourceID: string
        readonly contributionID: string
        readonly producer: { readonly id: string; readonly revision: string }
        readonly connectionKey: string
        readonly token: string
      }
    }
    readonly executorPreference?: {
      readonly agent: string
      readonly model?:
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
    } | null
    readonly adoption?: { readonly token: string }
  }
}

export type CustomCompositionAdoptOutput = CompositionStartResponse

export type CustomCompositionUpgradeInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly sessionID: string
    readonly composition:
      | {
          readonly source: "temporary"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath?: string | null
          readonly profileRevision?: string | null
          readonly root?:
            | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
            | {
                readonly kind: "agent"
                readonly relativePath: string
                readonly revision: string
                readonly target?: never
                readonly source: "asset"
                readonly id: string
              }
          readonly agents: ReadonlyArray<{
            readonly kind: "agent"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          }>
          readonly workflow?: {
            readonly kind: "workflow"
            readonly relativePath: string
            readonly revision: string
            readonly target?: never
          } | null
          readonly bindings: {
            readonly [x: string]: {
              readonly prompts: ReadonlyArray<{
                readonly kind: "prompt"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly skills: ReadonlyArray<{
                readonly kind: "skill"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
              readonly commands?: ReadonlyArray<{
                readonly kind: "command"
                readonly relativePath: string
                readonly revision: string
                readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
              }>
            }
          }
          readonly presentation: "native"
          readonly requestedCapabilities: ReadonlyArray<string>
        }
      | {
          readonly source: "profile"
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executionSource?: {
            readonly source: string
            readonly contributionID?: string
            readonly connection?:
              | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
              | {
                  readonly mode: "managed"
                  readonly instanceID?: string
                  readonly providerID: string
                  readonly credentialID?: string
                  readonly modelID?: string
                  readonly baseURL?: string
                }
            readonly model?: string
            readonly modelProvider?: string
            readonly options?: {
              readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
            }
            readonly adoption?: {
              readonly planDigest: string
              readonly executionDigest: string
              readonly location: { readonly directory: string; readonly workspaceID?: string }
              readonly selectionKey: string
              readonly sourceID: string
              readonly contributionID: string
              readonly producer: { readonly id: string; readonly revision: string }
              readonly connectionKey: string
              readonly token: string
            }
          }
          readonly profilePath: string
          readonly profileRevision: string
        }
    readonly expectedPlanDigest?: string | null
    readonly title?: string | null
    readonly model?:
      | {
          readonly id: string
          readonly providerID: string
          readonly variant?: string
          readonly connection?:
            | { readonly type: "credential"; readonly id: string }
            | { readonly type: "env"; readonly name: string }
        }
      | { readonly type: "group"; readonly groupID: string }
    readonly executionSource?: {
      readonly source: string
      readonly contributionID?: string
      readonly connection?:
        | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
        | {
            readonly mode: "managed"
            readonly instanceID?: string
            readonly providerID: string
            readonly credentialID?: string
            readonly modelID?: string
            readonly baseURL?: string
          }
      readonly model?: string
      readonly modelProvider?: string
      readonly options?: { readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null }
      readonly adoption?: {
        readonly planDigest: string
        readonly executionDigest: string
        readonly location: { readonly directory: string; readonly workspaceID?: string }
        readonly selectionKey: string
        readonly sourceID: string
        readonly contributionID: string
        readonly producer: { readonly id: string; readonly revision: string }
        readonly connectionKey: string
        readonly token: string
      }
    }
    readonly executorPreference?: {
      readonly agent: string
      readonly model?:
        | {
            readonly id: string
            readonly providerID: string
            readonly variant?: string
            readonly connection?:
              | { readonly type: "credential"; readonly id: string }
              | { readonly type: "env"; readonly name: string }
          }
        | { readonly type: "group"; readonly groupID: string }
    } | null
  }
}

export type CustomCompositionUpgradeOutput = CompositionStartResponse

export type CustomCompositionHealthInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type CustomCompositionHealthOutput = CompositionHealth

export type CustomCompositionReferencesInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly kind: string
  readonly path: string
  readonly scope?: ("project" | "global" | "location") | undefined
  readonly targetRoot?: string | undefined
}

export type CustomCompositionReferencesOutput = CustomCompositionReferencesResponse

export type MemoryListOutput = Array<PersonalMemoryInfo>

export type MemoryPendingOutput = Array<PersonalMemoryInfo>

export type MemoryProposeInput = {
  readonly content: string
  readonly source: "explicit" | "derived"
  readonly trustLevel: "high" | "medium" | "low"
  readonly sensitivityLevel: "high" | "medium" | "low"
  readonly sourceSessionID?: string | undefined
  readonly sourceMessageID?: string | undefined
}

export type MemoryProposeOutput = PersonalMemoryInfo

export type MemoryConfirmInput = { readonly id: string; readonly expectedRevision?: number | undefined }

export type MemoryConfirmOutput = PersonalMemoryInfo

export type MemoryRejectInput = { readonly id: string; readonly expectedRevision?: number | undefined }

export type MemoryRejectOutput = PersonalMemoryInfo

export type MemoryEditInput = {
  readonly id: string
  readonly content?: string | undefined
  readonly trustLevel?: ("high" | "medium" | "low") | undefined
  readonly sensitivityLevel?: ("high" | "medium" | "low") | undefined
  readonly expectedRevision?: number | undefined
}

export type MemoryEditOutput = PersonalMemoryInfo

export type MemoryRemoveInput = { readonly id: string; readonly expectedRevision?: number | undefined }

export type MemoryRemoveOutput = PersonalMemoryInfo

export type KbListInput = { readonly scope?: ("global" | "project") | undefined; readonly limit?: number | undefined }

export type KbListOutput = Array<KBNoteNote>

export type KbGetInput = { readonly id: string; readonly scope?: ("global" | "project") | undefined }

export type KbGetOutput = KBNoteNote

export type KbCreateInput = {
  readonly title: string
  readonly content: string
  readonly scope: "global" | "project"
  readonly tags?: ReadonlyArray<string> | undefined
  readonly aliases?: ReadonlyArray<string> | undefined
  readonly format?: ("note" | "summary" | "faq" | "timeline" | "study_guide" | "briefing" | "mindmap") | undefined
}

export type KbCreateOutput = KBNoteNote

export type KbUpdateInput = {
  readonly id: string
  readonly title?: string | undefined
  readonly content?: string | undefined
  readonly tags?: ReadonlyArray<string> | undefined
  readonly aliases?: ReadonlyArray<string> | undefined
}

export type KbUpdateOutput = KBNoteNote

export type KbRemoveInput = { readonly id: string }

export type KbRemoveOutput = void

export type KbBacklinksInput = { readonly id: string; readonly scope?: ("global" | "project") | undefined }

export type KbBacklinksOutput = Array<KBNoteBacklink>

export type KbDanglingInput = { readonly scope?: ("global" | "project") | undefined }

export type KbDanglingOutput = Array<KBNoteDanglingLink>

export type KbSearchInput = {
  readonly query: string
  readonly scope?: ("global" | "project") | undefined
  readonly limit?: number | undefined
}

export type KbSearchOutput = Array<KBNoteNote>

export type NotebookListOutput = Array<NotebookInfo>

export type NotebookCreateInput = { readonly title: string }

export type NotebookCreateOutput = NotebookInfo

export type NotebookGetInput = { readonly id: string }

export type NotebookGetOutput = NotebookInfo

export type NotebookSourcesInput = { readonly id: string }

export type NotebookSourcesOutput = Array<NotebookSource>

export type NotebookSearchSourcesInput = { readonly id: string; readonly query: string }

export type NotebookSearchSourcesOutput = Array<NotebookSource>

export type NotebookAddTextSourceInput = { readonly id: string; readonly title: string; readonly content: string }

export type NotebookAddTextSourceOutput = NotebookSourceDetail

export type NotebookGetSourceInput = { readonly id: string; readonly sourceID: string }

export type NotebookGetSourceOutput = NotebookSourceDetail

export type NotebookReviseSourceInput = {
  readonly id: string
  readonly sourceID: string
  readonly content: string
  readonly title?: string | undefined
}

export type NotebookReviseSourceOutput = NotebookSourceDetail

export type NotebookGetVersionInput = { readonly id: string; readonly versionID: string }

export type NotebookGetVersionOutput = NotebookSourceVersion

export type NotebookRemoveSourceInput = { readonly id: string; readonly sourceID: string }

export type NotebookRemoveSourceOutput = void

export type NotebookNotesInput = { readonly id: string }

export type NotebookNotesOutput = Array<NotebookNote>

export type NotebookSaveNoteInput = { readonly id: string; readonly title: string; readonly content: string }

export type NotebookSaveNoteOutput = NotebookNote

export type NotebookAskInput = {
  readonly id: string
  readonly intentID: string
  readonly prompt: string
  readonly sourceIDs?: ReadonlyArray<string> | undefined
  readonly segmentIDs?: ReadonlyArray<string> | undefined
}

export type NotebookAskOutput = NotebookResearchRun

export type NotebookGenerateStudioInput = {
  readonly id: string
  readonly intentID: string
  readonly format: "briefing" | "flashcards" | "audio_script"
  readonly prompt?: string | undefined
  readonly sourceIDs?: ReadonlyArray<string> | undefined
  readonly segmentIDs?: ReadonlyArray<string> | undefined
}

export type NotebookGenerateStudioOutput = NotebookResearchRun

export type NotebookRunsInput = { readonly id: string }

export type NotebookRunsOutput = Array<NotebookRunSummary>

export type NotebookGetRunInput = { readonly id: string; readonly runID: string }

export type NotebookGetRunOutput = NotebookResearchRun

export type NotebookSaveArtifactInput = { readonly id: string; readonly runID: string; readonly title: string }

export type NotebookSaveArtifactOutput = NotebookStudioArtifact

export type NotebookArtifactsInput = { readonly id: string }

export type NotebookArtifactsOutput = Array<NotebookStudioArtifact>

export type NotebookPreviewPromoteInput = {
  readonly id: string
  readonly sourceKind: "note" | "artifact"
  readonly sourceID: string
  readonly title?: string | undefined
  readonly scope?: ("global" | "project") | undefined
}

export type NotebookPreviewPromoteOutput = NotebookPromotePreview

export type NotebookConfirmPromoteInput = {
  readonly id: string
  readonly expectedRevision: string
  readonly intentID: string
  readonly sourceKind: "note" | "artifact"
  readonly sourceID: string
  readonly title?: string | undefined
  readonly scope?: ("global" | "project") | undefined
}

export type NotebookConfirmPromoteOutput = NotebookPromoteResult

export type SchedulePendingInput = { readonly directory?: string | undefined; readonly workspace?: string | undefined }

export type SchedulePendingOutput = Array<ScheduleInfo>

export type ScheduleListInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleListOutput = Array<ScheduleInfo>

export type ScheduleCancelInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleCancelOutput = ScheduleInfo

export type ScheduleCreateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly sessionID: string
    readonly kind: "reminder" | "prompt" | "goal"
    readonly content: string
    readonly dueAt?: number | "Infinity" | "-Infinity" | "NaN"
    readonly recurrence?: { readonly cron: string; readonly timezone?: string; readonly enabled: boolean }
    readonly timezone: string
    readonly target?:
      | { readonly policy: "existing"; readonly sessionID: string }
      | {
          readonly policy: "new_once"
          readonly template: {
            readonly type: "new_root"
            readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
            readonly location?: { readonly directory: string; readonly workspaceID?: string }
            readonly agent?: string
            readonly model?:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
            readonly executorPreference?: {
              readonly agent: string
              readonly model?:
                | {
                    readonly id: string
                    readonly providerID: string
                    readonly variant?: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                  }
                | { readonly type: "group"; readonly groupID: string }
            }
            readonly composition?:
              | {
                  readonly source: "temporary"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath?: string | null
                  readonly profileRevision?: string | null
                  readonly root?:
                    | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
                    | {
                        readonly kind: "agent"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: never
                        readonly source: "asset"
                        readonly id: string
                      }
                  readonly agents: ReadonlyArray<{
                    readonly kind: "agent"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  }>
                  readonly workflow?: {
                    readonly kind: "workflow"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  } | null
                  readonly bindings: {
                    readonly [x: string]: {
                      readonly prompts: ReadonlyArray<{
                        readonly kind: "prompt"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly skills: ReadonlyArray<{
                        readonly kind: "skill"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly commands?: ReadonlyArray<{
                        readonly kind: "command"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                    }
                  }
                  readonly presentation: "native"
                  readonly requestedCapabilities: ReadonlyArray<string>
                }
              | {
                  readonly source: "profile"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath: string
                  readonly profileRevision: string
                }
            readonly expectedPlanDigest?: string
            readonly title?: string
          }
        }
      | {
          readonly policy: "new"
          readonly template: {
            readonly type: "new_root"
            readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
            readonly location?: { readonly directory: string; readonly workspaceID?: string }
            readonly agent?: string
            readonly model?:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
            readonly executorPreference?: {
              readonly agent: string
              readonly model?:
                | {
                    readonly id: string
                    readonly providerID: string
                    readonly variant?: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                  }
                | { readonly type: "group"; readonly groupID: string }
            }
            readonly composition?:
              | {
                  readonly source: "temporary"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath?: string | null
                  readonly profileRevision?: string | null
                  readonly root?:
                    | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
                    | {
                        readonly kind: "agent"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: never
                        readonly source: "asset"
                        readonly id: string
                      }
                  readonly agents: ReadonlyArray<{
                    readonly kind: "agent"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  }>
                  readonly workflow?: {
                    readonly kind: "workflow"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  } | null
                  readonly bindings: {
                    readonly [x: string]: {
                      readonly prompts: ReadonlyArray<{
                        readonly kind: "prompt"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly skills: ReadonlyArray<{
                        readonly kind: "skill"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly commands?: ReadonlyArray<{
                        readonly kind: "command"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                    }
                  }
                  readonly presentation: "native"
                  readonly requestedCapabilities: ReadonlyArray<string>
                }
              | {
                  readonly source: "profile"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath: string
                  readonly profileRevision: string
                }
            readonly expectedPlanDigest?: string
            readonly title?: string
          }
        }
      | {
          readonly policy: "goal"
          readonly goalID: string
          readonly resumeAuthorization?: { readonly goalRevision: number; readonly pauseVersion: number }
        }
    readonly executionPolicy?: {
      readonly delivery: "queue" | "steer"
      readonly missed: "catch_up" | "skip"
      readonly acceptance?: readonly [
        (
          | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
          | {
              readonly kind: "verifier"
              readonly claim: string
              readonly files: readonly [string, ...Array<string>]
              readonly packages: readonly [
                { readonly directory: string; readonly script?: string },
                ...Array<{ readonly directory: string; readonly script?: string }>,
              ]
            }
        ),
        ...Array<
          | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
          | {
              readonly kind: "verifier"
              readonly claim: string
              readonly files: readonly [string, ...Array<string>]
              readonly packages: readonly [
                { readonly directory: string; readonly script?: string },
                ...Array<{ readonly directory: string; readonly script?: string }>,
              ]
            }
        >,
      ]
    }
    readonly clientIntentID?: string
  }
}

export type ScheduleCreateOutput = ScheduleRule

export type ScheduleRulesInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleRulesOutput = Array<ScheduleRule>

export type ScheduleRuleInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleRuleOutput = ScheduleRule

export type ScheduleEditInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly expectedRevision: number
    readonly content?: string
    readonly dueAt?: number | "Infinity" | "-Infinity" | "NaN"
    readonly recurrence?: { readonly cron: string; readonly timezone?: string; readonly enabled: boolean } | null
    readonly timezone?: string
    readonly target?:
      | { readonly policy: "existing"; readonly sessionID: string }
      | {
          readonly policy: "new_once"
          readonly template: {
            readonly type: "new_root"
            readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
            readonly location?: { readonly directory: string; readonly workspaceID?: string }
            readonly agent?: string
            readonly model?:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
            readonly executorPreference?: {
              readonly agent: string
              readonly model?:
                | {
                    readonly id: string
                    readonly providerID: string
                    readonly variant?: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                  }
                | { readonly type: "group"; readonly groupID: string }
            }
            readonly composition?:
              | {
                  readonly source: "temporary"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath?: string | null
                  readonly profileRevision?: string | null
                  readonly root?:
                    | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
                    | {
                        readonly kind: "agent"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: never
                        readonly source: "asset"
                        readonly id: string
                      }
                  readonly agents: ReadonlyArray<{
                    readonly kind: "agent"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  }>
                  readonly workflow?: {
                    readonly kind: "workflow"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  } | null
                  readonly bindings: {
                    readonly [x: string]: {
                      readonly prompts: ReadonlyArray<{
                        readonly kind: "prompt"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly skills: ReadonlyArray<{
                        readonly kind: "skill"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly commands?: ReadonlyArray<{
                        readonly kind: "command"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                    }
                  }
                  readonly presentation: "native"
                  readonly requestedCapabilities: ReadonlyArray<string>
                }
              | {
                  readonly source: "profile"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath: string
                  readonly profileRevision: string
                }
            readonly expectedPlanDigest?: string
            readonly title?: string
          }
        }
      | {
          readonly policy: "new"
          readonly template: {
            readonly type: "new_root"
            readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
            readonly location?: { readonly directory: string; readonly workspaceID?: string }
            readonly agent?: string
            readonly model?:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
            readonly executorPreference?: {
              readonly agent: string
              readonly model?:
                | {
                    readonly id: string
                    readonly providerID: string
                    readonly variant?: string
                    readonly connection?:
                      | { readonly type: "credential"; readonly id: string }
                      | { readonly type: "env"; readonly name: string }
                  }
                | { readonly type: "group"; readonly groupID: string }
            }
            readonly composition?:
              | {
                  readonly source: "temporary"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath?: string | null
                  readonly profileRevision?: string | null
                  readonly root?:
                    | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
                    | {
                        readonly kind: "agent"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: never
                        readonly source: "asset"
                        readonly id: string
                      }
                  readonly agents: ReadonlyArray<{
                    readonly kind: "agent"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  }>
                  readonly workflow?: {
                    readonly kind: "workflow"
                    readonly relativePath: string
                    readonly revision: string
                    readonly target?: never
                  } | null
                  readonly bindings: {
                    readonly [x: string]: {
                      readonly prompts: ReadonlyArray<{
                        readonly kind: "prompt"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly skills: ReadonlyArray<{
                        readonly kind: "skill"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                      readonly commands?: ReadonlyArray<{
                        readonly kind: "command"
                        readonly relativePath: string
                        readonly revision: string
                        readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                      }>
                    }
                  }
                  readonly presentation: "native"
                  readonly requestedCapabilities: ReadonlyArray<string>
                }
              | {
                  readonly source: "profile"
                  readonly model?:
                    | {
                        readonly id: string
                        readonly providerID: string
                        readonly variant?: string
                        readonly connection?:
                          | { readonly type: "credential"; readonly id: string }
                          | { readonly type: "env"; readonly name: string }
                      }
                    | { readonly type: "group"; readonly groupID: string }
                  readonly executionSource?: {
                    readonly source: string
                    readonly contributionID?: string
                    readonly connection?:
                      | {
                          readonly mode: "native_default"
                          readonly instanceID?: string
                          readonly configProfile?: string
                        }
                      | {
                          readonly mode: "managed"
                          readonly instanceID?: string
                          readonly providerID: string
                          readonly credentialID?: string
                          readonly modelID?: string
                          readonly baseURL?: string
                        }
                    readonly model?: string
                    readonly modelProvider?: string
                    readonly options?: {
                      readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                    }
                    readonly adoption?: {
                      readonly planDigest: string
                      readonly executionDigest: string
                      readonly location: { readonly directory: string; readonly workspaceID?: string }
                      readonly selectionKey: string
                      readonly sourceID: string
                      readonly contributionID: string
                      readonly producer: { readonly id: string; readonly revision: string }
                      readonly connectionKey: string
                      readonly token: string
                    }
                  }
                  readonly profilePath: string
                  readonly profileRevision: string
                }
            readonly expectedPlanDigest?: string
            readonly title?: string
          }
        }
      | {
          readonly policy: "goal"
          readonly goalID: string
          readonly resumeAuthorization?: { readonly goalRevision: number; readonly pauseVersion: number }
        }
    readonly executionPolicy?: {
      readonly delivery: "queue" | "steer"
      readonly missed: "catch_up" | "skip"
      readonly acceptance?: readonly [
        (
          | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
          | {
              readonly kind: "verifier"
              readonly claim: string
              readonly files: readonly [string, ...Array<string>]
              readonly packages: readonly [
                { readonly directory: string; readonly script?: string },
                ...Array<{ readonly directory: string; readonly script?: string }>,
              ]
            }
        ),
        ...Array<
          | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
          | {
              readonly kind: "verifier"
              readonly claim: string
              readonly files: readonly [string, ...Array<string>]
              readonly packages: readonly [
                { readonly directory: string; readonly script?: string },
                ...Array<{ readonly directory: string; readonly script?: string }>,
              ]
            }
        >,
      ]
    }
    readonly clientIntentID?: string
  }
}

export type ScheduleEditOutput = ScheduleRule

export type SchedulePauseInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: { readonly expectedRevision: number }
}

export type SchedulePauseOutput = ScheduleRule

export type ScheduleResumeInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: { readonly expectedRevision: number }
}

export type ScheduleResumeOutput = ScheduleRule

export type ScheduleCancelRuleInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: { readonly expectedRevision: number }
}

export type ScheduleCancelRuleOutput = ScheduleRule

export type ScheduleRunOnceInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: { readonly expectedRevision: number }
}

export type ScheduleRunOnceOutput = ScheduleOccurrence

export type ScheduleRunsInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleRunsOutput = Array<ScheduleOccurrence>

export type ScheduleCancelRunInput = {
  readonly occurrenceID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleCancelRunOutput = ScheduleOccurrence

export type ScheduleDeliveryRecentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly limit?: number | undefined
}

export type ScheduleDeliveryRecentOutput = Array<ScheduleDelivery>

export type ScheduleDeliveryInboxInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleDeliveryInboxOutput = Array<ScheduleDelivery>

export type ScheduleDeliveryReadInput = {
  readonly deliveryKey: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ScheduleDeliveryReadOutput = void

export type ImportParserParseInput = { readonly content: string }

export type ImportParserParseOutput = ImportParserResult

export type AgentTaskListInput = { readonly directory?: string | undefined; readonly workspace?: string | undefined }

export type AgentTaskListOutput = Array<SessionTaskInfo>

export type WorkArtifactStatusInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkArtifactStatusOutput = WorkArtifactStatusResult

export type WorkArtifactApplyInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID: string
  readonly expectedContentDigest: string
  readonly title: string
  readonly relativePath: string
  readonly overwrite: boolean
  readonly expectedFileDigest?: string | undefined
  readonly expectedReviewRevision?: string | undefined
  readonly clientIntentID: string
}

export type WorkArtifactApplyOutput = WorkArtifactArtifactRecord1

export type WorkArtifactReviewInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly action: "submit" | "request_changes" | "respond" | "re_review" | "approve" | "reopen"
  readonly messageID?: string | undefined
  readonly expectedCandidateDigest?: string | undefined
}

export type WorkArtifactReviewOutput = WorkReviewReview1

export type WorkPresetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly category?: ("it-development" | "video-creation" | "academic" | "general-office") | undefined
  readonly search?: string | undefined
}

export type WorkPresetListOutput = WorkPresetListResult

export type WorkPresetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id?: string | undefined
  readonly scope?: ("project" | "global" | "location") | undefined
  readonly path?: string | undefined
}

export type WorkPresetContentOutput = WorkPresetPreset

export type WorkPresetApplyInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly scope: "project" | "global" | "location"
  readonly relativePath?: string | undefined
  readonly candidate: {
    readonly id: string
    readonly title: string
    readonly category: "it-development" | "video-creation" | "academic" | "general-office"
    readonly description: string
    readonly guided: boolean
    readonly guidance: string
    readonly questions: ReadonlyArray<{
      readonly key: string
      readonly prompt: string
      readonly required: boolean
      readonly options?: ReadonlyArray<string> | null
    }>
    readonly outputType: "markdown" | "table" | "mixed"
    readonly artifact: { readonly title: string; readonly filename: string; readonly relativeDir?: string | null }
    readonly recommendedAgent?: "work-orchestrator" | "meta"
    readonly requireReview?: boolean
    readonly linkedAssets?: ReadonlyArray<
      | { readonly kind: "agent"; readonly relativePath: string; readonly revision: string; readonly target?: never }
      | {
          readonly kind: "prompt"
          readonly relativePath: string
          readonly revision: string
          readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
        }
      | {
          readonly kind: "skill"
          readonly relativePath: string
          readonly revision: string
          readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
        }
      | { readonly kind: "workflow"; readonly relativePath: string; readonly revision: string; readonly target?: never }
      | {
          readonly kind: "command"
          readonly relativePath: string
          readonly revision: string
          readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
        }
      | { readonly kind: "mcp"; readonly relativePath: string; readonly revision: string; readonly target?: never }
    >
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
}

export type WorkPresetApplyOutput = WorkPresetPreset

export type WorkPresetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly scope: "project" | "global" | "location"
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type WorkPresetRemoveOutput = void

export type WorkPresetPreferencesInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id: string
  readonly scope?: "global" | "location" | undefined
  readonly pinned?: boolean | undefined
  readonly enabled?: boolean | undefined
}

export type WorkPresetPreferencesOutput = WorkPresetPreset

export type AssistantPresetListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly search?: string | undefined
}

export type AssistantPresetListOutput = AssistantPresetListResult

export type AssistantPresetContentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id?: string | undefined
  readonly scope?: ("project" | "global" | "location") | undefined
  readonly path?: string | undefined
}

export type AssistantPresetContentOutput = AssistantPresetPreset

export type AssistantPresetApplyInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly scope: "project" | "global" | "location"
  readonly relativePath?: string | undefined
  readonly candidate: {
    readonly id: string
    readonly title: string
    readonly description: string
    readonly icon?: string
    readonly guidance: string
    readonly recommendedAgent?: "meta" | "build" | "plan"
    readonly capabilities?: {
      readonly kb?: boolean
      readonly memory?: boolean
      readonly reminders?: boolean
      readonly websearch?: boolean
      readonly workspaceWrite?: "ask" | "deny"
    }
    readonly linkedAssets?: ReadonlyArray<
      | {
          readonly kind: "prompt"
          readonly relativePath: string
          readonly revision: string
          readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
        }
      | {
          readonly kind: "skill"
          readonly relativePath: string
          readonly revision: string
          readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
        }
      | { readonly kind: "mcp"; readonly relativePath: string; readonly revision: string; readonly target?: never }
    >
  }
  readonly baseRevision?: string | undefined
  readonly overwrite: boolean
}

export type AssistantPresetApplyOutput = AssistantPresetPreset

export type AssistantPresetRemoveInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly scope: "project" | "global" | "location"
  readonly relativePath: string
  readonly baseRevision?: string | undefined
}

export type AssistantPresetRemoveOutput = void

export type AssistantPresetPreferencesInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id: string
  readonly scope?: "global" | "location" | undefined
  readonly pinned?: boolean | undefined
  readonly enabled?: boolean | undefined
}

export type AssistantPresetPreferencesOutput = AssistantPresetPreset

export type ControlPlaneMoveSessionInput = {
  readonly sessionID: string
  readonly destination: { readonly directory: string }
  readonly moveChanges?: boolean | undefined
}

export type ControlPlaneMoveSessionOutput = void

export type ControlAuthSetInput = {
  readonly providerID: string
  readonly payload:
    | {
        readonly type: "oauth"
        readonly refresh: string
        readonly access: string
        readonly expires: number
        readonly accountId?: string | undefined
        readonly enterpriseUrl?: string | undefined
      }
    | { readonly type: "api"; readonly key: string; readonly metadata?: { readonly [x: string]: string } | undefined }
    | { readonly type: "wellknown"; readonly key: string; readonly token: string }
}

export type ControlAuthSetOutput = boolean

export type ControlAuthRemoveInput = { readonly providerID: string }

export type ControlAuthRemoveOutput = boolean

export type ControlAppLogInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly service: string
  readonly level: "debug" | "info" | "error" | "warn"
  readonly message: string
  readonly extra?: { readonly [x: string]: unknown } | undefined
}

export type ControlAppLogOutput = boolean

export type SyncStartInput = { readonly directory?: string | undefined; readonly workspace?: string | undefined }

export type SyncStartOutput = boolean

export type SyncReplayInput = {
  readonly workspace?: string | undefined
  readonly directory: string
  readonly events: readonly [
    {
      readonly id: string
      readonly aggregateID: string
      readonly seq: number
      readonly type: string
      readonly data: { readonly [x: string]: unknown }
    },
    ...Array<{
      readonly id: string
      readonly aggregateID: string
      readonly seq: number
      readonly type: string
      readonly data: { readonly [x: string]: unknown }
    }>,
  ]
}

export type SyncReplayOutput = SyncReplayResponse

export type SyncStealInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly sessionID: string
}

export type SyncStealOutput = SyncSessionPayload

export type SyncHistoryListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: { readonly [x: string]: number }
}

export type SyncHistoryListOutput = Array<SyncHistoryEvent>

export type QuestionListInput = { readonly directory?: string | undefined; readonly workspace?: string | undefined }

export type QuestionListOutput = Array<QuestionRequest>

export type QuestionReplyInput = {
  readonly requestID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly answers: ReadonlyArray<ReadonlyArray<string>>
}

export type QuestionReplyOutput = boolean

export type QuestionRejectInput = {
  readonly requestID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type QuestionRejectOutput = boolean

export type DelegationResultInput = {
  readonly delegationID: string
  readonly turnID: string
  readonly participantID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly deliveryOrigin: string
  readonly senderParticipantID: string
  readonly attempt: number
}

export type DelegationResultOutput = DelegationResult

export type DelegationListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly parentSessionID?: string | undefined
  readonly includeArchived?: boolean | undefined
}

export type DelegationListOutput = Array<DelegationLegacyState>

export type DelegationCreateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly parentSessionID: string
  readonly title: string
}

export type DelegationCreateOutput = DelegationLegacyState

export type DelegationGetInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type DelegationGetOutput = DelegationLegacyState

export type DelegationAddParticipantInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly provider: string
  readonly target: string
  readonly role: "implementer" | "reviewer" | "approver" | "observer"
  readonly context: "fresh" | "fork"
}

export type DelegationAddParticipantOutput = DelegationParticipantInfo

export type DelegationListTurnsInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type DelegationListTurnsOutput = Array<DelegationTurnInfo>

export type DelegationAppendTurnInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly kind: "task" | "evidence" | "review" | "repair" | "close"
  readonly prompt?: string | undefined
  readonly promptSummary?: string | undefined
  readonly evidenceDigest?: string | undefined
  readonly revisionDigest?: string | undefined
  readonly participantIDs: ReadonlyArray<string>
  readonly delivery: "steer" | "queue"
  readonly deliveryOrigin: string
  readonly senderParticipantID: string
}

export type DelegationAppendTurnOutput = DelegationTurnInfo

export type DelegationRetryInput = {
  readonly delegationID: string
  readonly turnID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly participantID: string
}

export type DelegationRetryOutput = DelegationLegacyState

export type DelegationReconcileInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly participantID?: string | undefined
  readonly turnID?: string | undefined
  readonly decision: "resume" | "retry" | "fork" | "close"
}

export type DelegationReconcileOutput = DelegationLegacyState

export type DelegationRetractRejectionInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly participantID?: string | undefined
  readonly reason: string
}

export type DelegationRetractRejectionOutput = DelegationLegacyState

export type DelegationSteerInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly turnID: string
  readonly participantID: string
}

export type DelegationSteerOutput = DelegationLegacyState

export type DelegationInterruptInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly participantID?: string | undefined
}

export type DelegationInterruptOutput = DelegationLegacyState

export type DelegationCompleteInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly summary?: string | undefined
}

export type DelegationCompleteOutput = DelegationLegacyState

export type DelegationCloseInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly reason?: string | undefined
}

export type DelegationCloseOutput = DelegationLegacyState

export type DelegationArchiveInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type DelegationArchiveOutput = DelegationLegacyState

export type DelegationUnarchiveInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type DelegationUnarchiveOutput = DelegationLegacyState

export type DelegationForkInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly title?: string | undefined
  readonly reason?: string | undefined
}

export type DelegationForkOutput = DelegationLegacyState

export type DelegationDeleteInput = {
  readonly delegationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly purge: boolean
}

export type DelegationDeleteOutput = void

export type ProjectCopyNameExperimentalProjectCopyGenerateNameInput = {
  readonly projectID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly context?: string | undefined
}

export type ProjectCopyNameExperimentalProjectCopyGenerateNameOutput = ProjectCopyGenerateNameResponse

export type FileInstanceFindTextInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly pattern: string
}

export type FileInstanceFindTextOutput = Array<FindMatch>

export type FileInstanceFindFilesInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly query: string
  readonly dirs?: "true" | "false" | undefined
  readonly type?: "file" | "directory" | undefined
  readonly limit?: number | undefined
}

export type FileInstanceFindFilesOutput = Array<string>

export type FileInstanceFindSymbolsInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly query: string
}

export type FileInstanceFindSymbolsOutput = Array<LSPSymbol>

export type FileInstanceFileListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type FileInstanceFileListOutput = Array<FileNode>

export type FileInstanceFileReadInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly path: string
}

export type FileInstanceFileReadOutput = FileContent

export type FileInstanceFileStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type FileInstanceFileStatusOutput = Array<FileStatus>

export type PtyInstancePtyShellsInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PtyInstancePtyShellsOutput = Array<PtyShellItem>

export type PtyInstancePtyListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PtyInstancePtyListOutput = Array<Pty>

export type PtyInstancePtyCreateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly command?: string | undefined
  readonly args?: ReadonlyArray<string> | undefined
  readonly cwd?: string | undefined
  readonly title?: string | undefined
  readonly env?: { readonly [x: string]: string } | undefined
}

export type PtyInstancePtyCreateOutput = Pty

export type PtyInstancePtyGetInput = {
  readonly ptyID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PtyInstancePtyGetOutput = Pty

export type PtyInstancePtyUpdateInput = {
  readonly ptyID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly title?: string | undefined
  readonly size?: { readonly rows: number; readonly cols: number } | undefined
}

export type PtyInstancePtyUpdateOutput = Pty

export type PtyInstancePtyRemoveInput = {
  readonly ptyID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PtyInstancePtyRemoveOutput = boolean

export type PtyInstancePtyConnectTokenInput = {
  readonly ptyID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PtyInstancePtyConnectTokenOutput = PtyTicketConnectToken

export type ProjectInstanceProjectInstanceListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProjectInstanceProjectInstanceListOutput = Array<ProjectInstanceInfo>

export type ProjectInstanceProjectInstanceCurrentInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProjectInstanceProjectInstanceCurrentOutput = ProjectInstanceInfo

export type ProjectInstanceProjectInstanceInitGitInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProjectInstanceProjectInstanceInitGitOutput = ProjectInstanceInfo

export type ProjectInstanceProjectInstanceUpdateInput = {
  readonly projectID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly name?: string | null | undefined
  readonly icon?: { readonly url?: string; readonly override?: string; readonly color?: string } | null | undefined
  readonly commands?: { readonly start?: string } | null | undefined
}

export type ProjectInstanceProjectInstanceUpdateOutput = ProjectInstanceInfo

export type ProjectInstanceProjectInstanceDirectoriesInput = {
  readonly projectID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProjectInstanceProjectInstanceDirectoriesOutput = ProjectDirectories

export type PermissionInstancePermissionListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type PermissionInstancePermissionListOutput = Array<PermissionV1Request>

export type PermissionInstancePermissionReplyInput = {
  readonly requestID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly reply: "once" | "always" | "reject"
  readonly message?: string | undefined
}

export type PermissionInstancePermissionReplyOutput = boolean

export type McpInstanceMcpStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpStatusOutput = McpInstanceStatusMap

export type McpInstanceMcpAddInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly name: string
  readonly config:
    | {
        readonly type: "local"
        readonly command: ReadonlyArray<string>
        readonly cwd?: string
        readonly environment?: { readonly [x: string]: string }
        readonly enabled?: boolean
        readonly timeout?: number
      }
    | {
        readonly type: "remote"
        readonly url: string
        readonly enabled?: boolean
        readonly headers?: { readonly [x: string]: string }
        readonly oauth?:
          | {
              readonly clientId?: string
              readonly clientSecret?: string
              readonly scope?: string
              readonly callbackPort?: number
              readonly redirectUri?: string
            }
          | false
        readonly timeout?: number
      }
}

export type McpInstanceMcpAddOutput = McpInstanceStatusMap

export type McpInstanceMcpAuthStartInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpAuthStartOutput = McpInstanceAuthStartResponse

export type McpInstanceMcpAuthCallbackInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly code: string
}

export type McpInstanceMcpAuthCallbackOutput =
  | McpStatusConnected
  | McpStatusPending
  | McpStatusDisabled
  | McpStatusFailed
  | McpStatusNeedsAuth

export type McpInstanceMcpAuthAuthenticateInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpAuthAuthenticateOutput =
  | McpStatusConnected
  | McpStatusPending
  | McpStatusDisabled
  | McpStatusFailed
  | McpStatusNeedsAuth

export type McpInstanceMcpAuthRemoveInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpAuthRemoveOutput = McpInstanceAuthRemoveResponse

export type McpInstanceMcpConnectInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpConnectOutput = boolean

export type McpInstanceMcpDisconnectInput = {
  readonly name: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type McpInstanceMcpDisconnectOutput = boolean

export type ConfigInstanceConfigInstanceGetInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ConfigInstanceConfigInstanceGetOutput = Config

export type ConfigInstanceConfigInstanceUpdateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly $schema?: string | undefined
  readonly shell?: string | undefined
  readonly logLevel?: ("DEBUG" | "INFO" | "WARN" | "ERROR") | undefined
  readonly server?:
    | {
        readonly port?: number
        readonly hostname?: string
        readonly mdns?: boolean
        readonly mdnsDomain?: string
        readonly cors?: ReadonlyArray<string>
      }
    | undefined
  readonly command?:
    | {
        readonly [x: string]: {
          readonly template: string
          readonly description?: string
          readonly agent?: string
          readonly model?: string
          readonly variant?: string
          readonly subtask?: boolean
        }
      }
    | undefined
  readonly skills?: { readonly paths?: ReadonlyArray<string>; readonly urls?: ReadonlyArray<string> } | undefined
  readonly references?:
    | {
        readonly [x: string]:
          | string
          | {
              readonly repository: string
              readonly branch?: string
              readonly description?: string
              readonly hidden?: boolean
            }
          | { readonly path: string; readonly description?: string; readonly hidden?: boolean }
      }
    | undefined
  readonly reference?:
    | {
        readonly [x: string]:
          | string
          | {
              readonly repository: string
              readonly branch?: string
              readonly description?: string
              readonly hidden?: boolean
            }
          | { readonly path: string; readonly description?: string; readonly hidden?: boolean }
      }
    | undefined
  readonly watcher?: { readonly ignore?: ReadonlyArray<string> } | undefined
  readonly snapshot?: boolean | undefined
  readonly plugin?: ReadonlyArray<string | readonly [string, { readonly [x: string]: JsonValue }]> | undefined
  readonly share?: "manual" | "auto" | "disabled" | undefined
  readonly autoshare?: boolean | undefined
  readonly autoupdate?: boolean | "notify" | undefined
  readonly disabled_providers?: ReadonlyArray<string> | undefined
  readonly enabled_providers?: ReadonlyArray<string> | undefined
  readonly model?: string | undefined
  readonly small_model?: string | undefined
  readonly default_agent?: string | undefined
  readonly username?: string | undefined
  readonly mode?:
    | ({
        readonly build?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly plan?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
      } & {
        readonly [x: string]: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
      })
    | undefined
  readonly agent?:
    | ({
        readonly plan?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly build?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly general?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly explore?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly title?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly summary?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
        readonly compaction?: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
      } & {
        readonly [x: string]: {
          readonly model?: string
          readonly variant?: string
          readonly temperature?: number
          readonly top_p?: number
          readonly prompt?: string
          readonly tools?: { readonly [x: string]: boolean }
          readonly disable?: boolean
          readonly description?: string
          readonly mode?: "subagent" | "primary" | "all"
          readonly hidden?: boolean
          readonly options?: { readonly [x: string]: any }
          readonly color?: string | "primary" | "secondary" | "accent" | "success" | "warning" | "error" | "info"
          readonly steps?: number
          readonly maxSteps?: number
          readonly permission?:
            | ("ask" | "allow" | "deny")
            | ({
                readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly external_directory?:
                  | ("ask" | "allow" | "deny")
                  | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly todowrite?: "ask" | "allow" | "deny"
                readonly question?: "ask" | "allow" | "deny"
                readonly webfetch?: "ask" | "allow" | "deny"
                readonly websearch?: "ask" | "allow" | "deny"
                readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
                readonly doom_loop?: "ask" | "allow" | "deny"
                readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              } & {
                readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
              })
        } & { readonly [x: string]: any }
      })
    | undefined
  readonly provider?:
    | {
        readonly [x: string]: {
          readonly api?: string
          readonly name?: string
          readonly env?: ReadonlyArray<string>
          readonly id?: string
          readonly npm?: string
          readonly whitelist?: ReadonlyArray<string>
          readonly blacklist?: ReadonlyArray<string>
          readonly options?: {
            readonly apiKey?: string
            readonly baseURL?: string
            readonly enterpriseUrl?: string
            readonly setCacheKey?: boolean
            readonly timeout?: number | false
            readonly headerTimeout?: number | false
            readonly chunkTimeout?: number
          } & { readonly [x: string]: any }
          readonly models?: {
            readonly [x: string]: {
              readonly id?: string
              readonly name?: string
              readonly family?: string
              readonly release_date?: string
              readonly attachment?: boolean
              readonly reasoning?: boolean
              readonly temperature?: boolean
              readonly tool_call?: boolean
              readonly interleaved?: true | { readonly field: "reasoning" | "reasoning_content" | "reasoning_details" }
              readonly cost?: {
                readonly input: number
                readonly output: number
                readonly cache_read?: number
                readonly cache_write?: number
                readonly context_over_200k?: {
                  readonly input: number
                  readonly output: number
                  readonly cache_read?: number
                  readonly cache_write?: number
                }
              }
              readonly limit?: { readonly context: number; readonly input?: number; readonly output: number }
              readonly modalities?: {
                readonly input?: ReadonlyArray<"text" | "audio" | "image" | "video" | "pdf">
                readonly output?: ReadonlyArray<"text" | "audio" | "image" | "video" | "pdf">
              }
              readonly experimental?: boolean
              readonly status?: "alpha" | "beta" | "deprecated" | "active"
              readonly provider?: { readonly npm?: string; readonly api?: string }
              readonly options?: { readonly [x: string]: any }
              readonly headers?: { readonly [x: string]: string }
              readonly variants?: {
                readonly [x: string]: { readonly disabled?: boolean } & { readonly [x: string]: any }
              }
            }
          }
        }
      }
    | undefined
  readonly mcp?:
    | {
        readonly [x: string]:
          | {
              readonly type: "local"
              readonly command: ReadonlyArray<string>
              readonly cwd?: string
              readonly environment?: { readonly [x: string]: string }
              readonly enabled?: boolean
              readonly timeout?: number
            }
          | {
              readonly type: "remote"
              readonly url: string
              readonly enabled?: boolean
              readonly headers?: { readonly [x: string]: string }
              readonly oauth?:
                | {
                    readonly clientId?: string
                    readonly clientSecret?: string
                    readonly scope?: string
                    readonly callbackPort?: number
                    readonly redirectUri?: string
                  }
                | false
              readonly timeout?: number
            }
          | { readonly enabled: boolean }
      }
    | undefined
  readonly cli_agents?:
    | {
        readonly [x: string]: {
          readonly command: string
          readonly description?: string | null
          readonly args?: ReadonlyArray<string> | null
          readonly output?: "claude-jsonl" | "codex-jsonl" | "plain" | null
          readonly transport?: "jsonl" | "sdk" | "acp" | "app-server" | null
          readonly timeout?: number | null
        }
      }
    | undefined
  readonly formatter?:
    | boolean
    | {
        readonly [x: string]: {
          readonly disabled?: boolean
          readonly command?: ReadonlyArray<string>
          readonly environment?: { readonly [x: string]: string }
          readonly extensions?: ReadonlyArray<string>
        }
      }
    | undefined
  readonly lsp?:
    | boolean
    | {
        readonly [x: string]:
          | { readonly disabled: true }
          | {
              readonly command: ReadonlyArray<string>
              readonly extensions?: ReadonlyArray<string>
              readonly disabled?: boolean
              readonly env?: { readonly [x: string]: string }
              readonly initialization?: { readonly [x: string]: JsonValue }
            }
      }
    | undefined
  readonly instructions?: ReadonlyArray<string> | undefined
  readonly layout?: ("auto" | "stretch") | undefined
  readonly permission?:
    | ("ask" | "allow" | "deny")
    | ({
        readonly read?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly edit?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly glob?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly grep?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly list?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly bash?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly task?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly external_directory?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly todowrite?: "ask" | "allow" | "deny"
        readonly question?: "ask" | "allow" | "deny"
        readonly webfetch?: "ask" | "allow" | "deny"
        readonly websearch?: "ask" | "allow" | "deny"
        readonly lsp?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
        readonly doom_loop?: "ask" | "allow" | "deny"
        readonly skill?: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" }
      } & { readonly [x: string]: ("ask" | "allow" | "deny") | { readonly [x: string]: "ask" | "allow" | "deny" } })
    | undefined
  readonly tools?: { readonly [x: string]: boolean } | undefined
  readonly attachment?:
    | {
        readonly image?: {
          readonly auto_resize?: boolean
          readonly max_width?: number
          readonly max_height?: number
          readonly max_base64_bytes?: number
        }
      }
    | undefined
  readonly enterprise?: { readonly url?: string } | undefined
  readonly tool_output?: { readonly max_lines?: number; readonly max_bytes?: number } | undefined
  readonly compaction?:
    | {
        readonly auto?: boolean
        readonly prune?: boolean
        readonly tail_turns?: number
        readonly preserve_recent_tokens?: number
        readonly reserved?: number
      }
    | undefined
  readonly experimental?:
    | {
        readonly disable_paste_summary?: boolean
        readonly batch_tool?: boolean
        readonly openTelemetry?: boolean
        readonly primary_tools?: ReadonlyArray<string>
        readonly continue_loop_on_deny?: boolean
        readonly mcp_timeout?: number
        readonly policies?: ReadonlyArray<{
          readonly action: "provider.use" | "tool.use" | "integration.use"
          readonly resource: string
          readonly effect: "allow" | "deny"
        }>
      }
    | undefined
  readonly subagent_attended_default?: boolean | undefined
}

export type ConfigInstanceConfigInstanceUpdateOutput = Config

export type ConfigInstanceConfigInstanceProvidersInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ConfigInstanceConfigInstanceProvidersOutput = ProviderInstanceConfigProvidersResult

export type WorkspaceInstanceExperimentalWorkspaceAdapterListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceAdapterListOutput = Array<WorkspaceInstanceAdapterEntry>

export type WorkspaceInstanceExperimentalWorkspaceListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceListOutput = Array<WorkspaceInstanceInfo>

export type WorkspaceInstanceExperimentalWorkspaceCreateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id?: string | undefined
  readonly type: string
  readonly branch?: string | null | undefined
  readonly extra?: unknown | null | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceCreateOutput = WorkspaceInstanceInfo

export type WorkspaceInstanceExperimentalWorkspaceSyncListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceSyncListOutput = void

export type WorkspaceInstanceExperimentalWorkspaceStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceStatusOutput = Array<WorkspaceInstanceConnectionStatus>

export type WorkspaceInstanceExperimentalWorkspaceRemoveInput = {
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceRemoveOutput = WorkspaceInstanceInfo | undefined

export type WorkspaceInstanceExperimentalWorkspaceWarpInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly id: string | null
  readonly sessionID: string
  readonly copyChanges?: boolean | undefined
}

export type WorkspaceInstanceExperimentalWorkspaceWarpOutput = void

export type ProviderInstanceProviderInstanceListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProviderInstanceProviderInstanceListOutput = ProviderInstanceListResult

export type ProviderInstanceProviderInstanceAuthInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type ProviderInstanceProviderInstanceAuthOutput = ProviderAuthMethods

export type ProviderInstanceProviderInstanceOauthAuthorizeInput = {
  readonly providerID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly method: number
  readonly inputs?: { readonly [x: string]: string } | undefined
}

export type ProviderInstanceProviderInstanceOauthAuthorizeOutput = ProviderAuthAuthorization | undefined

export type ProviderInstanceProviderInstanceOauthCallbackInput = {
  readonly providerID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly method: number
  readonly code?: string | undefined
}

export type ProviderInstanceProviderInstanceOauthCallbackOutput = boolean

export type ProviderInstanceProviderInstanceDiscoverInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly baseURL: string
  readonly api?: string | undefined
  readonly apiKey?: string | undefined
}

export type ProviderInstanceProviderInstanceDiscoverOutput = Array<ProviderDiscoverDiscoveredModel>

export type InstanceInstanceInstanceInstanceDisposeInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceInstanceDisposeOutput = boolean

export type InstanceInstanceInstancePathGetInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstancePathGetOutput = InstancePathInfo

export type InstanceInstanceInstanceVcsGetInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceVcsGetOutput = InstanceVcsInfo

export type InstanceInstanceInstanceVcsStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceVcsStatusOutput = Array<InstanceVcsFileStatus>

export type InstanceInstanceInstanceVcsDiffInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly mode: "git" | "branch"
  readonly context?: number | undefined
}

export type InstanceInstanceInstanceVcsDiffOutput = Array<InstanceVcsFileDiff>

export type InstanceInstanceInstanceVcsDiffRawInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly mode: "git" | "branch"
  readonly context?: number | undefined
}

export type InstanceInstanceInstanceVcsDiffRawOutput = { file: string; patch: string }

export type InstanceInstanceInstanceVcsApplyInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly patch: string
}

export type InstanceInstanceInstanceVcsApplyOutput = InstanceVcsApplyResult

export type InstanceInstanceInstanceVcsStageInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly files: ReadonlyArray<string>
}

export type InstanceInstanceInstanceVcsStageOutput = void

export type InstanceInstanceInstanceVcsUnstageInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly files: ReadonlyArray<string>
}

export type InstanceInstanceInstanceVcsUnstageOutput = void

export type InstanceInstanceInstanceVcsCommitInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly message: string
}

export type InstanceInstanceInstanceVcsCommitOutput = void

export type InstanceInstanceInstanceVcsLogInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceVcsLogOutput = Array<InstanceVcsCommitEntry>

export type InstanceInstanceInstanceCommandListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceCommandListOutput = Array<CommandInstanceInfo>

export type InstanceInstanceInstanceAgentListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceAgentListOutput = Array<InstanceAgentInfo>

export type InstanceInstanceInstanceSkillListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceSkillListOutput = Array<SkillInstanceInfo>

export type InstanceInstanceInstanceLspStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceLspStatusOutput = Array<LSPStatus>

export type InstanceInstanceInstanceFormatterStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type InstanceInstanceInstanceFormatterStatusOutput = Array<FormatterStatus>

export type SessionInstanceSessionInstanceSessionListInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly scope?: "project" | undefined
  readonly mode?: ("chat" | "coding" | "work" | "assistant" | "custom") | undefined
  readonly path?: string | undefined
  readonly roots?: boolean | undefined
  readonly start?: number | undefined
  readonly search?: string | undefined
  readonly limit?: number | undefined
}

export type SessionInstanceSessionInstanceSessionListOutput = Array<SessionInstanceInfo>

export type SessionInstanceSessionInstanceSessionStatusInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionStatusOutput = { [x: string]: SessionInstanceStatusInfo }

export type SessionInstanceSessionInstanceSessionGetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionGetOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionChildrenInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionChildrenOutput = Array<SessionInstanceInfo>

export type SessionInstanceSessionInstanceSessionIdentityInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionIdentityOutput = SessionIdentityIdentity

export type SessionInstanceSessionInstanceSessionTodoInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTodoOutput = Array<SessionInstanceTodo>

export type SessionInstanceSessionInstanceSessionTaskUpdateInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: ReadonlyArray<{
    readonly id?: string | null
    readonly content: string
    readonly status: "pending" | "in_progress" | "completed" | "cancelled" | "scheduled" | "failed"
    readonly priority: "high" | "medium" | "low"
    readonly parentID?: string | null
    readonly agentID?: string | null
    readonly scheduledAt?: number | "Infinity" | "-Infinity" | "NaN" | null
    readonly recurrence?: { readonly cron: string; readonly timezone?: string; readonly enabled: boolean } | null
    readonly spawnedFrom?: string | null
    readonly dependsOn?: ReadonlyArray<string> | null
  }>
}

export type SessionInstanceSessionInstanceSessionTaskUpdateOutput = Array<SessionTaskInfo>

export type SessionInstanceSessionInstanceSessionTaskGetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTaskGetOutput = Array<SessionTaskInfo>

export type SessionInstanceSessionInstanceSessionTaskPatchInput = {
  readonly sessionID: string
  readonly taskID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly status?: ("pending" | "in_progress" | "completed" | "cancelled" | "scheduled" | "failed") | undefined
  readonly content?: string | undefined
  readonly priority?: ("high" | "medium" | "low") | undefined
  readonly expectedRevision?: number | undefined
}

export type SessionInstanceSessionInstanceSessionTaskPatchOutput = SessionTaskInfo

export type SessionInstanceSessionInstanceSessionTaskCreateInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly id?: string | null
    readonly content: string
    readonly status: "pending" | "in_progress" | "completed" | "cancelled" | "scheduled" | "failed"
    readonly priority: "high" | "medium" | "low"
    readonly parentID?: string | null
    readonly agentID?: string | null
    readonly scheduledAt?: number | "Infinity" | "-Infinity" | "NaN" | null
    readonly recurrence?: { readonly cron: string; readonly timezone?: string; readonly enabled: boolean } | null
    readonly spawnedFrom?: string | null
    readonly dependsOn?: ReadonlyArray<string> | null
  }
}

export type SessionInstanceSessionInstanceSessionTaskCreateOutput = SessionTaskInfo

export type SessionInstanceSessionInstanceSessionTaskDeleteInput = {
  readonly sessionID: string
  readonly taskID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTaskDeleteOutput = SessionTaskInfo

export type SessionInstanceSessionInstanceSessionTaskReorderInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly ids: ReadonlyArray<string>
  readonly expectedRevision?: number | undefined
}

export type SessionInstanceSessionInstanceSessionTaskReorderOutput = Array<SessionTaskInfo>

export type SessionInstanceSessionInstanceSessionTaskDispatchInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly operationID: string
    readonly inputID: string
    readonly replacesOperationID?: string
    readonly taskID?: string
    readonly expectedRevision?: number
    readonly target:
      | {
          readonly type: "new_root"
          readonly mode: "chat" | "coding" | "work" | "assistant" | "custom"
          readonly location?: { readonly directory: string; readonly workspaceID?: string }
          readonly agent?: string
          readonly model?:
            | {
                readonly id: string
                readonly providerID: string
                readonly variant?: string
                readonly connection?:
                  | { readonly type: "credential"; readonly id: string }
                  | { readonly type: "env"; readonly name: string }
              }
            | { readonly type: "group"; readonly groupID: string }
          readonly executorPreference?: {
            readonly agent: string
            readonly model?:
              | {
                  readonly id: string
                  readonly providerID: string
                  readonly variant?: string
                  readonly connection?:
                    | { readonly type: "credential"; readonly id: string }
                    | { readonly type: "env"; readonly name: string }
                }
              | { readonly type: "group"; readonly groupID: string }
          }
          readonly composition?:
            | {
                readonly source: "temporary"
                readonly model?:
                  | {
                      readonly id: string
                      readonly providerID: string
                      readonly variant?: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                    }
                  | { readonly type: "group"; readonly groupID: string }
                readonly executionSource?: {
                  readonly source: string
                  readonly contributionID?: string
                  readonly connection?:
                    | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
                    | {
                        readonly mode: "managed"
                        readonly instanceID?: string
                        readonly providerID: string
                        readonly credentialID?: string
                        readonly modelID?: string
                        readonly baseURL?: string
                      }
                  readonly model?: string
                  readonly modelProvider?: string
                  readonly options?: {
                    readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                  }
                  readonly adoption?: {
                    readonly planDigest: string
                    readonly executionDigest: string
                    readonly location: { readonly directory: string; readonly workspaceID?: string }
                    readonly selectionKey: string
                    readonly sourceID: string
                    readonly contributionID: string
                    readonly producer: { readonly id: string; readonly revision: string }
                    readonly connectionKey: string
                    readonly token: string
                  }
                }
                readonly profilePath?: string | null
                readonly profileRevision?: string | null
                readonly root?:
                  | { readonly source: "builtin"; readonly id: "build" | "plan" | "meta"; readonly revision?: string }
                  | {
                      readonly kind: "agent"
                      readonly relativePath: string
                      readonly revision: string
                      readonly target?: never
                      readonly source: "asset"
                      readonly id: string
                    }
                readonly agents: ReadonlyArray<{
                  readonly kind: "agent"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                }>
                readonly workflow?: {
                  readonly kind: "workflow"
                  readonly relativePath: string
                  readonly revision: string
                  readonly target?: never
                } | null
                readonly bindings: {
                  readonly [x: string]: {
                    readonly prompts: ReadonlyArray<{
                      readonly kind: "prompt"
                      readonly relativePath: string
                      readonly revision: string
                      readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                    }>
                    readonly skills: ReadonlyArray<{
                      readonly kind: "skill"
                      readonly relativePath: string
                      readonly revision: string
                      readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                    }>
                    readonly commands?: ReadonlyArray<{
                      readonly kind: "command"
                      readonly relativePath: string
                      readonly revision: string
                      readonly target?: { readonly scope: "project" | "global" | "location"; readonly root: string }
                    }>
                  }
                }
                readonly presentation: "native"
                readonly requestedCapabilities: ReadonlyArray<string>
              }
            | {
                readonly source: "profile"
                readonly model?:
                  | {
                      readonly id: string
                      readonly providerID: string
                      readonly variant?: string
                      readonly connection?:
                        | { readonly type: "credential"; readonly id: string }
                        | { readonly type: "env"; readonly name: string }
                    }
                  | { readonly type: "group"; readonly groupID: string }
                readonly executionSource?: {
                  readonly source: string
                  readonly contributionID?: string
                  readonly connection?:
                    | { readonly mode: "native_default"; readonly instanceID?: string; readonly configProfile?: string }
                    | {
                        readonly mode: "managed"
                        readonly instanceID?: string
                        readonly providerID: string
                        readonly credentialID?: string
                        readonly modelID?: string
                        readonly baseURL?: string
                      }
                  readonly model?: string
                  readonly modelProvider?: string
                  readonly options?: {
                    readonly [x: string]: string | number | "Infinity" | "-Infinity" | "NaN" | boolean | null
                  }
                  readonly adoption?: {
                    readonly planDigest: string
                    readonly executionDigest: string
                    readonly location: { readonly directory: string; readonly workspaceID?: string }
                    readonly selectionKey: string
                    readonly sourceID: string
                    readonly contributionID: string
                    readonly producer: { readonly id: string; readonly revision: string }
                    readonly connectionKey: string
                    readonly token: string
                  }
                }
                readonly profilePath: string
                readonly profileRevision: string
              }
          readonly expectedPlanDigest?: string
          readonly title?: string
        }
      | { readonly type: "existing_root"; readonly sessionID: string }
    readonly description?: string
    readonly prompt: string
    readonly files?: ReadonlyArray<{
      readonly uri: string
      readonly name?: string
      readonly description?: string
      readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
    }>
    readonly reference?: {
      readonly sourceSessionID: string
      readonly boundary:
        | { readonly type: "before"; readonly messageID: string }
        | { readonly type: "through"; readonly messageID: string }
    }
    readonly delivery: "steer" | "queue"
    readonly resume: boolean
    readonly background?: boolean
    readonly acceptance?: readonly [
      (
        | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
        | {
            readonly kind: "verifier"
            readonly claim: string
            readonly files: readonly [string, ...Array<string>]
            readonly packages: readonly [
              { readonly directory: string; readonly script?: string },
              ...Array<{ readonly directory: string; readonly script?: string }>,
            ]
          }
      ),
      ...Array<
        | { readonly kind: "command"; readonly claim: string; readonly command: string; readonly cwd: string }
        | {
            readonly kind: "verifier"
            readonly claim: string
            readonly files: readonly [string, ...Array<string>]
            readonly packages: readonly [
              { readonly directory: string; readonly script?: string },
              ...Array<{ readonly directory: string; readonly script?: string }>,
            ]
          }
      >,
    ]
  }
}

export type SessionInstanceSessionInstanceSessionTaskDispatchOutput = SessionTaskOperationInfo

export type SessionInstanceSessionInstanceSessionTaskOperationsInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly taskID?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTaskOperationsOutput = Array<SessionTaskOperationInfo>

export type SessionInstanceSessionInstanceSessionTaskOperationInput = {
  readonly sessionID: string
  readonly operationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTaskOperationOutput = SessionTaskOperationInfo

export type SessionInstanceSessionInstanceSessionTaskCancelOperationInput = {
  readonly sessionID: string
  readonly operationID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionTaskCancelOperationOutput = SessionTaskOperationInfo

export type SessionInstanceSessionInstanceSessionDiffInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | undefined
}

export type SessionInstanceSessionInstanceSessionDiffOutput = Array<FileDiffInfo>

export type SessionInstanceSessionInstanceSessionMessagesInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly limit?: number | undefined
  readonly before?: string | undefined
}

export type SessionInstanceSessionInstanceSessionMessagesOutput = Array<SessionInstanceWithParts>

export type SessionInstanceSessionInstanceSessionMessageInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionMessageOutput = SessionInstanceWithParts

export type SessionInstanceSessionInstanceSessionCreateInput = {
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload: {
    readonly parentID?: string | null
    readonly mode?: ("chat" | "coding" | "work" | "assistant" | "custom") | null
    readonly presetCategoryId?: ("it-development" | "video-creation" | "academic" | "general-office") | null
    readonly title?: string | null
    readonly agent?: string | null
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null
    readonly metadata?: { readonly [x: string]: any } | null
    readonly permission?: ReadonlyArray<{
      readonly permission: string
      readonly pattern: string
      readonly action: "allow" | "deny" | "ask"
    }> | null
    readonly permissionTier?: ("propose" | "full") | null
    readonly attended?: boolean | null
    readonly workspaceID?: string | null
  } | null
}

export type SessionInstanceSessionInstanceSessionCreateOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionDeleteOutput = boolean

export type SessionInstanceSessionInstanceSessionUpdateInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly title?: string | undefined
  readonly metadata?: { readonly [x: string]: any } | undefined
  readonly permission?:
    | ReadonlyArray<{
        readonly permission: string
        readonly pattern: string
        readonly action: "allow" | "deny" | "ask"
      }>
    | undefined
  readonly permissionTier?: ("propose" | "full") | undefined
  readonly time?: { readonly archived?: number | undefined } | undefined
}

export type SessionInstanceSessionInstanceSessionUpdateOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionForkInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | undefined
}

export type SessionInstanceSessionInstanceSessionForkOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionAbortInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionAbortOutput = boolean

export type SessionInstanceSessionInstanceSessionInitInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly modelID: string
  readonly providerID: string
  readonly messageID: string
}

export type SessionInstanceSessionInstanceSessionInitOutput = boolean

export type SessionInstanceSessionInstanceSessionShareInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionShareOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionUnshareInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionUnshareOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionSummarizeInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly providerID: string
  readonly modelID: string
  readonly auto?: boolean | undefined
}

export type SessionInstanceSessionInstanceSessionSummarizeOutput = boolean

export type SessionInstanceSessionInstanceSessionPromptInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | null | undefined
  readonly model?: { readonly providerID: string; readonly modelID: string } | null | undefined
  readonly agent?: string | null | undefined
  readonly noReply?: boolean | null | undefined
  readonly tools?: { readonly [x: string]: boolean } | null | undefined
  readonly format?:
    | (
        | { readonly type: "text" }
        | {
            readonly type: "json_schema"
            readonly schema: { readonly [x: string]: any }
            readonly retryCount?: number | null | null
          }
      )
    | null
    | undefined
  readonly system?: string | null | undefined
  readonly variant?: string | null | undefined
  readonly delegationOrigin?:
    | { readonly turnID: string; readonly deliveryOrigin: string; readonly senderParticipantID: string }
    | null
    | undefined
  readonly parts: ReadonlyArray<
    | {
        readonly id?: string | null
        readonly type: "text"
        readonly text: string
        readonly synthetic?: boolean | null
        readonly ignored?: boolean | null
        readonly time?: { readonly start: number; readonly end?: number | null } | null
        readonly metadata?: { readonly [x: string]: any } | null
      }
    | {
        readonly id?: string | null
        readonly type: "file"
        readonly mime: string
        readonly filename?: string | null
        readonly url: string
        readonly source?:
          | (
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "file"
                  readonly path: string
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "symbol"
                  readonly path: string
                  readonly range: {
                    readonly start: { readonly line: number; readonly character: number }
                    readonly end: { readonly line: number; readonly character: number }
                  }
                  readonly name: string
                  readonly kind: number
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "resource"
                  readonly clientName: string
                  readonly uri: string
                }
            )
          | null
      }
    | {
        readonly id?: string | null
        readonly type: "agent"
        readonly name: string
        readonly source?: { readonly value: string; readonly start: number; readonly end: number } | null
      }
    | {
        readonly id?: string | null
        readonly type: "subtask"
        readonly prompt: string
        readonly description: string
        readonly agent: string
        readonly model?: { readonly providerID: string; readonly modelID: string } | null
        readonly command?: string | null
      }
  >
}

export type SessionInstanceSessionInstanceSessionPromptOutput = SessionInstanceWithParts

export type SessionInstanceSessionInstanceSessionPromptAsyncInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | null | undefined
  readonly model?: { readonly providerID: string; readonly modelID: string } | null | undefined
  readonly agent?: string | null | undefined
  readonly noReply?: boolean | null | undefined
  readonly tools?: { readonly [x: string]: boolean } | null | undefined
  readonly format?:
    | (
        | { readonly type: "text" }
        | {
            readonly type: "json_schema"
            readonly schema: { readonly [x: string]: any }
            readonly retryCount?: number | null | null
          }
      )
    | null
    | undefined
  readonly system?: string | null | undefined
  readonly variant?: string | null | undefined
  readonly delegationOrigin?:
    | { readonly turnID: string; readonly deliveryOrigin: string; readonly senderParticipantID: string }
    | null
    | undefined
  readonly parts: ReadonlyArray<
    | {
        readonly id?: string | null
        readonly type: "text"
        readonly text: string
        readonly synthetic?: boolean | null
        readonly ignored?: boolean | null
        readonly time?: { readonly start: number; readonly end?: number | null } | null
        readonly metadata?: { readonly [x: string]: any } | null
      }
    | {
        readonly id?: string | null
        readonly type: "file"
        readonly mime: string
        readonly filename?: string | null
        readonly url: string
        readonly source?:
          | (
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "file"
                  readonly path: string
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "symbol"
                  readonly path: string
                  readonly range: {
                    readonly start: { readonly line: number; readonly character: number }
                    readonly end: { readonly line: number; readonly character: number }
                  }
                  readonly name: string
                  readonly kind: number
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "resource"
                  readonly clientName: string
                  readonly uri: string
                }
            )
          | null
      }
    | {
        readonly id?: string | null
        readonly type: "agent"
        readonly name: string
        readonly source?: { readonly value: string; readonly start: number; readonly end: number } | null
      }
    | {
        readonly id?: string | null
        readonly type: "subtask"
        readonly prompt: string
        readonly description: string
        readonly agent: string
        readonly model?: { readonly providerID: string; readonly modelID: string } | null
        readonly command?: string | null
      }
  >
}

export type SessionInstanceSessionInstanceSessionPromptAsyncOutput = void

export type SessionInstanceSessionInstanceSessionCommandInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | undefined
  readonly agent?: string | undefined
  readonly model?: string | undefined
  readonly arguments: string
  readonly command: string
  readonly variant?: string | undefined
  readonly parts?:
    | ReadonlyArray<{
        readonly id?: string | undefined
        readonly type: "file"
        readonly mime: string
        readonly filename?: string | undefined
        readonly url: string
        readonly source?:
          | (
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "file"
                  readonly path: string
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "symbol"
                  readonly path: string
                  readonly range: {
                    readonly start: { readonly line: number; readonly character: number }
                    readonly end: { readonly line: number; readonly character: number }
                  }
                  readonly name: string
                  readonly kind: number
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "resource"
                  readonly clientName: string
                  readonly uri: string
                }
            )
          | undefined
      }>
    | undefined
}

export type SessionInstanceSessionInstanceSessionCommandOutput = SessionInstanceWithParts

export type SessionInstanceSessionInstanceSessionShellInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID?: string | undefined
  readonly agent: string
  readonly model?: { readonly providerID: string; readonly modelID: string } | undefined
  readonly command: string
}

export type SessionInstanceSessionInstanceSessionShellOutput = SessionInstanceWithParts

export type SessionInstanceSessionInstanceSessionRevertInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly messageID: string
  readonly partID?: string | undefined
}

export type SessionInstanceSessionInstanceSessionRevertOutput = SessionInstanceInfo

export type SessionInstanceSessionInstanceSessionUnrevertInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionUnrevertOutput = SessionInstanceInfo

export type SessionInstanceSessionInstancePermissionRespondInput = {
  readonly sessionID: string
  readonly permissionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly response: "once" | "always" | "reject"
}

export type SessionInstanceSessionInstancePermissionRespondOutput = boolean

export type SessionInstanceSessionInstancePermissionOverrideGetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstancePermissionOverrideGetOutput = { enabled: boolean }

export type SessionInstanceSessionInstancePermissionOverridePutInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly acknowledged?: boolean | undefined
}

export type SessionInstanceSessionInstancePermissionOverridePutOutput = { enabled: boolean }

export type SessionInstanceSessionInstancePermissionOverrideDeleteInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstancePermissionOverrideDeleteOutput = { enabled: boolean }

export type SessionInstanceSessionInstanceSessionDeleteMessageInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionDeleteMessageOutput = boolean

export type SessionInstanceSessionInstancePartDeleteInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly partID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstancePartDeleteOutput = boolean

export type SessionInstanceSessionInstancePartUpdateInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly partID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly payload:
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "text"
        readonly text: string
        readonly synthetic?: boolean | undefined
        readonly ignored?: boolean | undefined
        readonly time?: { readonly start: number; readonly end?: number | undefined } | undefined
        readonly metadata?: { readonly [x: string]: any } | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "subtask"
        readonly prompt: string
        readonly description: string
        readonly agent: string
        readonly model?: { readonly providerID: string; readonly modelID: string } | undefined
        readonly command?: string | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "reasoning"
        readonly text: string
        readonly metadata?: { readonly [x: string]: any } | undefined
        readonly time: { readonly start: number; readonly end?: number | undefined }
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "file"
        readonly mime: string
        readonly filename?: string | undefined
        readonly url: string
        readonly source?:
          | (
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "file"
                  readonly path: string
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "symbol"
                  readonly path: string
                  readonly range: {
                    readonly start: { readonly line: number; readonly character: number }
                    readonly end: { readonly line: number; readonly character: number }
                  }
                  readonly name: string
                  readonly kind: number
                }
              | {
                  readonly text: { readonly value: string; readonly start: number; readonly end: number }
                  readonly type: "resource"
                  readonly clientName: string
                  readonly uri: string
                }
            )
          | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "tool"
        readonly callID: string
        readonly tool: string
        readonly state:
          | { readonly status: "pending"; readonly input: { readonly [x: string]: any }; readonly raw: string }
          | {
              readonly status: "running"
              readonly input: { readonly [x: string]: any }
              readonly title?: string | undefined
              readonly metadata?: { readonly [x: string]: any } | undefined
              readonly time: { readonly start: number }
            }
          | {
              readonly status: "completed"
              readonly input: { readonly [x: string]: any }
              readonly output: string
              readonly title: string
              readonly metadata: { readonly [x: string]: any }
              readonly time: { readonly start: number; readonly end: number; readonly compacted?: number | undefined }
              readonly attachments?:
                | ReadonlyArray<{
                    readonly id: string
                    readonly sessionID: string
                    readonly messageID: string
                    readonly type: "file"
                    readonly mime: string
                    readonly filename?: string | undefined
                    readonly url: string
                    readonly source?:
                      | (
                          | {
                              readonly text: { readonly value: string; readonly start: number; readonly end: number }
                              readonly type: "file"
                              readonly path: string
                            }
                          | {
                              readonly text: { readonly value: string; readonly start: number; readonly end: number }
                              readonly type: "symbol"
                              readonly path: string
                              readonly range: {
                                readonly start: { readonly line: number; readonly character: number }
                                readonly end: { readonly line: number; readonly character: number }
                              }
                              readonly name: string
                              readonly kind: number
                            }
                          | {
                              readonly text: { readonly value: string; readonly start: number; readonly end: number }
                              readonly type: "resource"
                              readonly clientName: string
                              readonly uri: string
                            }
                        )
                      | undefined
                  }>
                | undefined
            }
          | {
              readonly status: "error"
              readonly input: { readonly [x: string]: any }
              readonly error: string
              readonly metadata?: { readonly [x: string]: any } | undefined
              readonly time: { readonly start: number; readonly end: number }
            }
        readonly metadata?: { readonly [x: string]: any } | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "step-start"
        readonly snapshot?: string | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "step-finish"
        readonly reason: string
        readonly snapshot?: string | undefined
        readonly cost: number
        readonly tokens: {
          readonly total?: number | undefined
          readonly input: number
          readonly output: number
          readonly reasoning: number
          readonly cache: { readonly read: number; readonly write: number }
        }
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "snapshot"
        readonly snapshot: string
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "patch"
        readonly hash: string
        readonly files: ReadonlyArray<string>
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "agent"
        readonly name: string
        readonly source?: { readonly value: string; readonly start: number; readonly end: number } | undefined
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "retry"
        readonly attempt: number
        readonly error: {
          readonly name: "APIError"
          readonly data: {
            readonly message: string
            readonly statusCode?: number | undefined
            readonly isRetryable: boolean
            readonly responseHeaders?: { readonly [x: string]: string } | undefined
            readonly responseBody?: string | undefined
            readonly metadata?: { readonly [x: string]: string } | undefined
          }
        }
        readonly time: { readonly created: number }
      }
    | {
        readonly id: string
        readonly sessionID: string
        readonly messageID: string
        readonly type: "compaction"
        readonly auto: boolean
        readonly overflow?: boolean | undefined
        readonly tail_start_id?: string | undefined
      }
}

export type SessionInstanceSessionInstancePartUpdateOutput = SessionV1Part1

export type SessionInstanceSessionInstanceSessionCacheDiagnosticsInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionCacheDiagnosticsOutput = SessionInstanceCacheDiagnostics

export type SessionInstanceSessionInstanceSessionMetaInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionMetaOutput = MetaAgentRead

export type SessionInstanceSessionInstanceSessionProjectMemoryGetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly category?: ("code_trap" | "protocol" | "api" | "workflow") | undefined
  readonly keyword?: string | undefined
}

export type SessionInstanceSessionInstanceSessionProjectMemoryGetOutput = Array<MetaAgentMemoryRecord>

export type SessionInstanceSessionInstanceSessionProjectMemoryRemoveInput = {
  readonly sessionID: string
  readonly id: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionProjectMemoryRemoveOutput = void

export type SessionInstanceSessionInstanceSessionToolSummaryInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionToolSummaryOutput = Array<SessionInstanceToolSummary>

export type SessionInstanceSessionInstanceSessionCompositionInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
}

export type SessionInstanceSessionInstanceSessionCompositionOutput = CompositionSnapshotV1 | CompositionSnapshotV2

export type SessionInstanceSessionInstanceSessionWorkflowGetInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly runID?: string | undefined
}

export type SessionInstanceSessionInstanceSessionWorkflowGetOutput = WorkflowAssetWorkflowStatusResponse

export type SessionInstanceSessionInstanceSessionWorkflowRunInput = {
  readonly sessionID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly requestID: string
  readonly expectedSnapshotDigest: string
}

export type SessionInstanceSessionInstanceSessionWorkflowRunOutput = WorkflowAssetWorkflowStatusResponse

export type SessionInstanceSessionInstanceSessionWorkflowCancelRunInput = {
  readonly sessionID: string
  readonly runID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRunRevision: number
}

export type SessionInstanceSessionInstanceSessionWorkflowCancelRunOutput = WorkflowAssetWorkflowStatusResponse

export type SessionInstanceSessionInstanceSessionWorkflowCancelStepInput = {
  readonly sessionID: string
  readonly runID: string
  readonly stepRunID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly expectedRunRevision: number
  readonly expectedStepRevision: number
}

export type SessionInstanceSessionInstanceSessionWorkflowCancelStepOutput = WorkflowAssetWorkflowStatusResponse

export type SessionInstanceSessionInstanceSessionWorkflowRetryStepInput = {
  readonly sessionID: string
  readonly runID: string
  readonly stepRunID: string
  readonly directory?: string | undefined
  readonly workspace?: string | undefined
  readonly requestID: string
  readonly expectedRunRevision: number
  readonly expectedStepRevision: number
}

export type SessionInstanceSessionInstanceSessionWorkflowRetryStepOutput = WorkflowAssetWorkflowStatusResponse
