import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Image } from "@omnixa/core/image"
import { Location } from "@omnixa/core/location"
import { MetaAgentService } from "@omnixa/core/meta-agent/service"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { PermissionSaved } from "@omnixa/core/permission/saved"
import { SessionPermissionOverride } from "@omnixa/core/permission/session-override"
import { Project } from "@omnixa/core/project"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionAssistantSnapshot } from "@omnixa/core/session/assistant-snapshot"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionGoal } from "@omnixa/core/session/goal"
import { SessionProjector } from "@omnixa/core/session/projector"
import { ScheduleService } from "@omnixa/core/session/schedule-service"
import { ScheduleTable } from "@omnixa/core/session/schedule.sql"
import { SessionStore } from "@omnixa/core/session/store"
import { Tool } from "@omnixa/core/tool"
import { ScheduleTool } from "@omnixa/core/tool/plugin/schedule"
import { ReminderCancelTool } from "@omnixa/core/tool/reminder-cancel"
import { ReminderCreateTool } from "@omnixa/core/tool/reminder-create"
import { ReminderUpdateTool } from "@omnixa/core/tool/reminder-update"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { Schedule } from "@omnixa/schema/schedule"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { location } from "./fixture/location"
import { promptLocationNode } from "./fixture/prompt-location"
import { testEffect } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { globalProjectNode } from "./lib/project"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { ScopedGrantStore } from "@omnixa/core/grant/store"

const reminderToolsNode = makeLocationNode({
  name: "test/reminder-tools-plugin",
  layer: Layer.effectDiscard(
    Effect.all(
      [
        registerToolPlugin(ScheduleTool.Plugin),
        registerToolPlugin(ReminderCreateTool.Plugin),
        registerToolPlugin(ReminderUpdateTool.Plugin),
        registerToolPlugin(ReminderCancelTool.Plugin),
      ],
      { discard: true },
    ),
  ),
  deps: [
    Tool.node,
    ScheduleService.node,
    MetaAgentService.node,
    Permission.node,
    SessionStore.node,
    Database.node,
    Agent.node,
  ],
})

const alwaysResponder = Layer.succeed(
  ApprovalPresence.Service,
  ApprovalPresence.Service.of({
    ttlMs: 5_000,
    bindResponder: () => Effect.void,
    hasResponder: () => Effect.succeed(true),
  }),
)

const testLocation = Location.Ref.make({ directory: AbsolutePath.make("/project") })

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Global.node,
      Database.node,
      Bus.node,
      Project.node,
      SessionProjector.node,
      SessionStore.node,
      SessionComposition.node,
      Session.node,
      SessionGoal.node,
      MetaAgentService.node,
      ScheduleService.node,
      LocationServiceMap.node,
      PermissionSaved.node,
      ScopedGrantStore.node,
      SessionPermissionOverride.node,
      Permission.node,
      Tool.node,
      reminderToolsNode,
    ]),
    [
      Global.node.replace(tempGlobalLayer),
      Bus.node.replace(Bus.configured({ persist: true })),
      Project.node.replace(globalProjectNode),
      LocationServiceMap.node.replace(promptLocationNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
      ApprovalPresence.node.replace(alwaysResponder),
      Image.node.replace(imagePassthrough),
      Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location(testLocation)))),
    ],
  ),
)

const testModel = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("cpu") })

describe("Assistant reminders capability × standalone reminder_* and generic schedule tools", () => {
  it.live(
    "reminders:false blocks standalone reminder_* and schedule reminder mutations, hides reminders in list, and preserves prompt/goal schedules",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const schedules = yield* ScheduleService.Service
        const goals = yield* SessionGoal.Service
        const tools = yield* Tool.Service
        const overrides = yield* SessionPermissionOverride.Service
        const grants = yield* ScopedGrantStore.Service
        const bus = yield* Bus.Service
        const { db } = yield* Database.Service

        const askedPayloads: Permission.Request[] = []
        const askedSub = yield* bus.subscribe(Permission.Event.Asked).pipe(
          Stream.runForEach((event) =>
            Effect.sync(() => {
              askedPayloads.push(event.data)
            }),
          ),
          Effect.forkScoped,
        )

        const session = yield* sessions.create({
          location: testLocation,
          mode: "assistant",
          model: testModel,
          assistantAdoption: {
            source: "ad-hoc",
            capabilities: {
              ...AssistantPreset.defaultCapabilities,
              reminders: false,
            },
          },
        })
        expect(session.agent).toBe(Agent.ID.make("meta"))

        // Even with master override, session allow rules, and scoped grants, reminders:false must hold.
        yield* sessions.setPermissions({
          sessionID: session.id,
          permissions: [
            { action: "reminder_create", resource: "*", effect: "allow" },
            { action: "reminder_update", resource: "*", effect: "allow" },
            { action: "reminder_cancel", resource: "*", effect: "allow" },
            { action: "schedule", resource: "*", effect: "allow" },
          ],
        })
        yield* overrides.enable(session.id)
        yield* grants.issue({
          scope: { level: "session", sessionID: session.id },
          action: "schedule",
          resources: ["*"],
        })

        // Seed an existing reminder directly via ScheduleService (simulating a reminder created elsewhere)
        const seededReminder = yield* schedules.createRule(
          new Schedule.Create({
            sessionID: session.id,
            kind: "reminder",
            content: "Seeded secret reminder content",
            dueAt: Date.now() + 120_000,
            timezone: "UTC",
          }),
          Agent.ID.make("meta"),
        )

        // Seed another session's reminder to verify missing vs wrong-session parity
        const otherSession = yield* sessions.create({
          location: testLocation,
          mode: "assistant",
          model: testModel,
        })
        const otherReminder = yield* schedules.createRule(
          new Schedule.Create({
            sessionID: otherSession.id,
            kind: "reminder",
            content: "Other session reminder",
            dueAt: Date.now() + 120_000,
            timezone: "UTC",
          }),
          Agent.ID.make("meta"),
        )

        const dueFuture = Date.now() + 300_000

        // 1. Standalone reminder_create, reminder_update, reminder_cancel are denied with zero DB mutation
        const createRem = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-rem-create",
            name: "reminder_create",
            input: { content: "Blocked reminder", dueAt: dueFuture, timezone: "UTC" },
          },
        })
        expect(createRem.status).toBe("error")

        const updateRem = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-rem-update",
            name: "reminder_update",
            input: { id: seededReminder.id, content: "Mutated" },
          },
        })
        expect(updateRem.status).toBe("error")

        const cancelRem = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-rem-cancel",
            name: "reminder_cancel",
            input: { id: seededReminder.id },
          },
        })
        expect(cancelRem.status).toBe("error")

        // 2. Generic schedule tool blocks reminder create/edit/pause/resume/cancel
        const schedCreateRem = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-rem-create",
            name: "schedule",
            input: {
              action: "create",
              kind: "reminder",
              content: "Blocked via schedule",
              dueAt: dueFuture,
              timezone: "UTC",
            },
          },
        })
        expect(schedCreateRem.status).toBe("error")

        for (const action of ["edit", "pause", "resume", "cancel"] as const) {
          const res = yield* executeTool(tools, {
            sessionID: session.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: `call-sched-rem-${action}`,
              name: "schedule",
              input:
                action === "edit"
                  ? { action: "edit", scheduleID: seededReminder.id, expectedRevision: 1, content: "Tampered" }
                  : { action, scheduleID: seededReminder.id, expectedRevision: 1 },
            },
          })
          expect(res.status).toBe("error")
        }

        // Verify seeded reminder row was completely untouched in SQLite
        const rowAfter = yield* db
          .select()
          .from(ScheduleTable)
          .where(eq(ScheduleTable.id, seededReminder.id))
          .get()
          .pipe(Effect.orDie)
        expect(rowAfter?.content).toBe("Seeded secret reminder content")
        expect(rowAfter?.status).toBe("pending")
        expect(rowAfter?.revision).toBe(1)

        // Missing vs wrong-session schedule IDs return identical message without leaking existence
        const missingRes = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-missing",
            name: "schedule",
            input: { action: "cancel", scheduleID: "sch_01JMISSING000000000000", expectedRevision: 1 },
          },
        })
        const wrongSessionRes = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-wrong-session",
            name: "schedule",
            input: { action: "cancel", scheduleID: otherReminder.id, expectedRevision: 1 },
          },
        })
        expect(missingRes).toEqual(wrongSessionRes)

        // 3. Prompt and Goal schedules in the SAME session continue to work via `schedule` action
        const createdPrompt = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-prompt-create",
            name: "schedule",
            input: {
              action: "create",
              kind: "prompt",
              content: "Run daily check",
              dueAt: dueFuture,
              timezone: "UTC",
              target: { policy: "existing", sessionID: otherSession.id },
            },
          },
        })
        expect(createdPrompt.status).toBe("completed")
        if (createdPrompt.status !== "completed") throw new Error("Expected prompt schedule to succeed")
        const promptDecoded = Schema.decodeUnknownSync(ScheduleTool.Output)(createdPrompt.output)
        const promptRule = promptDecoded.data[0]
        if (!promptRule) throw new Error("Expected prompt schedule rule")
        expect(promptRule.kind).toBe("prompt")

        const savedGoal = yield* goals.set({
          sessionID: session.id,
          objective: "Track weekly review",
          conditions: [{ id: "cond-1", kind: "human_acceptance", description: "Summary written" }],
          budget: { rounds: 3 },
        })
        const createdGoal = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-goal-create",
            name: "schedule",
            input: {
              action: "create",
              kind: "goal",
              content: "Wake weekly goal",
              dueAt: dueFuture,
              timezone: "UTC",
              target: { policy: "goal", goalID: savedGoal.id },
            },
          },
        })
        expect(createdGoal.status).toBe("completed")

        // 4. `schedule` list hides `reminder` rules while keeping `prompt` and `goal` visible
        const listRes = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-list",
            name: "schedule",
            input: { action: "list" },
          },
        })
        expect(listRes.status).toBe("completed")
        if (listRes.status !== "completed") throw new Error("Expected schedule list to succeed")
        const listed = Schema.decodeUnknownSync(ScheduleTool.Output)(listRes.output)
        expect(listed.data.map((item) => item.kind).toSorted()).toEqual(["goal", "prompt"])

        // 5. Prompt schedule edit, pause, resume, and cancel all succeed
        const pausedPrompt = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-prompt-pause",
            name: "schedule",
            input: { action: "pause", scheduleID: promptRule.id, expectedRevision: promptRule.revision },
          },
        })
        expect(pausedPrompt.status).toBe("completed")
        if (pausedPrompt.status !== "completed") throw new Error("Expected pause to succeed")
        const pausedRule = Schema.decodeUnknownSync(ScheduleTool.Output)(pausedPrompt.output).data[0]
        if (!pausedRule) throw new Error("Expected paused rule")

        const resumedPrompt = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-prompt-resume",
            name: "schedule",
            input: { action: "resume", scheduleID: promptRule.id, expectedRevision: pausedRule.revision },
          },
        })
        expect(resumedPrompt.status).toBe("completed")
        if (resumedPrompt.status !== "completed") throw new Error("Expected resume to succeed")
        const resumedRule = Schema.decodeUnknownSync(ScheduleTool.Output)(resumedPrompt.output).data[0]
        if (!resumedRule) throw new Error("Expected resumed rule")

        const editedPrompt = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-prompt-edit",
            name: "schedule",
            input: {
              action: "edit",
              scheduleID: promptRule.id,
              expectedRevision: resumedRule.revision,
              content: "Updated prompt schedule",
            },
          },
        })
        expect(editedPrompt.status).toBe("completed")
        if (editedPrompt.status !== "completed") throw new Error("Expected edit to succeed")
        const editedRule = Schema.decodeUnknownSync(ScheduleTool.Output)(editedPrompt.output).data[0]
        if (!editedRule) throw new Error("Expected edited rule")

        const cancelledPrompt = yield* executeTool(tools, {
          sessionID: session.id,
          ...toolIdentity,
          agent: Agent.ID.make("meta"),
          call: {
            type: "tool-call",
            id: "call-sched-prompt-cancel",
            name: "schedule",
            input: { action: "cancel", scheduleID: promptRule.id, expectedRevision: editedRule.revision },
          },
        })
        expect(cancelledPrompt.status).toBe("completed")
        expect(askedPayloads).toHaveLength(0)
        yield* Fiber.interrupt(askedSub)

        // Snapshot summary recorded on session
        const reloadedSnapshot = yield* SessionAssistantSnapshot.read(
          db,
          session.id,
          session.assistantContract?.snapshotDigest,
        )
        expect(reloadedSnapshot?.capabilities.reminders).toBe(false)
      }),
  )
})
