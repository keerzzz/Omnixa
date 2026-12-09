export * as ScheduleTool from "./schedule.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Option, Schema, SchemaGetter } from "effect"
import { Agent } from "@omnixa/schema/agent"
import { Location } from "@omnixa/schema/location"
import { MetaAgent } from "@omnixa/schema/meta-agent"
import { Model } from "@omnixa/schema/model"
import { ProductMode } from "@omnixa/schema/product-mode"
import { Schedule } from "@omnixa/schema/schedule"
import { optional, PositiveInt } from "@omnixa/schema/schema"
import { SessionID } from "@omnixa/schema/session-id"
import { SessionTask } from "@omnixa/schema/session-task"
import { Database } from "../../database/database.js"
import { MetaAgentService } from "../../meta-agent/service.js"
import { Permission } from "../../permission.js"
import { SessionAssistantSnapshot } from "../../session/assistant-snapshot.js"
import { ScheduleService } from "../../session/schedule-service.js"
import { serializedSelection } from "../../session/session.js"
import { SessionStore } from "../../session/store.js"

export const name = "schedule"

const CoercedPositiveInt = Schema.Union([
  PositiveInt,
  Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
    Schema.decodeTo(PositiveInt, {
      decode: SchemaGetter.transform((value) => Number(value)),
      encode: SchemaGetter.transform((value) => String(value)),
    }),
  ),
])

const CoercedBoolean = Schema.Union([
  Schema.Boolean,
  Schema.Literals(["true", "false"]).pipe(
    Schema.decodeTo(Schema.Boolean, {
      decode: SchemaGetter.transform((value) => value === "true"),
      encode: SchemaGetter.transform((value): "true" | "false" => (value ? "true" : "false")),
    }),
  ),
])

const ToolRecurrence = Schema.Struct({
  cron: Schema.String.annotate({ description: "5-field cron expression (e.g. '0 9 * * 1-5')." }),
  timezone: optional(Schema.String).annotate({ description: "Optional IANA timezone override for the cron schedule." }),
  enabled: CoercedBoolean.annotate({ description: "Whether recurring execution is active." }),
})

const ToolNewRootTemplate = Schema.Struct({
  type: Schema.Literal("new_root"),
  mode: ProductMode.ID,
  location: optional(Location.Ref),
  agent: optional(Agent.ID),
  model: optional(Model.Selection),
  executorPreference: optional(MetaAgent.ExecutorPreference),
  composition: SessionTask.OperationNewRootTarget.fields.composition,
  expectedPlanDigest: SessionTask.OperationNewRootTarget.fields.expectedPlanDigest,
  title: optional(Schema.String),
})

const ToolTarget = Schema.Union([
  Schema.Struct({
    policy: Schema.Literal("existing"),
    sessionID: SessionID,
  }),
  Schema.Struct({
    policy: Schema.Literal("new_once"),
    template: ToolNewRootTemplate,
  }),
  Schema.Struct({
    policy: Schema.Literal("new"),
    template: ToolNewRootTemplate,
  }),
  Schema.Struct({
    policy: Schema.Literal("goal"),
    goalID: Schema.String,
    resumeAuthorization: optional(Schedule.GoalResumeAuthorization),
  }),
])

type ToolTargetValue = typeof ToolTarget.Type

function toPublicTarget(target: ToolTargetValue | undefined, currentSessionID: SessionID, kind?: Schedule.Kind) {
  if (!target) return undefined
  if (kind === "reminder" && target.policy === "existing" && target.sessionID === currentSessionID) return undefined
  if (target.policy === "existing") return new Schedule.ExistingTarget(target)
  if (target.policy === "goal") return new Schedule.GoalTarget(target)
  const template = new SessionTask.OperationNewRootTarget(target.template)
  if (target.policy === "new_once") return new Schedule.NewOnceTarget({ policy: "new_once", template })
  return new Schedule.NewTarget({ policy: "new", template })
}

export const Input = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({
    action: Schema.Literal("create"),
    kind: Schedule.Create.fields.kind.annotate({
      description:
        "'reminder' notifies this Session without running a model; 'prompt' dispatches work; 'goal' wakes a Goal.",
    }),
    content: Schedule.Create.fields.content.annotate({
      description: "Reminder text or prompt content to deliver when due.",
    }),
    dueAt: optional(CoercedPositiveInt).annotate({
      description:
        "Absolute Unix timestamp in milliseconds (number, e.g. Date.now() + 120000). Required for one-shot rules.",
    }),
    recurrence: optional(ToolRecurrence).annotate({
      description: "Omit completely for one-shot reminders or prompts. Provide only for recurring cron schedules.",
    }),
    timezone: Schedule.Create.fields.timezone.annotate({
      description: "Named IANA timezone (e.g. 'Asia/Shanghai' or 'UTC').",
    }),
    target: optional(ToolTarget).annotate({
      description:
        "MUST be omitted when kind is 'reminder'. Required only when kind is 'prompt' ('existing' | 'new_once' | 'new') or 'goal' ('goal').",
    }),
    executionPolicy: Schedule.Create.fields.executionPolicy,
    clientIntentID: Schedule.Create.fields.clientIntentID,
  }),
  Schema.Struct({
    action: Schema.Literal("edit"),
    scheduleID: Schedule.ID,
    expectedRevision: CoercedPositiveInt,
    content: Schedule.Edit.fields.content,
    dueAt: optional(CoercedPositiveInt),
    recurrence: optional(Schema.NullOr(ToolRecurrence)),
    timezone: Schedule.Edit.fields.timezone,
    target: optional(ToolTarget),
    executionPolicy: Schedule.Edit.fields.executionPolicy,
    clientIntentID: Schedule.Edit.fields.clientIntentID,
  }),
  Schema.Struct({
    action: Schema.Literals(["pause", "resume", "cancel"]),
    scheduleID: Schedule.ID,
    expectedRevision: CoercedPositiveInt,
  }),
])
export const Output = Schema.Struct({ data: Schema.Array(Schedule.Rule) })

export const Plugin = {
  id: "omnixa.tool.schedule",
  effect: Effect.fn("ScheduleTool.Plugin")(function* (ctx: Context) {
    const schedules = yield* ScheduleService.Service
    const metas = yield* MetaAgentService.Service
    const permission = yield* Permission.Service
    const sessions = yield* SessionStore.Service
    const dbOpt = yield* Effect.serviceOption(Database.Service)

    const assertSchedule = (
      context: {
        readonly sessionID: SessionID
        readonly agent: Agent.ID
        readonly messageID: Permission.ToolSource["messageID"]
        readonly id: string
      },
      scheduleKind?: Schedule.Kind,
    ) =>
      permission.assert(
        Permission.withInternal(
          {
            action: name,
            resources: [context.sessionID],
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool", messageID: context.messageID, id: context.id },
          },
          scheduleKind !== undefined ? { kind: "schedule", scheduleKind } : undefined,
        ),
      )

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          input: Input,
          output: Output,
          description:
            "Manage this Meta Session's one-shot or recurring schedules. For a one-shot reminder in this Session, set action='create', kind='reminder', content, dueAt (epoch milliseconds number), and timezone (IANA name), and omit recurrence and target completely. Use prompt (with target policy 'existing', 'new_once', or 'new') to queue work in an existing/new independent Session, or goal (with target policy 'goal') to wake a saved Goal. List first to obtain expectedRevision before editing, pausing, resuming, or cancelling. The server timer runs independently of open views.",
          execute: (input, context) =>
            Effect.gen(function* () {
              const capability = yield* metas.assertCoordination(context.sessionID, {
                agent: context.agent,
                tool: name,
              })
              if (input.action === "list") {
                yield* assertSchedule(context)
              }
              if (input.action === "create") {
                yield* assertSchedule(context, input.kind)
              }
              if (input.action !== "list" && input.action !== "create") {
                const meta = yield* schedules.getRuleMeta(input.scheduleID)
                if (meta?.sessionID !== context.sessionID)
                  return yield* new ToolFailure({ message: "Schedule does not belong to this Session" })
                yield* assertSchedule(context, meta.kind)
              }
              const data = yield* serializedSelection(
                context.sessionID,
                Effect.gen(function* () {
                  yield* metas.assertCoordination(context.sessionID, {
                    agent: context.agent,
                    selection: capability.selection,
                    tool: name,
                  })
                  if (input.action === "list") {
                    const listed = yield* schedules.listRules(context.sessionID)
                    const session = yield* sessions.get(context.sessionID)
                    if (session?.mode !== "assistant" || Option.isNone(dbOpt)) return listed
                    const snapshot = yield* SessionAssistantSnapshot.readEffective(
                      dbOpt.value.db,
                      session,
                      sessions.get,
                    )
                    if (snapshot?.capabilities.reminders === false) {
                      return listed.filter((rule) => rule.kind !== "reminder")
                    }
                    return listed
                  }
                  if (input.action === "create") {
                    const recurrence =
                      input.recurrence?.enabled === false && input.dueAt !== undefined ? undefined : input.recurrence
                    return [
                      yield* schedules.createRule(
                        new Schedule.Create({
                          sessionID: context.sessionID,
                          kind: input.kind,
                          content: input.content,
                          dueAt: input.dueAt,
                          recurrence,
                          timezone: input.timezone,
                          target: toPublicTarget(input.target, context.sessionID, input.kind),
                          executionPolicy: input.executionPolicy,
                          clientIntentID: input.clientIntentID,
                        }),
                        context.agent,
                        { messageID: context.messageID, id: context.id },
                      ),
                    ]
                  }
                  const ruleMeta = yield* schedules.getRuleMeta(input.scheduleID)
                  if (ruleMeta?.sessionID !== context.sessionID)
                    return yield* new ToolFailure({ message: "Schedule does not belong to this Session" })
                  if (input.action === "edit")
                    return [
                      yield* schedules.editRule(
                        input.scheduleID,
                        new Schedule.Edit({
                          expectedRevision: input.expectedRevision,
                          content: input.content,
                          dueAt: input.dueAt,
                          recurrence: input.recurrence,
                          timezone: input.timezone,
                          target: toPublicTarget(input.target, context.sessionID, ruleMeta.kind),
                          executionPolicy: input.executionPolicy,
                          clientIntentID: input.clientIntentID,
                        }),
                      ),
                    ]
                  if (input.action === "pause")
                    return [yield* schedules.pauseRule(input.scheduleID, input.expectedRevision)]
                  if (input.action === "cancel")
                    return [yield* schedules.cancelRule(input.scheduleID, input.expectedRevision)]
                  return [yield* schedules.resumeRule(input.scheduleID, input.expectedRevision)]
                }),
              )
              const output = { data }
              return { output, content: JSON.stringify(Schema.encodeSync(Output)(output)) }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error }))),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
