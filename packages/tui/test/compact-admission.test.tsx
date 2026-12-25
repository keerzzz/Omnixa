import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { InputRenderable } from "@opentui/core"
import { Effect, FileSystem } from "effect"
import { Global } from "@omnixa/util/global"
import { createEventStream, createFetch, directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"

test.each([70, 120])(
  "/compact admits without a model change, suppresses repeat gestures, and toasts rollback at %i columns",
  async (width) => {
    await using state = await tmpdir()
    const setup = await createTestRenderer({ width, height: 30, useThread: false, kittyKeyboard: true })
    setup.renderer.start()
    const ready = Promise.withResolvers<void>()
    const compaction = Promise.withResolvers<Response>()
    const compactionRequested = Promise.withResolvers<void>()
    const events = createEventStream()
    const mutations: string[] = []
    const sessionID = "ses_compact"
    const location = { directory, project: { id: "project", directory, canonical: directory } }
    const calls = createFetch(async (url) => {
      if (url.pathname === `/api/session/${sessionID}`)
        return json({
          data: {
            id: sessionID,
            projectID: "project",
            title: "Compact fixture",
            model: { providerID: "demo", id: "model" },
            location: { directory },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 0, updated: 0 },
          },
        })
      if (url.pathname === `/api/session/${sessionID}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${sessionID}/inbox` || url.pathname === `/api/session/${sessionID}/permission`)
        return json({ data: [] })
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
      if (url.pathname === "/api/model")
        return json({ location, data: [{ id: "model", providerID: "demo", name: "Demo Model", variants: [] }] })
      if (url.pathname === `/api/session/${sessionID}/model`) {
        mutations.push("model")
        return json({ message: "Unexpected model change" }, { status: 400 })
      }
      if (url.pathname === `/api/session/${sessionID}/compact`) {
        mutations.push("compact")
        compactionRequested.resolve()
        return compaction.promise
      }
      return undefined
    }, events)
    const server = Bun.serve({ port: 0, fetch: (request) => calls.fetch(request) })
    const { run } = await import("../src/app")
    const task = Effect.runPromise(
      run({
        app: { name: "test", version: "test", channel: "test" },
        server: { endpoint: { url: server.url.toString() } },
        config: { get: async () => ({ animations: false }), update: async () => ({}) },
        packages: { prepare: async () => ({ directory: "" }) },
        terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
        args: { sessionID },
        log: () => {},
      }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
    )
    try {
      await ready.promise
      await setup.waitForFrame((frame) => frame.includes("Demo Model"))
      await setup.mockInput.typeText("/compact")
      setup.mockInput.pressEnter()
      const frame = await setup.waitForFrame((frame) => frame.includes("Compaction queued"))
      expect(frame).not.toContain("/compact")
      await setup.mockInput.typeText("/compact")
      setup.mockInput.pressEnter()
      await setup.renderOnce()
      expect(setup.captureCharFrame().match(/Compaction queued/g)).toHaveLength(1)
      await compactionRequested.promise
      expect(mutations).toEqual(["compact"])

      compaction.resolve(json({ message: "Compaction admission failed" }, { status: 400 }))
      const rejected = await setup.waitForFrame((frame) => frame.includes("Compaction admission failed"))
      expect(rejected).not.toContain("Compaction queued")
      expect(mutations).toEqual(["compact"])
    } finally {
      compaction.resolve(json({ message: "Compaction admission failed" }, { status: 400 }))
      setup.renderer.destroy()
      await task
      await server.stop()
    }
  },
)

test.each(["first", "second"])(
  "compaction preserves the current session model before a following prompt admits its draft (cached: %s)",
  async (initial) => {
    await using state = await tmpdir()
    const setup = await createTestRenderer({ width: 100, height: 30, useThread: false, kittyKeyboard: true })
    setup.renderer.start()
    const ready = Promise.withResolvers<void>()
    const first = Promise.withResolvers<void>()
    const firstRequested = Promise.withResolvers<void>()
    const secondRequested = Promise.withResolvers<unknown>()
    const events = createEventStream()
    const sessionID = "ses_model_order"
    const location = { directory, project: { id: "project", directory, canonical: directory } }
    const session = {
      id: sessionID,
      projectID: "project",
      title: "Model ordering fixture",
      agent: "build",
      model: { providerID: "demo", id: initial },
      selectionRevision: 7,
      modelBindings: { demo: { type: "credential", id: "cred-b" } },
      location: { directory },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 0, updated: 0 },
    }
    const mutations: string[] = []
    const calls = createFetch(async (url, request) => {
      if (url.pathname === `/api/session/${sessionID}`) return json({ data: session })
      if (url.pathname === `/api/session/${sessionID}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${sessionID}/inbox` || url.pathname === `/api/session/${sessionID}/permission`)
        return json({ data: [] })
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
      if (url.pathname === "/api/model")
        return json({
          location,
          data: ["first", "second"].map((id) => ({
            id,
            providerID: "demo",
            name: `${id} model`,
            variants: [],
            cost: [],
            time: { released: 0 },
          })),
        })
      if (url.pathname === `/api/session/${sessionID}/model`) {
        session.model = (await request.json()).model
        mutations.push(`model:${session.model.id}`)
        // Delay SSE so local selection must not rely on the cached server model.
        return new Response(null, { status: 204 })
      }
      if (url.pathname === `/api/session/${sessionID}/compact`) {
        mutations.push(`compact:${session.model.id}`)
        return json({
          data: {
            id: (await request.json()).id,
            sessionID,
            type: "compaction",
            time: { created: 10 },
            payload: {},
            delivery: "steer",
          },
        })
      }
      if (url.pathname === `/api/session/${sessionID}/prompt`) {
        const body = await request.json()
        mutations.push(`prompt:${body.text}:${body.selection?.model.id ?? "missing"}`)
        if (body.text === "First prompt") {
          firstRequested.resolve()
          await first.promise
        }
        if (body.text === "Second prompt") secondRequested.resolve(body.selection)
        return json({
          data: {
            id: body.id,
            sessionID,
            type: "user",
            time: { created: 10 },
            payload: { text: body.text, selection: body.selection },
            delivery: "steer",
          },
        })
      }
      return undefined
    }, events)
    const server = Bun.serve({ port: 0, fetch: (request) => calls.fetch(request) })
    const { run } = await import("../src/app")
    const task = Effect.runPromise(
      run({
        app: { name: "test", version: "test", channel: "test" },
        server: { endpoint: { url: server.url.toString() } },
        config: { get: async () => ({ animations: false }), update: async () => ({}) },
        packages: { prepare: async () => ({ directory: "" }) },
        terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
        args: { sessionID },
        log: () => {},
      }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
    )
    const selectModel = async (id: string) => {
      await setup.mockInput.typeText("/models")
      setup.mockInput.pressEnter()
      await setup.waitForFrame(
        (frame) => frame.includes("Select model") && setup.renderer.currentFocusedRenderable instanceof InputRenderable,
      )
      await setup.mockInput.typeText(id)
      await setup.renderOnce()
      setup.mockInput.pressEnter()
      await setup.waitForFrame((frame) => frame.includes(`${id} model`) && !frame.includes("Select model"))
    }
    try {
      await ready.promise
      await setup.waitForFrame((frame) => frame.includes(`${initial} model`))
      await setup.mockInput.typeText("First prompt")
      setup.mockInput.pressEnter()
      await firstRequested.promise
      const submitted = mutations.length
      if (initial !== "first") await selectModel("first")
      await setup.mockInput.typeText("/compact")
      setup.mockInput.pressEnter()
      await setup.waitForFrame((frame) => frame.includes("Compaction queued"))
      await selectModel("second")
      await setup.mockInput.typeText("Second prompt")
      setup.mockInput.pressEnter()
      await setup.waitForFrame((frame) => frame.split("\n").slice(0, 20).join("\n").includes("Second prompt"))
      expect(mutations).toHaveLength(submitted)
      first.resolve()
      expect(await secondRequested.promise).toEqual({
        model: {
          providerID: "demo",
          id: "second",
          connection: { type: "credential", id: "cred-b" },
        },
        selectionRevision: 7,
      })
      expect(mutations.slice(submitted)).toEqual([`compact:${initial}`, "prompt:Second prompt:second"])
    } finally {
      first.resolve()
      setup.renderer.destroy()
      await task
      await server.stop()
    }
  },
)
