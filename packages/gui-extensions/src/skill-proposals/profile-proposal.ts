import type { SessionMessageInfo } from "@omnixa/client/promise"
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
