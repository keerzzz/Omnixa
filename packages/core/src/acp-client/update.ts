export * as AcpUpdate from "./update"

import type { SessionConfigOption, SessionNotification, SessionUpdate, ToolCallStatus } from "@agentclientprotocol/sdk"

/**
 * A tool-call progress entry extracted from a `session/update` notification.
 *
 * The task-card upgrade correlates an external CLI's tool call with the Omnixa
 * task card that spawned it through `_meta.parentToolUseId` (the task tool-use id
 * in the parent session). The agent may omit `_meta`, in which case the entry is
 * still captured so the child session's expand view can render the external
 * tool progress even without a parent link.
 */
export interface ToolCallProgress {
  /** Task tool-use id in the parent session, from `_meta.parentToolUseId`. */
  parentToolUseId?: string
  toolCallId: string
  title?: string
  kind?: string
  status?: ToolCallStatus
}

const parentToolUseId = (update: SessionUpdate): string | undefined => {
  const meta = update._meta
  if (!meta || typeof meta !== "object") return undefined
  const value = meta["parentToolUseId"]
  return typeof value === "string" ? value : undefined
}

/**
 * Extract a tool-call progress entry from a `session/update`. Returns undefined
 * for message chunks, plans, and capability updates.
 */
export function toolCallProgress(update: SessionUpdate): ToolCallProgress | undefined {
  if (update.sessionUpdate === "tool_call") {
    return {
      parentToolUseId: parentToolUseId(update),
      toolCallId: update.toolCallId,
      title: update.title,
      kind: update.kind,
      status: update.status,
    }
  }
  if (update.sessionUpdate === "tool_call_update") {
    return {
      parentToolUseId: parentToolUseId(update),
      toolCallId: update.toolCallId,
      title: update.title ?? undefined,
      kind: update.kind ?? undefined,
      status: update.status ?? undefined,
    }
  }
  return undefined
}

/**
 * Read agent text from the owning prompt. User message chunks are not agent output.
 */
export function textChunk(update: SessionUpdate): string | undefined {
  if (update.sessionUpdate !== "agent_message_chunk") return undefined
  const content = update.content
  if (content.type !== "text") return undefined
  return content.text
}

// Some agents advertise exact model IDs but return a separate thought-level selector.
// Only accept a compound ID when the agent also listed it in its model catalog.
export function selectedModel(options: SessionConfigOption[] | null | undefined, models?: readonly string[]) {
  const model = options?.find((option) => option.category === "model" && option.type === "select")
  if (model?.type !== "select") return undefined
  const level = options?.find((option) => option.category === "thought_level" && option.type === "select")
  if (level?.type === "select") {
    const id = `${model.currentValue}-${level.currentValue}`
    if (models?.includes(id)) return id
  }
  return model.currentValue
}

/** Narrow a raw notification to its `SessionUpdate` payload. */
export const updateOf = (notification: SessionNotification): SessionUpdate => notification.update
