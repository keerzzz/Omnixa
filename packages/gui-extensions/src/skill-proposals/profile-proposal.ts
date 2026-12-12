import type { SessionMessageInfo } from "@omnixa/client/promise"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Option, Schema } from "effect"
import { candidateKey } from "./index"

const decode = Schema.decodeUnknownOption(CustomProfileProposal.Json)

const decodeInfo = Schema.decodeUnknownOption(Schema.toCodecJson(CustomProfile.Info))

const decodeCatalog = Schema.decodeUnknownOption(
  Schema.Struct({
    assets: Schema.Array(CustomProfile.Summary),
    invalid: Schema.Array(CustomProfile.InvalidEntry),
  }),
)

const sameProfile = Schema.toEquivalence(CustomProfile.Profile)

export interface SelectedAssetDiff {
  readonly expected: AssetPlacement.BuildAssetReference
  readonly reason: "missing" | "replaced"
  readonly actual?: string
}

export type BuildAssetProvenance =
  | {
      readonly status: "matched"
      readonly messageID: string
      readonly assets: readonly AssetPlacement.BuildAssetReference[]
    }
  | { readonly status: "none" }
  | { readonly status: "unloaded" }

function sameBuildTarget(
  left: { readonly scope: AssetPlacement.Scope; readonly root: string } | undefined,
  right: { readonly scope: AssetPlacement.Scope; readonly root: string } | undefined,
) {
  if (!left && !right) return true
  if (!left || !right) return false
  return left.scope === right.scope && left.root === right.root
}

/**
 * Resolves the delivered build input that owns a specific Custom Profile candidate by scanning
 * strictly backward from `candidateMessageID` while ignoring undelivered pending inbox rows.
 * Distinguishes an explicit empty selection (`[]`), an ordinary non-build proposal (`none`),
 * and incomplete paged history (`unloaded`).
 */
export function resolveBuildAssets(
  messages: readonly SessionMessageInfo[],
  candidateMessageID: string,
  hasMore: boolean,
  pendingIDs?: ReadonlySet<string>,
): BuildAssetProvenance {
  const candidateIndex = messages.findIndex((message) => message.id === candidateMessageID)
  if (candidateIndex < 0) return hasMore ? { status: "unloaded" } : { status: "none" }

  for (let index = candidateIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== "user" || pendingIDs?.has(message.id)) continue
    const selection = AssetPlacement.readBuildAssetSelection(message)
    if (selection !== undefined) {
      return { status: "matched", messageID: message.id, assets: selection }
    }
  }

  return hasMore ? { status: "unloaded" } : { status: "none" }
}

/** Reads the nearest delivered user build input's selected existing asset references from a message list. */
export function selectedBuildAssets(
  messages: readonly SessionMessageInfo[],
  pendingIDs?: ReadonlySet<string>,
): readonly AssetPlacement.BuildAssetReference[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== "user" || pendingIDs?.has(message.id)) continue
    const selection = AssetPlacement.readBuildAssetSelection(message)
    if (selection !== undefined) return selection
  }
  return []
}

/** Compares user-selected existing asset references against a candidate Custom Profile. */
export function diffSelectedAssets(
  selected: readonly AssetPlacement.BuildAssetReference[],
  profile: CustomProfile.Profile,
): SelectedAssetDiff[] {
  return selected.flatMap((expected): SelectedAssetDiff[] => {
    if (expected.kind === "prompt" || expected.kind === "skill" || expected.kind === "command") {
      const consumer = expected.consumer ?? "orchestrator"
      const field = expected.kind === "prompt" ? "prompts" : expected.kind === "skill" ? "skills" : "commands"
      const entries = profile.bindings[consumer]?.[field] ?? []
      const exact = entries.find(
        (entry) =>
          entry.relativePath === expected.relativePath &&
          entry.revision === expected.revision &&
          sameBuildTarget(entry.target, expected.target),
      )
      if (exact) return []

      const samePath = entries.find((entry) => entry.relativePath === expected.relativePath)
      if (samePath) {
        const targetLabel = samePath.target ? `${samePath.target.scope}:${samePath.target.root}` : "default"
        return [
          {
            expected,
            reason: "replaced",
            actual: `${samePath.relativePath}@${samePath.revision.slice(0, 12)} (${targetLabel})`,
          },
        ]
      }

      for (const [otherConsumer, binding] of Object.entries(profile.bindings)) {
        const moved = binding[field].find((entry) => entry.relativePath === expected.relativePath)
        if (moved) {
          return [
            {
              expected,
              reason: "replaced",
              actual: `${otherConsumer}: ${moved.relativePath}@${moved.revision.slice(0, 12)}`,
            },
          ]
        }
      }

      return [{ expected, reason: "missing" }]
    }

    if (expected.kind === "agent") {
      const rootMatch =
        profile.root?.source === "asset" &&
        profile.root.kind === "agent" &&
        profile.root.relativePath === expected.relativePath
          ? profile.root
          : undefined
      if (rootMatch) {
        if (rootMatch.revision === expected.revision) return []
        return [
          { expected, reason: "replaced", actual: `${rootMatch.relativePath}@${rootMatch.revision.slice(0, 12)}` },
        ]
      }
      const memberMatch = profile.agents.find((agent) => agent.relativePath === expected.relativePath)
      if (!memberMatch) return [{ expected, reason: "missing" }]
      if (memberMatch.revision === expected.revision) return []
      return [
        {
          expected,
          reason: "replaced",
          actual: `${memberMatch.relativePath}@${memberMatch.revision.slice(0, 12)}`,
        },
      ]
    }

    const workflow = profile.workflow
    if (!workflow || workflow.relativePath !== expected.relativePath) return [{ expected, reason: "missing" }]
    if (workflow.revision === expected.revision) return []
    return [{ expected, reason: "replaced", actual: `${workflow.relativePath}@${workflow.revision.slice(0, 12)}` }]
  })
}

export function list(messages: readonly SessionMessageInfo[]) {
  return messages.flatMap((message) =>
    message.type !== "assistant"
      ? []
      : message.content.flatMap((tool) => {
          if (tool.type !== "tool" || tool.name !== "propose_custom_profile" || tool.state.status !== "completed")
            return []
          const proposal = Option.getOrUndefined(decode(tool.state.metadata))

          return [
            {
              key: candidateKey(message.id, tool.id),
              messageID: message.id,
              toolID: tool.id,
              proposal,
              name: proposal?.name ?? tool.id,
              stamp: JSON.stringify([message.id, tool.id, tool.state.input, tool.state.metadata]),
            },
          ]
        }),
  )
}

/** The public catalog must point to the exact complete content revision. */
// SAFETY: These are HTTP response boundaries, decoded once with the owning schemas.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- see SAFETY above
export function current(content: unknown, catalog: unknown) {
  const info = Option.getOrUndefined(decodeInfo(content))
  const inventory = Option.getOrUndefined(decodeCatalog(catalog))

  if (!info || !inventory || inventory.invalid.some((entry) => entry.relativePath === info.relativePath))
    return undefined

  return inventory.assets.some(
    (entry) =>
      entry.relativePath === info.relativePath &&
      entry.revision === info.revision &&
      entry.name === info.name &&
      entry.description === info.description,
  )
    ? info
    : undefined
}

export function matches(candidate: CustomProfile.Candidate, info: CustomProfile.Info) {
  return (
    candidate.name === info.name &&
    candidate.description === info.description &&
    candidate.relativePath === info.relativePath &&
    sameProfile(candidate.profile, info.profile)
  )
}

export * as ProfileProposal from "./profile-proposal"
