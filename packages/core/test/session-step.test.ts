import { expect, test } from "bun:test"
import { LanguageModel, LLM, LLMEvent, Message, SystemPart, Usage } from "@omnixa/ai"
import { AnthropicMessages } from "@omnixa/ai/protocols/anthropic-messages"
import { OpenAIChat } from "@omnixa/ai/protocols/openai-chat"
import { OpenAIResponses } from "@omnixa/ai/protocols/openai-responses"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { EventTable } from "@omnixa/core/event/sql"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Instruction } from "@omnixa/schema/instruction"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Permission } from "@omnixa/core/permission"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath, RelativePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { WorkArtifact } from "@omnixa/core/session/artifact"
import { getCacheDiagnostics } from "@omnixa/core/session/cache-diagnostics"
import { SessionEvent } from "@omnixa/core/session/event"
import { SessionGoal } from "@omnixa/core/session/goal"
import { SessionInputEstimate } from "@omnixa/core/session/input-estimate"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionRunnerModel } from "@omnixa/core/session/runner/model"
import { SessionStep } from "@omnixa/core/session/runner/step"
import { toLLMMessages } from "@omnixa/core/session/runner/to-llm-message"
import { SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { SessionTask } from "@omnixa/core/session/task"
import { Snapshot } from "@omnixa/core/snapshot"
import { ToolOutput } from "@omnixa/core/tool-output"
import { Money } from "@omnixa/schema/money"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { SessionAttempt } from "@omnixa/schema/session-attempt"
import { Skill } from "@omnixa/schema/skill"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { asc, eq } from "drizzle-orm"
import { DateTime, Deferred, Effect, Exit, Fiber, Layer, Schema, Stream } from "effect"
import { awaitWithTimeout, testEffect } from "./lib/effect"
import { hostEnvironmentLayer } from "./fixture/environment"
import { tempLocationLayer } from "./fixture/location"

const it = testEffect(
  Layer.merge(
    WorkArtifact.layer.pipe(
      Layer.provide(LocationMutation.layer.pipe(Layer.provide(tempLocationLayer))),
      Layer.provide(FileMutation.layer.pipe(Layer.provide(hostEnvironmentLayer))),
      Layer.provideMerge(
        AppNodeBuilder.build(
          LayerNode.group([
            Database.node,
            Bus.node,
            SessionGoal.node,
            SessionProjector.node,
            ToolOutput.node,
            SessionTask.node,
            FSUtil.node,
          ]),
          [Bus.node.replace(Bus.configured({ persist: true }))],
        ),
      ),
    ),
    TestLLM.testLayer(),
  ),
)

test("P3 distinguishes absent prices from explicit free quotes", () => {
  const model = LanguageModel.make({ id: "quote-test", provider: "test", route: OpenAIChat.route })
  const options = {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 100_000, output: 1_000 },
    cost: [],
  } satisfies Parameters<typeof SessionRunnerModel.resolved>[1]
  expect(SessionRunnerModel.resolved(model, options).quote).toEqual({ status: "unknown" })
  expect(SessionRunnerModel.resolved(model, { ...options, quote: { status: "free", prices: [] } }).quote).toEqual({
    status: "free",
    prices: [],
  })
  expect(
    SessionRunnerModel.resolved(model, {
      ...options,
      cost: [
        {
          input: Money.USDPerMillionTokens.make(0),
          output: Money.USDPerMillionTokens.make(0),
          cache: { read: Money.USDPerMillionTokens.make(0), write: Money.USDPerMillionTokens.make(0) },
        },
      ],
    }).quote?.status,
  ).toBe("free")
})

for (const fixture of [
  { finish: "stop", toolChoice: undefined, empty: false, rollback: false },
  { finish: "content-filter", toolChoice: undefined, empty: false, rollback: false },
  { finish: "stop", toolChoice: "none", empty: false, rollback: false },
  { finish: "stop", toolChoice: undefined, empty: true, rollback: false },
  { finish: "stop", toolChoice: undefined, empty: false, rollback: true },
] as const) {
  it.effect(
    `settles ${fixture.finish} with tool choice ${fixture.toolChoice ?? "default"}${fixture.empty ? " without settlement" : ""}${fixture.rollback ? " with completion rollback" : ""}`,
    () =>
      Effect.gen(function* () {
        const db = (yield* Database.Service).db
        const bus = yield* Bus.Service
        const llm = yield* TestLLM.Test
        const sessionID = Session.ID.create()
        const assistantMessageID = SessionMessage.ID.create()
        const start = Snapshot.ID.make("before")
        const end = Snapshot.ID.make("after")
        const files = [RelativePath.make("changed.ts")]
        let captures = 0
        let executions = 0
        let completed = 0
        const steps = yield* SessionStep.make.pipe(
          Effect.provide(
            Layer.mock(Snapshot.Service)({
              capture: () => Effect.sync(() => (captures++ === 0 ? start : end)),
              files: (input) => {
                expect(input).toEqual({ from: start, to: end })
                return Effect.succeed(files)
              },
            }),
          ),
        )
        yield* db
          .insert(ProjectTable)
          .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
          .run()
        yield* db
          .insert(SessionTable)
          .values({
            id: sessionID,
            project_id: Project.ID.global,
            slug: "step",
            directory: "/project",
            version: "test",
          })
          .run()
        const model = SessionRunnerModel.resolved(
          LanguageModel.make({ id: "test-model", provider: "test", route: OpenAIChat.route }),
          {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            limit: { context: 100_000, output: 1_000 },
            cost: [
              {
                input: Money.USDPerMillionTokens.make(1),
                output: Money.USDPerMillionTokens.make(2),
                cache: { read: Money.USDPerMillionTokens.make(0.1), write: Money.USDPerMillionTokens.make(0.5) },
              },
            ],
          },
        )
        yield* llm.push(
          fixture.empty
            ? [LLMEvent.finish({ reason: { normalized: "stop" } })]
            : TestLLM.complete(
                {
                  reason: { normalized: fixture.finish },
                  usage: {
                    inputTokens: 15,
                    outputTokens: 6,
                    nonCachedInputTokens: 10,
                    cacheReadInputTokens: 3,
                    cacheWriteInputTokens: 2,
                    reasoningTokens: 2,
                  },
                },
                LLMEvent.toolCall({ id: "call-test", name: "test", input: {} }),
              ),
        )
        if (fixture.rollback)
          yield* bus.project(SessionEvent.Step.Completed, () => Effect.die(new Error("Completion projection failed")))
        const result = yield* steps
          .attempt({
            isLocationClosed: () => false,
            sessionID,
            assistantMessageID,
            completeStep: Effect.sync(() => {
              completed++
            }),
            agent: Agent.defaultID,
            model,
            prepared: {
              retry: () => Effect.void,
              request: LLM.request({ model: model.model, prompt: "Run one tool", toolChoice: fixture.toolChoice }),
              options: {},
              executeTool: () =>
                Effect.sync(() => {
                  executions++
                  return { content: [{ type: "text", text: "Completed tool" }] }
                }),
            },
            retry: (_cause, _error, retry) =>
              Effect.succeed(retry ? { retry: true, attempt: 2, delay: 0 } : { retry: false }),
            recoverContinuation: true,
            recoverOverflow: Effect.succeed(false),
          })
          .pipe(Effect.exit)
        expect(Exit.isSuccess(result)).toBe(fixture.finish === "stop" && !fixture.rollback)
        expect(completed).toBe(fixture.finish === "stop" && !fixture.rollback ? 1 : 0)
        expect(executions).toBe(fixture.empty || fixture.toolChoice === "none" ? 0 : 1)
        if (Exit.isSuccess(result))
          expect(result.value).toEqual(
            SessionStep.Outcome.Completed({ needsContinuation: !fixture.empty && fixture.toolChoice !== "none" }),
          )
        expect(yield* llm.requests()).toHaveLength(1)
        expect(captures).toBe(fixture.empty ? 1 : 2)
        const message = yield* db
          .select()
          .from(SessionMessageTable)
          .where(eq(SessionMessageTable.id, assistantMessageID))
          .get()
        if (!fixture.empty)
          expect(message?.data).toMatchObject({
            finish: fixture.finish,
            tokens: { input: 10, output: 4, reasoning: 2, cache: { read: 3, write: 2 } },
            snapshot: { start, end, files },
            content: [{ type: "tool", state: { status: fixture.toolChoice === "none" ? "error" : "completed" } }],
          })
        if (!fixture.empty) expect(message?.data).toHaveProperty("cost", expect.closeTo(0.0000233, 10))
        const events = yield* db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, sessionID))
          .orderBy(asc(EventTable.seq))
          .all()
        const types = events.map((event) => event.type)
        const completion = events.filter((event) => event.type === "session.step.completed.1")
        expect(completion).toHaveLength(fixture.finish === "stop" && !fixture.rollback ? 1 : 0)
        if (fixture.finish === "stop" && !fixture.rollback) {
          expect(message?.data).toHaveProperty("completion", { id: completion[0].id, seq: completion[0].seq })
          expect(message?.seq).toBe(events.find((event) => event.type === "session.attempt.started.1")?.seq)
          expect(message?.seq).toBeLessThan(completion[0].seq)
        }
        if (fixture.empty) {
          expect(types).toEqual([
            "session.attempt.started.1",
            "session.attempt.ended.1",
            "session.step.started.1",
            "session.step.ended.1",
            "session.step.completed.1",
          ])
          expect(message?.type).toBe("assistant")
          expect(message?.data).toMatchObject({ content: [] })
          expect(message?.data).toMatchObject({
            finish: "unknown",
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            unknownPriceAttempts: 0,
            missingUsageAttempts: 1,
            attempts: [{ ordinal: 0, terminal: { status: "completed" } }],
          })
          return
        }
        const terminal = fixture.finish === "stop" ? "session.step.ended.1" : "session.step.failed.1"
        expect(types.filter((type) => type === "session.step.streamed.1")).toHaveLength(1)
        expect(types.filter((type) => type === terminal)).toHaveLength(1)
        expect(types.indexOf("session.step.streamed.1")).toBeLessThan(types.indexOf(terminal))
        if (fixture.finish === "stop" && !fixture.rollback)
          expect(types.indexOf(terminal)).toBeLessThan(types.indexOf("session.step.completed.1"))
        if (fixture.rollback) expect(message?.data).not.toHaveProperty("completion")
        expect(
          types.indexOf(fixture.toolChoice === "none" ? "session.tool.failed.2" : "session.tool.success.2"),
        ).toBeLessThan(types.indexOf(terminal))
      }),
  )
}

it.effect("does not complete a pending start snapshot when cancelled and completes its settled counterpart once", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const sessionID = Session.ID.create()
    const cancelledID = SessionMessage.ID.create()
    const normalID = SessionMessage.ID.create()
    const start = Snapshot.ID.make("before")
    const end = Snapshot.ID.make("after")
    const entered = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const providerEvent = yield* Deferred.make<void>()
    const providerClosed = yield* Deferred.make<void>()
    let captures = 0
    let captureCancelled = false
    let completed = 0
    const steps = yield* SessionStep.make.pipe(
      Effect.provide(
        Layer.mock(Snapshot.Service)({
          capture: () =>
            Effect.suspend(() => {
              const index = captures++
              if (index > 0) return Effect.succeed(index === 1 ? start : end)
              return Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.as(start),
                Effect.onExit((exit) =>
                  Effect.sync(() => {
                    captureCancelled = Exit.hasInterrupts(exit)
                  }),
                ),
              )
            }),
          files: (input) => {
            expect(input).toEqual({ from: start, to: end })
            return Effect.succeed([])
          },
        }),
      ),
    )
    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .run()
    yield* db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        slug: "step-readiness",
        directory: "/project",
        version: "test",
      })
      .run()
    const model = SessionRunnerModel.resolved(
      LanguageModel.make({ id: "test-model", provider: "test", route: OpenAIChat.route }),
      {
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 100_000, output: 1_000 },
        cost: [
          {
            input: Money.USDPerMillionTokens.make(1),
            output: Money.USDPerMillionTokens.make(2),
            cache: { read: Money.USDPerMillionTokens.make(0.1), write: Money.USDPerMillionTokens.make(0.5) },
          },
        ],
      },
    )
    const attempt = (assistantMessageID: SessionMessage.ID) =>
      steps.attempt({
        isLocationClosed: () => false,
        sessionID,
        assistantMessageID,
        agent: Agent.defaultID,
        model,
        completeStep: Effect.sync(() => {
          completed++
        }),
        prepared: {
          retry: () => Effect.void,
          request: LLM.request({ model: model.model, prompt: "Wait for the start snapshot" }),
          options: {},
          executeTool: () => Effect.die(new Error("Readiness keeper must not execute tools")),
        },
        retry: (_cause, _error, retry) =>
          Effect.succeed(retry ? { retry: true, attempt: 2, delay: 0 } : { retry: false }),
        recoverContinuation: true,
        recoverOverflow: Effect.succeed(false),
      })
    const events = () =>
      db.select().from(EventTable).where(eq(EventTable.aggregate_id, sessionID)).orderBy(asc(EventTable.seq)).all()
    yield* llm.push(
      Stream.fromIterable(TestLLM.stop()).pipe(
        Stream.tap(() => Deferred.succeed(providerEvent, undefined)),
        Stream.ensuring(Deferred.succeed(providerClosed, undefined)),
      ),
    )
    yield* Effect.gen(function* () {
      const running = yield* attempt(cancelledID).pipe(Effect.forkIn(yield* Effect.scope))
      yield* awaitWithTimeout(Deferred.await(entered), "Start snapshot did not enter its pending capture")
      yield* awaitWithTimeout(llm.wait(1), "Pending attempt did not request the model")
      yield* awaitWithTimeout(Deferred.await(providerEvent), "Pending attempt did not receive a provider event")
      expect(yield* Deferred.isDone(release)).toBe(false)
      expect(captures).toBe(1)
      yield* awaitWithTimeout(Fiber.interrupt(running), "Pending start snapshot cancellation did not settle")
      const cancelled = yield* Fiber.await(running)
      expect(Exit.isFailure(cancelled)).toBe(true)
      expect(Exit.hasInterrupts(cancelled)).toBe(true)
      expect(captureCancelled).toBe(true)
      expect(yield* Deferred.isDone(providerClosed)).toBe(true)
      expect(yield* Deferred.isDone(release)).toBe(false)
      expect(completed).toBe(0)
      const beforeRelease = yield* events()
      expect(beforeRelease.map((event) => event.type)).toEqual([
        "session.attempt.started.1",
        "session.attempt.ended.1",
        "session.step.started.1",
        "session.step.failed.1",
      ])
      expect(
        yield* db.select().from(SessionMessageTable).where(eq(SessionMessageTable.id, cancelledID)).get(),
      ).toMatchObject({
        data: {
          finish: "error",
          missingUsageAttempts: 1,
          attempts: [{ ordinal: 0, terminal: { status: "cancelled", outputStarted: false, delivery: "unknown" } }],
        },
      })
      // The attempt and its scoped fibers are joined before readiness is released.
      yield* Deferred.succeed(release, undefined)
      expect(yield* events()).toEqual(beforeRelease)
      expect(completed).toBe(0)
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)))
    yield* llm.push(TestLLM.stop())
    const normal = yield* awaitWithTimeout(attempt(normalID), "Settled start snapshot did not complete normally")
    expect(normal).toEqual(SessionStep.Outcome.Completed({ needsContinuation: false }))
    expect(completed).toBe(1)
    expect(captures).toBe(3)
    expect(yield* llm.requests()).toHaveLength(2)
    const recorded = yield* events()
    const completions = recorded.filter((event) => event.type === "session.step.completed.1")
    expect(completions).toHaveLength(1)
    expect(completions[0].data).toMatchObject({ sessionID, assistantMessageID: normalID })
    const message = yield* db.select().from(SessionMessageTable).where(eq(SessionMessageTable.id, normalID)).get()
    expect(message?.data).toHaveProperty("completion", { id: completions[0].id, seq: completions[0].seq })
    expect(message?.seq).toBe(
      recorded.find((event) => event.type === "session.attempt.started.1" && event.data.assistantMessageID === normalID)
        ?.seq,
    )
    expect(message?.seq).toBeLessThan(completions[0].seq)
    expect(
      yield* db.select().from(SessionMessageTable).where(eq(SessionMessageTable.id, cancelledID)).get(),
    ).toMatchObject({ data: { missingUsageAttempts: 1, attempts: [{ terminal: { status: "cancelled" } }] } })
    // CorrectionStore ages only these canonical completion witnesses; no age counter is simulated here.
  }),
)

it.effect("settles a typed decline when the location is closed", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const sessionID = Session.ID.create()
    const assistantMessageID = SessionMessage.ID.create()
    const start = Snapshot.ID.make("before")
    let executions = 0
    let completed = 0

    const steps = yield* SessionStep.make.pipe(
      Effect.provide(
        Layer.mock(Snapshot.Service)({
          capture: () => Effect.succeed(start),
          files: () => Effect.succeed([]),
        }),
      ),
    )

    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .run()
    yield* db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        slug: "step-decline-closed",
        directory: "/project",
        version: "test",
      })
      .run()

    const model = SessionRunnerModel.resolved(
      LanguageModel.make({ id: "test-model", provider: "test", route: OpenAIChat.route }),
      {
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 100_000, output: 1_000 },
        cost: [
          {
            input: Money.USDPerMillionTokens.make(1),
            output: Money.USDPerMillionTokens.make(2),
            cache: { read: Money.USDPerMillionTokens.make(0.1), write: Money.USDPerMillionTokens.make(0.5) },
          },
        ],
      },
    )

    yield* llm.push(
      TestLLM.complete(
        { reason: { normalized: "stop" } },
        LLMEvent.toolCall({ id: "call-declined", name: "declined_tool", input: {} }),
      ),
    )

    const result = yield* steps
      .attempt({
        isLocationClosed: () => true,
        sessionID,
        assistantMessageID,
        completeStep: Effect.sync(() => {
          completed++
        }),
        agent: Agent.defaultID,
        model,
        prepared: {
          retry: () => Effect.void,
          request: LLM.request({ model: model.model, prompt: "Run tool and decline" }),
          options: {},
          executeTool: () =>
            Effect.gen(function* () {
              executions++
              return yield* new Permission.DeclinedError()
            }),
        },
        retry: () => Effect.succeed({ retry: false }),
        recoverContinuation: true,
        recoverOverflow: Effect.succeed(false),
      })
      .pipe(Effect.exit)

    expect(Exit.isSuccess(result)).toBe(true)
    if (Exit.isSuccess(result)) {
      expect(result.value).toEqual(SessionStep.Outcome.Completed({ needsContinuation: true }))
    }
    expect(executions).toBe(1)
    expect(completed).toBe(0)
    expect(yield* llm.requests()).toHaveLength(1)

    const events = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .orderBy(asc(EventTable.seq))
      .all()
    const completedEvents = events.filter((event) => event.type === "session.step.completed.1")
    expect(completedEvents).toHaveLength(0)

    const message = yield* db
      .select()
      .from(SessionMessageTable)
      .where(eq(SessionMessageTable.id, assistantMessageID))
      .get()
    expect(message?.data).toBeDefined()
    expect(message?.data).toMatchObject({
      finish: "error",
      error: { type: "aborted", message: "Step interrupted" },
      content: [
        {
          type: "tool",
          state: {
            status: "error",
            error: {
              type: "aborted",
              message: "Interaction cancelled because the location shut down",
            },
          },
        },
      ],
    })
    expect(message?.data).not.toHaveProperty("completion")
  }),
)

it.effect("interrupts a typed decline while the location is open", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const sessionID = Session.ID.create()
    const assistantMessageID = SessionMessage.ID.create()
    const start = Snapshot.ID.make("before")
    let executions = 0
    let completed = 0

    const steps = yield* SessionStep.make.pipe(
      Effect.provide(
        Layer.mock(Snapshot.Service)({
          capture: () => Effect.succeed(start),
          files: () => Effect.succeed([]),
        }),
      ),
    )

    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .run()
    yield* db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        slug: "step-decline-open",
        directory: "/project",
        version: "test",
      })
      .run()

    const model = SessionRunnerModel.resolved(
      LanguageModel.make({ id: "test-model", provider: "test", route: OpenAIChat.route }),
      {
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 100_000, output: 1_000 },
        cost: [
          {
            input: Money.USDPerMillionTokens.make(1),
            output: Money.USDPerMillionTokens.make(2),
            cache: { read: Money.USDPerMillionTokens.make(0.1), write: Money.USDPerMillionTokens.make(0.5) },
          },
        ],
      },
    )

    yield* llm.push(
      TestLLM.complete(
        { reason: { normalized: "stop" } },
        LLMEvent.toolCall({ id: "call-declined", name: "declined_tool", input: {} }),
      ),
    )

    const result = yield* steps
      .attempt({
        isLocationClosed: () => false,
        sessionID,
        assistantMessageID,
        completeStep: Effect.sync(() => {
          completed++
        }),
        agent: Agent.defaultID,
        model,
        prepared: {
          retry: () => Effect.void,
          request: LLM.request({ model: model.model, prompt: "Run tool and decline" }),
          options: {},
          executeTool: () =>
            Effect.gen(function* () {
              executions++
              return yield* new Permission.DeclinedError()
            }),
        },
        retry: () => Effect.succeed({ retry: false }),
        recoverContinuation: true,
        recoverOverflow: Effect.succeed(false),
      })
      .pipe(Effect.exit)

    expect(Exit.isFailure(result)).toBe(true)
    expect(Exit.hasInterrupts(result)).toBe(true)
    expect(executions).toBe(1)
    expect(completed).toBe(0)
    expect(yield* llm.requests()).toHaveLength(1)

    const events = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .orderBy(asc(EventTable.seq))
      .all()
    const completedEvents = events.filter((event) => event.type === "session.step.completed.1")
    expect(completedEvents).toHaveLength(0)

    const message = yield* db
      .select()
      .from(SessionMessageTable)
      .where(eq(SessionMessageTable.id, assistantMessageID))
      .get()
    expect(message?.data).toBeDefined()
    expect(message?.data).toMatchObject({
      finish: "error",
      error: { type: "aborted", message: "Step interrupted" },
      content: [
        {
          type: "tool",
          state: {
            status: "error",
            error: {
              type: "aborted",
              message: "The user declined this tool call",
            },
          },
        },
      ],
    })
    expect(message?.data).not.toHaveProperty("completion")
  }),
)

it.effect(
  "Slice A persists inputEstimate and window through Attempt events and calibrates read model across pages",
  () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const llm = yield* TestLLM.Test
      const sessionID = Session.ID.create()
      const assistantMessageID = SessionMessage.ID.create()
      const steps = yield* SessionStep.make.pipe(
        Effect.provide(
          Layer.mock(Snapshot.Service)({
            capture: () => Effect.succeed(Snapshot.ID.make("before")),
            files: () => Effect.succeed([]),
          }),
        ),
      )

      yield* db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
        .run()
      yield* db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          slug: "slice-a-estimate",
          directory: "/project",
          version: "test",
        })
        .run()

      const model = SessionRunnerModel.resolved(
        LanguageModel.make({
          id: "test-model",
          provider: "openai",
          route: OpenAIChat.route,
        }),
        {
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 100_000, output: 1_000 },
          cost: [],
        },
      )

      const initialParts = [
        { key: Instruction.Key.make("core/instructions"), text: "Follow repository rules strictly." },
        { key: Instruction.Key.make("core/skill-guidance"), text: "Available skill: code-review" },
        { key: Instruction.Key.make("core/mcp-guidance"), text: "MCP server docs available" },
        { key: Instruction.Key.make("core/date"), text: "Today is 2026-12-10" },
      ]
      const initialText = initialParts.map((part) => part.text).join("\n\n")
      const agentSystemText = "You are a helpful coding assistant."
      const baseSystem = [SystemPart.make(agentSystemText), SystemPart.make(initialText)]
      const baseMessages = [Message.user("Please inspect the build")]
      const request = LLM.request({
        model: model.model,
        system: baseSystem,
        messages: baseMessages,
        tools: [
          { type: "tool", name: "read", description: "Read a file", inputSchema: { type: "object", properties: {} } },
          {
            type: "tool",
            name: "docs_search",
            description: "Search MCP docs",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      })
      const inputEstimate = SessionInputEstimate.estimate({
        request,
        agentSystemText,
        initialText,
        initialParts,
        mcpToolNames: new Set(["docs_search"]),
        baseSystem,
        baseMessages,
      })

      // Seed > 205 historical user messages so getCacheDiagnostics exercises multi-page SQL batch scanning.
      for (let i = 0; i < 205; i++) {
        const encoded = Schema.encodeSync(SessionMessage.Info)(
          SessionMessage.User.make({
            id: SessionMessage.ID.make(`msg_page_${i}`),
            type: "user",
            text: `page input ${i}`,
            files: [],
            agents: [],
            skills: [],
            time: { created: DateTime.makeUnsafe(100 + i) },
          }),
        )
        const { id, type, ...data } = encoded
        yield* db
          .insert(SessionMessageTable)
          .values({
            id: SessionMessage.ID.make(id),
            session_id: sessionID,
            seq: i + 1,
            type,
            time_created: 100 + i,
            time_updated: 100 + i,
            data,
          })
          .run()
      }

      yield* llm.push(
        TestLLM.complete({
          reason: { normalized: "stop" },
          usage: new Usage({
            windowScope: "single-iteration",
            inputTokens: 210,
            outputTokens: 40,
            nonCachedInputTokens: 100,
            cacheReadInputTokens: 100,
            cacheWriteInputTokens: 10,
            reasoningTokens: 10,
            totalTokens: 250,
          }),
        }),
      )

      const outcome = yield* steps.attempt({
        isLocationClosed: () => false,
        sessionID,
        assistantMessageID,
        agent: Agent.defaultID,
        model,
        prepared: {
          retry: () => Effect.void,
          request,
          inputEstimate,
          options: {},
          executeTool: () => Effect.die("unused"),
        },
        retry: () => Effect.succeed({ retry: false }),
        recoverContinuation: true,
        recoverOverflow: Effect.succeed(false),
      })
      expect(outcome._tag).toBe("Completed")

      const diagnostics = yield* getCacheDiagnostics(db, sessionID)
      expect(diagnostics.telemetry?.counts.userInputs).toBe(205)
      expect(diagnostics.breakdown?.window).toMatchObject({
        scope: "single-iteration",
        inputMeasured: true,
        outputMeasured: true,
        inputTokens: 210,
        outputTokens: 40,
        totalTokens: 250,
      })
      expect(diagnostics.breakdown?.calibration).toBe("calibrated")
      const calibratedSum = (diagnostics.breakdown?.categories ?? []).reduce(
        (sum, cat) => sum + (cat.calibratedTokens ?? 0),
        0,
      )
      expect(calibratedSum).toBe(210)
      const byCategory = new Map((diagnostics.breakdown?.categories ?? []).map((cat) => [cat.category, cat]))
      expect(byCategory.get("rules")?.itemCount).toBe(1)
      expect(byCategory.get("skills")?.itemCount).toBe(1)
      expect(byCategory.get("mcpTools")?.itemCount).toBe(2)
      expect(byCategory.get("builtinTools")?.itemCount).toBe(1)
      expect(byCategory.get("system")?.itemCount).toBe(2)

      // Summary-only external execution source (no inputEstimate, no window provenance, no TTFT):
      // must NOT fabricate 9-category weights, occupancy percentage, or TTFT.
      const externalOnly = SessionInputEstimate.buildBreakdown({
        assistantMessageID: "msg_external",
        status: "legacy",
        model: model.ref,
        deploymentObserved: false,
        usage: { input: 50, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
      })
      expect(externalOnly.calibration).toBe("unavailable")
      expect(externalOnly.window.scope).toBe("unknown")
      expect(externalOnly.window.totalTokens).toBeUndefined()
      expect(externalOnly.categories.every((cat) => cat.calibratedTokens === undefined)).toBe(true)

      // Zero denominator (0 input tokens) stays safe without NaN.
      const zeroDenom = SessionInputEstimate.buildBreakdown({
        assistantMessageID: "msg_zero",
        status: "completed",
        model: model.ref,
        deploymentObserved: false,
        usage: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        window: { scope: "single-iteration", inputMeasured: true, outputMeasured: true },
      })
      expect(zeroDenom.billed?.reuseRate).toBeUndefined()
      expect(zeroDenom.categories.every((cat) => cat.share === undefined)).toBe(true)
    }),
)

const buildSessionStepLayer = (persist: boolean) =>
  Layer.merge(
    WorkArtifact.layer.pipe(
      Layer.provide(LocationMutation.layer.pipe(Layer.provide(tempLocationLayer))),
      Layer.provide(FileMutation.layer.pipe(Layer.provide(hostEnvironmentLayer))),
      Layer.provideMerge(
        AppNodeBuilder.build(
          LayerNode.group([
            Database.node,
            Bus.node,
            SessionGoal.node,
            SessionProjector.node,
            ToolOutput.node,
            SessionTask.node,
            FSUtil.node,
          ]),
          [Bus.node.replace(Bus.configured({ persist }))],
        ),
      ),
    ),
    TestLLM.testLayer(),
  )

for (const persist of [false, true] as const) {
  const runner = testEffect(buildSessionStepLayer(persist))

  runner.effect(
    `getCacheDiagnostics reads authoritative Session billing for compaction usage and reverted steps (events.persist=${String(persist)})`,
    () =>
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        const bus = yield* Bus.Service
        const projectID = Project.ID.make(`prj_diag_auth_${String(persist)}`)
        const sessionID = Session.ID.make(`ses_diag_auth_${String(persist)}`)
        yield* db
          .insert(ProjectTable)
          .values({
            id: projectID,
            worktree: AbsolutePath.make("/tmp/diag-auth"),
            sandboxes: [],
          })
          .run()
        yield* bus.publish(SessionEvent.Created, {
          sessionID,
          projectID,
          location: { directory: AbsolutePath.make("/tmp/diag-auth") },
          slug: "diag-auth",
          title: "Diag auth",
          version: "test",
          mode: "coding",
        })

        // 1. Authoritative compaction usage recorded directly on Session projection without an Assistant message.
        yield* bus.publish(SessionEvent.UsageRecorded, {
          sessionID,
          source: "compaction",
          cost: Money.USD.make(0.25),
          tokens: {
            input: 90,
            output: 2,
            reasoning: 8,
            cache: { read: 0, write: 0 },
          },
        })

        const afterCompaction = yield* getCacheDiagnostics(db, sessionID)
        expect(afterCompaction.telemetry?.tokens).toMatchObject({
          input: 90,
          output: 2,
          reasoning: 8,
          cacheRead: 0,
          cacheWrite: 0,
          total: 100,
          costUSD: 0.25,
        })
        expect(afterCompaction.telemetry?.tokens.thinkingShare).toBeCloseTo(80, 2)

        // 2. Billed assistant step later reverted: Session projection retains cumulative billing;
        // diagnostics telemetry.tokens must match Session projection regardless of events.persist.
        const userID = SessionMessage.ID.make(`msg_diag_user_${String(persist)}`)
        const assistantID = SessionMessage.ID.make(`msg_diag_asst_${String(persist)}`)
        const userEncoded = Schema.encodeSync(SessionMessage.Info)(
          SessionMessage.User.make({
            id: userID,
            type: "user",
            text: "Revert me",
            files: [],
            agents: [],
            skills: [],
            time: { created: DateTime.makeUnsafe(10) },
          }),
        )
        const { id: uId, type: uType, ...uData } = userEncoded
        yield* db
          .insert(SessionMessageTable)
          .values({
            id: SessionMessage.ID.make(uId),
            session_id: sessionID,
            seq: 1,
            type: uType,
            time_created: 10,
            time_updated: 10,
            data: uData,
          })
          .run()

        const pricedModel = { providerID: Provider.ID.make("test"), id: Model.ID.make("priced-model") }
        yield* bus.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID: assistantID,
          agent: Agent.defaultID,
          model: pricedModel,
          started: 20,
        })
        yield* bus.publish(SessionEvent.Attempt.Started, {
          sessionID,
          assistantMessageID: assistantID,
          ordinal: 0,
          attemptID: `att_revert_${String(persist)}`,
          agent: Agent.defaultID,
          selection: pricedModel,
          model: pricedModel,
          apiModelID: "priced-model",
          quote: {
            status: "known",
            prices: [
              {
                input: Money.USDPerMillionTokens.make(5000),
                output: Money.USDPerMillionTokens.make(0),
                cache: { read: Money.USDPerMillionTokens.make(0), write: Money.USDPerMillionTokens.make(0) },
              },
            ],
          },
          goalRefs: [],
          transition: "initial",
          started: 20,
        })
        yield* bus.publish(SessionEvent.Attempt.Ended, {
          sessionID,
          assistantMessageID: assistantID,
          ordinal: 0,
          terminal: new SessionAttempt.Terminal({
            status: "completed",
            ended: 40,
            outputStarted: true,
            cost: Money.USD.make(0.5),
            usage: { input: 100, output: 20, reasoning: 5, cache: { read: 50, write: 10 } },
            window: new SessionAttempt.WindowMeasurement({
              scope: "single-iteration",
              inputMeasured: true,
              outputMeasured: true,
            }),
          }),
        })
        yield* bus.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID: assistantID,
          cost: Money.USD.make(0.5),
          tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 50, write: 10 } },
          unknownPriceAttempts: 0,
          missingUsageAttempts: 0,
          finish: "stop",
        })

        // Commit revert back to userID (removes assistantID from SessionMessageTable, keeps Session billing).
        yield* bus.publish(SessionEvent.RevertEvent.Committed, {
          sessionID,
          to: userID,
        })

        const afterRevert = yield* getCacheDiagnostics(db, sessionID)
        expect(afterRevert.telemetry?.tokens).toMatchObject({
          input: 190,
          output: 22,
          reasoning: 13,
          cacheRead: 50,
          cacheWrite: 10,
          total: 285,
          costUSD: 0.75,
        })
        // Visible-message cache samples must NOT include reverted assistants regardless of events.persist.
        expect(afterRevert.telemetry?.cache.validSampleCount).toBe(0)
        expect(afterRevert.telemetry?.cache.totalSampleCount).toBe(0)
        expect(afterRevert.telemetry?.cache.reuseRate).toBeUndefined()
        // Visible step coverage must remain complete after revert regardless of events.persist.
        expect(afterRevert.telemetry?.counts.logicalStepCoverage).toBe("complete")
      }),
  )
}

it.effect("getCacheDiagnostics ignores legacy V2 attempt lacking terminal.window and output total for TPS", () =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const bus = yield* Bus.Service
    const projectID = Project.ID.make("prj_tps_legacy")
    const sessionID = Session.ID.make("ses_tps_legacy")
    const firstAssistant = SessionMessage.ID.make("msg_tps_legacy_1")
    const secondAssistant = SessionMessage.ID.make("msg_tps_legacy_2")
    yield* db
      .insert(ProjectTable)
      .values({ id: projectID, worktree: AbsolutePath.make("/tmp/tps-legacy"), sandboxes: [] })
      .run()
    yield* bus.publish(SessionEvent.Created, {
      sessionID,
      projectID,
      location: { directory: AbsolutePath.make("/tmp/tps-legacy") },
      slug: "tps-legacy",
      title: "TPS Legacy Guard",
      version: "test",
      mode: "coding",
    })
    const modelRef = { providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") }
    const publishLegacy = (
      assistantMessageID: SessionMessage.ID,
      attemptID: string,
      started: number,
      usage: {
        readonly input: number
        readonly output: number
        readonly reasoning: number
        readonly cache: { readonly read: number; readonly write: number }
      },
    ) =>
      Effect.gen(function* () {
        yield* bus.publish(SessionEvent.Step.Started, {
          sessionID,
          assistantMessageID,
          agent: Agent.defaultID,
          model: modelRef,
          started,
        })
        yield* bus.publish(SessionEvent.Attempt.Started, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
          attemptID,
          agent: Agent.defaultID,
          selection: modelRef,
          model: modelRef,
          apiModelID: "gpt-5",
          quote: { status: "unknown" },
          goalRefs: [],
          transition: "initial",
          started,
        })
        yield* bus.publish(SessionEvent.Attempt.Observed, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
          observation: new SessionAttempt.Observation({
            observedAt: started + 200,
            firstTokenAt: started + 200,
            delivery: "accepted",
          }),
        })
        yield* bus.publish(SessionEvent.Attempt.Ended, {
          sessionID,
          assistantMessageID,
          ordinal: 0,
          terminal: new SessionAttempt.Terminal({
            status: "completed",
            ended: started + 1_300,
            providerEndedAt: started + 1_200,
            outputStarted: true,
            usage,
          }),
        })
        yield* bus.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID,
          cost: Money.USD.zero,
          tokens: usage,
          unknownPriceAttempts: 1,
          missingUsageAttempts: 0,
          finish: "stop",
        })
      })

    // First legacy sample has visible output (30 + 10 reasoning = 40 tok in 1000ms -> 40 tok/s).
    yield* publishLegacy(firstAssistant, "att_legacy_40", 1_000, {
      input: 100,
      output: 30,
      reasoning: 10,
      cache: { read: 0, write: 0 },
    })
    // Second legacy sample has output=0 and reasoning=10 with no terminal.window -> cannot prove output total.
    yield* publishLegacy(secondAssistant, "att_legacy_reasoning_only", 3_000, {
      input: 100,
      output: 0,
      reasoning: 10,
      cache: { read: 0, write: 0 },
    })

    const diag = yield* getCacheDiagnostics(db, sessionID)
    expect(diag.telemetry?.tokens.reasoning).toBe(20)
    expect(diag.telemetry?.speed.tpsSampleCount).toBe(1)
    expect(diag.telemetry?.speed.avgTps).toBe(40)
    expect(diag.telemetry?.speed.latestTps).toBe(40)
    expect(diag.telemetry?.recentAttempts.map((point) => point.tps)).toEqual([40, undefined])
  }),
)

it.effect("getCacheDiagnostics does not emit TPS when outputMeasured is false (reasoning-only receipt)", () =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const bus = yield* Bus.Service
    const projectID = Project.ID.make("prj_tps_guard")
    const sessionID = Session.ID.make("ses_tps_guard")
    const assistantID = SessionMessage.ID.make("msg_tps_guard")
    yield* db
      .insert(ProjectTable)
      .values({ id: projectID, worktree: AbsolutePath.make("/tmp/tps-guard"), sandboxes: [] })
      .run()
    yield* bus.publish(SessionEvent.Created, {
      sessionID,
      projectID,
      location: { directory: AbsolutePath.make("/tmp/tps-guard") },
      slug: "tps-guard",
      title: "TPS Guard",
      version: "test",
      mode: "coding",
    })
    const modelRef = { providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") }
    yield* bus.publish(SessionEvent.Step.Started, {
      sessionID,
      assistantMessageID: assistantID,
      agent: Agent.defaultID,
      model: modelRef,
      started: 1_000,
    })
    yield* bus.publish(SessionEvent.Attempt.Started, {
      sessionID,
      assistantMessageID: assistantID,
      ordinal: 0,
      attemptID: "att_tps_partial",
      agent: Agent.defaultID,
      selection: modelRef,
      model: modelRef,
      apiModelID: "gpt-5",
      quote: { status: "unknown" },
      goalRefs: [],
      transition: "initial",
      started: 1_000,
    })
    yield* bus.publish(SessionEvent.Attempt.Observed, {
      sessionID,
      assistantMessageID: assistantID,
      ordinal: 0,
      observation: new SessionAttempt.Observation({ observedAt: 1_100, firstTokenAt: 1_100, delivery: "accepted" }),
    })
    yield* bus.publish(SessionEvent.Attempt.Ended, {
      sessionID,
      assistantMessageID: assistantID,
      ordinal: 0,
      terminal: new SessionAttempt.Terminal({
        status: "completed",
        ended: 2_200,
        providerEndedAt: 2_100,
        outputStarted: true,
        usage: { input: 50, output: 0, reasoning: 10, cache: { read: 0, write: 0 } },
        window: new SessionAttempt.WindowMeasurement({
          scope: "single-iteration",
          inputMeasured: true,
          outputMeasured: false,
        }),
      }),
    })
    yield* bus.publish(SessionEvent.Step.Ended, {
      sessionID,
      assistantMessageID: assistantID,
      cost: Money.USD.zero,
      tokens: { input: 50, output: 0, reasoning: 10, cache: { read: 0, write: 0 } },
      unknownPriceAttempts: 1,
      missingUsageAttempts: 0,
      finish: "stop",
    })

    const diag = yield* getCacheDiagnostics(db, sessionID)
    expect(diag.telemetry?.tokens.reasoning).toBe(10)
    expect(diag.telemetry?.speed.tpsSampleCount).toBe(0)
    expect(diag.telemetry?.speed.latestTps).toBeUndefined()
    expect(diag.telemetry?.speed.peakTps).toBeUndefined()
    expect(diag.telemetry?.recentAttempts[0]?.outputTokens).toBeUndefined()
    expect(diag.telemetry?.recentAttempts[0]?.tps).toBeUndefined()
  }),
)

test("an opaque HTTP replacement cannot attribute any measured input to the removed system prompt", () => {
  const model = LanguageModel.make({ id: "gpt-5", provider: "openai", route: OpenAIResponses.route })
  for (const length of [12000, 48000]) {
    const system = [SystemPart.make("x".repeat(length))]
    const request = LLM.request({ model, system, messages: [Message.user("Original")] })
    const inputEstimate = SessionInputEstimate.estimate({ request, baseMessages: request.messages, baseSystem: system })
    const breakdown = SessionInputEstimate.buildBreakdown({
      assistantMessageID: "msg_rewritten",
      status: "completed",
      model: { id: Model.ID.make("gpt-5"), providerID: Provider.ID.make("openai") },
      deploymentObserved: true,
      inputEstimate,
      requestBodyModified: true,
      usage: { input: 4096, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      window: new SessionAttempt.WindowMeasurement({
        scope: "single-iteration",
        inputMeasured: true,
        outputMeasured: true,
      }),
    })
    expect(breakdown.window.totalTokens).toBe(4097)
    expect(breakdown.calibration).toBe("calibrated-partial")
    expect(breakdown.categories.find((c) => c.category === "other")?.calibratedTokens).toBe(4096)
    const removed = breakdown.categories.find((c) => c.category === "system")
    expect(removed?.calibratedTokens).toBeUndefined()
    expect(removed?.estimatedTokens).toBeUndefined()
    expect(removed?.items).toBeUndefined()
  }
})

test("SessionInputEstimate flags in-place hooked messages, ignores dropped cross-protocol reasoning, and marks requestBodyModified partial", () => {
  const responsesModel = LanguageModel.make({ id: "gpt-5", provider: "openai", route: OpenAIResponses.route })
  const baseUser = Message.make({ id: "msg_u_mut", role: "user", content: "Original prompt" })
  const mutatedUser = Message.make({
    id: "msg_u_mut",
    role: "user",
    content: "Injected replacement prose ".repeat(200),
  })
  const mutatedEstimate = SessionInputEstimate.estimate({
    request: LLM.request({ model: responsesModel, system: [], messages: [mutatedUser] }),
    baseSystem: [],
    baseMessages: [baseUser],
  })
  const mutatedByCat = new Map(mutatedEstimate.categories.map((c) => [c.category, c]))
  expect(mutatedEstimate.hookModified).toBe(true)
  expect(mutatedByCat.get("messages")?.estimatedTokens).toBe(0)
  expect(mutatedByCat.get("other")?.estimatedTokens).toBeGreaterThan(500)

  // Cross-protocol Claude reasoning without openai metadata is dropped by OpenAI Responses compiler.
  const assistantWithClaudeReasoning = Message.make({
    id: "msg_asst_xproto",
    role: "assistant",
    content: [
      {
        type: "reasoning",
        text: "Long Claude reasoning that OpenAI Responses drops completely. ".repeat(120),
        providerMetadata: { anthropic: { signature: "sig_claude" } },
      },
      { type: "text", text: "Final answer." },
    ],
  })
  const assistantWithoutReasoning = Message.make({
    id: "msg_asst_xproto",
    role: "assistant",
    content: [{ type: "text", text: "Final answer." }],
  })
  const withClaude = SessionInputEstimate.estimate({
    request: LLM.request({ model: responsesModel, system: [], messages: [assistantWithClaudeReasoning] }),
    baseSystem: [],
    baseMessages: [assistantWithClaudeReasoning],
  })
  const withoutClaude = SessionInputEstimate.estimate({
    request: LLM.request({ model: responsesModel, system: [], messages: [assistantWithoutReasoning] }),
    baseSystem: [],
    baseMessages: [assistantWithoutReasoning],
  })
  expect(withClaude.categories.find((c) => c.category === "messages")?.estimatedTokens).toBe(
    withoutClaude.categories.find((c) => c.category === "messages")?.estimatedTokens,
  )

  // requestBodyModified from http.request hook downgrades calibration to calibrated-partial while clean request stays calibrated.
  const cleanBreakdown = SessionInputEstimate.buildBreakdown({
    assistantMessageID: "msg_http_clean",
    status: "completed",
    model: { providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") },
    deploymentObserved: true,
    requestBodyModified: false,
    usage: { input: 200, output: 40, reasoning: 0, cache: { read: 0, write: 0 } },
    window: new SessionAttempt.WindowMeasurement({
      scope: "single-iteration",
      inputMeasured: true,
      outputMeasured: true,
    }),
    inputEstimate: withoutClaude,
  })
  const rewrittenBreakdown = SessionInputEstimate.buildBreakdown({
    assistantMessageID: "msg_http_rewritten",
    status: "completed",
    model: { providerID: Provider.ID.make("openai"), id: Model.ID.make("gpt-5") },
    deploymentObserved: true,
    requestBodyModified: true,
    requestBodyPreservesInput: true,
    usage: { input: 200, output: 40, reasoning: 0, cache: { read: 0, write: 0 } },
    window: new SessionAttempt.WindowMeasurement({
      scope: "single-iteration",
      inputMeasured: true,
      outputMeasured: true,
    }),
    inputEstimate: withoutClaude,
  })
  expect(cleanBreakdown.calibration).toBe("calibrated")
  expect(rewrittenBreakdown.calibration).toBe("calibrated-partial")
  expect(rewrittenBreakdown.hookModified).toBe(true)
  expect(rewrittenBreakdown.hasOpaqueWindow).toBe(true)
  // Unexplained HTTP-hook delta above rawEstimatedTotal goes to "other" instead of inflating pre-hook categories.
  const cleanMessages = cleanBreakdown.categories.find((c) => c.category === "messages")?.calibratedTokens
  const rewrittenMessages = rewrittenBreakdown.categories.find((c) => c.category === "messages")?.calibratedTokens
  const rewrittenOther = rewrittenBreakdown.categories.find((c) => c.category === "other")?.calibratedTokens
  expect(cleanMessages).toBe(200)
  expect(rewrittenMessages).toBeLessThan(200)
  expect(rewrittenOther).toBeGreaterThan(150)
  expect((rewrittenMessages ?? 0) + (rewrittenOther ?? 0)).toBe(200)

  // Claude Messages sends non-empty unsigned reasoning as plain text (demoted from thinking), so it must be counted.
  const claudeModel = LanguageModel.make({
    id: "claude-sonnet-4-5",
    provider: "anthropic",
    route: AnthropicMessages.route,
  })
  const unsignedReasoningText = "Plain reasoning text sent to Claude as text block. ".repeat(80)
  const assistantWithUnsignedReasoning = Message.make({
    id: "msg_asst_claude_unsigned",
    role: "assistant",
    content: [
      { type: "reasoning", text: unsignedReasoningText },
      { type: "text", text: "Done." },
    ],
  })
  const assistantWithEmptyUnsignedReasoning = Message.make({
    id: "msg_asst_claude_empty",
    role: "assistant",
    content: [
      { type: "reasoning", text: "   " },
      { type: "text", text: "Done." },
    ],
  })
  const claudeWithUnsigned = SessionInputEstimate.estimate({
    request: LLM.request({ model: claudeModel, system: [], messages: [assistantWithUnsignedReasoning] }),
    baseSystem: [],
    baseMessages: [assistantWithUnsignedReasoning],
  })
  const claudeWithEmpty = SessionInputEstimate.estimate({
    request: LLM.request({ model: claudeModel, system: [], messages: [assistantWithEmptyUnsignedReasoning] }),
    baseSystem: [],
    baseMessages: [assistantWithEmptyUnsignedReasoning],
  })
  const unsignedTokens = claudeWithUnsigned.categories.find((c) => c.category === "messages")?.estimatedTokens ?? 0
  const emptyTokens = claudeWithEmpty.categories.find((c) => c.category === "messages")?.estimatedTokens ?? 0
  expect(unsignedTokens).toBeGreaterThan(emptyTokens + 500)
})

test("SessionInputEstimate attributes @skill bodies inside user messages to skills and preserves aliased MCP tool origins", () => {
  const model = LanguageModel.make({ id: "skill-test", provider: "test", route: OpenAIChat.route })
  const skillBody = "Follow REST API naming guidelines and version every public endpoint carefully. ".repeat(12)
  const userMessage = SessionMessage.User.make({
    id: SessionMessage.ID.make("msg_user_with_skill"),
    type: "user",
    text: "Design the orders endpoint.",
    files: [],
    agents: [],
    skills: [
      { id: Skill.ID.make("api-design"), name: Skill.Name.make("api-design"), text: skillBody },
      { id: Skill.ID.make("unloaded-ref"), name: Skill.Name.make("unloaded-ref") },
    ],
    time: { created: DateTime.makeUnsafe(100) },
  })
  const llmMessages = toLLMMessages([userMessage], {
    providerID: Provider.ID.make("test"),
    id: Model.ID.make("skill-test"),
  })
  const request = LLM.request({
    model,
    system: [SystemPart.make("Base prompt")],
    messages: llmMessages,
    tools: [
      {
        type: "tool",
        name: "aliased_docs_search",
        description: "Search docs via aliased MCP tool",
        inputSchema: { type: "object", properties: {} },
      },
    ],
  })

  const estimate = SessionInputEstimate.estimate({
    request,
    mcpToolNames: new Set(["docs_search"]),
    toolOriginNames: new Map([["aliased_docs_search", "docs_search"]]),
    hasOpaqueBodyOverride: true,
    sessionMessages: [userMessage],
    baseSystem: [SystemPart.make("Base prompt")],
    baseMessages: llmMessages,
  })

  const byCat = new Map(estimate.categories.map((c) => [c.category, c]))
  expect(byCat.get("skills")?.estimatedTokens).toBeGreaterThan(50)
  expect(byCat.get("skills")?.items?.map((i) => i.label)).toEqual(["api-design"])
  expect(byCat.get("messages")?.estimatedTokens).toBeGreaterThan(0)
  expect(byCat.get("messages")?.estimatedTokens).toBeLessThan(byCat.get("skills")!.estimatedTokens)
  expect(byCat.get("mcpTools")?.itemCount).toBe(1)
  expect(byCat.get("mcpTools")?.items?.[0]?.label).toBe("aliased_docs_search")
  expect(byCat.get("builtinTools")?.itemCount).toBe(0)
  expect(estimate.hookModified).toBe(true)
  expect(estimate.hasOpaqueWindow).toBe(true)
})
