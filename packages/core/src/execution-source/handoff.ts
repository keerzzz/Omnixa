export * as ExecutionSourceHandoff from "./handoff.js"

import { asc, eq } from "drizzle-orm"
import { Effect } from "effect"
import type { ExecutionSource } from "@omnixa/schema/execution-source"
import type { Location } from "@omnixa/schema/location"
import type { SessionMessage } from "@omnixa/schema/session-message"
import type { Database } from "../database/database.js"
import { SessionHistory } from "../session/history.js"
import type { SessionSchema } from "../session/schema.js"
import { InstructionStateTable, SessionMessageTable } from "../session/sql.js"
import { ExecutionSourceStore } from "./store.js"
import type { ExecutionRunAttachment } from "./types.js"

type DB = Database.Interface["db"]

export interface BindingCompatibility {
  readonly compatible: boolean
  readonly reason?: string
}

export function checkBindingCompatibility(input: {
  readonly binding: ExecutionSource.NativeBinding
  readonly location: Location.Ref
  readonly sourceID: ExecutionSource.ID
  readonly contributionID: string
  readonly producer?: ExecutionSource.Producer
  readonly connectionKey: string
  readonly credentialID?: string
  readonly expectedProtocol?: { readonly sdkVersion?: string; readonly cliVersion?: string }
}): BindingCompatibility {
  const { binding } = input
  if (binding.status !== "active") {
    return { compatible: false, reason: `Previous binding status is "${binding.status}"` }
  }
  if (binding.sourceID !== input.sourceID) {
    return { compatible: false, reason: `Source mismatch: binding=${binding.sourceID}, requested=${input.sourceID}` }
  }
  if (binding.contributionID !== input.contributionID) {
    return {
      compatible: false,
      reason: `Contribution mismatch: binding=${binding.contributionID}, active=${input.contributionID}`,
    }
  }
  if (!input.producer || !binding.producer) {
    return { compatible: false, reason: "Verified producer identity is required for persistent native recovery" }
  }
  if (binding.producer.id !== input.producer.id || binding.producer.revision !== input.producer.revision) {
    return {
      compatible: false,
      reason: `Producer changed from ${binding.producer.id}@${binding.producer.revision} to ${input.producer.id}@${input.producer.revision}`,
    }
  }
  if (
    binding.location.directory !== input.location.directory ||
    binding.location.workspaceID !== input.location.workspaceID
  ) {
    return {
      compatible: false,
      reason: `Session location moved from ${binding.location.directory} to ${input.location.directory}`,
    }
  }
  if (binding.connectionKey !== input.connectionKey) {
    return {
      compatible: false,
      reason: `Connection/profile changed (${binding.connectionKey} != ${input.connectionKey})`,
    }
  }
  if ((binding.credentialID ?? undefined) !== (input.credentialID ?? undefined)) {
    return { compatible: false, reason: "Credential reference changed" }
  }
  if (
    input.expectedProtocol &&
    "cliVersion" in input.expectedProtocol &&
    (!input.expectedProtocol.cliVersion || binding.protocolIdentity.cliVersion !== input.expectedProtocol.cliVersion)
  ) {
    return {
      compatible: false,
      reason: `CLI version changed from ${binding.protocolIdentity.cliVersion ?? "unknown"} to ${input.expectedProtocol.cliVersion ?? "unavailable"}`,
    }
  }
  if (
    input.expectedProtocol &&
    "sdkVersion" in input.expectedProtocol &&
    (!input.expectedProtocol.sdkVersion || binding.protocolIdentity.sdkVersion !== input.expectedProtocol.sdkVersion)
  ) {
    return {
      compatible: false,
      reason: `SDK version changed from ${binding.protocolIdentity.sdkVersion ?? "unknown"} to ${input.expectedProtocol.sdkVersion ?? "unavailable"}`,
    }
  }
  return { compatible: true }
}

export interface HandoffPlan {
  readonly strategy: ExecutionSource.HandoffStrategy
  readonly resumeNativeID?: string
  readonly bindingID: string
  readonly generation: number
  readonly fromMessageSeq: number
  readonly throughMessageSeq: number
  readonly instructionEpoch: number
  readonly includedMessageIDs: readonly string[]
  readonly omissions: readonly ExecutionSource.HandoffOmission[]
  readonly attachments: readonly ExecutionRunAttachment[]
  readonly handoffPrompt?: string
  readonly injectItems?: readonly unknown[]
  readonly incompatibleReason?: string
}

const MAX_HANDOFF_CHARS = 32_000

function summarizeMessageForHandoff(message: SessionMessage.Info):
  | {
      readonly role: "user" | "assistant" | "system"
      readonly text: string
      readonly omittedReasoning?: boolean
      readonly summarizedTools?: number
    }
  | undefined {
  if (message.type === "user") {
    const fileNotes = message.files?.length
      ? `\n[Attachments: ${message.files.map((f) => f.name ?? f.mime).join(", ")}]`
      : ""
    return { role: "user", text: `${message.text}${fileNotes}` }
  }
  if (message.type === "synthetic") {
    return { role: "user", text: `[System notification] ${message.text}` }
  }
  if (message.type === "system") {
    return { role: "system", text: `[Instruction update] ${message.text}` }
  }
  if (message.type === "compaction" && message.status !== "failed" && message.summary) {
    return { role: "system", text: `[Compacted history summary]\n${message.summary}` }
  }
  if (message.type === "assistant") {
    const parts: string[] = []
    let omittedReasoning = false
    let summarizedTools = 0
    for (const part of message.content) {
      if (part.type === "text" && part.text.trim()) {
        parts.push(part.text)
        continue
      }
      if (part.type === "reasoning") {
        omittedReasoning = true
        continue
      }
      if (part.type === "tool") {
        if (part.state.status === "completed") {
          summarizedTools += 1
          const out = part.state.content
            .map((c) => (c.type === "text" ? c.text : `[${c.type}]`))
            .join("\n")
            .slice(0, 1200)
          parts.push(`[Completed tool result: ${part.name} (do not replay)]\n${out}`)
          continue
        }
        if (part.state.status === "error") {
          summarizedTools += 1
          parts.push(`[Tool error: ${part.name}] ${part.state.error.message.slice(0, 1200)}`)
        }
      }
    }
    const sourceTag = message.executionMeta ? `[via ${message.executionMeta.sourceID}] ` : ""
    return {
      role: "assistant",
      text: parts.length ? `${sourceTag}${parts.join("\n")}` : "",
      omittedReasoning,
      summarizedTools,
    }
  }
  return undefined
}

function buildAttachmentPlan(
  message: SessionMessage.User | undefined,
  capabilities: ExecutionSource.Capabilities,
): readonly ExecutionRunAttachment[] {
  if (!message?.files?.length) return []
  return message.files.map((file) => {
    const uri = file.source.type === "uri" ? file.source.uri : undefined
    if (file.mime.startsWith("image/") && capabilities.attachments.inlineBytes === "supported") {
      return {
        name: file.name,
        mime: file.mime,
        dataBase64: file.data,
        mode: "inline_bytes" as const,
      }
    }
    if (file.mime.startsWith("text/") || file.mime === "application/json") {
      if (capabilities.attachments.inlineBytes === "supported") {
        return {
          name: file.name,
          mime: file.mime,
          dataBase64: file.data,
          ...(uri ? { serverPath: uri } : {}),
          mode: "inline_bytes" as const,
        }
      }
    }
    if (uri && capabilities.attachments.serverPath === "supported") {
      return {
        name: file.name,
        mime: file.mime,
        serverPath: uri,
        mode: "server_path" as const,
      }
    }
    return {
      name: file.name,
      mime: file.mime,
      mode: "omitted" as const,
      reason: `Adapter does not support delivering ${file.mime} attachment`,
    }
  })
}

export const buildHandoffPlan = Effect.fn("ExecutionSourceHandoff.buildHandoffPlan")(function* (
  db: DB,
  input: {
    readonly sessionID: SessionSchema.ID
    readonly currentInputID: SessionMessage.ID
    readonly instructionUpdateID?: SessionMessage.ID
    readonly location: Location.Ref
    readonly sourceID: ExecutionSource.ID
    readonly contributionID: string
    readonly producer?: ExecutionSource.Producer
    readonly connectionKey: string
    readonly credentialID?: string
    readonly capabilities: ExecutionSource.Capabilities
    readonly expectedProtocol?: { readonly sdkVersion?: string; readonly cliVersion?: string }
  },
) {
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(eq(SessionMessageTable.session_id, input.sessionID))
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)

  const decoded: Array<{ readonly seq: number; readonly message: SessionMessage.Info }> = []
  for (const row of rows) {
    const res = yield* SessionHistory.decodeMessageRow(row).pipe(Effect.option)
    if (res._tag === "Some") decoded.push({ seq: row.seq, message: res.value })
  }

  const currentEntry = decoded.find((entry) => entry.message.id === input.currentInputID)
  const currentUser = currentEntry?.message.type === "user" ? currentEntry.message : undefined
  const currentSeq = currentEntry?.seq ?? decoded.at(-1)?.seq ?? 0
  const instructionRow = yield* db
    .select({ epochStart: InstructionStateTable.epoch_start })
    .from(InstructionStateTable)
    .where(eq(InstructionStateTable.session_id, input.sessionID))
    .get()
    .pipe(Effect.orDie)
  const instructionEpoch = instructionRow?.epochStart ?? 0

  const existingBinding = yield* ExecutionSourceStore.activeBindingForSource(db, input.sessionID, input.sourceID)
  const compat = existingBinding
    ? checkBindingCompatibility({
        binding: existingBinding,
        location: input.location,
        sourceID: input.sourceID,
        contributionID: input.contributionID,
        producer: input.producer,
        connectionKey: input.connectionKey,
        credentialID: input.credentialID,
        expectedProtocol: input.expectedProtocol,
      })
    : { compatible: false, reason: "No prior native binding for this source" }

  const attachments = buildAttachmentPlan(currentUser, input.capabilities)

  const canResume = existingBinding !== undefined && compat.compatible && input.capabilities.resume === "supported"
  const bindingID = canResume
    ? existingBinding.bindingID
    : `bind_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const generation = canResume
    ? existingBinding.generation
    : yield* ExecutionSourceStore.nextGeneration(db, input.sessionID)

  const watermark = canResume
    ? yield* ExecutionSourceStore.deriveAcceptedWatermark(
        db,
        input.sessionID,
        existingBinding.bindingID,
        existingBinding.generation,
      )
    : undefined

  const fromSeq = watermark ? watermark.throughSeq + 1 : 0
  // Messages strictly before the current input that the target native session has NOT yet observed.
  const deltaEntries = decoded.filter((entry) => entry.seq >= fromSeq && entry.seq < currentSeq)

  const omissions: ExecutionSource.HandoffOmission[] = []
  const includedMessageIDs: string[] = []
  const renderedBlocks: Array<{ readonly role: "user" | "assistant" | "system"; readonly text: string }> = []
  const omittedReasoningIDs: string[] = []
  const summarizedToolIDs: string[] = []
  let totalChars = 0
  const truncatedIDs: string[] = []

  for (const entry of deltaEntries) {
    // The freshly committed update travels with the system instructions, outside the transcript budget.
    if (entry.message.id === input.instructionUpdateID) {
      includedMessageIDs.push(entry.message.id)
      continue
    }
    const summary = summarizeMessageForHandoff(entry.message)
    if (!summary) continue
    if (summary.omittedReasoning) omittedReasoningIDs.push(entry.message.id)
    if (summary.summarizedTools) summarizedToolIDs.push(entry.message.id)
    if (!summary.text) continue
    if (totalChars + summary.text.length > MAX_HANDOFF_CHARS) {
      truncatedIDs.push(entry.message.id)
      continue
    }
    totalChars += summary.text.length
    includedMessageIDs.push(entry.message.id)
    renderedBlocks.push({ role: summary.role, text: summary.text })
  }
  if (currentEntry) includedMessageIDs.push(currentEntry.message.id)

  if (omittedReasoningIDs.length > 0) {
    omissions.push({
      kind: "private_reasoning",
      reason: "Private/native reasoning blocks are not transferred across execution sources",
      count: omittedReasoningIDs.length,
      ids: omittedReasoningIDs,
    })
  }
  if (summarizedToolIDs.length > 0) {
    omissions.push({
      kind: "tool_history_summarized",
      reason:
        "Historical tool calls are not replayed; only result summaries of at most 1200 characters are transferred",
      count: summarizedToolIDs.length,
      ids: summarizedToolIDs,
    })
  }
  if (truncatedIDs.length > 0) {
    omissions.push({
      kind: "history_budget_truncated",
      reason: `Messages exceeding the remaining ${MAX_HANDOFF_CHARS} character handoff budget were omitted`,
      count: truncatedIDs.length,
      ids: truncatedIDs,
    })
  }
  for (const att of attachments) {
    if (att.mode === "omitted") {
      omissions.push({
        kind: "attachment_omitted",
        reason: att.reason ?? `Attachment ${att.name ?? att.mime} omitted`,
      })
    }
  }

  // Case 1: Compatible native binding and no intermediate cross-source facts -> direct native resume without re-sending history.
  if (canResume && renderedBlocks.length === 0) {
    return {
      strategy: "native_resume",
      resumeNativeID: existingBinding.nativeID,
      bindingID,
      generation,
      fromMessageSeq: currentSeq,
      throughMessageSeq: currentSeq,
      instructionEpoch,
      includedMessageIDs,
      omissions,
      attachments,
    } satisfies HandoffPlan
  }

  // Case 2: Compatible native binding with intermediate cross-source facts (A -> B -> A) and verified nativeInject support.
  if (canResume && renderedBlocks.length > 0 && input.capabilities.nativeInject === "supported") {
    const injectItems = renderedBlocks.map((block) => ({
      type: "message",
      role: block.role === "system" ? "developer" : block.role,
      content: [{ type: "input_text", text: block.text }],
    }))
    return {
      strategy: "native_inject",
      resumeNativeID: existingBinding.nativeID,
      bindingID,
      generation,
      fromMessageSeq: fromSeq,
      throughMessageSeq: currentSeq,
      instructionEpoch,
      includedMessageIDs,
      omissions,
      attachments,
      injectItems,
    } satisfies HandoffPlan
  }

  // Case 3: Inline handoff (either on compatible resume without nativeInject, or fresh native session).
  const strategy: ExecutionSource.HandoffStrategy = canResume ? "inline_handoff" : "fresh_session"
  const handoffPrompt =
    renderedBlocks.length > 0
      ? [
          "--- Omnixa Shared Session Context Handoff (factual transcript; do not replay historical tool calls) ---",
          ...renderedBlocks.map((b) => `[${b.role.toUpperCase()}]\n${b.text}`),
          "--- End of Shared Session Context Handoff ---",
        ].join("\n\n")
      : undefined

  return {
    strategy,
    ...(canResume ? { resumeNativeID: existingBinding.nativeID } : {}),
    bindingID,
    generation,
    fromMessageSeq: fromSeq,
    throughMessageSeq: currentSeq,
    instructionEpoch,
    includedMessageIDs,
    omissions,
    attachments,
    handoffPrompt,
    ...(compat.compatible ? {} : { incompatibleReason: compat.reason }),
  } satisfies HandoffPlan
})
