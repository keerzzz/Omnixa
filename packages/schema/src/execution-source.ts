export * as ExecutionSource from "./execution-source.js"

import { Schema } from "effect"
import { Event } from "./event.js"
import { Location } from "./location.js"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"
import { ID as MessageID } from "./session-message-id.js"

/** Logical execution source identifier ("builtin", "claude-code", "codex", or plugin-defined ID). */
export const ID = Schema.String.check(Schema.isNonEmpty()).annotate({
  identifier: "ExecutionSource.ID",
})
export type ID = typeof ID.Type

export const BuiltinID: ID = "builtin"

export const Producer = Schema.Struct({
  id: Schema.String,
  revision: Schema.String,
}).annotate({ identifier: "ExecutionSource.Producer" })
export type Producer = typeof Producer.Type

export const NativeDefaultConnection = Schema.Struct({
  mode: Schema.Literal("native_default"),
  instanceID: Schema.String.pipe(optional),
  configProfile: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.NativeDefaultConnection" })
export type NativeDefaultConnection = typeof NativeDefaultConnection.Type

/** Omnixa-managed connection: stores only credential references (never raw secrets). */
export const ManagedConnection = Schema.Struct({
  mode: Schema.Literal("managed"),
  instanceID: Schema.String.pipe(optional),
  providerID: Schema.String,
  credentialID: Schema.String.pipe(optional),
  modelID: Schema.String.pipe(optional),
  baseURL: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.ManagedConnection" })
export type ManagedConnection = typeof ManagedConnection.Type

export const Connection = Schema.Union([NativeDefaultConnection, ManagedConnection]).pipe(
  Schema.toTaggedUnion("mode"),
  Schema.annotate({ identifier: "ExecutionSource.Connection" }),
)
export type Connection = typeof Connection.Type

export const SourceAdoptionConfirmation = Schema.Struct({
  planDigest: Schema.String,
  executionDigest: Schema.String,
  location: Location.Ref,
  selectionKey: Schema.String,
  sourceID: ID,
  contributionID: Schema.String,
  producer: Producer,
  connectionKey: Schema.String,
  token: Schema.String,
}).annotate({ identifier: "ExecutionSource.SourceAdoptionConfirmation" })
export type SourceAdoptionConfirmation = typeof SourceAdoptionConfirmation.Type

export const OptionValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Null]).annotate({
  identifier: "ExecutionSource.OptionValue",
})
export type OptionValue = typeof OptionValue.Type

export const Selection = Schema.Struct({
  source: ID,
  contributionID: Schema.String.pipe(optional),
  connection: Connection.pipe(optional),
  model: Schema.String.pipe(optional),
  modelProvider: Schema.String.pipe(optional),
  options: Schema.Record(Schema.String, OptionValue).pipe(optional),
  adoption: SourceAdoptionConfirmation.pipe(optional),
}).annotate({ identifier: "ExecutionSource.Selection" })
export type Selection = typeof Selection.Type

export const CapabilityStatus = Schema.Literals(["supported", "unverified", "unsupported"]).annotate({
  identifier: "ExecutionSource.CapabilityStatus",
})
export type CapabilityStatus = typeof CapabilityStatus.Type

export const PermissionHandling = Schema.Literals(["native", "omnixa_intercept", "unsupported"]).annotate({
  identifier: "ExecutionSource.PermissionHandling",
})
export type PermissionHandling = typeof PermissionHandling.Type

export const Capabilities = Schema.Struct({
  streaming: CapabilityStatus.pipe(optional),
  slashCommands: CapabilityStatus.pipe(optional),
  persistentSession: CapabilityStatus,
  resume: CapabilityStatus,
  nativeInject: CapabilityStatus,
  inlineHandoff: CapabilityStatus,
  historyRead: CapabilityStatus,
  historyPagination: CapabilityStatus,
  attachments: Schema.Struct({
    inlineBytes: CapabilityStatus,
    serverPath: CapabilityStatus,
    remoteUpload: CapabilityStatus,
  }),
  permissions: Schema.Struct({
    command: PermissionHandling,
    fileWrite: PermissionHandling,
    permissionsApproval: PermissionHandling,
    userInput: PermissionHandling,
    mcpElicitation: PermissionHandling,
    dynamicTool: PermissionHandling,
  }),
  cancel: CapabilityStatus,
  steer: CapabilityStatus,
  readResult: CapabilityStatus,
  nativeFork: CapabilityStatus,
  nativeDelete: CapabilityStatus,
  usage: CapabilityStatus,
}).annotate({ identifier: "ExecutionSource.Capabilities" })
export type Capabilities = typeof Capabilities.Type

export const Availability = Schema.Union([
  Schema.Struct({ status: Schema.Literal("ready") }),
  Schema.Struct({ status: Schema.Literal("disabled"), reason: Schema.String }),
  Schema.Struct({ status: Schema.Literal("missing_dependency"), reason: Schema.String }),
  Schema.Struct({
    status: Schema.Literal("protocol_incompatible"),
    reason: Schema.String,
    detectedVersion: Schema.String.pipe(optional),
    requiredVersion: Schema.String.pipe(optional),
  }),
  Schema.Struct({ status: Schema.Literal("unverified_producer"), reason: Schema.String }),
  Schema.Struct({ status: Schema.Literal("unavailable"), reason: Schema.String }),
]).pipe(Schema.toTaggedUnion("status"), Schema.annotate({ identifier: "ExecutionSource.Availability" }))
export type Availability = typeof Availability.Type

export const InstanceDescriptor = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  connection: Connection,
  accountLabel: Schema.String.pipe(optional),
  endpointLabel: Schema.String.pipe(optional),
  available: Schema.Boolean,
  unavailableReason: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.InstanceDescriptor" })
export type InstanceDescriptor = typeof InstanceDescriptor.Type

export const ModelDescriptor = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  modelProvider: Schema.String.pipe(optional),
  isDefault: Schema.Boolean.pipe(optional),
  supportedEfforts: Schema.Array(Schema.String).pipe(optional),
  defaultEffort: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.ModelDescriptor" })
export type ModelDescriptor = typeof ModelDescriptor.Type

export interface DiscoverInput extends Schema.Schema.Type<typeof DiscoverInput> {}
export const DiscoverInput = Schema.Struct({
  instanceID: Schema.String.check(Schema.isNonEmpty()),
}).annotate({ identifier: "ExecutionSource.DiscoverInput", parseOptions: { onExcessProperty: "error" } })

export const DiscoveryError = Schema.Literals([
  "not_installed",
  "configuration_required",
  "incompatible",
  "read_failed",
  "timeout",
  "output_limit",
]).annotate({ identifier: "ExecutionSource.DiscoveryError" })
export type DiscoveryError = typeof DiscoveryError.Type

/** One instance of the enclosing contribution at the response Location. Never contains raw CLI output. */
export interface ModelSnapshot extends Schema.Schema.Type<typeof ModelSnapshot> {}
export const ModelSnapshot = Schema.Struct({
  instanceID: Schema.String,
  status: Schema.Literals(["not_checked", "ready", "stale", "failed"]),
  checkedAt: Schema.Finite.pipe(optional),
  succeededAt: Schema.Finite.pipe(optional),
  cliVersion: Schema.String.pipe(optional),
  error: DiscoveryError.pipe(optional),
  models: Schema.Array(ModelDescriptor),
}).annotate({ identifier: "ExecutionSource.ModelSnapshot" })

export const CatalogEntry = Schema.Struct({
  id: ID,
  contributionID: Schema.String,
  pluginID: Schema.String,
  localID: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(["builtin", "external"]),
  enabled: Schema.Boolean,
  producer: Producer.pipe(optional),
  verifiedProducer: Schema.Boolean,
  activationRevision: Schema.String,
  availability: Availability,
  capabilities: Capabilities,
  instances: Schema.Array(InstanceDescriptor),
  snapshots: Schema.Array(ModelSnapshot).pipe(optional),
  models: Schema.Array(ModelDescriptor),
  sdkVersion: Schema.String.pipe(optional),
  cliVersion: Schema.String.pipe(optional),
  protocolVersion: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.CatalogEntry" })
export type CatalogEntry = typeof CatalogEntry.Type

export const ProtocolIdentity = Schema.Struct({
  transport: Schema.String,
  sdkVersion: Schema.String.pipe(optional),
  cliVersion: Schema.String.pipe(optional),
  handshakeVersion: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.ProtocolIdentity" })
export type ProtocolIdentity = typeof ProtocolIdentity.Type

export const ResolvedRuntime = Schema.Struct({
  provider: Schema.String.pipe(optional),
  model: Schema.String.pipe(optional),
  reroutedFromModel: Schema.String.pipe(optional),
  accountRef: Schema.String.pipe(optional),
  cliVersion: Schema.String.pipe(optional),
  handshakeVersion: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.ResolvedRuntime" })
export type ResolvedRuntime = typeof ResolvedRuntime.Type

export const NativeBindingStatus = Schema.Literals([
  "active",
  "superseded",
  "incompatible",
  "deleted",
  "unknown",
]).annotate({
  identifier: "ExecutionSource.NativeBindingStatus",
})
export type NativeBindingStatus = typeof NativeBindingStatus.Type

export const NativeBinding = Schema.Struct({
  bindingID: Schema.String,
  sessionID: SessionID,
  generation: Schema.Int,
  sourceID: ID,
  contributionID: Schema.String,
  producer: Producer.pipe(optional),
  location: Location.Ref,
  connectionKey: Schema.String,
  credentialID: Schema.String.pipe(optional),
  nativeID: Schema.String,
  protocolIdentity: ProtocolIdentity,
  resolvedRuntime: ResolvedRuntime.pipe(optional),
  status: NativeBindingStatus,
  lastExecutionID: Schema.String.pipe(optional),
  lastTurnID: Schema.String.pipe(optional),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
}).annotate({ identifier: "ExecutionSource.NativeBinding" })
export type NativeBinding = typeof NativeBinding.Type

export const HandoffStrategy = Schema.Literals([
  "native_resume",
  "native_inject",
  "inline_handoff",
  "fresh_session",
]).annotate({ identifier: "ExecutionSource.HandoffStrategy" })
export type HandoffStrategy = typeof HandoffStrategy.Type

export const HandoffStatus = Schema.Literals(["sent", "accepted", "unknown", "failed"]).annotate({
  identifier: "ExecutionSource.HandoffStatus",
})
export type HandoffStatus = typeof HandoffStatus.Type

export const HandoffOmission = Schema.Struct({
  kind: Schema.String,
  reason: Schema.String,
  count: Schema.Int.pipe(optional),
  ids: Schema.Array(Schema.String).pipe(optional),
}).annotate({ identifier: "ExecutionSource.HandoffOmission" })
export type HandoffOmission = typeof HandoffOmission.Type

export const HandoffAttachmentRecord = Schema.Struct({
  name: Schema.String.pipe(optional),
  mode: Schema.Literals(["inline_bytes", "server_path", "remote_upload", "omitted"]),
  delivered: Schema.Boolean,
  reason: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.HandoffAttachmentRecord" })
export type HandoffAttachmentRecord = typeof HandoffAttachmentRecord.Type

export const HandoffReceipt = Schema.Struct({
  receiptID: Schema.String,
  sessionID: SessionID,
  bindingID: Schema.String,
  generation: Schema.Int,
  executionID: Schema.String,
  strategy: HandoffStrategy,
  status: HandoffStatus,
  fromMessageSeq: Schema.Int,
  throughMessageSeq: Schema.Int,
  instructionEpoch: Schema.Int,
  includedMessageIDs: Schema.Array(Schema.String),
  omissions: Schema.Array(HandoffOmission),
  attachments: Schema.Array(HandoffAttachmentRecord),
  nativeID: Schema.String.pipe(optional),
  nativeTurnID: Schema.String.pipe(optional),
  createdAt: Schema.Finite,
  settledAt: Schema.Finite.pipe(optional),
}).annotate({ identifier: "ExecutionSource.HandoffReceipt" })
export type HandoffReceipt = typeof HandoffReceipt.Type

export const ExecutionPhase = Schema.Literals([
  "admitted",
  "starting",
  "sent",
  "running",
  "waiting_approval",
  "completed",
  "failed",
  "interrupted",
  "unknown",
]).annotate({ identifier: "ExecutionSource.ExecutionPhase" })
export type ExecutionPhase = typeof ExecutionPhase.Type

export const ExternalExecutionRecord = Schema.Struct({
  executionID: Schema.String,
  sessionID: SessionID,
  bindingID: Schema.String.pipe(optional),
  generation: Schema.Int.pipe(optional),
  inputID: MessageID,
  sourceID: ID,
  contributionID: Schema.String,
  producer: Producer.pipe(optional),
  requestedSelection: Selection,
  resolvedRuntime: ResolvedRuntime.pipe(optional),
  phase: ExecutionPhase,
  nativeID: Schema.String.pipe(optional),
  nativeTurnID: Schema.String.pipe(optional),
  assistantMessageID: MessageID.pipe(optional),
  errorCode: Schema.String.pipe(optional),
  errorMessage: Schema.String.pipe(optional),
  recoveryReason: Schema.String.pipe(optional),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
}).annotate({ identifier: "ExecutionSource.ExternalExecutionRecord" })
export type ExternalExecutionRecord = typeof ExternalExecutionRecord.Type

export const AssistantExecutionMeta = Schema.Struct({
  sourceID: ID,
  contributionID: Schema.String,
  executionID: Schema.String,
  bindingID: Schema.String.pipe(optional),
  generation: Schema.Int.pipe(optional),
  nativeID: Schema.String.pipe(optional),
  nativeTurnID: Schema.String.pipe(optional),
  requestedModel: Schema.String.pipe(optional),
  resolvedRuntime: ResolvedRuntime.pipe(optional),
  handoffStrategy: HandoffStrategy.pipe(optional),
  handoffReceiptID: Schema.String.pipe(optional),
}).annotate({ identifier: "ExecutionSource.AssistantExecutionMeta" })
export type AssistantExecutionMeta = typeof AssistantExecutionMeta.Type

export const FrozenCompositionSource = Schema.Struct({
  sourceID: ID,
  contributionID: Schema.String,
  producer: Producer,
  connection: Connection.pipe(optional),
  model: Schema.String.pipe(optional),
  modelProvider: Schema.String.pipe(optional),
  options: Schema.Record(Schema.String, OptionValue).pipe(optional),
  requiredCapabilities: Schema.Array(Schema.String),
}).annotate({ identifier: "ExecutionSource.FrozenCompositionSource" })
export type FrozenCompositionSource = typeof FrozenCompositionSource.Type

export const SourceAdoptionPreview = Schema.Struct({
  sessionID: SessionID,
  requiresConfirmation: Schema.Boolean,
  planDigest: Schema.String.pipe(optional),
  executionDigest: Schema.String,
  location: Location.Ref,
  selectionKey: Schema.String,
  sourceID: ID,
  contributionID: Schema.String,
  producer: Producer.pipe(optional),
  connectionKey: Schema.String,
  requiredCapabilities: Schema.Array(Schema.String),
  compatible: Schema.Boolean,
  diagnostics: Schema.Array(Schema.String),
  confirmation: SourceAdoptionConfirmation.pipe(optional),
}).annotate({ identifier: "ExecutionSource.SourceAdoptionPreview" })
export type SourceAdoptionPreview = typeof SourceAdoptionPreview.Type

export const Preferences = Schema.Struct({
  showInComposer: Schema.Boolean,
}).annotate({ identifier: "ExecutionSource.Preferences" })
export type Preferences = typeof Preferences.Type

export const SessionBindingsSnapshot = Schema.Struct({
  sessionID: SessionID,
  defaultSelection: Selection.pipe(optional),
  bindings: Schema.Array(NativeBinding),
  receipts: Schema.Array(HandoffReceipt),
  executions: Schema.Array(ExternalExecutionRecord),
}).annotate({ identifier: "ExecutionSource.SessionBindingsSnapshot" })
export type SessionBindingsSnapshot = typeof SessionBindingsSnapshot.Type

export namespace ExecutionSourceEvent {
  export const CatalogChanged = Event.ephemeral({
    type: "execution_source.catalog.changed",
    schema: {
      location: Location.Ref,
      revision: Schema.String,
    },
  })
  export type CatalogChanged = typeof CatalogChanged.Type

  export const SettingsChanged = Event.ephemeral({
    type: "execution_source.settings.changed",
    schema: {
      scope: Schema.Literals(["preferences", "catalog"]),
    },
  })
  export type SettingsChanged = typeof SettingsChanged.Type

  export const Definitions = Event.inventory(CatalogChanged, SettingsChanged)
}
