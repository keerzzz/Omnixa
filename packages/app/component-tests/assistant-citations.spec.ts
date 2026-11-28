import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

const modules = {
  resolver: source("../../gui-extensions/src/assistant-citations/resolve.ts"),
}

story.beforeEach(async ({ mount }) => {
  await mount("ui-line-comment--editor")
})

story("mixed citations resolve notebook segments and KB backlinks without S1 name-reuse hijacking or dangling writes", async ({
  page,
}) => {
  const result = await page.evaluate(async (modules) => {
    const mod = await import(modules.resolver)

    const writes: string[] = []
    const notebookCitation = {
      kind: "notebook" as const,
      notebookID: "nb_1",
      sourceID: "nbs_old",
      sourceTitle: "OldName",
      versionID: "nbv_1",
      segmentID: "nbseg_2",
      ordinal: 1,
      excerpt: "Paragraph 2 evidence",
      deleted: false,
    }
    const deletedNotebookCitation = {
      ...notebookCitation,
      deleted: true,
    }
    const kbCitation = {
      kind: "kb" as const,
      noteID: "kb_old",
      title: "OldName",
      line: 3,
      excerpt: "Second mention of [[OldName]] in KB.",
    }

    // S1: OldName was renamed to RenamedB, and a brand new kb_new titled OldName was created.
    const kbNotes = [
      { id: "kb_old", title: "RenamedB", content: "Original B body", scope: "global" as const },
      { id: "kb_new", title: "OldName", content: "New C body", scope: "global" as const },
      {
        id: "kb_a",
        title: "NoteA",
        content: "First [[RenamedB]].\nIgnored `[[OldName]]`.\nSecond [[RenamedB#Sec]].",
        scope: "global" as const,
      },
    ]

    const resolvedNotebook = mod.resolveMixedCitation(notebookCitation, {
      kbNotes,
      onWrite: (op: string) => writes.push(op),
    })
    const resolvedDeleted = mod.resolveMixedCitation(deletedNotebookCitation, {
      kbNotes,
      onWrite: (op: string) => writes.push(op),
    })
    const resolvedKb = mod.resolveMixedCitation(kbCitation, {
      kbNotes,
      onWrite: (op: string) => writes.push(op),
    })
    const resolvedDangling = mod.resolveMixedCitation(
      { kind: "kb", title: "MissingNote" },
      { kbNotes, onWrite: (op: string) => writes.push(op) },
    )

    return {
      resolvedNotebook,
      resolvedDeleted,
      resolvedKb,
      resolvedDangling,
      writesCount: writes.length,
    }
  }, modules)

  expect(result.resolvedNotebook).toEqual({
    kind: "notebook",
    status: "resolved",
    notebookID: "nb_1",
    sourceID: "nbs_old",
    versionID: "nbv_1",
    segmentID: "nbseg_2",
  })
  expect(result.resolvedDeleted).toEqual({
    kind: "notebook",
    status: "deleted",
    notebookID: "nb_1",
    sourceID: "nbs_old",
    segmentID: "nbseg_2",
  })
  // S1: Must resolve by noteID ("kb_old"), NEVER jump to newly created "kb_new" titled "OldName"!
  expect(result.resolvedKb).toEqual({
    kind: "kb",
    status: "resolved",
    noteID: "kb_old",
    title: "RenamedB",
    line: 3,
    excerpt: "Second mention of [[OldName]] in KB.",
  })
  expect(result.resolvedDangling).toEqual({
    kind: "kb",
    status: "dangling",
    title: "MissingNote",
  })
  expect(result.writesCount).toBe(0)
})
