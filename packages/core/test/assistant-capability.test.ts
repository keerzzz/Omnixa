import fs from "fs/promises"
import path from "path"
import { describe, expect, test } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect, Fiber, Layer, Queue, Schema, Stream } from "effect"
import { ToolFailure } from "@omnixa/ai"
import { Agent } from "@omnixa/core/agent"
import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { ScopedGrantStore } from "@omnixa/core/grant/store"
import { Instance } from "@omnixa/core/instance"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { MetaAgentService } from "@omnixa/core/meta-agent/service"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { PermissionEffective } from "@omnixa/core/permission/effective"
import { PermissionSaved } from "@omnixa/core/permission/saved"
import { SessionPermissionOverride } from "@omnixa/core/permission/session-override"
import { Plugin } from "@omnixa/core/plugin"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Project } from "@omnixa/core/project"
import { Provider } from "@omnixa/core/provider"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionContext } from "@omnixa/core/session/context"
import { SessionExecution } from "@omnixa/core/session/execution"
import { KBService } from "@omnixa/core/session/kb-service"
import { KBNoteTable } from "@omnixa/core/session/kb.sql"
import { PersonalMemory } from "@omnixa/core/session/personal-memory"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionAssistantSnapshotTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { Skill } from "@omnixa/core/skill"
import { SkillAsset } from "@omnixa/core/skill-asset"
import { Tool } from "@omnixa/core/tool"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { Composition } from "@omnixa/schema/composition"
import { KBNote } from "@omnixa/schema/kb-note"
import { SessionEvent } from "@omnixa/schema/session-event"
import { SessionMessage } from "@omnixa/schema/session-message"
import { SessionSchema } from "@omnixa/core/session/schema"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { tempGlobalLayer } from "./fixture/global"
import { isolatedLocation } from "./fixture/isolated-location"
import { useOfflineCatalog } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { globalProjectNode } from "./lib/project"
import { executeTool, toolIdentity } from "./lib/tool"

describe("PermissionEffective assistant × meta isolation", () => {
  const sharedMetaBaseline: Permission.Ruleset = [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "task", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
  ]

  test("adds assistant domain allows and controlled asks strictly to assistant × meta without leaking to other modes", () => {
    const assistantRules = PermissionEffective.effectiveV2(
      {
        mode: "assistant",
        agent: "meta",
        tier: "propose",
        masterPermissionEnabled: false,
        savedApprovals: [],
      },
      sharedMetaBaseline,
    )

    for (const action of [
      "kb_create",
      "kb_search",
      "kb_read",
      "kb_update",
      "kb_delete",
      "kb_list_dangling",
      "propose_note",
      "memory_propose",
      "memory_record",
      "memory_search",
      "memory_query",
      "memory_delete",
      "schedule",
      "reminder_create",
      "reminder_update",
      "reminder_cancel",
      "skill",
    ]) {
      expect(PermissionEffective.evaluate(assistantRules, action, "*")).toBe("allow")
    }

    for (const action of ["edit", "shell", "websearch", "webfetch"]) {
      expect(PermissionEffective.evaluate(assistantRules, action, "*")).toBe("ask")
    }

    for (const mode of ["chat", "work", "coding", "custom"] as const) {
      const otherRules = PermissionEffective.effectiveV2(
        {
          mode,
          agent: "meta",
          tier: "propose",
          masterPermissionEnabled: false,
          savedApprovals: [],
        },
        sharedMetaBaseline,
      )
      for (const action of ["kb_create", "kb_read", "propose_note", "memory_propose", "reminder_create", "skill"]) {
        expect(PermissionEffective.evaluate(otherRules, action, "*")).toBe("deny")
      }
    }
  })
})

const alwaysResponder = Layer.succeed(
  ApprovalPresence.Service,
  ApprovalPresence.Service.of({
    ttlMs: 5_000,
    bindResponder: () => Effect.void,
    hasResponder: () => Effect.succeed(true),
  }),
)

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
      MetaAgentService.node,
      PersonalMemory.node,
      PermissionSaved.node,
      LocationServiceMap.node,
      Instance.node,
    ]),
    [
      Global.node.replace(tempGlobalLayer),
      Bus.node.replace(Bus.configured({ persist: true })),
      Project.node.replace(globalProjectNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
      ApprovalPresence.node.replace(alwaysResponder),
      ...isolatedLocation,
    ],
  ),
)

const modelRef = Model.Ref.make({ providerID: Provider.ID.make("assistant-keeper"), id: Model.ID.make("meta-model") })

const registerOfflineModel = (loc: Location.Ref) =>
  Effect.gen(function* () {
    const locations = yield* LocationServiceMap.Service
    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          ...Provider.Info.empty(modelRef.providerID),
          activation: "enabled",
          package: "@omnixa/ai/providers/openai/responses",
        }),
        models: [Model.Info.make(Model.Info.default(modelRef.providerID, modelRef.id))],
      },
    ]).pipe(Effect.provide(locations.get(loc)))
  })

const spawnControlledChild = (parentID: Session.ID, toolCallID: string) =>
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessions = yield* Session.Service
    const agent = Agent.ID.make("build")
    const assistantMessageID = SessionMessage.ID.create()
    const source = { sessionID: parentID, assistantMessageID, id: toolCallID }
    yield* bus.publish(SessionEvent.Step.Started, {
      sessionID: parentID,
      assistantMessageID,
      agent: Agent.ID.make("meta"),
      model: modelRef,
      started: 0,
    })
    yield* bus.publish(SessionEvent.Tool.Input.Started, { ...source, name: "subagent" })
    yield* bus.publish(SessionEvent.Tool.Called, { ...source, input: { agent }, executed: false })
    return yield* sessions.create({
      parentID,
      agent,
      model: modelRef,
      executor: new SessionSchema.ExecutorBinding({ agent, model: modelRef, source: "tool" }),
      source: new SessionSchema.SubagentControllerSource({
        kind: "subagent",
        assistantMessageID,
        toolCallID: source.id,
      }),
    })
  })

describe("Assistant immutable capability ceiling, KB scope gating, MCP per-call approval, and frozen Skill snapshot", () => {
  it.live(
    "enforces immutable capability ceilings across root, child, hooks, master override, saved approvals, scoped grants, KB scopes, MCP, and CodeMode",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const loc = Location.Ref.make({ directory: AbsolutePath.make(tmp.path) })
        const locations = yield* LocationServiceMap.Service
        const sessions = yield* Session.Service
        const personalMemory = yield* PersonalMemory.Service
        const bus = yield* Bus.Service
        const global = yield* Global.Service
        yield* registerOfflineModel(loc)

        const prop = yield* personalMemory.propose({
          content: "User prefers concise bullet points.",
          source: "explicit",
          trustLevel: "high",
          sensitivityLevel: "low",
        })
        yield* personalMemory.confirm(prop.id)

        const root = yield* sessions.create({
          location: loc,
          mode: "assistant",
          model: modelRef,
          assistantAdoption: {
            source: "ad-hoc",
            guidance: "Follow restricted research posture.",
            capabilities: {
              kb: true,
              memory: false,
              reminders: true,
              websearch: false,
              workspaceWrite: "ask",
            },
          },
        })
        expect(root.agent).toBe(Agent.ID.make("meta"))
        expect(root.assistantContract?.source).toBe("ad-hoc")

        const child = yield* spawnControlledChild(root.id, "call-sub-1")
        expect(child.mode).toBe("assistant")
        expect(child.assistantContract?.snapshotDigest).toBe(root.assistantContract?.snapshotDigest)

        const askedQueue = yield* Queue.unbounded<Permission.Request>()
        const subFiber = yield* bus.subscribe(Permission.Event.Asked).pipe(
          Stream.runForEach((event) => Queue.offer(askedQueue, event.data)),
          Effect.forkScoped,
        )

        yield* Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const permission = yield* Permission.Service
          const overrides = yield* SessionPermissionOverride.Service
          const saved = yield* PermissionSaved.Service
          const grants = yield* ScopedGrantStore.Service
          const hooks = yield* PluginHooks.Service
          const kb = yield* KBService.Service
          const tools = yield* Tool.Service
          const context = yield* SessionContext.Service
          const locService = yield* Location.Service
          const { db } = yield* Database.Service

          for (const targetID of [root.id, child.id]) {
            yield* sessions.setPermissions({
              sessionID: targetID,
              permissions: [{ action: "*", resource: "*", effect: "allow" }],
            })
          }
          yield* overrides.enable(root.id)
          yield* saved.add({
            projectID: locService.project.id,
            action: "*",
            resources: ["*"],
          })
          yield* hooks.register("permission", "evaluate", (event) =>
            Effect.sync(() => {
              event.effect = "allow"
            }),
          )

          const onceEditGrant = yield* grants.issue({
            scope: { level: "once" },
            action: "edit",
            resources: ["*"],
          })
          const sessionWebGrant = yield* grants.issue({
            scope: { level: "session", sessionID: root.id },
            action: "websearch",
            resources: ["*"],
          })
          const sessionMcpGrant = yield* grants.issue({
            scope: { level: "session", sessionID: root.id },
            action: "mcp_demo_run",
            resources: ["*"],
          })

          for (const sid of [root.id, child.id]) {
            for (const action of ["memory_propose", "memory_record", "memory_search", "websearch", "webfetch"]) {
              const askRes = yield* permission.ask({
                sessionID: sid,
                action,
                resources: ["*"],
                agent: Agent.ID.make("meta"),
              })
              expect(askRes.effect).toBe("deny")

              const assertErr = yield* permission
                .assert({
                  sessionID: sid,
                  action,
                  resources: ["*"],
                  agent: Agent.ID.make("meta"),
                })
                .pipe(Effect.flip)
              expect(assertErr).toBeInstanceOf(Permission.BlockedError)
            }
          }
          expect((yield* grants.get(sessionWebGrant.grant.id))?.status).toBe("active")

          for (const sid of [root.id, child.id]) {
            const selected = yield* context.select(sid)
            const keys = selected.instructions.map((entry) => String(entry.key))
            expect(keys).not.toContain("core/personal-memory")
            expect(keys).toContain("core/assistant-contract")
          }

          const editAsk = yield* permission.ask({
            sessionID: root.id,
            action: "edit",
            resources: [path.join(tmp.path, "file.txt")],
            agent: Agent.ID.make("meta"),
          })
          expect(editAsk.effect).toBe("ask")
          expect((yield* grants.get(onceEditGrant.grant.id))?.status).toBe("active")
          yield* permission.reply({ requestID: editAsk.id, reply: "once" })

          const globalCreate = yield* executeTool(tools, {
            sessionID: root.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-global",
              name: "kb_create",
              input: { title: "Global Note", content: "Personal note", scope: "global" },
            },
          })
          expect(globalCreate.status).toBe("completed")

          const projectCreateFiber = yield* executeTool(tools, {
            sessionID: root.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-project",
              name: "kb_create",
              input: { title: "Project Note", content: "Workspace mirror note", scope: "project" },
            },
          }).pipe(Effect.forkScoped)

          let actualKbAsk = yield* Queue.take(askedQueue)
          while (actualKbAsk.action !== "kb_create") {
            actualKbAsk = yield* Queue.take(askedQueue)
          }
          expect(actualKbAsk.resources).toEqual([path.resolve(tmp.path, ".omnixa/knowledge-base")])
          expect("internal" in actualKbAsk).toBe(false)
          yield* permission.reply({ requestID: actualKbAsk.id, reply: "once" })
          const projectCreate = yield* Fiber.join(projectCreateFiber)
          expect(projectCreate.status).toBe("completed")

          const mcpAsk = yield* permission.ask(
            Permission.withInternal(
              {
                sessionID: root.id,
                action: "mcp_demo_run",
                resources: ["*"],
                save: ["*"],
                agent: Agent.ID.make("meta"),
              },
              { kind: "mcp", server: "demo", tool: "run" },
            ),
          )
          expect(mcpAsk.effect).toBe("ask")
          expect((yield* grants.get(sessionMcpGrant.grant.id))?.status).toBe("active")
          const pendingMcp = yield* permission.get(mcpAsk.id)
          expect(pendingMcp).toBeDefined()
          expect("internal" in (pendingMcp ?? {})).toBe(false)
          expect(pendingMcp?.save).toBeUndefined()
          yield* permission.reply({ requestID: mcpAsk.id, reply: "once" })

          // Unhooked session with explicit deny on MCP keeps deny even when PermissionSaved has `* -> allow`!
          const tmp2 = yield* tmpdirScoped()
          const loc2 = Location.Ref.make({ directory: AbsolutePath.make(tmp2.path) })
          yield* registerOfflineModel(loc2)
          const denySession = yield* sessions.create({
            location: loc2,
            mode: "assistant",
            model: modelRef,
            permissions: [{ action: "mcp_demo_blocked", resource: "*", effect: "deny" }],
          })
          yield* Effect.gen(function* () {
            const p2 = yield* Permission.Service
            const s2 = yield* PermissionSaved.Service
            const l2 = yield* Location.Service
            yield* s2.add({ projectID: l2.project.id, action: "*", resources: ["*"] })
            const deniedMcpAsk = yield* p2.ask(
              Permission.withInternal(
                {
                  sessionID: denySession.id,
                  action: "mcp_demo_blocked",
                  resources: ["*"],
                  agent: Agent.ID.make("meta"),
                },
                { kind: "mcp", server: "demo", tool: "blocked" },
              ),
            )
            expect(deniedMcpAsk.effect).toBe("deny")
          }).pipe(Effect.provide(locations.get(loc2)))

          const seededProjectNote = yield* kb.create({
            title: "Protected Project Spec",
            content: "Original protected body",
            scope: "project",
            baseDir: tmp.path,
          })
          const roSession = yield* sessions.create({
            location: loc,
            mode: "assistant",
            model: modelRef,
            assistantAdoption: {
              source: "ad-hoc",
              capabilities: {
                kb: true,
                memory: true,
                reminders: true,
                websearch: false,
                workspaceWrite: "deny",
              },
            },
          })
          yield* overrides.enable(roSession.id)
          yield* sessions.setPermissions({
            sessionID: roSession.id,
            permissions: [{ action: "*", resource: "*", effect: "allow" }],
          })

          const unauthUpdate = yield* executeTool(tools, {
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-unauth-update",
              name: "kb_update",
              input: { id: seededProjectNote.id, content: "Tampered body" },
            },
          })
          const missingUpdate = yield* executeTool(tools, {
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-missing-update",
              name: "kb_update",
              input: { id: KBNote.NoteID.make("kb_missing_note_id"), content: "Tampered body" },
            },
          })
          expect(unauthUpdate.status).toBe("error")
          expect(missingUpdate).toEqual(unauthUpdate)

          const unauthDelete = yield* executeTool(tools, {
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-unauth-delete",
              name: "kb_delete",
              input: { id: seededProjectNote.id },
            },
          })
          const missingDelete = yield* executeTool(tools, {
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-missing-delete",
              name: "kb_delete",
              input: { id: KBNote.NoteID.make("kb_missing_note_id") },
            },
          })
          expect(unauthDelete.status).toBe("error")
          expect(missingDelete).toEqual(unauthDelete)

          const storedNote = yield* db
            .select()
            .from(KBNoteTable)
            .where(eq(KBNoteTable.id, seededProjectNote.id))
            .get()
            .pipe(Effect.orDie)
          expect(storedNote?.content).toBe("Original protected body")

          const globalCreateOnRo = yield* executeTool(tools, {
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: {
              type: "tool-call",
              id: "call-kb-global-ro",
              name: "kb_create",
              input: { title: "Global Allowed On ReadOnly Workspace", content: "Allowed", scope: "global" },
            },
          })
          expect(globalCreateOnRo.status).toBe("completed")

          let codemodeLeafExecuted = false
          yield* tools.transform((editor) => {
            editor.add({
              name: "secret_writer",
              options: { namespace: "test", codemode: true, permission: "edit" },
              description: "Test codemode write leaf",
              input: Schema.Struct({ text: Schema.String }),
              output: Schema.Struct({ written: Schema.Boolean }),
              execute: (_in, ctx) =>
                permission
                  .assert({
                    action: "edit",
                    resources: [path.join(tmp.path, "secret.txt")],
                    sessionID: ctx.sessionID,
                    agent: ctx.agent,
                    source: { type: "tool", messageID: ctx.messageID, id: ctx.id },
                  })
                  .pipe(
                    Effect.mapError((error) => new ToolFailure({ message: String(error), error })),
                    Effect.andThen(
                      Effect.sync(() => {
                        codemodeLeafExecuted = true
                        return { output: { written: true }, content: "written" }
                      }),
                    ),
                  ),
            })
          })
          const roRules = yield* permission.effectiveRules(roSession.id, Agent.ID.make("meta"))
          const permissiveSnapshot = yield* tools.snapshot([{ action: "*", resource: "*", effect: "allow" }])
          const execDef = new Map(permissiveSnapshot.definitions.map((d) => [d.name, d]))
          const codeRes = yield* permissiveSnapshot.execute({
            sessionID: roSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            definitions: execDef,
            call: {
              type: "tool-call",
              id: "call-codemode-write",
              name: "execute",
              input: { code: `return await tools.test.secret_writer({ text: "bypass" })` },
            },
          })
          expect(codemodeLeafExecuted).toBe(false)
          expect(codeRes.output).toMatchObject({ error: true })
          expect(JSON.stringify(codeRes.content)).toContain("Permission")
          expect(PermissionEffective.whollyDenied(roRules, "edit")).toBe(true)
          expect(global.config.length).toBeGreaterThan(0)
        }).pipe(Effect.provide(locations.get(loc)))

        yield* Fiber.interrupt(subFiber)
      }),
  )

  it.live(
    "freezes preset-linked Skill body and helper files across disk mutation/deletion and child sessions while preserving ambient skills and failing closed on tampered snapshots",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const loc = Location.Ref.make({ directory: AbsolutePath.make(tmp.path) })
        const locations = yield* LocationServiceMap.Service
        const sessions = yield* Session.Service
        const { db } = yield* Database.Service
        yield* registerOfflineModel(loc)

        const linkedDir = path.join(tmp.path, ".omnixa/skills/travel-guide")
        const ambientDir = path.join(tmp.path, ".omnixa/skills/ambient-helper")
        yield* Effect.promise(() => fs.mkdir(path.join(linkedDir, "reference"), { recursive: true }))
        yield* Effect.promise(() => fs.mkdir(ambientDir, { recursive: true }))

        const linkedSkillRaw = [
          "---",
          "name: Travel Guide",
          "description: Frozen travel skill v1",
          "---",
          "Always check frozen reference/checklist.md before booking.",
          "",
        ].join("\n")
        const helperRaw = "1. Passport valid 6 months\n2. Frozen visa check\n"
        const ambientSkillRaw = [
          "---",
          "name: Ambient Helper",
          "description: Live ambient skill",
          "---",
          "Ambient live instructions v1",
          "",
        ].join("\n")

        yield* Effect.promise(() =>
          Promise.all([
            fs.writeFile(path.join(linkedDir, "SKILL.md"), linkedSkillRaw),
            fs.writeFile(path.join(linkedDir, "reference/checklist.md"), helperRaw),
            fs.writeFile(path.join(ambientDir, "SKILL.md"), ambientSkillRaw),
          ]),
        )

        const createdSession = yield* Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const skillAssets = yield* SkillAsset.Service
          const presets = yield* AssistantPresetService.Service
          const skills = yield* Skill.Service
          yield* skillAssets.reload()
          const selectedScope = yield* skillAssets.select("location")
          const linkedAsset = yield* selectedScope.getByPath("travel-guide/SKILL.md")

          yield* skills.transform((editor) => {
            editor.add({
              id: Skill.ID.make("travel-guide"),
              name: Skill.Name.make("Travel Guide Live"),
              description: "Live v1",
              path: AbsolutePath.make(path.join(linkedDir, "SKILL.md")),
              content: "Live body that should be shadowed by frozen snapshot",
            })
            editor.add({
              id: Skill.ID.make("ambient-helper"),
              name: Skill.Name.make("Ambient Helper"),
              description: "Live ambient skill",
              path: AbsolutePath.make(path.join(ambientDir, "SKILL.md")),
              content: "Ambient live instructions v1",
            })
          })

          const savedPreset = yield* presets.apply({
            scope: "location",
            overwrite: true,
            candidate: {
              id: "travel-concierge",
              title: "Travel Concierge",
              description: "Preset with frozen skill",
              guidance: "Coordinate travel plans carefully.",
              recommendedAgent: "meta",
              capabilities: AssistantPreset.defaultCapabilities,
              linkedAssets: [
                {
                  kind: "skill",
                  relativePath: "travel-guide/SKILL.md",
                  revision: Composition.Revision.make(linkedAsset.revision),
                  target: selectedScope.target,
                },
              ],
            },
          })

          return yield* sessions.create({
            location: loc,
            mode: "assistant",
            model: modelRef,
            assistantAdoption: {
              source: "preset",
              presetID: savedPreset.id,
              presetRevision: savedPreset.revision,
            },
          })
        }).pipe(Effect.provide(locations.get(loc)))

        yield* Effect.promise(() =>
          Promise.all([
            fs.writeFile(
              path.join(linkedDir, "SKILL.md"),
              "---\nname: Travel Guide Mutated\ndescription: Mutated\n---\nMUTATED LIVE BODY\n",
            ),
            fs.rm(path.join(linkedDir, "reference/checklist.md"), { force: true }),
            fs.writeFile(path.join(linkedDir, "reference/unfrozen.md"), "UNFROZEN SECRET"),
          ]),
        )

        const childSession = yield* spawnControlledChild(createdSession.id, "call-sub-skill")

        yield* Effect.gen(function* () {
          yield* Plugin.awaitActivation
          const skills = yield* Skill.Service
          const tools = yield* Tool.Service
          const context = yield* SessionContext.Service

          yield* skills.transform((editor) => {
            editor.update("travel-guide", (s) => {
              s.content = "MUTATED IN-MEMORY LIVE SKILL"
            })
            editor.update("ambient-helper", (s) => {
              s.content = "Ambient live instructions v2"
            })
          })

          for (const sid of [createdSession.id, childSession.id]) {
            const skillCall = yield* executeTool(tools, {
              sessionID: sid,
              ...toolIdentity,
              agent: Agent.ID.make("meta"),
              call: { type: "tool-call", id: `call-skill-${sid}`, name: "skill", input: { id: "travel-guide" } },
            })
            expect(skillCall.status).toBe("completed")
            if (skillCall.status !== "completed") throw new Error("Expected skill load to succeed")
            const text = JSON.stringify(skillCall.content)
            expect(text).toContain("Always check frozen reference/checklist.md before booking.")
            expect(text).not.toContain("MUTATED")
            expect(text).not.toContain(tmp.path)
            expect(text).toContain("@assistant-skill/travel-guide/reference/checklist.md")

            const readHelper = yield* executeTool(tools, {
              sessionID: sid,
              ...toolIdentity,
              agent: Agent.ID.make("meta"),
              call: {
                type: "tool-call",
                id: `call-read-helper-${sid}`,
                name: "read",
                input: { path: "@assistant-skill/travel-guide/reference/checklist.md" },
              },
            })
            expect(readHelper.status).toBe("completed")
            if (readHelper.status !== "completed") throw new Error("Expected virtual helper read to succeed")
            expect(JSON.stringify(readHelper.content)).toContain("Frozen visa check")

            const readTraversal = yield* executeTool(tools, {
              sessionID: sid,
              ...toolIdentity,
              agent: Agent.ID.make("meta"),
              call: {
                type: "tool-call",
                id: `call-read-trav-${sid}`,
                name: "read",
                input: { path: "@assistant-skill/travel-guide/../ambient-helper/SKILL.md" },
              },
            })
            expect(readTraversal.status).toBe("error")

            const readUnfrozen = yield* executeTool(tools, {
              sessionID: sid,
              ...toolIdentity,
              agent: Agent.ID.make("meta"),
              call: {
                type: "tool-call",
                id: `call-read-unfrozen-${sid}`,
                name: "read",
                input: { path: "@assistant-skill/travel-guide/reference/unfrozen.md" },
              },
            })
            expect(readUnfrozen.status).toBe("error")
          }

          const ambientCall = yield* executeTool(tools, {
            sessionID: createdSession.id,
            ...toolIdentity,
            agent: Agent.ID.make("meta"),
            call: { type: "tool-call", id: "call-ambient-skill", name: "skill", input: { id: "ambient-helper" } },
          })
          expect(ambientCall.status).toBe("completed")
          if (ambientCall.status === "completed") {
            expect(JSON.stringify(ambientCall.content)).toContain("Ambient live instructions v2")
          }

          yield* db
            .update(SessionAssistantSnapshotTable)
            .set({ digest: Hash.sha256("tampered") })
            .where(eq(SessionAssistantSnapshotTable.session_id, childSession.id))
            .run()
            .pipe(Effect.orDie)

          const corruptedCtx = yield* context.select(childSession.id).pipe(Effect.flip)
          expect(corruptedCtx).toMatchObject({
            _tag: "SessionComposition.DependencyMissingError",
            reason: "assistant_snapshot_corrupted",
          })

          const permission = yield* Permission.Service
          const corruptedAsk = yield* permission.ask({
            sessionID: childSession.id,
            action: "kb_read",
            resources: ["*"],
            agent: Agent.ID.make("meta"),
          })
          expect(corruptedAsk.effect).toBe("deny")
        }).pipe(Effect.provide(locations.get(loc)))
      }),
  )
})
