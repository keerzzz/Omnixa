export interface ProposalSource {
  readonly messageID: string
  readonly id: string
}

/** Appends a standard asset extension when a new proposal omits one on the final segment. */
export function normalizeProposalPath(
  relativePath: string | undefined,
  extension: string,
  hasBaseRevision: boolean,
): string | undefined {
  if (relativePath === undefined) return undefined
  const trimmed = relativePath.trim()
  if (trimmed === "") return undefined
  if (hasBaseRevision) return trimmed
  const normalized = trimmed.replaceAll("\\", "/")
  const last = normalized.split("/").at(-1)
  if (!last || last.includes(".")) return trimmed
  return `${trimmed}${extension}`
}

export function withProposalSource(content: string, source?: ProposalSource): string {
  if (!source) return content
  return `${content}\nProposal source for propose_custom_profile dependencies: messageID="${source.messageID}", id="${source.id}".`
}
