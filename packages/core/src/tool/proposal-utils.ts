import { AssetPlacement } from "@omnixa/schema/asset-placement"

export interface ProposalSource {
  readonly messageID: string
  readonly id: string
}

export const normalizeProposalPath = AssetPlacement.normalizeProposalPath

export function withProposalSource(content: string, source?: ProposalSource): string {
  if (!source) return content
  return `${content}\nProposal source for propose_custom_profile dependencies: messageID="${source.messageID}", id="${source.id}".`
}
