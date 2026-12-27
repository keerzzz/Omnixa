import { describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { unwrap } from "solid-js/store"
import type { ModelSelection } from "@/providers/models/selection"
import { ClientError, type SessionMessageUser } from "@omnixa/client/promise"
import { Skill } from "@omnixa/schema/skill"
import type { ActiveComposerAdapter, ComposerControls, ComposerSession, NewSessionComposerAdapter } from "./adapter"
import { createMemoryComposerState, type Prompt } from "./state"
import { ComposerStore } from "./schema"
import { createComposerSubmit } from "./submit"
import type { ComposerStateTarget } from "./submission-state"

// SAFETY: submission reads only the selected model's id, name, and provider id.
const selectedModel = {
  id: "model-1",
  name: "Model 1",
  provider: { id: "provider-1" },
} as NonNullable<ReturnType<ModelSelection["current"]>>

const selection = {
  ready: Object.assign(() => true, { promise: undefined }),
  current: () => selectedModel,
  key: () => ({ providerID: selectedModel.provider.id, modelID: selectedModel.id }),
  groups: () => [],
  recent: () => [selectedModel],
  list: () => [selectedModel],
  cycle() {},
  set() {},
  visible: () => true,
  setVisibility() {},
  variant: {
    configured: () => undefined,
    selected: () => "balanced",
    current: () => "balanced",
    list: () => ["balanced"],
    set() {},
    cycle() {},
  },
} satisfies ModelSelection

function controls(): ComposerControls {
  return {
    agents: {
      available: [{ name: "build", mode: "primary" }],
      options: ["build"],
      current: "build",
      visible: true,
      select() {},
    },
    model: { selection, paid: true, loading: false },
  }
}

function active(state: ComposerStateTarget, target: ComposerSession, ctl = controls): ActiveComposerAdapter {
  return {
    kind: "active-session",
    state,
    ready: () => true,
    controls: ctl,
    working: () => false,
    session: () => target,
    interrupt: async () => undefined,
    submitted() {},
    setEditor() {},
  }
}

function fresh(state: ComposerStateTarget, start: NewSessionComposerAdapter["start"]): NewSessionComposerAdapter {
  return { kind: "new-session", state, ready: () => true, controls, working: () => false, submitted() {}, start }
}

function submitInput(
  adapter: ActiveComposerAdapter | NewSessionComposerAdapter,
  notify: Parameters<typeof createComposerSubmit>[0]["notify"] = {
    missingSelection() {},
    unqueueable() {},
    failed() {},
  },
  mode: "normal" | "shell" = "normal",
  commands: () => readonly { name: string }[] | undefined = () => [],
  history: string[] = [],
  clientCommand?: (text: string) => (() => void | Promise<void>) | undefined,
  delivery?: Parameters<typeof createComposerSubmit>[0]["delivery"],
) {
  return createComposerSubmit({
    adapter,
    mode: () => mode,
    commands,
    clientCommand,
    delivery,
    editor: () => undefined,
    queueScroll() {},
    addToHistory: (prompt) =>
      history.push(`add:${prompt.map((part) => ("content" in part ? part.content : part.type)).join("")}`),
    removeFromHistory: (prompt) =>
      history.push(`remove:${prompt.map((part) => ("content" in part ? part.content : part.type)).join("")}`),
    resetHistory() {},
    setMode() {},
    closePopover() {},
    notify,
    comments: { capture: () => [], clear() {}, restore() {} },
  })
}

function session(input: {
  calls: string[]
  prompt?: (value: Parameters<ComposerSession["data"]["session"]["prompt"]>[0]) => Promise<void>
  handoff?: ComposerSession["handoff"]
  statuses?: ("idle" | "running")[]
  current?: ComposerSession["current"]
  admitted?: (messageID: string) => boolean
  shell?: ComposerSession["api"]["shell"]
  command?: ComposerSession["api"]["command"]
  switchAgent?: ComposerSession["api"]["switchAgent"]
  switchModel?: ComposerSession["api"]["switchModel"]
  readback?: NonNullable<ComposerSession["data"]["session"]["readback"]>
}): ComposerSession {
  return {
    id: "session-1",
    directory: "C:/repo",
    handoff: input.handoff,
    current: input.current ?? (() => undefined),
    admitted: input.admitted ?? (() => false),
    api: {
      switchAgent:
        input.switchAgent ??
        (async () => {
          input.calls.push("switch-agent")
        }),
      switchModel:
        input.switchModel ??
        (async () => {
          input.calls.push("switch-model")
        }),
      shell:
        input.shell ??
        (async () => {
          input.calls.push("shell")
        }),
      command: input.command ?? (async () => undefined),
      revert: {
        commit: async () => {
          input.calls.push("revert-commit")
        },
      },
    },
    data: {
      location: { command: { list: () => [] } },
      session: {
        setStatus: (_sessionID, status) => input.statuses?.push(status),
        readback:
          input.readback ??
          (async () => {
            input.calls.push("readback")

            return {
              id: "session-1",
              projectID: "project-1",
              location: { directory: "C:/repo" },
              time: { created: 1, updated: 2 },
              cost: 0,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              ...input.current?.(),
              agent: "build",
              selectionRevision: (input.current?.()?.selectionRevision ?? 0) + 1,
            }
          }),
        prompt: async (value) => {
          input.calls.push("prompt")
          await input.prompt?.(value)

          // The admitted inbox item, as the server returns it.
          return {
            id: value.id ?? "msg_admitted",
            sessionID: value.sessionID,
            time: { created: 0 },
            type: "user" as const,
            payload: { text: value.text },
            delivery: value.delivery ?? "steer",
          }
        },
      },
    },
  }
}

describe("Composer submission", () => {
  test("submits the preserved unavailable identity through the original request", async () => {
    const state = createMemoryComposerState({ prompt: "/review changes" }).capture()
    const selected = controls()
    selected.model.selection = {
      ...selection,
      current: () => undefined,
      identity: () => ({
        id: "missing-model",
        name: "Saved Model",
        provider: { id: "provider-1", name: "Provider" },
        unavailable: "Unavailable",
      }),
    }
    const completed = Promise.withResolvers<void>()

    const target = session({
      calls: [],
      switchModel: async (request) => {
        expect(request.model).toEqual({ providerID: "provider-1", id: "missing-model", variant: "balanced" })
      },
      command: async () => {
        completed.resolve()
      },
    })

    await submitInput(
      active(state, target, () => selected),
      undefined,
      "normal",
      () => [{ name: "review" }],
    ).submit(new Event("submit"))
    await completed.promise
  })

  test("applies the selection and runs a client argument command without admitting it to the session", async () => {
    const state = createMemoryComposerState().capture()

    const image = {
      type: "image" as const,
      id: "attachment",
      filename: "diagram.png",
      mime: "image/png",
      blob: { id: "attachment", url: "data:image/png;base64,YQ==" },
    }

    state.set([{ type: "text", content: "/btw why this approach?", start: 0, end: 23 }, image])
    state.context.add({ type: "file", path: "src/retry.ts" })
    const calls: string[] = []
    const history: string[] = []

    await submitInput(active(state, session({ calls })), undefined, "normal", undefined, history, (text) => {
      expect(text).toBe("/btw why this approach?")

      return () => {
        calls.push("btw")
      }
    }).submit(new Event("submit"))

    // Client commands such as /btw generate with the session's model, so the composer's selection commits first.
    expect(calls).toEqual(["switch-agent", "switch-model", "btw"])
    expect(history).toEqual([])
    expect(state.current()).toEqual([{ type: "text", content: "", start: 0, end: 0 }, image])
    expect(state.context.items()).toHaveLength(1)
  })

  test.each([
    {
      current: { agent: "plan", model: { id: "old", providerID: "old" }, selectionRevision: 4 },
      delivery: "steer",
      revision: 5,
      calls: ["switch-agent", "readback"],
    },
    {
      current: {
        agent: "build",
        model: { providerID: "provider-1", id: "model-1", variant: "balanced" },
        selectionRevision: 7,
      },
      delivery: "steer",
      revision: 7,
      calls: [],
    },
    {
      current: {
        agent: "plan",
        model: { id: "old", providerID: "old" },
        revert: { messageID: "msg_reverted" },
        selectionRevision: 9,
      },
      delivery: "steer",
      revision: 10,
      calls: ["switch-agent", "revert-commit", "readback"],
    },
    {
      current: { agent: "plan", model: { id: "old", providerID: "old" }, selectionRevision: 12 },
      delivery: "queue",
      revision: 12,
      calls: [],
    },
  ] as const)("admits the frozen selection with $delivery delivery and calls $calls", async (row) => {
    const state = createMemoryComposerState({ prompt: "ship it" }).capture()
    state.context.add({ type: "file", path: "notes.md", description: "the failing version" })
    const calls: string[] = []
    const admitted = Promise.withResolvers<Parameters<ComposerSession["data"]["session"]["prompt"]>[0]>()
    const binding = { type: "credential" as const, id: "account-b" }
    const model = { ...selectedModel, sourceRevision: "source-b" }
    const selected = controls()
    selected.model.selection = { ...selection, current: () => model }
    let observedRevision: number = row.current.selectionRevision
    const target = session({
      calls,
      current: () => ({
        ...row.current,
        selectionRevision: observedRevision,
        modelBindings: { "provider-1": binding },
      }),
      handoff: {
        set() {
          if (row.current.agent !== "build") return
          observedRevision += 100
          binding.id = "account-a"
          model.sourceRevision = "source-a"
        },
        clear() {},
      },
      switchAgent: async (value) => {
        calls.push("switch-agent")
        expect(value).toEqual({ sessionID: "session-1", agent: "build" })
        binding.id = "account-a"
        model.sourceRevision = "source-a"
      },
      prompt: async (value) => admitted.resolve(value),
    })

    const submit = submitInput(
      active(state, target, () => selected),
      { missingSelection() {}, unqueueable() {}, failed: (_kind, error) => admitted.reject(error) },
      "normal",
      () => [],
      [],
      undefined,
      () => row.delivery,
    )
    await submit.submit(new Event("submit"))
    const request = await admitted.promise

    expect(calls).toEqual([...row.calls, "prompt"])
    expect(request.delivery).toBe(row.delivery)
    expect(request.selection).toEqual({
      model: {
        providerID: "provider-1",
        id: "model-1",
        variant: "balanced",
        connection: { type: "credential", id: "account-b" },
      },
      selectionRevision: row.revision,
      sourceRevision: "source-b",
    })
    expect(request.text).toBe("ship it")
    expect(request.id).toMatch(/^msg_/)
    expect(request.metadata).toMatchObject({
      displayText: "ship it",
      agent: "build",
      model: { providerID: "provider-1", modelID: "model-1", variant: "balanced" },
    })
    // A file chip goes with this prompt only, like the TUI's mentionless files.
    expect(request.files).toMatchObject([{ name: "notes.md", description: "the failing version" }])
    expect(request.files?.[0]?.mention).toBeUndefined()
    expect(state.current()).toEqual([{ type: "text", content: "", start: 0, end: 0 }])
    expect(state.context.items()).toEqual([])
  })

  test("omits an unobserved selection revision from a captured ordinary prompt", async () => {
    const state = createMemoryComposerState({ prompt: "keep the observed facts" }).capture()
    const admitted = Promise.withResolvers<Parameters<ComposerSession["data"]["session"]["prompt"]>[0]>()
    const target = session({
      calls: [],
      current: () => ({ agent: "build" }),
      prompt: async (value) => admitted.resolve(value),
    })

    await submitInput(active(state, target)).submit(new Event("submit"))
    const request = await admitted.promise
    expect(request.selection?.model).toEqual({ providerID: "provider-1", id: "model-1", variant: "balanced" })
    expect(request.selection).not.toHaveProperty("selectionRevision")
  })

  test("applies the captured agent and model before a custom command without passing over its overrides", async () => {
    const state = createMemoryComposerState({ prompt: "/review changes" }).capture()
    const calls: string[] = []
    const selected = controls()
    const agent = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const committed = Promise.withResolvers<void>()
    const completed = Promise.withResolvers<void>()

    const target = session({
      calls,
      switchAgent: async (request) => {
        expect(request.agent).toBe("build")
        calls.push("agent")
        started.resolve()
        await agent.promise
      },
      switchModel: async (request) => {
        expect(request.model).toEqual({ providerID: "provider-1", id: "model-1", variant: "balanced" })
        calls.push("model")
        await committed.promise
      },
      command: async (request) => {
        expect(request).toMatchObject({ name: "review", text: "changes", delivery: "steer" })
        expect(request).not.toHaveProperty("model")
        expect(request).not.toHaveProperty("agent")
        calls.push("command")
        completed.resolve()
      },
    })

    selected.model.selection = {
      ...selection,
      trackSessionCommit: (_id, value) => {
        expect(value).toEqual({
          agent: "build",
          model: { providerID: "provider-1", modelID: "model-1" },
          variant: "balanced",
        })
        calls.push("track")

        return () => {
          calls.push("cancel")
        }
      },
    }
    await submitInput(
      active(state, target, () => selected),
      undefined,
      "normal",
      () => [{ name: "review" }],
    ).submit(new Event("submit"))
    await started.promise
    expect(calls).toEqual(["track", "agent"])
    selected.agents.current = "plan"
    selected.model.selection = { ...selection, variant: { ...selection.variant, current: () => "high" } }
    agent.resolve()
    committed.resolve()
    await completed.promise
    expect(calls).toEqual(["track", "agent", "model", "command"])
  })

  test("cancels selection tracking and does not execute a command when selection fails", async () => {
    const state = createMemoryComposerState({ prompt: "/review changes" }).capture()
    const calls: string[] = []
    const selected = controls()
    const failed = Promise.withResolvers<unknown>()
    const error = new Error("model unavailable")

    const target = session({
      calls,
      switchModel: async () => {
        throw error
      },
      command: async () => {
        calls.push("command")
      },
    })

    selected.model.selection = {
      ...selection,
      trackSessionCommit: () => {
        calls.push("track")

        return () => {
          calls.push("cancel")
        }
      },
    }
    await submitInput(
      active(state, target, () => selected),
      { missingSelection() {}, unqueueable() {}, failed: (_kind, error) => failed.resolve(error) },
      "normal",
      () => [{ name: "review" }],
    ).submit(new Event("submit"))
    expect(await failed.promise).toBe(error)
    expect(calls).toEqual(["track", "switch-agent", "cancel"])
    expect(state.current()[0]).toMatchObject({ content: "/review changes" })
  })

  test.each([false, true])("restores an unacknowledged admission with changed session defaults %s", async (changed) => {
    const state = createMemoryComposerState().capture()

    const prompt: Prompt = [
      { type: "text", content: "retry ", start: 0, end: 6 },
      { type: "file", path: "src/app.ts", content: "@src/app.ts", start: 6, end: 17 },
      {
        type: "image",
        id: "attachment",
        filename: "image.png",
        mime: "image/png",
        blob: { id: "attachment", url: "data:image/png;base64,YQ==" },
      },
    ]

    state.set(prompt)
    state.context.add({ type: "file", path: "notes.md", description: "the failing version" })
    const attempts: string[] = []
    const requests: Parameters<ComposerSession["data"]["session"]["prompt"]>[0][] = []
    const calls: string[] = []
    let current: NonNullable<ReturnType<ComposerSession["current"]>> = {
      agent: "build",
      selectionRevision: 4,
      modelBindings: { "provider-1": { type: "credential", id: "account-a" } },
    }
    let delivery: "steer" | "queue" = "steer"
    const statuses: ("idle" | "running")[] = []
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()

    const target = session({
      calls,
      statuses,
      current: () => current,
      prompt: async (value) => {
        requests.push(structuredClone(value))
        attempts.push(value.id ?? "")
        throw new ClientError("Transport", { detail: "network unavailable" })
      },
    })

    const notify = {
      missingSelection() {},
      unqueueable() {},
      failed: () => (attempts.length === 2 ? first.resolve() : second.resolve()),
    }

    const history: string[] = []
    const submission = submitInput(
      active(state, target),
      notify,
      "normal",
      () => [],
      history,
      undefined,
      () => delivery,
    )

    await submission.submit(new Event("submit"))
    await first.promise
    const persisted = Schema.decodeUnknownSync(ComposerStore)(
      JSON.parse(JSON.stringify(Schema.encodeSync(ComposerStore)(unwrap(state.store[0]())))),
    )
    state.store[1](persisted)
    if (changed) {
      current = {
        agent: "plan",
        selectionRevision: 9,
        modelBindings: { "provider-1": { type: "credential", id: "account-b" } },
      }
      delivery = "queue"
    }
    await submission.submit(new Event("submit"))
    await second.promise

    expect(attempts).toHaveLength(4)
    expect(new Set(attempts).size).toBe(1)
    expect(requests).toEqual(Array.from({ length: 4 }, () => requests[0]))
    expect(requests[0].selection).toMatchObject({
      model: { connection: { type: "credential", id: "account-a" } },
      selectionRevision: 4,
    })
    expect(calls).toEqual(["prompt", "prompt", "prompt", "prompt"])
    expect(statuses).toEqual(["running", "idle", "running", "idle"])
    expect(state.current()).toEqual(prompt)
    expect(state.context.items()).toMatchObject([
      { type: "file", path: "notes.md", description: "the failing version" },
    ])
    // The caret returns after the mention text; attachments take no caret positions.
    expect(state.cursor()).toBe(17)
    // The restored prompt is the draft again, so history does not also keep it (and its attachments).
    const entry = "retry @src/app.tsimage"
    expect(history).toEqual([`add:${entry}`, `remove:${entry}`, `add:${entry}`, `remove:${entry}`])
  })

  test.each([
    { label: "cancelled admission", error: { _tag: "ConflictError", kind: "cancelled", message: "Input cancelled" } },
    { label: "selection conflict", error: { _tag: "ConflictError", message: "Selection changed" } },
    { label: "invalid input", error: { _tag: "BadRequestError", message: "Invalid input" } },
  ])("does not retry a $label and gives an explicit resend a new identity", async ({ error }) => {
    const state = createMemoryComposerState({ prompt: "keep this question" }).capture()
    const attempts: string[] = []
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const notifications = [first, second]
    const target = session({
      calls: [],
      prompt: async (value) => {
        attempts.push(value.id ?? "")
        throw error
      },
    })
    const submission = submitInput(active(state, target), {
      missingSelection() {},
      unqueueable() {},
      failed: () => notifications.shift()?.resolve(),
    })

    await submission.submit(new Event("submit"))
    await first.promise
    expect(attempts).toHaveLength(1)
    expect(state.current()).toMatchObject([{ content: "keep this question" }])
    expect(state.retry.current()).toBeUndefined()

    await submission.submit(new Event("submit"))
    await second.promise
    expect(attempts).toHaveLength(2)
    expect(new Set(attempts).size).toBe(2)
  })

  test("restores first-prompt comments into the promoted Session", async () => {
    const draft = createMemoryComposerState({ prompt: "first prompt" }).capture()
    draft.store[1]("context", "items", [
      {
        key: "file:src/app.ts:1:1:comment",
        type: "file",
        path: "src/app.ts",
        comment: "Keep this comment",
        selection: { startLine: 1, startChar: 0, endLine: 1, endChar: 4 },
      },
    ])
    expect(draft.context.items()).toHaveLength(1)
    const promoted = createMemoryComposerState().capture()
    const failed = Promise.withResolvers<void>()
    const target = session({ calls: [], shell: async () => Promise.reject(new Error("send failed")) })

    const adapter = fresh(draft, async (_selection, submission) => {
      submission.retarget(promoted)

      return { session: target, cleanupReady: Promise.resolve() }
    })

    await submitInput(
      adapter,
      { missingSelection() {}, unqueueable() {}, failed: () => failed.resolve() },
      "shell",
    ).submit(new Event("submit"))
    await failed.promise

    expect(promoted.current()).toMatchObject([{ type: "text", content: "first prompt" }])
    expect(promoted.context.items()).toMatchObject([{ type: "file", path: "src/app.ts", comment: "Keep this comment" }])
    expect(promoted.mode.current()).toBe("shell")
  })

  test("does not restore a prompt already acknowledged by the durable inbox", async () => {
    const state = createMemoryComposerState({ prompt: "admitted prompt" }).capture()
    const checked = Promise.withResolvers<void>()
    const attempts: string[] = []

    const target = session({
      calls: [],
      admitted: () => {
        checked.resolve()

        return true
      },
      prompt: async (value) => {
        attempts.push(value.id ?? "")
        throw new ClientError("Transport", { detail: "response lost" })
      },
    })

    await submitInput(active(state, target)).submit(new Event("submit"))
    await checked.promise

    expect(state.current()).toEqual([{ type: "text", content: "", start: 0, end: 0 }])
    expect(attempts).toHaveLength(2)
    expect(new Set(attempts).size).toBe(1)
  })

  test("hands off image-only first prompts and admits them before cleanup is ready", async () => {
    const draft = createMemoryComposerState().capture()

    const prompt: Prompt = [
      { type: "text", content: "", start: 0, end: 0 },
      {
        type: "image",
        id: "attachment",
        filename: "image.png",
        mime: "image/png",
        blob: { id: "attachment", url: "data:image/png;base64,YQ==" },
      },
    ]

    draft.set(prompt)
    const handedOff = Promise.withResolvers<SessionMessageUser>()
    const admitted = Promise.withResolvers<void>()
    const cleanup = Promise.withResolvers<void>()

    const target = session({
      calls: [],
      handoff: { set: handedOff.resolve, clear() {} },
      prompt: async () => admitted.resolve(),
    })

    const submitted = submitInput(
      fresh(draft, async () => ({ session: target, cleanupReady: cleanup.promise })),
    ).submit(new Event("submit"))

    await admitted.promise
    expect(draft.current()).toEqual(prompt)
    cleanup.resolve()
    await submitted
    expect(draft.current()).toEqual([{ type: "text", content: "", start: 0, end: 0 }])

    expect(await handedOff.promise).toMatchObject({
      type: "user",
      text: "",
      files: [
        {
          data: "",
          mime: "image/png",
          source: { type: "uri", uri: "data:image/png;base64,YQ==" },
          name: "image.png",
        },
      ],
    })
  })

  test("forwards structured mentions to custom commands", async () => {
    const state = createMemoryComposerState().capture()
    state.set([
      { type: "text", content: "/review ", start: 0, end: 8 },
      { type: "file", path: "src/app.ts", content: "@src/app.ts", start: 8, end: 19 },
      { type: "text", content: " ", start: 19, end: 20 },
      { type: "agent", name: "review", content: "@review", start: 20, end: 27 },
      { type: "text", content: " ", start: 27, end: 28 },
      {
        type: "skill",
        id: Skill.ID.make("effect"),
        name: Skill.Name.make("Effect"),
        content: "@effect",
        start: 28,
        end: 35,
      },
    ])
    const sent = Promise.withResolvers<Parameters<ComposerSession["api"]["command"]>[0]>()
    const target = session({ calls: [], command: async (value) => sent.resolve(value) })

    await submitInput(active(state, target), undefined, "normal", () => [{ name: "review" }]).submit(
      new Event("submit"),
    )
    const request = await sent.promise

    expect(request.files).toMatchObject([{ name: "app.ts", mention: { text: "@src/app.ts" } }])
    expect(request.agents).toMatchObject([{ name: "review", mention: { text: "@review" } }])
    expect(request.skills).toMatchObject([{ id: "effect", name: "Effect", mention: { text: "@effect" } }])
    expect(request.delivery).toBe("steer")
  })

  test("captures commands before creating a session in a new worktree", async () => {
    const state = createMemoryComposerState({ prompt: "/review https://github.com/example/repo/pull/1" }).capture()
    const catalog = [{ name: "review" }]
    const sent = Promise.withResolvers<"prompt" | "command">()
    const requests: Parameters<ComposerSession["api"]["command"]>[0][] = []

    const target = session({
      calls: [],
      prompt: async () => sent.resolve("prompt"),
      command: async (value) => {
        requests.push(value)
        sent.resolve("command")
      },
    })

    target.directory = "C:/new-worktree"
    target.data.location.command.list = () => undefined

    const adapter = fresh(state, async () => {
      // The destination catalog has not loaded, and the source composer is leaving.
      catalog.splice(0)

      return { session: target, cleanupReady: Promise.resolve() }
    })

    await submitInput(adapter, undefined, "normal", () => catalog).submit(new Event("submit"))

    expect(await sent.promise).toBe("command")
    expect(requests).toEqual([
      {
        sessionID: target.id,
        name: "review",
        text: "https://github.com/example/repo/pull/1",
        files: [],
        agents: [],
        skills: [],
        delivery: "steer",
      },
    ])
  })

  test("does not run an empty shell command from hidden attachments", async () => {
    const state = createMemoryComposerState().capture()
    state.set([
      { type: "text", content: "", start: 0, end: 0 },
      {
        type: "image",
        id: "attachment",
        filename: "notes.txt",
        mime: "text/plain",
        blob: { id: "attachment", url: "data:text/plain;base64,bm90ZXM=" },
      },
    ])
    const calls: string[] = []

    await submitInput(active(state, session({ calls })), undefined, "shell").submit(new Event("submit"))

    expect(calls).toEqual([])
    expect(state.current().some((part) => part.type === "image")).toBe(true)
  })
})

async function runSelectionKeepers(pattern: string) {
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "--conditions=browser",
      "--only-failures",
      "--preload",
      "./happydom.ts",
      "--test-name-pattern",
      pattern,
      "./src/composer/selection.test.ts",
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { ...process.env, OMNIXA_COMPOSER_SELECTION_BROWSER_TEST: "1" },
      stdout: "pipe",
      stderr: "pipe",
    },
  )

  const [status, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])

  process.stdout.write(stdout)
  process.stderr.write(stderr)
  expect(status, stdout + stderr).toBe(0)
}

describe("Meta composer submission", () => {
  test("guards active admission retry ownership through the real adapter and Data", async () => {
    await runSelectionKeepers("Meta active admission owner keeper:")
  }, 30_000)

  test("checks canonical submission freshness and API ownership through real providers", async () => {
    await runSelectionKeepers("Meta submission keeper:")
  }, 30_000)

  test("captures separate Meta and executor references before admission", async () => {
    // The owning integration case now includes adopted canonical readback before admission.
    await runSelectionKeepers("Meta admitted selection keeper:")
  }, 30_000)

  test("a rejected executor selection prevents model mutation and admission", async () => {
    const state = createMemoryComposerState({ prompt: "ship it" }).capture()
    const calls: string[] = []

    const target = session({
      calls,
      current: () => ({
        agent: "meta",
        controller: { kind: "root" as const, metaAgentID: "meta-1", rootSessionID: "session-1" },
      }),
    })

    const owned = {
      ...target,
      api: {
        ...target.api,
        selectExecutor: async () => {
          calls.push("select-executor")
          throw new Error("binding unavailable")
        },
      },
    }

    const ctl = () => ({
      ...controls(),
      agents: { ...controls().agents, current: "meta" },
      executor: { selection, paid: true, loading: false, preference: () => ({ agent: "build" }) },
    })

    const failed = Promise.withResolvers<string>()
    await submitInput(active(state, owned, ctl), {
      missingSelection() {},
      unqueueable() {},
      failed: (_kind, error) => failed.resolve(String(error)),
    }).submit(new Event("submit"))
    expect(await failed.promise).toBe("Error: binding unavailable")
    expect(calls).toEqual(["select-executor"])
    expect(state.current()).toMatchObject([{ type: "text", content: "ship it" }])
  })
})
