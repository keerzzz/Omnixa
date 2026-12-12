import type { SessionMessageInfo } from "@omnixa/client/promise"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Option, Schema } from "effect"
import type { ProposalAssetKind } from "../skill-proposals/contract"

const ASSET_TOOL_KINDS: Readonly<Record<string, ProposalAssetKind>> = {
  propose_skill_asset: "skill",
  propose_prompt_asset: "prompt",
  propose_command_asset: "command",
  propose_agent_asset: "agent",
  propose_mcp_asset: "mcp",
  propose_plugin_asset: "plugin",
  propose_workflow_asset: "workflow",
}

const decodeProfileProposal = Schema.decodeUnknownOption(CustomProfileProposal.Json)

export interface WorkshopAssetEntry {
  readonly key: string
  readonly kind: ProposalAssetKind
  readonly messageID: string
  readonly toolID: string
  readonly toolName: string
  readonly name: string
  readonly relativePath?: string
}

export interface WorkshopProfileEntry {
  readonly key: string
  readonly messageID: string
  readonly toolID: string
  readonly name: string
  readonly relativePath?: string
  readonly status: "ready" | "pending" | "invalid"
  readonly dependencyCount: number
  readonly pendingDependencyCount: number
}

export interface WorkshopProposalRef {
  readonly key: string
  readonly messageID: string
}

export interface AutoOpenTracker {
  readonly seenKeys: Set<string>
  readonly seenMessageIDs: Set<string>
}

export interface WorkshopSummary {
  readonly explicitBuild: boolean
  readonly goal?: string
  readonly selectedAssets: readonly AssetPlacement.BuildAssetReference[]
  readonly assets: readonly WorkshopAssetEntry[]
  readonly profiles: readonly WorkshopProfileEntry[]
  readonly proposalKeys: readonly string[]
  readonly proposals: readonly WorkshopProposalRef[]
}

function candidateKey(messageID: string, toolID: string) {
  return `${messageID}:${toolID}`
}

function readStringField(record: Readonly<Record<string, unknown>> | undefined, field: string): string | undefined {
  if (!record || !(field in record)) return undefined
  const value = record[field]
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function extractGoal(text: string): string | undefined {
  const goalMarker = "\n\nGoal:\n"
  const start = text.indexOf(goalMarker)
  if (start < 0) return undefined
  const after = text.slice(start + goalMarker.length)
  const end = after.indexOf(AssetPlacement.BUILD_PROMPT_REQUIREMENTS_MARKER)
  const raw = (end >= 0 ? after.slice(0, end) : after).trim()
  return raw.length > 0 ? raw : undefined
}

/**
 * Returns true only when a delivered user message carries an explicit Custom Workshop build input
 * (structured metadata or full build envelope). Ordinary Chat/Meta sessions return false.
 */
export function isExplicitBuildSession(
  messages: readonly SessionMessageInfo[],
  pendingIDs?: ReadonlySet<string>,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== "user" || pendingIDs?.has(message.id)) continue
    if (AssetPlacement.readBuildAssetSelection(message) !== undefined) return true
  }
  return false
}

/** Extracts read-only Workshop blueprint summary and completed proposal keys from session messages. */
export function summarizeWorkshop(
  messages: readonly SessionMessageInfo[],
  pendingIDs?: ReadonlySet<string>,
): WorkshopSummary {
  let explicitBuild = false
  let goal: string | undefined
  let selectedAssets: readonly AssetPlacement.BuildAssetReference[] = []

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== "user" || pendingIDs?.has(message.id)) continue
    const selection = AssetPlacement.readBuildAssetSelection(message)
    if (selection !== undefined) {
      explicitBuild = true
      selectedAssets = selection
      goal = extractGoal(message.text)
      break
    }
  }

  const assets: WorkshopAssetEntry[] = []
  const profiles: WorkshopProfileEntry[] = []
  const proposalKeys: string[] = []
  const proposals: WorkshopProposalRef[] = []

  for (const message of messages) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      const key = candidateKey(message.id, part.id)
      const assetKind = ASSET_TOOL_KINDS[part.name]
      if (assetKind) {
        const name = readStringField(part.state.input, "name") ?? part.id
        const relativePath =
          readStringField(part.state.metadata, "relativePath") ?? readStringField(part.state.input, "relativePath")
        assets.push({
          key,
          kind: assetKind,
          messageID: message.id,
          toolID: part.id,
          toolName: part.name,
          name,
          relativePath,
        })
        proposalKeys.push(key)
        proposals.push({ key, messageID: message.id })
        continue
      }
      if (part.name === "propose_custom_profile") {
        const decoded = Option.getOrUndefined(decodeProfileProposal(part.state.metadata))
        profiles.push({
          key,
          messageID: message.id,
          toolID: part.id,
          name: decoded?.name ?? readStringField(part.state.input, "name") ?? part.id,
          relativePath: decoded?.relativePath,
          status: decoded ? decoded.status : "invalid",
          dependencyCount: decoded?.dependencies.length ?? 0,
          pendingDependencyCount: decoded?.pendingDependencies.length ?? 0,
        })
        proposalKeys.push(key)
        proposals.push({ key, messageID: message.id })
      }
    }
  }

  return {
    explicitBuild,
    goal,
    selectedAssets,
    assets,
    profiles,
    proposalKeys,
    proposals,
  }
}

/**
 * Updates per-visit observed proposal keys and returns only genuinely live newly completed keys.
 * Initial hydration snapshots all keys as already seen; older messages prepended by pagination
 * are recorded as seen without being reported as live completions.
 */
export function recordObservedProposals(
  previous: AutoOpenTracker | undefined,
  messageIDs: readonly string[],
  proposals: readonly WorkshopProposalRef[],
): { readonly tracker: AutoOpenTracker; readonly freshLiveKeys: readonly string[] } {
  if (!previous) {
    return {
      tracker: {
        seenKeys: new Set(proposals.map((item) => item.key)),
        seenMessageIDs: new Set(messageIDs),
      },
      freshLiveKeys: [],
    }
  }

  const firstSeenIndex = messageIDs.findIndex((id) => previous.seenMessageIDs.has(id))
  const freshLiveKeys: string[] = []

  if (firstSeenIndex >= 0) {
    const indexByMessageID = new Map<string, number>()
    messageIDs.forEach((id, index) => {
      indexByMessageID.set(id, index)
    })

    for (const proposal of proposals) {
      if (previous.seenKeys.has(proposal.key)) continue
      previous.seenKeys.add(proposal.key)
      const messageIndex = indexByMessageID.get(proposal.messageID) ?? -1
      // Unseen messages prepended before the earliest previously seen message come from history paging.
      if (!previous.seenMessageIDs.has(proposal.messageID) && messageIndex >= 0 && messageIndex < firstSeenIndex) {
        continue
      }
      freshLiveKeys.push(proposal.key)
    }
  } else {
    for (const proposal of proposals) {
      previous.seenKeys.add(proposal.key)
    }
  }

  for (const id of messageIDs) {
    previous.seenMessageIDs.add(id)
  }

  return { tracker: previous, freshLiveKeys }
}

export * as CustomWorkshop from "./workshop"
