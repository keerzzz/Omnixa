export type NotebookCitationInput = {
  readonly kind: "notebook"
  readonly notebookID: string
  readonly sourceID: string
  readonly sourceTitle: string
  readonly versionID: string
  readonly segmentID: string
  readonly ordinal: number
  readonly excerpt: string
  readonly deleted: boolean
}

export type KBCitationInput = {
  readonly kind: "kb"
  readonly noteID?: string
  readonly title: string
  readonly line?: number
  readonly excerpt?: string
}

export type MixedCitationInput = NotebookCitationInput | KBCitationInput

export type KBNoteSummary = {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly scope: "global" | "project"
}

export type ResolvedCitation =
  | {
      readonly kind: "notebook"
      readonly status: "resolved"
      readonly notebookID: string
      readonly sourceID: string
      readonly versionID: string
      readonly segmentID: string
    }
  | {
      readonly kind: "notebook"
      readonly status: "deleted"
      readonly notebookID: string
      readonly sourceID: string
      readonly segmentID: string
    }
  | {
      readonly kind: "kb"
      readonly status: "resolved"
      readonly noteID: string
      readonly title: string
      readonly line?: number
      readonly excerpt?: string
    }
  | {
      readonly kind: "kb"
      readonly status: "dangling"
      readonly title: string
    }

/**
 * Resolve a mixed Notebook or KB citation without performing any writes.
 * S1 rule: when a KB citation carries a stable noteID, resolve strictly by ID
 * so renaming the original note and reusing its old title never hijacks
 * historical answers onto a newly created note.
 */
export function resolveMixedCitation(
  citation: MixedCitationInput,
  context: {
    readonly kbNotes: ReadonlyArray<KBNoteSummary>
    readonly onWrite?: (op: string) => void
  },
): ResolvedCitation {
  if (citation.kind === "notebook") {
    if (citation.deleted) {
      return {
        kind: "notebook",
        status: "deleted",
        notebookID: citation.notebookID,
        sourceID: citation.sourceID,
        segmentID: citation.segmentID,
      }
    }
    return {
      kind: "notebook",
      status: "resolved",
      notebookID: citation.notebookID,
      sourceID: citation.sourceID,
      versionID: citation.versionID,
      segmentID: citation.segmentID,
    }
  }

  // Personal scope is preferred; never guess across scopes when ambiguous.
  const personal = context.kbNotes.filter((n) => n.scope === "global")
  const match = citation.noteID
    ? personal.find((n) => n.id === citation.noteID)
    : personal.find((n) => n.title === citation.title)

  if (!match) {
    return {
      kind: "kb",
      status: "dangling",
      title: citation.title,
    }
  }

  return {
    kind: "kb",
    status: "resolved",
    noteID: match.id,
    title: match.title,
    ...(citation.line !== undefined ? { line: citation.line } : {}),
    ...(citation.excerpt !== undefined ? { excerpt: citation.excerpt } : {}),
  }
}
