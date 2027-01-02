import { sqliteTable, text, integer, index, primaryKey, real, uniqueIndex } from "drizzle-orm/sqlite-core"
import { sql } from "drizzle-orm"
import { ProductMode } from "@omnixa/schema/product-mode"
import { PermissionTier } from "@omnixa/schema/permission-tier"
import { SessionTask } from "@omnixa/schema/session-task"
import type { Composition } from "@omnixa/schema/composition"
import { directoryColumn, pathColumn } from "../database/path.js"
import { ProjectTable } from "../project/sql.js"
import type { SessionMessage } from "./message.js"
import type { SessionInbox } from "./inbox.js"
import type { FileDiff } from "@omnixa/schema/file-diff"
import type { Permission } from "@omnixa/schema/permission"
import type { Project } from "@omnixa/schema/project"
import type { SessionSchema } from "./schema.js"
import type { Workspace } from "@omnixa/schema/workspace"
import { Timestamps } from "../database/schema.sql.js"
import type { Instruction } from "@omnixa/schema/instruction"
import type { Session } from "@omnixa/schema/session"
import type { CompactionPayload, MovePayload, SyntheticPayload, UserPayload } from "@omnixa/schema/session-inbox"
import type { RevertV1 } from "@omnixa/schema/session-revert"
import type { Schema } from "effect"
import type { SystemContext } from "../system-context/index.js"
import type { SessionConsultation } from "@omnixa/schema/session-consultation"
import type { FileAttachment } from "@omnixa/schema/prompt"
import type { Event } from "@omnixa/schema/event"
import type { SessionError } from "@omnixa/schema/session-error"
import type { SessionGoal } from "@omnixa/schema/session-goal"
import type { Model } from "@omnixa/schema/model"
import type { WorkArtifact } from "@omnixa/schema/work-artifact"
import type { WorkContract } from "@omnixa/schema/work-contract"
import type { WorkPreset } from "@omnixa/schema/work-preset"
import type { WorkReview } from "@omnixa/schema/work-review"
import type { AssistantContract } from "@omnixa/schema/assistant-contract"
import type { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import type { ExecutionSource } from "@omnixa/schema/execution-source"

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type SessionMessageData = DistributiveOmit<(typeof SessionMessage.Info)["Encoded"], "type" | "id">

export const SessionGoalTable = sqliteTable(
  "session_goal",
  {
    id: text().$type<SessionGoal.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    revision: integer().notNull(),
    status: text().$type<SessionGoal.Status>().notNull(),
    last_round_input_id: text().$type<SessionMessage.ID>(),
    data: text({ mode: "json" }).$type<typeof SessionGoal.Info.Encoded>().notNull(),
    ...Timestamps,
  },
  (table) => [
    index("session_goal_session_status").on(table.session_id, table.status),
    uniqueIndex("session_goal_active")
      .on(table.session_id)
      .where(sql`${table.status} = 'active'`),
  ],
)

export const SessionTable = sqliteTable(
  "session_v2",
  {
    id: text().$type<SessionSchema.ID>().primaryKey(),
    project_id: text()
      .$type<Project.ID>()
      .notNull()
      .references(() => ProjectTable.id, { onDelete: "cascade" }),
    workspace_id: text().$type<Workspace.ID>(),
    parent_id: text().$type<SessionSchema.ID>(),
    fork_session_id: text().$type<SessionSchema.ID>(),
    fork_boundary: text({ mode: "json" }).$type<Session.ForkBoundary>(),
    mode: text().$type<ProductMode.ID>().notNull().default(ProductMode.Default),
    preset_category_id: text().$type<WorkPreset.Category>(),
    work_contract: text({ mode: "json" }).$type<typeof WorkContract.Snapshot.Encoded>(),
    work_review: text({ mode: "json" }).$type<typeof WorkReview.Review.Encoded>(),
    assistant_contract: text({ mode: "json" }).$type<typeof AssistantContract.Summary.Encoded>(),
    slug: text().notNull(),
    directory: directoryColumn().notNull(),
    path: pathColumn(),
    title: text(),
    version: text().notNull(),
    share_url: text(),
    summary_additions: integer(),
    summary_deletions: integer(),
    summary_files: integer(),
    summary_diffs: text({ mode: "json" }).$type<FileDiff.LegacyInfo[]>(),
    metadata: text({ mode: "json" }).$type<Session.Metadata>(),
    cost: real().notNull().default(0),
    tokens_input: integer().notNull().default(0),
    tokens_output: integer().notNull().default(0),
    tokens_reasoning: integer().notNull().default(0),
    tokens_cache_read: integer().notNull().default(0),
    tokens_cache_write: integer().notNull().default(0),
    unknown_price_attempts: integer(),
    missing_usage_attempts: integer(),
    revert: text({ mode: "json" }).$type<Session.Revert | RevertV1>(),
    permission: text({ mode: "json" }).$type<Permission.Ruleset>(),
    permission_tier: text().$type<PermissionTier.ID>().notNull().default(PermissionTier.Default),
    attended: integer().$type<0 | 1>().default(0),
    agent: text(),
    controller: text({ mode: "json" }).$type<Session.Controller>(),
    executor_preference: text({ mode: "json" }).$type<Session.ExecutorPreference>(),
    model: text({ mode: "json" }).$type<typeof Model.Selection.Encoded>(),
    selection_revision: integer().notNull().default(0),
    model_bindings: text({ mode: "json" }).$type<NonNullable<Session.Info["modelBindings"]>>(),
    execution_model: text({ mode: "json" }).$type<typeof Model.Intent.Encoded>(),
    execution_source: text({ mode: "json" }).$type<typeof ExecutionSource.Selection.Encoded>(),
    ...Timestamps,
    time_idle: integer(),
    time_viewed: integer(),
    idle_outcome: text().$type<NonNullable<Session.Info["outcome"]>>(),
    time_compacting: integer(),
    time_archived: integer(),
    /** The execution claim timestamp (historical column name; see SessionStore.claim). */
    time_suspended: integer(),
    resume_attempts: integer().notNull().default(0),
  },
  (table) => [
    index("session_v2_project_idx").on(table.project_id),
    index("session_v2_workspace_idx").on(table.workspace_id),
    index("session_v2_parent_idx").on(table.parent_id),
    index("session_v2_project_mode_time_updated_idx").on(table.project_id, table.mode, table.time_updated),
    index("session_v2_directory_mode_time_updated_idx").on(table.directory, table.mode, table.time_updated),
    index("session_v2_time_suspended_idx")
      .on(table.time_suspended)
      .where(sql`${table.time_suspended} is not null`),
  ],
)

export const TaskTable = sqliteTable(
  "task",
  {
    id: text().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    content: text().notNull(),
    status: text().$type<SessionTask.TaskStatus>().notNull(),
    priority: text().$type<SessionTask.TaskPriority>().notNull(),
    parent_id: text(),
    // M2: incremental step output digest (Work ProgressLedger) — TaskPanel
    // reload-recovery reads it back after a page refresh.
    output_digest: text(),
    // M3: scheduled jobs — owning agent, next trigger, and repetition rule.
    agent_id: text(),
    scheduled_at: integer(),
    recurrence: text({ mode: "json" }).$type<SessionTask.TaskRecurrence>(),
    // M5: spawning & DAG — originating message and predecessor task ids.
    spawned_from: text(),
    depends_on: text({ mode: "json" }).$type<readonly string[]>(),
    // P3-a: optimistic-concurrency revision (server-managed, increments on every write).
    revision: integer().notNull().default(1),
    operation_id: text().$type<SessionTask.OperationID>(),
    position: integer().notNull(),
    ...Timestamps,
  },
  (table) => [index("task_session_idx").on(table.session_id)],
)

/** Task deletion preserves independent operation history; only source Session deletion cascades. */
export const TaskOperationTable = sqliteTable(
  "task_operation",
  {
    source_session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    operation_id: text().$type<SessionTask.OperationID>().notNull(),
    task_id: text(),
    input_id: text().$type<SessionMessage.ID>().notNull().unique(),
    target_session_id: text().$type<SessionSchema.ID>(),
    phase: text().$type<SessionTask.OperationPhase>().notNull(),
    data: text({ mode: "json" }).$type<typeof SessionTask.OperationInfo.Encoded>().notNull(),
    event_seq: integer().notNull().default(-1),
    ...Timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.source_session_id, table.operation_id] }),
    index("task_operation_task_idx").on(table.source_session_id, table.task_id, table.time_created),
    index("task_operation_target_idx").on(table.target_session_id, table.phase),
    index("task_operation_source_phase_idx").on(table.source_session_id, table.phase, table.time_created),
  ],
)

export const SessionMessageTable = sqliteTable(
  "session_message",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    type: text().$type<SessionMessage.Type>().notNull(),
    seq: integer().notNull(),
    ...Timestamps,
    data: text({ mode: "json" }).notNull().$type<SessionMessageData>(),
  },
  (table) => [
    uniqueIndex("session_message_session_seq_idx").on(table.session_id, table.seq),
    index("session_message_session_type_seq_idx").on(table.session_id, table.type, table.seq),
    index("session_message_session_time_created_id_idx").on(table.session_id, table.time_created, table.id),
    index("session_message_time_created_idx").on(table.time_created),
  ],
)

export const SessionInputResultTable = sqliteTable(
  "session_input_result",
  {
    input_id: text()
      .$type<SessionMessage.ID>()
      .primaryKey()
      .references(() => SessionMessageTable.id, { onDelete: "cascade" }),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    anchor_input_id: text().$type<SessionMessage.ID>().notNull(),
    operation_ref: text({ mode: "json" }).$type<SessionTask.OperationReadonlyRef>(),
    joined_event_id: text().$type<Event.ID>().notNull(),
    joined_event_seq: integer().notNull(),
    enqueued_seq: integer(),
    status: text().$type<"processing" | "completed" | "failed" | "interrupted" | "unverified">().notNull(),
    assistant_message_id: text().$type<SessionMessage.ID>(),
    terminal_event_id: text().$type<Event.ID>(),
    terminal_event_seq: integer(),
    error: text({ mode: "json" }).$type<SessionError.Error>(),
  },
  (table) => [
    index("session_input_result_anchor_idx").on(table.session_id, table.anchor_input_id),
    index("session_input_result_status_idx").on(table.session_id, table.status),
  ],
)

export const SessionPendingTable = sqliteTable(
  "session_pending",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    type: text().$type<SessionInbox.Info["type"]>().notNull(),
    data: text({ mode: "json" })
      .$type<
        Schema.Codec.Encoded<typeof UserPayload> | Schema.Codec.Encoded<typeof SyntheticPayload> | Record<string, never>
      >()
      .notNull(),
    delivery: text().$type<SessionInbox.Delivery>(),
    admitted_seq: integer().notNull(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [
    index("session_pending_session_delivery_seq_idx").on(table.session_id, table.delivery, table.admitted_seq),
    uniqueIndex("session_pending_session_compaction_idx")
      .on(table.session_id)
      .where(sql`${table.type} = 'compaction'`),
    uniqueIndex("session_pending_session_admitted_seq_idx").on(table.session_id, table.admitted_seq),
  ],
)

export const SessionInboxTable = sqliteTable(
  "session_inbox",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    type: text().$type<SessionInbox.Info["type"]>().notNull(),
    payload: text({ mode: "json" })
      .$type<
        | Schema.Codec.Encoded<typeof UserPayload>
        | Schema.Codec.Encoded<typeof SyntheticPayload>
        | Schema.Codec.Encoded<typeof CompactionPayload>
        | Schema.Codec.Encoded<typeof MovePayload>
        | Record<string, never>
      >()
      .notNull(),
    delivery: text().$type<SessionInbox.Delivery>().notNull(),
    enqueued_seq: integer().notNull(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [
    index("session_inbox_session_delivery_seq_idx").on(table.session_id, table.delivery, table.enqueued_seq),
    uniqueIndex("session_inbox_session_enqueued_seq_idx").on(table.session_id, table.enqueued_seq),
  ],
)

export const SessionInboxCancelledTable = sqliteTable("session_inbox_cancelled", {
  id: text().$type<SessionMessage.ID>().primaryKey(),
  session_id: text()
    .$type<SessionSchema.ID>()
    .notNull()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
})

export const SessionConsultationTable = sqliteTable("session_consultation", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  source_session_id: text().$type<SessionSchema.ID>().notNull(),
  first_message_id: text().$type<SessionMessage.ID>().notNull().unique(),
  boundary: text({ mode: "json" }).$type<SessionConsultation.Reference["boundary"]>().notNull(),
  boundary_seq: integer().notNull(),
  source_message_ids: text({ mode: "json" }).$type<SessionConsultation.Reference["sourceMessageIDs"]>().notNull(),
  digest: text().notNull(),
  omissions: text({ mode: "json" }).$type<SessionConsultation.Reference["omissions"]>().notNull(),
  phase: text().$type<"reserved" | "admitted" | "cancelled">().notNull(),
  reference_promoted: integer({ mode: "boolean" }).notNull().default(false),
  reference_carrier_id: text().$type<SessionMessage.ID>(),
  reference_file: text({ mode: "json" }).$type<FileAttachment>(),
})

export const InstructionEntryTable = sqliteTable(
  "instruction_entry",
  {
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    key: text().notNull(),
    value: text({ mode: "json" }).$type<Schema.Json>(),
    removed: integer({ mode: "boolean" }).notNull().default(false),
    ...Timestamps,
  },
  (table) => [primaryKey({ columns: [table.session_id, table.key] })],
)

export const InstructionBlobTable = sqliteTable("instruction_blob", {
  hash: text().$type<Instruction.Hash>().primaryKey(),
  value: text({ mode: "json" }).$type<Schema.Json>(),
})

export const InstructionStateTable = sqliteTable("instruction_state", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  epoch_start: integer().notNull(),
  through_seq: integer().notNull(),
  initial_values: text({ mode: "json" }).notNull().$type<Instruction.Values>(),
  current_values: text({ mode: "json" }).notNull().$type<Instruction.Values>(),
})

/** Fork-retained (System Context): per-session context epoch (baseline + snapshot). Migration lands with the R2 migration slice. */
export const SessionContextEpochTable = sqliteTable("session_context_epoch", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  baseline: text().notNull(),
  snapshot: text({ mode: "json" }).notNull().$type<SystemContext.Snapshot>(),
  baseline_seq: integer().notNull(),
})

export const SessionCompositionSnapshotTable = sqliteTable("session_composition_snapshot", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  version: integer().notNull().default(1),
  digest: text().notNull(),
  profile_path: text(),
  profile_revision: text(),
  data: text({ mode: "json" }).notNull().$type<Composition.SnapshotData>(),
  time_created: integer()
    .notNull()
    .$default(() => Date.now()),
})

export const SessionWorkSnapshotTable = sqliteTable("session_work_snapshot", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  digest: text().notNull(),
  data: text({ mode: "json" }).notNull().$type<typeof WorkContract.FrozenSnapshot.Encoded>(),
  time_created: integer()
    .notNull()
    .$default(() => Date.now()),
})

export const SessionAssistantSnapshotTable = sqliteTable("session_assistant_snapshot", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  digest: text().notNull(),
  data: text({ mode: "json" }).notNull().$type<typeof AssistantContract.FrozenSnapshot.Encoded>(),
  time_created: integer()
    .notNull()
    .$default(() => Date.now()),
})

export const WorkArtifactTable = sqliteTable("work_artifact", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  id: text().notNull(),
  message_id: text().$type<SessionMessage.ID>().notNull(),
  content_digest: text().$type<WorkflowAsset.Revision>().notNull(),
  file_digest: text().$type<WorkflowAsset.Revision>().notNull(),
  kind: text().$type<"document">().notNull(),
  title: text().notNull(),
  media_type: text().$type<"text/markdown">().notNull(),
  relative_path: text().notNull(),
  status: text().$type<"available" | "missing">().notNull(),
  ...Timestamps,
})

export type WorkArtifactIntentPayload =
  | (typeof WorkArtifact.ArtifactRecord)["Encoded"]
  | {
      readonly phase: "pending"
      readonly existed: boolean
      readonly artifact: (typeof WorkArtifact.ArtifactRecord)["Encoded"]
    }

export const WorkArtifactIntentTable = sqliteTable(
  "work_artifact_intent",
  {
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    client_intent_id: text().notNull(),
    request_digest: text().notNull(),
    artifact_id: text().notNull(),
    record: text({ mode: "json" }).notNull().$type<WorkArtifactIntentPayload>(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [primaryKey({ columns: [table.session_id, table.client_intent_id] })],
)

export const SessionNativeBindingTable = sqliteTable(
  "session_native_binding",
  {
    binding_id: text().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    generation: integer().notNull(),
    source_id: text().notNull(),
    contribution_id: text().notNull(),
    producer: text({ mode: "json" }).$type<typeof ExecutionSource.Producer.Encoded>(),
    location_directory: directoryColumn().notNull(),
    location_workspace_id: text().$type<Workspace.ID>(),
    connection_key: text().notNull(),
    credential_id: text(),
    native_id: text().notNull(),
    protocol_identity: text({ mode: "json" }).$type<typeof ExecutionSource.ProtocolIdentity.Encoded>().notNull(),
    resolved_runtime: text({ mode: "json" }).$type<typeof ExecutionSource.ResolvedRuntime.Encoded>(),
    status: text().$type<ExecutionSource.NativeBindingStatus>().notNull(),
    last_execution_id: text(),
    last_turn_id: text(),
    ...Timestamps,
  },
  (table) => [
    index("session_native_binding_session_idx").on(table.session_id, table.generation),
    index("session_native_binding_session_source_idx").on(table.session_id, table.source_id, table.status),
    // Hard invariant: two active Sessions can never share the same writable native ID.
    uniqueIndex("session_native_binding_active_native_idx")
      .on(table.source_id, table.connection_key, table.native_id)
      .where(sql`${table.status} = 'active'`),
  ],
)

export const SessionHandoffReceiptTable = sqliteTable(
  "session_handoff_receipt",
  {
    receipt_id: text().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    binding_id: text().notNull(),
    generation: integer().notNull(),
    execution_id: text().notNull(),
    strategy: text().$type<ExecutionSource.HandoffStrategy>().notNull(),
    status: text().$type<ExecutionSource.HandoffStatus>().notNull(),
    from_message_seq: integer().notNull(),
    through_message_seq: integer().notNull(),
    instruction_epoch: integer().notNull(),
    data: text({ mode: "json" }).$type<typeof ExecutionSource.HandoffReceipt.Encoded>().notNull(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
    time_settled: integer(),
  },
  (table) => [
    index("session_handoff_receipt_session_binding_idx").on(
      table.session_id,
      table.binding_id,
      table.generation,
      table.through_message_seq,
    ),
    index("session_handoff_receipt_execution_idx").on(table.execution_id),
  ],
)

export const SessionExternalExecutionTable = sqliteTable(
  "session_external_execution",
  {
    execution_id: text().primaryKey(),
    input_enqueued_seq: integer(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    binding_id: text(),
    generation: integer(),
    input_id: text().$type<SessionMessage.ID>().notNull(),
    source_id: text().notNull(),
    contribution_id: text().notNull(),
    producer: text({ mode: "json" }).$type<typeof ExecutionSource.Producer.Encoded>(),
    requested_selection: text({ mode: "json" }).$type<typeof ExecutionSource.Selection.Encoded>().notNull(),
    resolved_runtime: text({ mode: "json" }).$type<typeof ExecutionSource.ResolvedRuntime.Encoded>(),
    phase: text().$type<ExecutionSource.ExecutionPhase>().notNull(),
    native_id: text(),
    native_turn_id: text(),
    assistant_message_id: text().$type<SessionMessage.ID>(),
    error_code: text(),
    error_message: text(),
    recovery_reason: text(),
    ...Timestamps,
  },
  (table) => [
    index("session_external_execution_session_idx").on(table.session_id, table.time_created),
    index("session_external_execution_input_idx").on(table.session_id, table.input_id),
  ],
)

export const SessionSourceAdoptionTable = sqliteTable(
  "session_source_adoption",
  {
    id: text().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    plan_digest: text().notNull(),
    execution_digest: text().notNull(),
    location_directory: directoryColumn().notNull(),
    location_workspace_id: text().$type<Workspace.ID>(),
    selection_key: text().notNull(),
    source_id: text().notNull(),
    contribution_id: text().notNull(),
    producer: text({ mode: "json" }).$type<typeof ExecutionSource.Producer.Encoded>().notNull(),
    connection_key: text().notNull(),
    capabilities: text({ mode: "json" }).$type<readonly string[]>().notNull(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [
    index("session_source_adoption_session_idx").on(table.session_id, table.time_created),
    uniqueIndex("session_source_adoption_unique_idx").on(
      table.session_id,
      table.execution_digest,
      table.contribution_id,
      table.connection_key,
    ),
  ],
)
