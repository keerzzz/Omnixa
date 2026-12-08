import { expect } from "bun:test"
import { rm } from "node:fs/promises"
import path from "node:path"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { Plugin } from "@omnixa/core/plugin"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import { AgentAsset } from "@omnixa/schema/agent-asset"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { Schedule } from "@omnixa/schema/schedule"
import { SessionTask } from "@omnixa/schema/session-task"
import { Shell } from "@omnixa/schema/shell"
import { Hash } from "@omnixa/util/hash"
import { Clock, Context, DateTime, Effect, Exit, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it, pollWithTimeout } from "../../core/test/lib/effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"

const model = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("closure-schedule") })
const command = "bun check.mjs"
const candidate = Schema.decodeUnknownSync(AgentAsset.Candidate)({
  name: "scheduled-worker",
  relativePath: "scheduled-worker.md",
  description: "A frozen scheduled fixture worker",
  config: 'mode: primary\nsteps: 10\npermissions:\n  - action: "*"\n    resource: "*"\n    effect: allow',
  source: "SCHEDULE_AGENT_V1\nRun the requested local check and report its recorded output.\n",
})

const body = Effect.fnUntraced(function* (response: Response) {
  const value: unknown = yield* Effect.promise(() => response.json())
  expect(response.status, JSON.stringify(value)).toBe(200)
  return value
})

// A fresh fixture creates a new real global/Location graph against the same caller-owned SQLite database.
const boot = Effect.fnUntraced(function* (input: {
  directory: string
  databasePath: string
  initial?: true
  approvalRuleID?: Schedule.ID
}) {
  const scope = yield* Scope.make()
  yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void))
  const test = yield* AssetHttpFixture.setup({
    prefix: "omnixa-custom-schedule-",
    assetDirectory: ".omnixa/agents",
    files: [],
    model,
    databasePath: input.databasePath,
    ...(input.initial ? { directory: input.directory } : {}),
    ...(input.initial
      ? {
          prepare: async (directory: string) => {
            await Bun.write(path.join(directory, "input.json"), JSON.stringify({ value: 7 }))
            await Bun.write(
              path.join(directory, "check.mjs"),
              [
                'import {appendFile} from "node:fs/promises"',
                'const input = await Bun.file("input.json").json()',
                "if (!Number.isFinite(input.value)) process.exit(2)",
                'await Bun.write("output.json", JSON.stringify({doubled:input.value*2}))',
                'await appendFile("executions.txt", JSON.stringify(input)+"\\n")',
                'console.log(JSON.stringify({status:"passed",doubled:input.value*2}))',
              ].join("\n"),
            )
          },
        }
      : {}),
  }).pipe(Effect.provideService(Scope.Scope, scope))
  const local = yield* test.locations
    .contextEffect(locationRefForRoute({ directory: input.directory }))
    .pipe(Effect.provideService(Scope.Scope, scope))
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(local))
  yield* useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(model.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
    },
  ]).pipe(Effect.provideContext(local))
  yield* Context.get(local, Model.Service).transform((editor) => editor.default.set(model.providerID, model.id))
  const approvalRuleIDs = new Set(input.approvalRuleID ? [input.approvalRuleID] : [])
  const approvals: Permission.Request[] = []
  const permissions = Context.get(local, Permission.Service)
  yield* test.approvalPresence
    .bindResponder({ location: locationRefForRoute({ directory: input.directory }), custom: true })
    .pipe(Effect.provideService(Scope.Scope, scope))
  yield* test.bus.subscribe(Permission.Event.Asked).pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        const runs = (yield* Effect.forEach([...approvalRuleIDs], (ruleID) => test.schedules.runs(ruleID))).flat()
        const operations = yield* Effect.forEach(
          runs.filter((run) => run.sourceSettlement === "pending"),
          (run) =>
            test.tasks
              .operation({ sessionID: run.sessionID, operationID: run.operationID })
              .pipe(Effect.map((operation) => ({ run, operation }))),
        )
        if (
          !operations.some(
            ({ run, operation }) =>
              operation?.targetSessionID === event.data.sessionID &&
              operation.source.type === "schedule_occurrence" &&
              operation.source.scheduleID === run.scheduleID &&
              operation.source.occurrenceID === run.id,
          )
        )
          return
        approvals.push(event.data)
        yield* permissions.reply({ requestID: event.data.id, reply: "once" })
      }),
    ),
    Effect.forkIn(scope, { startImmediately: true }),
  )
  const responses: TestLLM.Response[] = []
  yield* test.llm.serve((request) => {
    if (request.tools.length === 0 && request.generation?.maxTokens === undefined)
      return TestLLM.text("Scheduled work", "title")
    if (JSON.stringify(request.system).includes("You are Omnixa Meta Agent."))
      return TestLLM.text("The durable scheduled result is recorded.", "coordinator")
    return responses.shift() ?? Stream.die(new Error("Unexpected scheduled worker model request"))
  })
  return {
    ...test,
    directory: input.directory,
    local,
    responses,
    approvalRuleIDs,
    approvals,
    core: yield* test.scheduleExecution.makeCore(),
    request: (route: string, options: Parameters<typeof test.request>[1] = {}) =>
      test.request(route, { ...options, directory: input.directory }),
    stop: Scope.close(scope, Exit.void),
  }
})
type Fixture = Effect.Success<ReturnType<typeof boot>>

const save = Effect.fnUntraced(function* (test: Fixture) {
  const coordinator = yield* test.sessions.create({
    title: "P1 Schedule coordinator",
    mode: "work",
    agent: Agent.ID.make("meta"),
    model,
    location: locationRefForRoute({ directory: test.directory }),
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  const agent = Schema.decodeUnknownSync(AgentAsset.ApplyResult)(
    yield* body(
      yield* test.request(`/session/${coordinator.id}/agent-asset/apply`, {
        body: { candidate: Schema.encodeSync(AgentAsset.Candidate)(candidate), overwrite: false },
      }),
    ),
  ).asset
  const profile = Schema.decodeUnknownSync(CustomProfile.Info)(
    yield* body(
      yield* test.request("/custom-profile/apply", {
        body: {
          candidate: {
            name: "Scheduled fixture",
            relativePath: "scheduled.yaml",
            description: "Frozen P1 controlled schedule",
            profile: CustomProfile.decodeProfile({
              kind: "custom-profile",
              name: "Scheduled fixture",
              description: "Frozen P1 controlled schedule",
              root: {
                source: "asset",
                kind: "agent",
                id: agent.name,
                relativePath: agent.relativePath,
                revision: agent.revision,
              },
              agents: [],
              bindings: {},
              presentation: "native",
              requestedCapabilities: [],
            }),
          },
          overwrite: false,
        },
      }),
    ),
  )
  const composition = new Composition.ProfileInput({
    source: "profile",
    profilePath: profile.relativePath,
    profileRevision: Composition.Revision.make(profile.revision),
  })
  const plan = Schema.decodeUnknownSync(Composition.Plan)(
    yield* body(yield* test.request("/custom-composition/plan", { body: composition })),
  )
  expect(plan.valid).toBe(true)
  return {
    agent,
    profile,
    composition,
    plan,
    coordinator,
    agentText: yield* Effect.promise(() =>
      Bun.file(path.join(test.directory, ".omnixa/agents", agent.relativePath)).text(),
    ),
    profileText: yield* Effect.promise(() =>
      Bun.file(path.join(test.directory, ".omnixa/custom-profiles", profile.relativePath)).text(),
    ),
  }
})

const create = Effect.fnUntraced(function* (
  test: Fixture,
  saved: Effect.Success<ReturnType<typeof save>>,
  policy: "existing" | "new_once" | "new",
) {
  const target =
    policy === "existing"
      ? new Schedule.ExistingTarget({
          policy,
          sessionID: Schema.decodeUnknownSync(Composition.StartResponse)(
            yield* body(
              yield* test.request("/custom-composition/adopt", {
                body: {
                  sessionID: Session.ID.create(),
                  composition: saved.composition,
                  expectedPlanDigest: saved.plan.digest,
                  adoption: saved.plan.adoption,
                  model,
                },
              }),
            ),
          ).session.id,
        })
      : {
          policy,
          template: new SessionTask.OperationNewRootTarget({
            type: "new_root",
            mode: "custom",
            model,
            composition: saved.composition,
            expectedPlanDigest: saved.plan.digest,
          }),
        }
  const rule = yield* test.scheduleExecution.create(
    Schema.decodeUnknownSync(Schedule.Create)({
      sessionID: saved.coordinator.id,
      clientIntentID: `p1-${policy}`,
      kind: "prompt",
      content: "Run the local scheduled check",
      timezone: "UTC",
      recurrence: { cron: "* * * * *", enabled: true, timezone: "UTC" },
      target,
      executionPolicy: {
        delivery: "queue",
        missed: "catch_up",
        acceptance: [{ kind: "command", claim: "Check current local input", command, cwd: "." }],
      },
    }),
  )
  test.approvalRuleIDs.add(rule.id)
  return rule
})

const tick = Effect.fnUntraced(function* (test: Fixture, time: number, execute: boolean) {
  if (execute)
    test.responses.push(
      TestLLM.tool("scheduled-check", "shell", { command, workdir: ".", timeout: 10_000 }),
      TestLLM.text("The local command completed.", "done"),
    )
  yield* test.core.arm(time)
  yield* test.core.tick(time)
})

const settled = Effect.fnUntraced(function* (
  test: Fixture,
  rule: Schedule.Rule,
  count: number,
  liveClock: Clock.Clock,
) {
  const run = yield* pollWithTimeout(
    test.schedules
      .runs(rule.id)
      .pipe(
        Effect.map((runs) =>
          runs.length === count &&
          runs[0] &&
          runs[0].sourceSettlement !== "pending" &&
          ["completed", "failed", "blocked"].includes(runs[0].status)
            ? runs[0]
            : undefined,
        ),
      ),
    "The controlled Custom schedule did not settle",
    "20 seconds",
  ).pipe(
    Effect.provideService(Clock.Clock, liveClock),
    Effect.tapError((error) =>
      Effect.gen(function* () {
        if (error.message !== "The controlled Custom schedule did not settle") return
        const current = yield* test.schedules.getRule(rule.id)
        const runs = yield* test.schedules.runs(rule.id)
        const operations = yield* test.tasks.operations({ sessionID: rule.sessionID })
        console.error(
          "CLOSURE_SCHEDULE_SETTLE_TIMEOUT_EVIDENCE " +
            JSON.stringify({
              scenario: "P1",
              policy: rule.target?.policy,
              expectedCount: count,
              actualCount: runs.length,
              at: (yield* DateTime.nowAsDate).getTime(),
              error: error.message,
              rule: current ? Schema.encodeSync(Schedule.Rule)(current) : null,
              runs: runs.map((run) => Schema.encodeSync(Schedule.Occurrence)(run)),
              operations: operations.map((operation) => Schema.encodeSync(SessionTask.OperationInfo)(operation)),
              jobs: runs.map((run) => ({
                occurrenceID: run.id,
                prepareJobIDPrefix: `schedule.prepare:${run.id}:`,
                observeJobID: `schedule.observe:${run.id}`,
                operationPrepareJobID: `task.operation.prepare:${run.sessionID}:${run.operationID}`,
                operationResultJobID: `task.operation.result:${run.sessionID}:${run.operationID}`,
                registryRead: false,
              })),
            }),
        )
      }),
    ),
  )
  const operation = Schema.decodeUnknownSync(SessionTask.OperationInfo)(
    yield* body(yield* test.request(`/session/${rule.sessionID}/task/operations/${run.operationID}`)),
  )
  expect(operation.source).toMatchObject({ type: "schedule_occurrence", scheduleID: rule.id, occurrenceID: run.id })
  expect(operation.source).not.toHaveProperty("messageID")
  expect(operation.request.inputID).toBe(run.inputID)
  expect(operation.request.acceptance).toEqual(run.snapshot.executionPolicy.acceptance)
  expect(operation.result).toEqual(run.result)
  expect(
    (yield* test.sessions.reconcileTaskOperation({ sessionID: rule.sessionID, operationID: run.operationID }))?.result,
  ).toEqual(operation.result)
  return {
    run,
    operation,
    approvals: test.approvals.filter((approval) => approval.sessionID === operation.targetSessionID),
  }
})

const assertExecuted = Effect.fnUntraced(function* (
  test: Fixture,
  result: Effect.Success<ReturnType<typeof settled>>,
  digest: Composition.Digest,
) {
  expect(result.run.status, JSON.stringify({ run: result.run, operation: result.operation })).toBe("completed")
  expect(result.operation.phase).toBe("settled")
  expect(result.operation.sourceSettlement).toBe("settled")
  expect(result.operation.result?.verification).toMatchObject({ status: "passed", compositionDigest: digest })
  const source = result.operation.result?.verification?.claims[0]?.source
  if (!source) throw new Error("Scheduled command has no real tool source")
  const session = yield* test.sessions.get(source.sessionID)
  expect(session).toMatchObject({ mode: "custom", location: locationRefForRoute({ directory: test.directory }) })
  expect(session.parentID).toBeUndefined()
  expect(session.attended).not.toBe(false)
  expect(
    result.approvals.some(
      (approval) =>
        approval.source?.type === "tool" &&
        approval.source.messageID === source.messageID &&
        approval.source.id === source.id,
    ),
  ).toBe(true)
  expect(yield* Context.get(test.local, Permission.Service).forSession(source.sessionID)).toEqual([])
  const assistant = (yield* test.sessions.context(source.sessionID)).find(
    (message) => message.type === "assistant" && message.id === source.messageID,
  )
  const tool =
    assistant?.type === "assistant"
      ? assistant.content.find((part) => part.type === "tool" && part.id === source.id)
      : undefined
  if (!tool || tool.type !== "tool" || tool.state.status !== "completed")
    throw new Error("The persisted scheduled command tool is missing")
  expect(tool.executed).toBe(false)
  expect(Schema.decodeUnknownSync(Shell.CommandResult)(tool.state.metadata?.commandResult)).toMatchObject({
    command,
    cwd: test.directory,
    exit: 0,
  })
  expect((yield* test.compositions.get(source.sessionID)).digest).toBe(digest)
  return source.sessionID
})

const report = Effect.fnUntraced(function* (
  test: Fixture,
  policy: string,
  results: Effect.Success<ReturnType<typeof settled>>[],
) {
  const executions = yield* Effect.promise(() => Bun.file(path.join(test.directory, "executions.txt")).text())
  console.info(
    "CLOSURE_SCHEDULE_EVIDENCE " +
      JSON.stringify({
        scenario: "P1",
        policy,
        results: results.map((result) => ({
          occurrence: Schema.encodeSync(Schedule.Occurrence)(result.run),
          operation: Schema.encodeSync(SessionTask.OperationInfo)(result.operation),
          approvals: result.approvals.map((approval) => ({
            request: Schema.encodeSync(Permission.Request)(approval),
            reply: "once",
          })),
        })),
        executions,
        executionsDigest: Hash.sha256(Buffer.from(executions)),
        output: yield* Effect.promise(() => Bun.file(path.join(test.directory, "output.json")).json()),
      }),
  )
})

for (const policy of ["existing", "new_once"] as const) {
  it.live(
    `P1 ${policy} preserves Custom after source changes, pause/resume and three SQLite runtime restarts`,
    () =>
      withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
        Effect.gen(function* () {
          const liveClock = yield* Clock.Clock
          const clock = yield* TestClock.make()
          yield* clock.setTime(Date.now())
          const temporary = yield* tmpdirScoped("omnixa-p1-schedule-")
          const input = {
            directory: path.join(temporary.path, "project"),
            databasePath: path.join(temporary.path, "schedule.db"),
          }
          yield* Effect.gen(function* () {
            const first = yield* boot({ ...input, initial: true })
            const saved = yield* save(first)
            const rule = yield* create(first, saved, policy)
            if (!rule.nextDueAt) throw new Error("Missing controlled first due time")
            yield* tick(first, rule.nextDueAt - 1, false)
            expect(yield* first.schedules.runs(rule.id)).toEqual([])
            yield* clock.setTime(rule.nextDueAt)
            yield* tick(first, rule.nextDueAt, true)
            const initial = yield* settled(first, rule, 1, liveClock)
            const target = yield* assertExecuted(first, initial, saved.plan.digest)
            expect(yield* Effect.promise(() => Bun.file(path.join(input.directory, "output.json")).json())).toEqual({
              doubled: 14,
            })
            const current = yield* first.schedules.getRule(rule.id)
            if (!current) throw new Error("Missing current rule")
            const paused = yield* first.schedules.pauseRule(rule.id, current.revision)
            yield* clock.setTime(rule.nextDueAt + 180_000)
            yield* tick(first, rule.nextDueAt + 180_000, false)
            expect(yield* first.schedules.runs(rule.id)).toHaveLength(1)
            const changed = Schema.decodeUnknownSync(AgentAsset.ApplyResult)(
              yield* body(
                yield* first.request(`/session/${saved.coordinator.id}/agent-asset/apply`, {
                  body: {
                    candidate: {
                      ...candidate,
                      source: candidate.source.replace("SCHEDULE_AGENT_V1", "SCHEDULE_AGENT_V2"),
                    },
                    baseRevision: saved.agent.revision,
                    overwrite: true,
                  },
                }),
              ),
            ).asset
            expect(changed.revision).not.toBe(saved.agent.revision)
            yield* Effect.promise(() =>
              rm(path.join(input.directory, ".omnixa/custom-profiles", saved.profile.relativePath)),
            )
            yield* first.sessions.wait(saved.coordinator.id)
            yield* first.stop
            yield* clock.setTime(rule.nextDueAt + 300_000)
            const second = yield* boot({ ...input, approvalRuleID: rule.id })
            expect(yield* second.schedules.getRule(rule.id)).toEqual(paused)
            expect((yield* second.schedules.runs(rule.id))[0]).toEqual(initial.run)
            expect((yield* second.compositions.get(target)).digest).toBe(saved.plan.digest)
            yield* second.scheduleExecution.recover()
            yield* tick(second, (yield* DateTime.nowAsDate).getTime(), false)
            yield* clock.setTime(rule.nextDueAt + 600_000)
            yield* tick(second, (yield* DateTime.nowAsDate).getTime(), false)
            const pausedAfter = yield* second.schedules.getRule(rule.id)
            if (!pausedAfter) throw new Error("Missing paused rule after SQLite runtime restart")
            expect(pausedAfter).toEqual(paused)
            expect(yield* second.schedules.runs(rule.id)).toEqual([initial.run])
            expect(yield* second.llm.requests()).toEqual([])
            expect(second.approvals).toEqual([])
            expect(
              (yield* Effect.promise(() => Bun.file(path.join(input.directory, "executions.txt")).text()))
                .trim()
                .split("\n"),
            ).toHaveLength(1)
            console.info(
              "CLOSURE_SCHEDULE_PAUSE_EVIDENCE " +
                JSON.stringify({
                  scenario: "P1",
                  policy,
                  beforeRestart: Schema.encodeSync(Schedule.Rule)(paused),
                  afterRestart: Schema.encodeSync(Schedule.Rule)(pausedAfter),
                  at: (yield* DateTime.nowAsDate).getTime(),
                  occurrenceIDs: (yield* second.schedules.runs(rule.id)).map((run) => run.id),
                  modelRequests: (yield* second.llm.requests()).length,
                  approvals: second.approvals.length,
                }),
            )
            const resumed = yield* second.schedules.resumeRule(rule.id, paused.revision)
            expect(resumed.status).toBe("pending")
            if (!resumed.nextDueAt) throw new Error("Missing resumed due time")
            yield* Effect.promise(() =>
              Bun.write(path.join(input.directory, "input.json"), JSON.stringify({ value: 11 })),
            )
            yield* second.sessions.wait(saved.coordinator.id)
            yield* second.stop
            yield* clock.setTime(resumed.nextDueAt + 60_000)
            const third = yield* boot({ ...input, approvalRuleID: rule.id })
            expect(yield* third.schedules.getRule(rule.id)).toEqual(resumed)
            expect(yield* third.schedules.runs(rule.id)).toEqual([initial.run])
            yield* third.scheduleExecution.recover()
            yield* tick(third, (yield* DateTime.nowAsDate).getTime(), true)
            const resumedRun = yield* settled(third, rule, 2, liveClock)
            expect(yield* assertExecuted(third, resumedRun, saved.plan.digest)).toBe(target)
            expect(resumedRun.run.caughtUp).toBe(true)
            expect(resumedRun.run.inputID).not.toBe(initial.run.inputID)
            expect(resumedRun.run.operationID).not.toBe(initial.run.operationID)
            const requests = (yield* third.llm.requests()).map((request) => JSON.stringify(request.system))
            expect(requests.some((request) => request.includes("SCHEDULE_AGENT_V1"))).toBe(true)
            expect(requests.some((request) => request.includes("SCHEDULE_AGENT_V2"))).toBe(false)
            expect(yield* Effect.promise(() => Bun.file(path.join(input.directory, "output.json")).json())).toEqual({
              doubled: 22,
            })
            yield* third.sessions.wait(saved.coordinator.id)
            yield* third.stop
            const fourth = yield* boot({ ...input, approvalRuleID: rule.id })
            yield* fourth.scheduleExecution.recover()
            yield* tick(fourth, (yield* DateTime.nowAsDate).getTime(), false)
            expect(yield* fourth.schedules.runs(rule.id)).toHaveLength(2)
            expect((yield* fourth.sessions.get(target)).mode).toBe("custom")
            expect((yield* fourth.compositions.get(target)).digest).toBe(saved.plan.digest)
            expect((yield* fourth.llm.requests()).length).toBe(0)
            yield* report(fourth, policy, [initial, resumedRun])
          }).pipe(Effect.provideService(Clock.Clock, clock))
        }),
      ),
    90_000,
  )
}

it.live(
  "P1 new adopts each occurrence and reports changed and missing sources instead of reusing an old success",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const liveClock = yield* Clock.Clock
        const clock = yield* TestClock.make()
        yield* clock.setTime(Date.now())
        const temporary = yield* tmpdirScoped("omnixa-p1-new-")
        const input = {
          directory: path.join(temporary.path, "project"),
          databasePath: path.join(temporary.path, "schedule.db"),
          initial: true as const,
        }
        yield* Effect.gen(function* () {
          const test = yield* boot(input)
          const saved = yield* save(test)
          const rule = yield* create(test, saved, "new")
          const next = Effect.gen(function* () {
            const current = yield* test.schedules.getRule(rule.id)
            if (!current?.nextDueAt) throw new Error("Missing next new-root due time")
            yield* clock.setTime(current.nextDueAt)
            return current.nextDueAt
          })
          yield* tick(test, yield* next, true)
          const first = yield* settled(test, rule, 1, liveClock)
          const firstTarget = yield* assertExecuted(test, first, saved.plan.digest)
          yield* tick(test, yield* next, true)
          const second = yield* settled(test, rule, 2, liveClock)
          expect(yield* assertExecuted(test, second, saved.plan.digest)).not.toBe(firstTarget)
          const sessions = (yield* test.sessions.list()).data.map((session) => session.id).sort()
          const changed = Schema.decodeUnknownSync(AgentAsset.ApplyResult)(
            yield* body(
              yield* test.request(`/session/${saved.coordinator.id}/agent-asset/apply`, {
                body: {
                  candidate: {
                    ...candidate,
                    source: candidate.source.replace("SCHEDULE_AGENT_V1", "SCHEDULE_AGENT_V2"),
                  },
                  baseRevision: saved.agent.revision,
                  overwrite: true,
                },
              }),
            ),
          ).asset
          expect(changed.revision).not.toBe(saved.agent.revision)
          yield* tick(test, yield* next, false)
          const mismatch = yield* settled(test, rule, 3, liveClock)
          expect(mismatch.run.status).toBe("failed")
          expect(mismatch.run.error?.message).toMatch(/revision|changed|conflict|composition/i)
          expect(mismatch.operation).toMatchObject({ phase: "failed", sourceSettlement: "settled" })
          expect(mismatch.operation.admission).toBeUndefined()
          expect(mismatch.run.admission).toBeUndefined()
          expect(mismatch.operation.result?.text).toBe(mismatch.operation.error?.message)
          expect(mismatch.operation.result?.messageIDs).toBeUndefined()
          expect(mismatch.operation.result?.resultEventID).toBeUndefined()
          expect(mismatch.operation.result?.verification).toBeUndefined()
          expect(mismatch.operation.result?.digest).not.toBe(second.operation.result?.digest)
          expect((yield* test.sessions.list()).data.map((session) => session.id).sort()).toEqual(sessions)
          yield* Effect.promise(() =>
            rm(path.join(input.directory, ".omnixa/custom-profiles", saved.profile.relativePath)),
          )
          {
            const { CustomProfile } = yield* Effect.promise(() => import("@omnixa/core/custom-profile"))
            const profiles = Context.get(test.local, CustomProfile.Service)
            yield* profiles.reload()
          }
          const missingPlan = Schema.decodeUnknownSync(Composition.Plan)(
            yield* body(yield* test.request("/custom-composition/plan", { body: saved.composition })),
          )
          expect(missingPlan.valid).toBe(false)
          expect(missingPlan.diagnostics.map((diagnostic) => diagnostic.code)).toContain("profile_not_found")
          yield* tick(test, yield* next, false)
          const missing = yield* settled(test, rule, 4, liveClock)
          expect(missing.run.status).toBe("failed")
          expect(missing.run.error?.message).toMatch(/missing|not found|profile|composition/i)
          expect(missing.operation).toMatchObject({ phase: "failed", sourceSettlement: "settled" })
          expect(missing.operation.admission).toBeUndefined()
          expect(missing.run.admission).toBeUndefined()
          expect(missing.operation.result?.text).toBe(missing.operation.error?.message)
          expect(missing.operation.result?.messageIDs).toBeUndefined()
          expect(missing.operation.result?.resultEventID).toBeUndefined()
          expect(missing.operation.result?.verification).toBeUndefined()
          expect(missing.operation.result?.digest).not.toBe(second.operation.result?.digest)
          expect((yield* test.sessions.list()).data.map((session) => session.id).sort()).toEqual(sessions)
          yield* Effect.promise(() =>
            Promise.all([
              Bun.write(path.join(input.directory, ".omnixa/agents", saved.agent.relativePath), saved.agentText),
              Bun.write(
                path.join(input.directory, ".omnixa/custom-profiles", saved.profile.relativePath),
                saved.profileText,
              ),
              Bun.write(path.join(input.directory, "input.json"), JSON.stringify({ value: 13 })),
            ]),
          )
          {
            const { AgentAsset } = yield* Effect.promise(() => import("@omnixa/core/agent-asset"))
            const { CustomProfile } = yield* Effect.promise(() => import("@omnixa/core/custom-profile"))
            const assets = Context.get(test.local, AgentAsset.Service)
            const profiles = Context.get(test.local, CustomProfile.Service)
            yield* assets.reload()
            yield* profiles.reload()
            expect((yield* assets.getByPath(saved.agent.relativePath)).revision).toBe(saved.agent.revision)
            expect((yield* profiles.getByPath(saved.profile.relativePath)).revision).toBe(saved.profile.revision)
          }
          const restoredPlan = Schema.decodeUnknownSync(Composition.Plan)(
            yield* body(yield* test.request("/custom-composition/plan", { body: saved.composition })),
          )
          expect(restoredPlan.valid, JSON.stringify(restoredPlan.diagnostics)).toBe(true)
          expect(restoredPlan.digest).toBe(saved.plan.digest)
          yield* tick(test, yield* next, true)
          const recovered = yield* settled(test, rule, 5, liveClock)
          expect(yield* assertExecuted(test, recovered, saved.plan.digest)).not.toBe(firstTarget)
          expect((yield* test.compositions.get(firstTarget)).digest).toBe(saved.plan.digest)
          expect(
            (yield* Effect.promise(() => Bun.file(path.join(input.directory, "executions.txt")).text()))
              .trim()
              .split("\n"),
          ).toHaveLength(3)
          yield* report(test, "new", [first, second, mismatch, missing, recovered])
        }).pipe(Effect.provideService(Clock.Clock, clock))
      }),
    ),
  90_000,
)
