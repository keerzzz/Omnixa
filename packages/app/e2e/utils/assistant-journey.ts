import type { Page } from "@playwright/test"
import type {
  KBNoteNote,
  NotebookResearchRun,
  NotebookSourceDetail,
  NotebookStudioArtifact,
} from "@omnixa/client/promise"
import { SERVER } from "./app"
import { corsHeaders } from "./mock-server"

/** Script the API boundary, not the workbench. Unknown reads/writes fail rather than returning a placeholder. */
export async function assistantJourney(page: Page, artifact?: NotebookStudioArtifact) {
  const asks: { intentID: string; prompt: string; segmentIDs: string[] }[] = []
  const askDirectories: string[] = []
  let answer: NotebookResearchRun | undefined
  const studioPosts: unknown[] = []
  const saves: unknown[] = []
  let preview:
    | (NotebookResearchRun & { studioFormat: NonNullable<NotebookResearchRun["studioFormat"]>; resultText: string })
    | undefined
  let saved = artifact
  const pastes: unknown[] = []
  const versions: string[] = []
  const read: string[] = []
  const state = {
    pasted: false,
    removed: false,
    markReadFails: false,
    schedule: "fixture" as "fixture" | "empty" | "unavailable",
  }
  function detail(book: string, text: string): NotebookSourceDetail {
    const id = `nbs_${book}`
    const versionID = `nbv_${book}`
    return {
      source: {
        id,
        notebookID: book,
        title: "Hours",
        currentVersionID: versionID,
        currentVersion: 1,
        segmentCount: text.split("\n\n").length,
        createdAt: 1,
        updatedAt: 1,
      },
      version: {
        id: versionID,
        sourceID: id,
        notebookID: book,
        version: 1,
        content: text,
        segments: text
          .split("\n\n")
          .map((paragraph, ordinal) => ({ id: `nbg_${book}_${ordinal}`, versionID, ordinal, text: paragraph })),
        createdAt: 1,
      },
    }
  }
  const a = detail("nb_a", "Only in first notebook")
  const b = detail("nb_b", "The gallery opens at 10:00.\n\nStaff only.\n\nSaturday entry is free.")
  const target: KBNoteNote = {
    id: "kb_target",
    title: "Target",
    content: "A target note",
    scope: "global",
    tags: [],
    format: "note",
    createdAt: 1,
    updatedAt: 1,
  }
  const referrer = { ...target, id: "kb_ref", title: "Roadmap", content: "Not evidence.\nSee [[Target|hours]]." }
  const edits: unknown[] = []
  const confirmations: {
    intentID: string
    expectedRevision: string
    title: string
    scope: string
    sourceKind: string
    sourceID: string
  }[] = []
  const previews: unknown[] = []
  let promoted: KBNoteNote | undefined
  await page.route(
    (url) =>
      url.origin === new URL(SERVER).origin &&
      /^\/(notebook|kb|delivery|schedule|assistant-preset)(\/|$)/.test(url.pathname),
    async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const json = (body: unknown) => route.fulfill({ headers: corsHeaders, json: body })
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: corsHeaders })
      if (path === "/assistant-preset" && request.method() === "GET") {
        return json({
          presets: [
            {
              id: "daily-assistant",
              revision: "rev_builtin_1",
              title: "Daily Assistant",
              description: "Everyday assistant for notes, reminders, and memory.",
              guidance: "Be helpful and concise.",
              origin: "builtin",
            },
          ],
          invalid: [],
        })
      }
      if (path === "/delivery/recent") {
        if (state.schedule === "unavailable") return route.fulfill({ status: 503, headers: corsHeaders })
        if (state.schedule === "empty") return json([])
        const delivery = {
          scheduleID: "sch_1",
          sessionID: "ses_1",
          kind: "reminder",
          deliveredAt: 1,
          createdAt: 1,
          caughtUp: false,
        }
        return json([
          { ...delivery, deliveryKey: "old", content: "Legacy reminder" },
          { ...delivery, deliveryKey: "current", content: "Current reminder", isRead: read.length > 0 },
        ])
      }
      if (path === "/delivery/current/read" && request.method() === "POST") {
        if (state.markReadFails)
          return route.fulfill({ status: 503, headers: corsHeaders, body: "Service unavailable" })
        read.push("current")
        return route.fulfill({ status: 200, headers: corsHeaders })
      }
      if (["/kb/dangling", "/schedule/pending"].includes(path)) return json([])
      if (
        path.startsWith("/kb") &&
        request.method() === "GET" &&
        new URL(request.url()).searchParams.get("scope") !== "global"
      )
        return route.fulfill({ status: 403, headers: corsHeaders })
      if (path === "/notebook/nb_a/promote/preview" && saved) {
        const body = request.postDataJSON()
        previews.push(body)
        const title = body.title ?? saved.title
        return json({
          revision: promoted ? "after-removal" : "before-removal",
          unavailableSourceCount: promoted ? 1 : 0,
          title,
          scope: "global",
          content: "Published copy with [[Target]].",
          wikilinks: ["Target"],
          conflict: title === target.title || title === promoted?.title,
          provenance: {
            notebookID: "nb_a",
            sourceKind: "artifact",
            sourceID: saved.id,
            sourceIDs: [a.source.id],
            segmentIDs: [a.version.segments[0].id],
          },
        })
      }
      if (path === "/notebook/nb_a/promote" && saved) {
        const body = request.postDataJSON()
        confirmations.push(body)
        if (confirmations.length === 1) {
          promoted = { ...target, id: "kb_copy", title: body.title, content: "Published copy with [[Target]]." }
          return route.abort("connectionreset")
        }
        if (body.intentID !== confirmations[0].intentID || body.expectedRevision !== confirmations[0].expectedRevision)
          return route.fulfill({ status: 409, headers: corsHeaders })
        return json({
          intentID: body.intentID,
          kbNoteID: "kb_copy",
          title: body.title,
          scope: "global",
          created: false,
          provenance: {
            notebookID: "nb_a",
            sourceKind: "artifact",
            sourceID: saved.id,
            sourceIDs: [a.source.id],
            segmentIDs: [a.version.segments[0].id],
          },
        })
      }
      if (path === "/kb") return json(promoted ? [target, referrer, promoted] : [target, referrer])
      if (path === "/kb/kb_copy" && promoted) return json(promoted)
      if (path === "/kb/kb_copy/backlinks") return json([])
      if (path === "/kb/kb_target") return json(target)
      if (path === "/kb/kb_target/backlinks")
        return json([{ ...referrer, occurrences: [{ line: 2, offset: 18, excerpt: "See [[Target|hours]]." }] }])
      if (path === "/kb/kb_ref/backlinks") return json([])
      if (path === "/kb/kb_ref" && request.method() === "POST") {
        const body = request.postDataJSON()
        edits.push(body)
        referrer.content = body.content
        referrer.updatedAt++
      }
      if (path === "/kb/kb_ref") return json(referrer)
      if (path === "/notebook" && request.method() === "GET")
        return json(
          ["a", "b"].map((k) => ({ id: `nb_${k}`, title: `Book ${k.toUpperCase()}`, createdAt: 1, updatedAt: 1 })),
        )
      if (path === "/notebook/nb_a/sources") return json([a.source])
      if (path === "/notebook/nb_a/sources/nbs_nb_a") return json(a)
      if (path === "/notebook/nb_b/sources" && request.method() === "POST") {
        pastes.push(request.postDataJSON())
        state.pasted = true
        return json(b)
      }
      if (path === "/notebook/nb_b/sources") return json(state.pasted && !state.removed ? [b.source] : [])
      if (path === "/notebook/nb_b/sources/nbs_nb_b/remove" && request.method() === "POST") {
        state.removed = true
        return route.fulfill({ status: 200, headers: corsHeaders })
      }
      if (path === "/notebook/nb_b/sources/nbs_nb_b") return json(b)
      if (path === "/notebook/nb_b/ask" && request.method() === "POST") {
        const body = request.postDataJSON()
        asks.push(body)
        askDirectories.push(decodeURIComponent(request.headers()["x-omnixa-directory"] ?? ""))
        const refs = b.version.segments
          .filter((s) => body.segmentIDs.includes(s.id))
          .map((s) => ({ sourceID: b.source.id, versionID: b.version.id, segmentID: s.id, ordinal: s.ordinal }))
        answer ??= {
          id: "nbr_new",
          notebookID: "nb_b",
          kind: "ask",
          intentID: body.intentID,
          prompt: body.prompt,
          inputID: "msg_new",
          sessionID: "ses_new",
          status: "completed",
          selectedRefs: refs,
          citations: refs.map((r) => ({
            ...r,
            sourceTitle: "Hours",
            excerpt: "Do not use this cached snippet",
            deleted: false,
          })),
          resultText: "Open at ten; Saturday is free.",
          createdAt: 2,
          updatedAt: 2,
        }
        if (asks.length === 1) return route.abort("connectionreset") // The write committed; its ACK was lost.
        if (answer.intentID !== body.intentID) return route.fulfill({ status: 409, headers: corsHeaders })
        return json({ ...answer, status: "pending", resultText: undefined, citations: [] })
      }
      if (path === "/notebook/nb_b/runs/nbr_new" && answer) return json(answer)
      if (path === "/notebook/nb_a/studio" && request.method() === "POST") {
        const body = request.postDataJSON()
        studioPosts.push(body)
        const segment = a.version.segments[0]
        const ref = { sourceID: a.source.id, versionID: a.version.id, segmentID: segment.id, ordinal: segment.ordinal }
        const cards =
          body.format === "flashcards"
            ? [
                { front: "Which book?", back: "Book A", segmentID: ref.segmentID },
                { front: "What topic?", back: "Opening hours", segmentID: ref.segmentID },
              ]
            : undefined
        const scriptLines: NotebookResearchRun["scriptLines"] =
          body.format === "audio_script"
            ? [
                { speaker: "A", text: "Welcome to the gallery.", segmentID: ref.segmentID },
                { speaker: "B", text: "Check the posted hours.", segmentID: ref.segmentID },
              ]
            : undefined
        preview = {
          id: "nbr_studio",
          notebookID: "nb_a",
          intentID: body.intentID,
          kind: "studio",
          studioFormat: body.format,
          cards,
          scriptLines,
          prompt: body.prompt ?? "",
          sessionID: "ses_studio",
          inputID: "msg_studio",
          selectedRefs: [ref],
          status: "completed",
          resultText: scriptLines ? "A gallery dialogue" : cards ? "Study questions" : "A briefing for the desk.",
          citations: [{ ...ref, sourceTitle: a.source.title, excerpt: segment.text, deleted: false }],
          createdAt: 3,
          updatedAt: 3,
        }
        return json({
          ...preview,
          status: "pending",
          cards: undefined,
          scriptLines: undefined,
          resultText: undefined,
          citations: [],
        })
      }
      if (path === "/notebook/nb_a/runs/nbr_studio" && preview) return json({ ...preview, artifactID: saved?.id })
      if (path === "/notebook/nb_a/runs/nbr_studio/save" && request.method() === "POST" && preview) {
        const body = request.postDataJSON()
        saves.push(body)
        saved ??= {
          id: "nba_desk",
          notebookID: "nb_a",
          runID: preview.id,
          format: preview.studioFormat,
          cards: preview.cards,
          scriptLines: preview.scriptLines,
          title: body.title,
          content: preview.resultText,
          citations: preview.citations,
          createdAt: 4,
        }
        if (saves.length === 1) return route.abort("connectionreset")
        return json(saved)
      }
      if (path === "/notebook/nb_a/artifacts") return json(saved ? [saved] : [])
      if (path === "/notebook/nb_b/artifacts") return json([])
      if (path === "/notebook/nb_a/versions/nbv_nb_a") return json(a.version)
      if (path === "/notebook/nb_a/runs")
        return json(
          preview
            ? [{ id: preview.id, kind: "studio", studioFormat: preview.studioFormat, prompt: preview.prompt }]
            : [],
        )
      if (path === "/notebook/nb_b/runs")
        return json([
          ...(answer ? [{ id: answer.id, kind: "ask", prompt: answer.prompt }] : []),
          { id: "nbr_b", kind: "ask", prompt: "Previous opening hours question" },
        ])
      if (path === "/notebook/nb_b/runs/nbr_b") {
        return json({
          id: "nbr_b",
          notebookID: "nb_b",
          intentID: "historic",
          kind: "ask",
          prompt: "Previous opening hours question",
          sessionID: "ses_b",
          inputID: "msg_b",
          selectedRefs: [],
          status: "completed",
          resultText: "10:00",
          citations: [
            {
              sourceID: b.source.id,
              sourceTitle: b.source.title,
              versionID: b.version.id,
              segmentID: b.version.segments[0].id,
              ordinal: 0,
              excerpt: "Do not use this cached snippet",
              deleted: false,
            },
          ],
          createdAt: 1,
          updatedAt: 1,
        })
      }
      if (path === "/notebook/nb_b/versions/nbv_nb_b") {
        versions.push(path)
        if (!state.removed) return json(b.version)
        return route.fulfill({
          status: 404,
          headers: corsHeaders,
          json: { _tag: "NotFoundError", name: "NotFoundError", data: { message: "Removed" } },
        })
      }
      return route.fulfill({
        status: 501,
        headers: corsHeaders,
        json: { message: `Unexpected notebook fixture request: ${path}` },
      })
    },
  )
  return { previews, confirmations, asks, askDirectories, studioPosts, saves, pastes, versions, read, edits, state }
}
