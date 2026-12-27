import { expect, test } from "bun:test"
import type { ServerWebSocket } from "bun"
import { TextareaRenderable, TextRenderable, type Renderable } from "@opentui/core"
import { PromptInput } from "@omnixa/schema/prompt-input"
import { SessionInbox } from "@omnixa/schema/session-inbox"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Option, Schema } from "effect"
import { createAppFixture } from "./fixture/app"
import type { PromptInfo } from "../src/prompt/history"
import { diffImageFixture } from "./fixture/diff-image"
import { tmpdir } from "./fixture/fixture"
import { agent, model, session } from "./fixture/local"
import { directory, json, type FetchHandler } from "./fixture/tui-client"

const SubmittedPrompt = Schema.Struct({
  ...PromptInput.Prompt.fields,
  id: SessionMessage.ID,
  delivery: SessionInbox.Delivery,
})
const decodePrompt = Schema.decodeUnknownSync(SubmittedPrompt)
const decodeRpc = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ id: Schema.optional(Schema.Number), method: Schema.optional(Schema.String) })),
)

function editorSelection(text = "const original = true", filePath = directory + "/selection.ts") {
  return {
    filePath,
    text,
    selection: { start: { line: 1, character: 0 }, end: { line: 1, character: text.length } },
  }
}

function editorFixture() {
  const previous = { claude: process.env.CLAUDE_CODE_SSE_PORT, omnixa: process.env.OMNIXA_EDITOR_SSE_PORT }
  const sockets = new Set<ServerWebSocket<undefined>>()
  const connected = Promise.withResolvers<void>()
  const initial = editorSelection()
  const server = Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return undefined
      return new Response("Upgrade required", { status: 426 })
    },
    websocket: {
      open(socket) {
        sockets.add(socket)
      },
      close(socket) {
        sockets.delete(socket)
      },
      message(socket, data) {
        const frame = decodeRpc(String(data))
        if (Option.isNone(frame)) return
        if (frame.value.method === "initialize")
          socket.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: frame.value.id,
              result: { protocolVersion: "2025-11-25", serverInfo: { name: "test-editor", version: "1" } },
            }),
          )
        if (frame.value.method !== "notifications/initialized") return
        socket.send(JSON.stringify({ jsonrpc: "2.0", method: "selection_changed", params: initial }))
        connected.resolve()
      },
    },
  })
  delete process.env.CLAUDE_CODE_SSE_PORT
  process.env.OMNIXA_EDITOR_SSE_PORT = String(server.port)
  return {
    connected: connected.promise,
    select(selection: ReturnType<typeof editorSelection>) {
      sockets.forEach((socket) =>
        socket.send(JSON.stringify({ jsonrpc: "2.0", method: "selection_changed", params: selection })),
      )
    },
    async [Symbol.asyncDispose]() {
      if (previous.claude === undefined) delete process.env.CLAUDE_CODE_SSE_PORT
      if (previous.claude !== undefined) process.env.CLAUDE_CODE_SSE_PORT = previous.claude
      if (previous.omnixa === undefined) delete process.env.OMNIXA_EDITOR_SSE_PORT
      if (previous.omnixa !== undefined) process.env.OMNIXA_EDITOR_SSE_PORT = previous.omnixa
      await server.stop(true)
    },
  }
}

async function renderPrompt(root: ReturnType<typeof session>, fetch: FetchHandler, state?: string) {
  const location = { directory, project: { id: root.projectID, directory, canonical: directory } }
  return createAppFixture({
    args: { sessionID: root.id },
    state,
    config: {
      animations: false,
      keybinds: {
        "prompt.queue": "f8",
        "prompt.stash.pop": "f7",
        "prompt.stash": "f5",
        "session.new": "f6",
      },
    },
    fetch: async (url, request) => {
      const response = await fetch(url, request)
      if (response) return response
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent") return json({ location, data: [agent("build")] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/model") return json({ location, data: [model("shared")] })
      if (url.pathname === "/api/session/" + root.id) return json({ data: root })
      if (/^\/api\/session\/[^/]+\/(message|inbox|permission)$/.test(url.pathname))
        return json({ data: [], cursor: {} })
      return undefined
    },
  })
}

function editorLabel(root: Renderable, label = "selection.ts#1"): TextRenderable | undefined {
  if (root instanceof TextRenderable && root.plainText === label) return root
  return root
    .getChildren()
    .map((child) => editorLabel(child, label))
    .find(Boolean)
}

function admitted(root: ReturnType<typeof session>, payload: typeof SubmittedPrompt.Type) {
  return json({
    data: {
      id: payload.id,
      sessionID: root.id,
      type: "user",
      delivery: payload.delivery,
      time: { created: 1 },
      payload: { text: payload.text, context: payload.context, selection: payload.selection },
    },
  })
}

test.each([undefined, 4])(
  "production Prompt reconciles a lost ordinary response with observed revision %s",
  async (revision) => {
    const root = {
      ...session("ses_ordinary_lost_response", { providerID: "provider", id: "shared" }),
      selectionRevision: revision,
    }
    const requests: (typeof SubmittedPrompt.Type)[] = []
    const paths: string[] = []
    const reconciled = Promise.withResolvers<void>()
    await using setup = await renderPrompt(root, async (url, request) => {
      if (url.pathname === "/api/model")
        return json({
          location: { directory, project: { id: root.projectID, directory, canonical: directory } },
          data: [{ ...model("shared"), sourceRevision: "observed-original-source" }],
        })
      if (request.method !== "POST") return undefined
      paths.push(url.pathname)
      if (!url.pathname.endsWith("/prompt")) return undefined
      const body = decodePrompt(await request.json())
      requests.push(body)
      if (requests.length === 1)
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("Ordinary response lost after admission"))
            },
          }),
          { headers: { "content-type": "application/json" } },
        )
      reconciled.resolve()
      return admitted(root, body)
    })
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("shared Provider"))
    await setup.mockInput.typeText("Keep this request")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await reconciled.promise
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual(requests[0])
    expect(requests[0]).toMatchObject({
      text: "Keep this request",
      selection: {
        model: { providerID: "provider", id: "shared" },
        sourceRevision: "observed-original-source",
        ...(revision === undefined ? {} : { selectionRevision: revision }),
      },
    })
    if (revision === undefined) expect(requests[0].selection).not.toHaveProperty("selectionRevision")
    expect(requests[0]).not.toHaveProperty("context")
    expect(paths).toEqual(["/api/session/" + root.id + "/prompt", "/api/session/" + root.id + "/prompt"])
  },
)

test("production Prompt manually reconciles two ambiguous responses with the original complete request", async () => {
  await using editor = editorFixture()
  const root = {
    ...session("ses_editor_manual_reconcile", { providerID: "provider", id: "shared" }),
    selectionRevision: 4,
    modelBindings: { provider: { type: "credential" as const, id: "cred_original" } },
  }
  const requests: (typeof SubmittedPrompt.Type)[] = []
  const paths: string[] = []
  const catalog = { sourceRevision: "original-model-source", reads: [] as string[] }
  await using setup = await renderPrompt(root, async (url, request) => {
    if (url.pathname === "/api/model") {
      catalog.reads.push(catalog.sourceRevision)
      return json({ location: { directory }, data: [{ ...model("shared"), sourceRevision: catalog.sourceRevision }] })
    }
    if (request.method !== "POST") return undefined
    paths.push(url.pathname)
    if (!url.pathname.endsWith("/prompt")) return undefined
    const body = decodePrompt(await request.json())
    requests.push(body)
    if (requests.length <= 2)
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("Admission response remains unknown"))
          },
        }),
        { headers: { "content-type": "application/json" } },
      )
    return admitted(root, body)
  })
  await setup.ready
  await editor.connected
  await setup.waitForFrame((frame) => frame.includes("shared Provider") && Boolean(editorLabel(setup.renderer.root)))
  await setup.mockInput.typeText("Reconcile this question")
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame(
    (frame) =>
      frame.includes("Failed to send prompt") &&
      setup.renderer.currentFocusedEditor?.plainText === "Reconcile this question",
  )
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(requests[0].selection?.sourceRevision).toBe("original-model-source")
  catalog.sourceRevision = "updated-model-source"
  setup.events.emit({ id: "evt_changed_source", created: 10, type: "model.updated", location: { directory }, data: {} })
  await setup.waitForFrame(() => catalog.reads.includes("updated-model-source"))
  editor.select(editorSelection("const newer = true", directory + "/newer.ts"))
  await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root, "newer.ts#1")))
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame(() => requests.length === 3)
  expect(requests[2]).toEqual(requests[0])
  expect(paths.every((path) => path.endsWith("/prompt"))).toBeTrue()
})

test("production Prompt refuses a persisted unconfirmed question on a different server", async () => {
  await using files = await tmpdir()
  const root = session("ses_original_server", { providerID: "provider", id: "shared" })
  const draft = { text: "Keep this original-server question", files: [], agents: [], skills: [], pasted: [] }
  const prompt: PromptInfo = {
    ...draft,
    retry: {
      server: "http://127.0.0.1:65530/",
      request: {
        id: "msg_original_server",
        sessionID: root.id,
        text: draft.text,
        delivery: "steer",
        context: ["Original editor context"],
        selection: { model: { providerID: "provider", id: "shared" }, sourceRevision: "original-source" },
      },
      draft,
    },
  }
  await Bun.write(files.path + "/prompt-stash.jsonl", JSON.stringify({ prompt, timestamp: 1 }) + "\n")
  const writes: string[] = []
  await using setup = await renderPrompt(
    root,
    (url, request) => {
      if (request.method === "POST") writes.push(url.pathname)
      return undefined
    },
    files.path,
  )
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("shared Provider"))
  setup.mockInput.pressKey("F7")
  await setup.waitForFrame(() => setup.renderer.currentFocusedEditor?.plainText === draft.text)
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Open the original server and session"))
  expect(setup.renderer.currentFocusedEditor?.plainText).toBe(draft.text)
  expect(writes).toEqual([])
})

test("production Prompt keeps an unconfirmed question tied to its original Session after Stash and navigation", async () => {
  const root = session("ses_original_target", { providerID: "provider", id: "shared" })
  const requests: (typeof SubmittedPrompt.Type)[] = []
  const writes: string[] = []
  await using setup = await renderPrompt(root, async (url, request) => {
    if (request.method !== "POST") return undefined
    writes.push(url.pathname)
    if (!url.pathname.endsWith("/prompt")) return undefined
    requests.push(decodePrompt(await request.json()))
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError("Admission response remains unknown"))
        },
      }),
      { headers: { "content-type": "application/json" } },
    )
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("shared Provider"))
  await setup.mockInput.typeText("Only retry in the original Session")
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame(
    (frame) =>
      frame.includes("Failed to send prompt") &&
      setup.renderer.currentFocusedEditor?.plainText === "Only retry in the original Session",
  )
  expect(requests).toHaveLength(2)
  setup.mockInput.pressKey("F5")
  await setup.waitForFrame(() => setup.renderer.currentFocusedEditor?.plainText === "")
  const originalEditor = setup.renderer.currentFocusedEditor
  setup.mockInput.pressKey("F6")
  await setup.waitForFrame(
    () =>
      setup.renderer.currentFocusedEditor instanceof TextareaRenderable &&
      setup.renderer.currentFocusedEditor !== originalEditor,
  )
  setup.mockInput.pressKey("F7")
  await setup.waitForFrame(
    () => setup.renderer.currentFocusedEditor?.plainText === "Only retry in the original Session",
  )
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Open the original server and session"))
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(writes).toEqual(["/api/session/" + root.id + "/prompt", "/api/session/" + root.id + "/prompt"])
})

test("production Prompt keeps an unconfirmed request and a newer draft separate through Stash recovery", async () => {
  const root = session("ses_separate_recovery", { providerID: "provider", id: "shared" })
  const requests: (typeof SubmittedPrompt.Type)[] = []
  const second = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await using setup = await renderPrompt(root, async (url, request) => {
    if (!url.pathname.endsWith("/prompt") || request.method !== "POST") return undefined
    const body = decodePrompt(await request.json())
    requests.push(body)
    if (requests.length === 2) {
      second.resolve()
      await release.promise
    }
    if (requests.length <= 2)
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("Admission response remains unknown"))
          },
        }),
        { headers: { "content-type": "application/json" } },
      )
    return admitted(root, body)
  })
  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("shared Provider"))
    await setup.mockInput.typeText("Original unconfirmed question")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await second.promise
    await setup.mockInput.typeText("Keep this newer draft")
    release.resolve()
    await setup.waitForFrame((frame) => frame.includes("saved in Stash"))
    expect(setup.renderer.currentFocusedEditor?.plainText).toBe("Keep this newer draft")
    setup.mockInput.pressKey("F7")
    await setup.waitForFrame(() => setup.renderer.currentFocusedEditor?.plainText === "Original unconfirmed question")
    expect(requests).toHaveLength(2)
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await setup.waitForFrame(() => requests.length === 3 && setup.renderer.currentFocusedEditor?.plainText === "")
    expect(requests[2]).toEqual(requests[0])
    setup.mockInput.pressKey("F7")
    await setup.waitForFrame(() => setup.renderer.currentFocusedEditor?.plainText === "Keep this newer draft")
    expect(requests).toHaveLength(3)
  } finally {
    release.resolve()
  }
})

test("production Prompt admits hidden editor context with the question and marks it sent after acknowledgement", async () => {
  await using editor = editorFixture()
  const root = session("ses_editor_context", { providerID: "provider", id: "shared" })
  const requests: (typeof SubmittedPrompt.Type)[] = []
  const first = Promise.withResolvers<void>()
  const response = Promise.withResolvers<Response>()
  const paths: string[] = []
  await using setup = await renderPrompt(root, async (url, request) => {
    if (request.method !== "POST") return undefined
    paths.push(url.pathname)
    if (url.pathname !== "/api/session/" + root.id + "/prompt") return undefined
    const body = decodePrompt(await request.json())
    requests.push(body)
    if (requests.length !== 1) return admitted(root, body)
    first.resolve()
    return response.promise
  })
  try {
    await setup.ready
    await editor.connected
    await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root)))
    const pending = editorLabel(setup.renderer.root)!.fg.toInts()
    await setup.mockInput.typeText("Explain the selection")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await first.promise
    expect(requests[0]).toMatchObject({
      text: "Explain the selection",
      context: [expect.stringContaining("const original = true")],
    })
    expect(editorLabel(setup.renderer.root)!.fg.toInts()).toEqual(pending)
    expect(setup.captureCharFrame()).not.toContain("const original = true")
    response.resolve(admitted(root, requests[0]))
    await setup.waitForFrame(
      () => JSON.stringify(editorLabel(setup.renderer.root)?.fg.toInts()) !== JSON.stringify(pending),
    )
    await setup.mockInput.typeText("Follow up")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await setup.waitForFrame(() => requests.length === 2)
    expect(requests[1]).not.toHaveProperty("context")
    expect(paths.filter((path) => path.endsWith("/synthetic"))).toEqual([])
  } finally {
    response.resolve(admitted(root, requests[0] ?? { id: SessionMessage.ID.create(), text: "", delivery: "steer" }))
  }
})

test.each([400, 409])(
  "production Prompt restores body and image after editor admission rejection %s",
  async (status) => {
    await using editor = editorFixture()
    await using files = await tmpdir()
    await Bun.write(files.path + "/image.png", diffImageFixture)
    const root = session("ses_editor_rejection", { providerID: "provider", id: "shared" })
    const requests: (typeof SubmittedPrompt.Type)[] = []
    const paths: string[] = []
    await using setup = await renderPrompt(root, async (url, request) => {
      if (request.method !== "POST") return undefined
      paths.push(url.pathname)
      if (!url.pathname.endsWith("/prompt")) return undefined
      const body = decodePrompt(await request.json())
      requests.push(body)
      if (requests.length > 1) return admitted(root, body)
      return json(
        { _tag: status === 400 ? "InvalidRequestError" : "ConflictError", message: "Admission rejected" },
        { status },
      )
    })
    await setup.ready
    await editor.connected
    await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root)))
    const pending = editorLabel(setup.renderer.root)!.fg.toInts()
    await setup.mockInput.typeText("Inspect this ")
    await setup.mockInput.pasteBracketedText(files.path + "/image.png")
    await setup.waitForFrame((frame) => frame.includes("[Image 1]"))
    const original = setup.renderer.currentFocusedEditor?.plainText
    expect(original).toContain("[Image 1]")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await setup.waitForFrame(
      (frame) => frame.includes("Failed to send prompt") && setup.renderer.currentFocusedEditor?.plainText === original,
    )
    expect(requests).toHaveLength(1)
    expect(editorLabel(setup.renderer.root)!.fg.toInts()).toEqual(pending)
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await setup.waitForFrame(() => requests.length === 2)
    expect(requests[1]).toMatchObject({
      text: requests[0].text,
      context: requests[0].context,
      files: requests[0].files,
    })
    expect(requests[1].files).toHaveLength(1)
    expect(requests[1].id).not.toBe(requests[0].id)
    expect(paths.filter((path) => path.endsWith("/synthetic"))).toEqual([])
  },
)

test("production Prompt retries a lost response with its original identity and preserves a newer selection and draft", async () => {
  await using editor = editorFixture()
  const root = session("ses_editor_lost_response", { providerID: "provider", id: "shared" })
  const requests: (typeof SubmittedPrompt.Type)[] = []
  const paths: string[] = []
  const first = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const reconciled = Promise.withResolvers<void>()
  await using setup = await renderPrompt(root, async (url, request) => {
    if (request.method !== "POST") return undefined
    paths.push(url.pathname)
    if (!url.pathname.endsWith("/prompt")) return undefined
    const body = decodePrompt(await request.json())
    requests.push(body)
    if (requests.length === 1) {
      first.resolve()
      await release.promise
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("Response lost after admission"))
          },
        }),
        { headers: { "content-type": "application/json" } },
      )
    }
    if (requests.length === 2) reconciled.resolve()
    return admitted(root, body)
  })
  try {
    await setup.ready
    await editor.connected
    await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root)))
    const pending = editorLabel(setup.renderer.root)!.fg.toInts()
    await setup.mockInput.typeText("Explain the first selection")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await first.promise
    editor.select(editorSelection("const newer = true", directory + "/newer.ts"))
    await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root, "newer.ts#1")))
    await setup.mockInput.typeText("Keep this new draft")
    release.resolve()
    await reconciled.promise
    await setup.waitForVisualIdle({ quietFrames: 3 })
    expect(requests[1]).toEqual(requests[0])
    expect(editorLabel(setup.renderer.root, "newer.ts#1")!.fg.toInts()).toEqual(pending)
    expect(setup.renderer.currentFocusedEditor?.plainText).toBe("Keep this new draft")
    setup.mockInput.pressEscape()
    setup.mockInput.pressEnter()
    await setup.waitForFrame(() => requests.length === 3)
    expect(requests[2]).toMatchObject({
      text: "Keep this new draft",
      context: [expect.stringContaining("const newer = true")],
    })
    expect(requests[2].id).not.toBe(requests[0].id)
    expect(paths.filter((path) => path.endsWith("/synthetic"))).toEqual([])
  } finally {
    release.resolve()
  }
})

test("production Prompt keeps pending editor context out of the queue", async () => {
  await using editor = editorFixture()
  const root = session("ses_editor_queue", { providerID: "provider", id: "shared" })
  const writes: string[] = []
  await using setup = await renderPrompt(root, (url, request) => {
    if (request.method === "POST") writes.push(url.pathname)
    return undefined
  })
  await setup.ready
  await editor.connected
  await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root)))
  await setup.mockInput.typeText("Keep selected context")
  setup.mockInput.pressKey("F8")
  await setup.waitForFrame((frame) => frame.includes("Editor context cannot be queued"))
  expect(setup.renderer.currentFocusedEditor?.plainText).toBe("Keep selected context")
  expect(writes.filter((path) => path.endsWith("/prompt") || path.endsWith("/synthetic"))).toEqual([])
})

test("production Prompt keeps a cancelled admission terminal when reconciling a lost response", async () => {
  await using editor = editorFixture()
  const root = session("ses_editor_cancelled", { providerID: "provider", id: "shared" })
  const requests: (typeof SubmittedPrompt.Type)[] = []
  await using setup = await renderPrompt(root, async (url, request) => {
    if (!url.pathname.endsWith("/prompt") || request.method !== "POST") return undefined
    const body = decodePrompt(await request.json())
    requests.push(body)
    if (requests.length === 1)
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("Response lost after cancellation"))
          },
        }),
        { headers: { "content-type": "application/json" } },
      )
    return json({ _tag: "ConflictError", message: "The input was cancelled", resource: body.id }, { status: 409 })
  })
  await setup.ready
  await editor.connected
  await setup.waitForFrame(() => Boolean(editorLabel(setup.renderer.root)))
  const pending = editorLabel(setup.renderer.root)!.fg.toInts()
  await setup.mockInput.typeText("Keep this cancelled question")
  setup.mockInput.pressEscape()
  setup.mockInput.pressEnter()
  await setup.waitForFrame(
    (frame) =>
      frame.includes("Failed to send prompt") &&
      setup.renderer.currentFocusedEditor?.plainText === "Keep this cancelled question",
  )
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(editorLabel(setup.renderer.root)!.fg.toInts()).toEqual(pending)
})
