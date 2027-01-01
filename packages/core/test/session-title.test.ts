import { beforeEach, expect } from "bun:test"
import {
  AIError,
  LLMClient,
  LLMEvent,
  LanguageModel,
  Message,
  SystemPart,
  TransportError,
  type LLMRequest,
} from "@omnixa/ai"
import { OpenAIChat } from "@omnixa/ai/protocols"
import { Agent } from "@omnixa/core/agent"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { llmClient } from "@omnixa/core/effect/app-node-platform"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Bus } from "@omnixa/core/bus"
import { SessionContext } from "@omnixa/core/session/context"
import { SessionGoal } from "@omnixa/core/session/goal"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionRunnerModel } from "@omnixa/core/session/runner/model"
import { SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { SessionTitle } from "@omnixa/core/session/title"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { PluginSupervisor } from "@omnixa/core/plugin/supervisor"
import { Location } from "@omnixa/core/location"
import { Session } from "@omnixa/core/session"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { App } from "@omnixa/core/app"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Credential } from "@omnixa/core/credential"
import type { ModelSource } from "@omnixa/schema/model-source"
import { AbsolutePath } from "@omnixa/core/schema"
import { Money } from "@omnixa/schema/money"
import { Deferred, Effect, Fiber, Layer, Stream } from "effect"
import { testEffect } from "./lib/effect"

let requests: LLMRequest[] = []
let selectedSmall: Model.Info | undefined
let selections: Array<Session.Info["model"]> = []
let smallRequests: Array<{ providerID: Provider.ID; connection?: ModelSource.ConnectionRef }> = []
const model = LanguageModel.make({
  id: "title-model",
  provider: "test",
  route: OpenAIChat.route,
})
const smallModel = LanguageModel.make({
  id: "title-small",
  provider: "test",
  route: OpenAIChat.route,
})
const cost = [
  {
    input: Money.USDPerMillionTokens.make(1),
    output: Money.USDPerMillionTokens.make(2),
    cache: {
      read: Money.USDPerMillionTokens.make(0.1),
      write: Money.USDPerMillionTokens.make(0.5),
    },
  },
]
const successfulTitle = () =>
  Stream.make(
    LLMEvent.textDelta({ id: "title", text: "Generated Title\n" }),
    LLMEvent.stepFinish({
      index: 0,
      reason: { normalized: "stop" },
      usage: {
        inputTokens: 15,
        outputTokens: 6,
        nonCachedInputTokens: 10,
        cacheReadInputTokens: 3,
        cacheWriteInputTokens: 2,
        reasoningTokens: 2,
      },
    }),
    LLMEvent.finish({
      reason: { normalized: "stop" },
    }),
  )
let titleStream: () => Stream.Stream<LLMEvent, AIError> = successfulTitle
const client = Layer.mock(LLMClient.Service)({
  stream: (request: LLMRequest) => {
    requests.push(request)
    return titleStream()
  },
  generate: () => Effect.die("unused"),
})
const models = Layer.mock(SessionRunnerModel.Service)({
  resolve: (session) => {
    selections.push(session.model)
    const selected = session.model && !Model.Selection.isGroup(session.model) ? session.model : undefined
    return Effect.succeed(
      SessionRunnerModel.resolved(selected?.id === "title-small" ? smallModel : model, {
        capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
        cost,
        limit: { context: 200_000, output: 32_000 },
        variant: selected?.variant,
        connection: selected?.connection,
      }),
    )
  },
})
const smallModels = Layer.mock(Model.Service, {
  revision: () => 0,
  small: (providerID, connection) => {
    smallRequests.push({ providerID, connection })
    return Effect.succeed(selectedSmall)
  },
  get: (providerID, modelID) =>
    Effect.succeed(
      selectedSmall?.providerID === providerID && selectedSmall.id === modelID ? selectedSmall : undefined,
    ),
})
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      SessionProjector.node,
      SessionStore.node,
      Agent.node,
      PluginHooks.node,
      SessionTitle.node,
      SessionContext.node,
      SessionGoal.node,
      Model.node,
      llmClient,
    ]),
    [
      llmClient.replace(client),
      Model.node.replace(smallModels),
      SessionRunnerModel.node.replace(models),
      Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      PluginSupervisor.node.replace(Layer.empty),
    ],
  ),
)

const insertSession = (id: Session.ID, title?: string, created?: number, model?: Model.Selection) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values({
        id,
        project_id: Project.ID.global,
        slug: id,
        directory: "/project",
        title,
        model,
        time_created: created,
        version: "test",
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
  })

const prompt = (
  sessionID: Session.ID,
  text: string,
  selection?: Model.Intent | null,
  executionSource?: Session.Info["executionSource"],
) =>
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const store = yield* SessionStore.Service
    const session = yield* store.get(sessionID)
    const messageID = SessionMessage.ID.create()
    yield* bus.publish(SessionEvent.InboxEnqueued, {
      sessionID,
      inboxID: messageID,
      item: {
        type: "user",
        payload: {
          text,
          executionSource,
          selection:
            selection === null
              ? undefined
              : (selection ?? {
                  model:
                    session?.model ??
                    Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("title-model") }),
                }),
        },
        delivery: "steer",
      },
    })
    yield* bus.publish(SessionEvent.InboxDelivered, {
      sessionID,
      inboxID: messageID,
      membership: { anchorInputID: messageID },
    })
  })

const small = Model.Info.make({
  ...Model.Info.default(Provider.ID.make("test"), Model.ID.make("title-small")),
  family: Model.Family.make("gpt-luna"),
  capabilities: { tools: false, input: ["text"], output: ["text"] },
  variants: [
    { id: Model.VariantID.make("low") },
    { id: Model.VariantID.make("none") },
    { id: Model.VariantID.make("high") },
  ],
})
const lowSmall = Model.Info.make({
  ...small,
  variants: [{ id: Model.VariantID.make("low") }, { id: Model.VariantID.make("high") }],
})

beforeEach(() => {
  requests = []
  selectedSmall = undefined
  selections = []
  smallRequests = []
  titleStream = successfulTitle
})

const enableTitleAgent = Effect.gen(function* () {
  const agents = yield* Agent.Service
  yield* agents.transform((editor) => {
    editor.update(Agent.ID.make("title"), (agent) => {
      agent.mode = "primary"
      agent.hidden = true
      agent.system = "You are a title generator."
    })
  })
})

it.effect("uses the title Agent request rather than the Session Agent request", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const agents = yield* Agent.Service
    const request = {
      settings: { agentOnly: true, temperature: 0.99 },
      headers: { "X-Agent": "title" },
      body: { temperature: 0.75, metadata: { source: "title-agent" } },
    }
    yield* agents.transform((editor) => {
      editor.update(Agent.ID.make("build"), (agent) => {
        agent.request = { settings: {}, headers: { "X-Agent": "build" }, body: { source: "build-agent" } }
      })
      editor.update(Agent.ID.make("title"), (agent) => {
        agent.request = request
      })
    })
    const hooks = yield* PluginHooks.Service
    const seen: Agent.ID[] = []
    yield* hooks.register("session", "model.request", (event) =>
      Effect.sync(() => {
        seen.push(event.agent)
      }),
    )
    const sessionID = Session.ID.make("ses_title_agent_request")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Generate a title with its Agent request")
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests).toHaveLength(1)
    expect(requests[0]?.http?.headers).toMatchObject({
      "X-Agent": "title",
      "x-omnixa-session-id": sessionID,
    })
    expect(requests[0]?.http?.body).toEqual(request.body)
    expect(requests[0]?.generation?.temperature).toBeUndefined()
    expect(requests[0]?.providerOptions?.agentOnly).toBeUndefined()
    expect(seen).toEqual([Agent.ID.make("title")])
  }),
)

it.effect("generates a title from the sole user message and renames the session", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_generate")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Help me debug the failing build")

    const store = yield* SessionStore.Service
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests).toHaveLength(1)
    expect(requests[0]?.http?.headers).toEqual({
      "x-omnixa-session-id": sessionID,
      "x-session-affinity": sessionID,
      "X-Session-Id": sessionID,
      "User-Agent": App.useragent(App.make()),
      "x-omnixa-project": Project.ID.global,
      "x-omnixa-session": sessionID,
      "x-omnixa-client": "omnixa",
    })
    expect(requests[0]?.promptCacheKey).toBe(sessionID)
    expect(requests[0]?.tools).toEqual([])
    expect(requests[0]?.system.map((part) => part.text)).toEqual(["You are a title generator."])
    expect(JSON.stringify(requests[0]?.messages)).toContain("Help me debug the failing build")
    const renamed = yield* store.get(sessionID)
    expect(renamed?.title).toBe("Generated Title")
    expect(renamed?.tokens).toEqual({ input: 10, output: 4, reasoning: 2, cache: { read: 3, write: 2 } })
    expect(renamed?.cost).toBeCloseTo(0.0000233)
  }),
)

it.effect("runs title hooks instead of context hooks", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_hook")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Redact this message")

    const hooks = yield* PluginHooks.Service
    let contexts = 0
    yield* hooks.register("session", "context", () => Effect.sync(() => contexts++))
    yield* hooks.register("session", "title", (event) =>
      Effect.sync(() => {
        expect(event.sessionID).toBe(sessionID)
        expect(event.system.map((part) => part.text)).toEqual(["You are a title generator."])
        event.system.push(SystemPart.make("Prefer short titles."))
        event.messages = [Message.user("[redacted]")]
        event.options.maxTokens = 32
        event.options.reasoningEffort = "low"
      }),
    )

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(contexts).toBe(0)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.system.map((part) => part.text)).toEqual(["You are a title generator.", "Prefer short titles."])
    expect(JSON.stringify(requests[0]?.messages)).not.toContain("Redact this message")
    expect(requests[0]?.generation).toEqual(expect.objectContaining({ maxTokens: 32 }))
    expect(requests[0]?.providerOptions).toEqual({ reasoningEffort: "low" })
  }),
)

it.effect("uses a hook-provided title without a model request", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_result")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Hello")

    const hooks = yield* PluginHooks.Service
    yield* hooks.register("session", "title", (event) =>
      Effect.sync(() => {
        event.result = "Plugin Title"
      }),
    )

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests).toHaveLength(0)
    const store = yield* SessionStore.Service
    expect((yield* store.get(sessionID))?.title).toBe("Plugin Title")
  }),
)

it.effect("uses a small model from the primary provider", () =>
  Effect.gen(function* () {
    selectedSmall = small
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_small_model")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Use a small model for this title")

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests.map((request) => String(request.model.id))).toEqual(["title-small"])
    const selected = selections[1]
    expect(selected && !Model.Selection.isGroup(selected) ? selected.variant : undefined).toBe(
      Model.VariantID.make("none"),
    )
    const store = yield* SessionStore.Service
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("keeps the first input connection for its title after the Session default changes", () =>
  Effect.gen(function* () {
    selectedSmall = small
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_input_connection")
    const a = { type: "credential" as const, id: Credential.ID.make("crd_title_A") }
    const b = { type: "credential" as const, id: Credential.ID.make("crd_title_B") }
    const selected = { providerID: Provider.ID.make("test"), id: Model.ID.make("title-model"), connection: a }
    yield* insertSession(sessionID, undefined, undefined, { ...selected, connection: b })
    yield* prompt(sessionID, "Title the account A request", { model: selected })
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)
    expect(smallRequests).toEqual([{ providerID: Provider.ID.make("test"), connection: a }])
    expect(selections).toHaveLength(2)
    expect(selections[0]).toMatchObject({ connection: a })
    expect(selections[1]).toMatchObject({ connection: a })
    expect(requests.map((request) => String(request.model.id))).toEqual(["title-small"])
  }),
)

it.effect("skips an implicit legacy title whose first input has no confirmed account", () =>
  Effect.gen(function* () {
    selectedSmall = small
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_legacy_unconfirmed_account")
    const b = { type: "credential" as const, id: Credential.ID.make("crd_title_later_B") }
    yield* insertSession(sessionID, undefined, undefined, {
      providerID: Provider.ID.make("test"),
      id: Model.ID.make("title-model"),
      connection: b,
    })
    yield* prompt(sessionID, "The old account of this input is unknown", null)
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)
    expect(requests).toEqual([])
    expect(selections).toEqual([])
    expect(smallRequests).toEqual([])
    const store = yield* SessionStore.Service
    expect((yield* store.get(sessionID))?.title).toBeUndefined()
  }),
)

it.effect("skips a failed explicitly configured title model without using the primary model", () =>
  Effect.gen(function* () {
    selectedSmall = small
    titleStream = () => Stream.make(LLMEvent.providerError({ message: "Independent title model unavailable" }))
    yield* enableTitleAgent
    const agents = yield* Agent.Service
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("title"), (agent) => {
        agent.model = Model.Ref.make({ providerID: small.providerID, id: small.id })
      }),
    )
    const sessionID = Session.ID.make("ses_title_independent_failure")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Keep independent title failure isolated")
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)
    expect(requests.map((request) => String(request.model.id))).toEqual(["title-small"])
    const store = yield* SessionStore.Service
    expect((yield* store.get(sessionID))?.title).not.toBe("Generated Title")
  }),
)

it.effect("falls back to the primary model when the small model fails", () =>
  Effect.gen(function* () {
    titleStream = () =>
      requests.length === 1
        ? Stream.make(LLMEvent.providerError({ message: "Small model unavailable" }))
        : successfulTitle()
    selectedSmall = lowSmall
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_small_fallback")
    yield* insertSession(
      sessionID,
      undefined,
      undefined,
      Model.Ref.make({
        providerID: Provider.ID.make("test"),
        id: Model.ID.make("title-model"),
        variant: Model.VariantID.make("high"),
      }),
    )
    yield* prompt(sessionID, "Fall back when title generation fails")

    const attempted: Model.Ref[] = []
    const hooks = yield* PluginHooks.Service
    yield* hooks.register("session", "model.request", (event) =>
      Effect.sync(() => {
        attempted.push(event.model)
      }),
    )

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests.map((request) => String(request.model.id))).toEqual(["title-small", "title-model"])
    expect(attempted.map((model) => String(model.variant))).toEqual(["low", "high"])
    const store = yield* SessionStore.Service
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("generates from the first user message after later messages exist", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_second_message")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "First message")
    yield* prompt(sessionID, "Second message")

    const store = yield* SessionStore.Service
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests).toHaveLength(1)
    expect(JSON.stringify(requests[0]?.messages)).toContain("First message")
    expect(JSON.stringify(requests[0]?.messages)).not.toContain("Second message")
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("retries a legacy persisted fallback title", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_legacy")
    const created = Date.parse("2026-07-30T18:45:03.662Z")
    yield* insertSession(sessionID, "New session - 2026-07-30T18:45:03.662Z", created)
    yield* prompt(sessionID, "Retry the legacy title")

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("generates a title for an explicitly requested child session", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_child")
    const { db } = yield* Database.Service
    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        parent_id: Session.ID.make("ses_title_parent"),
        slug: sessionID,
        directory: "/project",
        version: "test",
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* prompt(sessionID, "Do this subtask")

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)
    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("does not generate when the title agent is removed", () =>
  Effect.gen(function* () {
    const sessionID = Session.ID.make("ses_title_no_agent")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Help me debug the failing build")

    const store = yield* SessionStore.Service
    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    expect(requests).toHaveLength(0)
    const untouched = yield* store.get(sessionID)
    expect(untouched?.title).toBeUndefined()
  }),
)

it.effect("regenerates an existing title using the title agent", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_regenerate")
    yield* insertSession(sessionID, "Original title")
    yield* prompt(sessionID, "Investigate the login failure")
    const events = yield* Bus.Service
    const assistantMessageID = SessionMessage.ID.create()
    yield* events.publish(SessionEvent.Step.Started, {
      sessionID,
      assistantMessageID,
      agent: Agent.ID.make("build"),
      model: Model.Ref.make({ id: Model.ID.make("title-model"), providerID: Provider.ID.make("test") }),
      started: 0,
    })
    yield* events.publish(SessionEvent.Reasoning.Started, { sessionID, assistantMessageID, ordinal: 0 })
    yield* events.publish(SessionEvent.Reasoning.Ended, {
      sessionID,
      assistantMessageID,
      ordinal: 0,
      text: "Private reasoning that should not appear",
    })
    yield* events.publish(SessionEvent.Text.Started, { sessionID, assistantMessageID, ordinal: 1 })
    yield* events.publish(SessionEvent.Text.Ended, {
      sessionID,
      assistantMessageID,
      ordinal: 1,
      text: "The actual issue is expired OAuth credentials.",
    })
    yield* prompt(sessionID, "Private external input", undefined, { source: "codex" })
    yield* prompt(sessionID, "Switch to fixing OAuth token refresh")

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect(requests[0]?.system.map((part) => part.text)).toEqual(["You are a title generator."])
    expect(JSON.stringify(requests[0]?.messages)).toContain("Investigate the login failure")
    expect(JSON.stringify(requests[0]?.messages)).toContain("The actual issue is expired OAuth credentials.")
    expect(JSON.stringify(requests[0]?.messages)).toContain("Switch to fixing OAuth token refresh")
    expect(JSON.stringify(requests[0]?.messages)).not.toContain("Private reasoning that should not appear")
    expect(JSON.stringify(requests[0]?.messages)).not.toContain("Private external input")
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("bounds regeneration context while preserving the original request and recent conversation", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_regenerate_bounded")
    yield* insertSession(sessionID, "Original title")
    yield* prompt(sessionID, `ORIGINAL_GOAL ${"a".repeat(3_000)} OMITTED_ORIGINAL_END`)
    yield* prompt(sessionID, `OMITTED_OLD_CONTEXT ${"b".repeat(9_000)} RECENT_GOAL`)

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    const content = requests[0]?.messages[0]?.content[0]
    expect(content?.type).toBe("text")
    if (content?.type !== "text") return
    expect(content.text.length).toBeLessThanOrEqual(8_000)
    expect(content.text).toContain("ORIGINAL_GOAL")
    expect(content.text).toContain("RECENT_GOAL")
    expect(content.text).not.toContain("OMITTED_ORIGINAL_END")
    expect(content.text).not.toContain("OMITTED_OLD_CONTEXT")
  }),
)

it.effect("preserves the existing title when regeneration fails", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_regenerate_failure")
    yield* insertSession(sessionID, "Original title")
    yield* prompt(sessionID, "Fail to regenerate this title")
    titleStream = () => Stream.make(LLMEvent.providerError({ message: "Provider unavailable" }))

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBe("Original title")
  }),
)

it.effect("retries after a failed title request", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_retry")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Retry this title")
    const title = yield* SessionTitle.Service
    titleStream = () => Stream.make(LLMEvent.providerError({ message: "Provider unavailable" }))

    yield* title.generate(sessionID)
    titleStream = successfulTitle
    yield* title.generate(sessionID)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(2)
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)

it.effect("does not rename after a failed title stream", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_stream_failure")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Fail this title stream")
    titleStream = () =>
      Stream.fail(
        new AIError({
          reason: new TransportError({ message: "Disconnected", transport: "http", operation: "request" }),
        }),
      )

    const title = yield* SessionTitle.Service
    yield* title.generate(sessionID)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBeUndefined()
  }),
)

it.effect("preserves a manual rename completed while generation is in flight", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_manual_rename")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Generate this title")
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    titleStream = () =>
      Stream.unwrap(
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.as(successfulTitle()),
        ),
      )
    const title = yield* SessionTitle.Service
    const fiber = yield* title.generate(sessionID).pipe(Effect.forkScoped)
    yield* Deferred.await(started)
    const events = yield* Bus.Service
    yield* events.publish(SessionEvent.Renamed, { sessionID, title: "Manual title" })
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(fiber)

    const store = yield* SessionStore.Service
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBe("Manual title")
  }),
)

it.effect("keeps a generated title when another session event commits before the rename", () =>
  Effect.gen(function* () {
    yield* enableTitleAgent
    const sessionID = Session.ID.make("ses_title_interleaved")
    yield* insertSession(sessionID)
    yield* prompt(sessionID, "Generate this title")
    const bus = yield* Bus.Service
    const store = yield* SessionStore.Service
    let interleaved = false
    const title = yield* SessionTitle.Service.pipe(
      Effect.provide(Layer.fresh(SessionTitle.layer)),
      Effect.provideService(Bus.Service, {
        ...bus,
        publish: (definition, data, options) => {
          const publish = bus.publish(definition, data, options)
          if (interleaved || definition.type !== SessionEvent.Renamed.type) return publish
          interleaved = true
          return bus.publish(SessionEvent.Permissions, { sessionID, permissions: [] }).pipe(Effect.andThen(publish))
        },
      }),
    )
    yield* title.generate(sessionID)
    expect(interleaved).toBe(true)
    expect(requests).toHaveLength(1)
    expect((yield* store.get(sessionID))?.title).toBe("Generated Title")
  }),
)
