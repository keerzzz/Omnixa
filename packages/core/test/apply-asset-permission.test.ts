import { describe, expect } from "bun:test"
import path from "node:path"
import { mkdir } from "node:fs/promises"
import { Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { eq } from "drizzle-orm"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { ConfigNormalize } from "@omnixa/core/config/normalize"
import { ApplyAssetTool } from "@omnixa/core/tool/apply-asset"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { CommandAssetService } from "@omnixa/core/command-asset-service"
import { CustomProfileService } from "@omnixa/core/custom-profile-service"
import { MCPAssetService } from "@omnixa/core/mcp-asset-service"
import { PluginAssetService } from "@omnixa/core/plugin-asset-service"
import { PromptAssetService } from "@omnixa/core/prompt-asset-service"
import { SkillAssetService } from "@omnixa/core/skill-asset-service"
import { WorkflowAssetService } from "@omnixa/core/workflow-asset-service"
import { FileAccess } from "@omnixa/core/file-access"
import { Database } from "@omnixa/core/database/database"
import { Global } from "@omnixa/util/global"
import { FSUtil } from "@omnixa/util/fs-util"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { PermissionSaved } from "@omnixa/core/permission/saved"
import { SessionPermissionOverride } from "@omnixa/core/permission/session-override"
import { AgentPlugin } from "@omnixa/core/plugin/agent"
import { PlanPlugin } from "@omnixa/core/plugin/plan"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { PromptAsset } from "@omnixa/schema/prompt-asset"
import { Tool } from "@omnixa/core/tool"
import { tempGlobalLayer } from "./fixture/global"
import { location } from "./fixture/location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { CompositionFixture } from "./lib/composition"
import { awaitWithTimeout, testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"
import { agentHost, host } from "./plugin/host"

const nodes = LayerNode.group([
  Tool.node,
  FileAccess.node,
  FSUtil.node,
  Location.node,
  LocationMutation.node,
  Global.node,
  Permission.node,
  AgentAssetService.node,
  CommandAssetService.node,
  CustomProfileService.node,
  MCPAssetService.node,
  PluginAssetService.node,
  PromptAssetService.node,
  SkillAssetService.node,
  WorkflowAssetService.node,
])
const it = testEffect(Layer.empty)
const input = (scope: "global" | "project" | "location" = "location") =>
  Schema.decodeUnknownSync(ApplyAssetTool.Input)({
    kind: "prompt",
    scope,
    baseRevision: null,
    overwrite: false,
    candidate: {
      name: "review",
      description: "Review evidence",
      template: "Inspect the current evidence.",
      relativePath: "review.md",
    },
  })
const call = (input: typeof ApplyAssetTool.Input.Type, id = "call-save") => ({
  sessionID: Session.ID.make("ses_asset_save"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: ApplyAssetTool.name, input },
})
const sessionID = Session.ID.make("ses_asset_save")
const withOwner = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    const current = yield* Location.Service
    const agents = yield* Agent.Service
    const presence = yield* ApprovalPresence.Service
    yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
    yield* registerToolPlugin(PlanPlugin.Plugin, { agent: agentHost(agents) }, () =>
      Effect.succeed({ dispose: Effect.void }),
    )
    yield* registerToolPlugin(ApplyAssetTool.Plugin)
    yield* database.db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: current.project.directory, sandboxes: [] })
      .run()
    yield* database.db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        directory: current.directory,
        slug: "asset-save",
        version: "test",
        mode: "coding",
        agent: "build",
        attended: 1,
        permission: [
          { action: "edit", resource: "*", effect: "ask" },
          { action: "external_directory", resource: "*", effect: "ask" },
        ],
      })
      .run()
    yield* presence.bindResponder({ custom: true })
    return yield* run
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(
        LayerNode.group([
          nodes,
          Database.node,
          Agent.node,
          Bus.node,
          ApprovalPresence.node,
          PermissionSaved.node,
          SessionPermissionOverride.node,
          SessionComposition.node,
          SessionStore.node,
        ]),
        [
          Location.node.replace(
            Layer.unwrap(
              Effect.gen(function* () {
                const tmp = yield* tmpdirScoped().pipe(Effect.orDie)
                const directory = AbsolutePath.make(path.join(tmp.path, "nested"))
                yield* Effect.promise(() => mkdir(directory))
                return Layer.succeed(
                  Location.Service,
                  location({ directory }, { projectDirectory: AbsolutePath.make(tmp.path) }),
                )
              }),
            ),
          ),
          Global.node.replace(tempGlobalLayer),
          Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
        ],
      ),
    ),
  )
const park = (invocation: ReturnType<typeof call>) =>
  Effect.gen(function* () {
    const tools = yield* Tool.Service
    const bus = yield* Bus.Service
    const asked = yield* Deferred.make<Permission.Request>()
    const unsubscribe = yield* bus.listen((event) => {
      if (event.type !== Permission.Event.Asked.type) return Effect.void
      const request = Schema.decodeUnknownSync(Permission.Request)(event.data)
      return request.source?.type === "tool" && request.source.id === invocation.call.id
        ? Deferred.succeed(asked, request).pipe(Effect.asVoid)
        : Effect.void
    })
    yield* Effect.addFinalizer(() => unsubscribe)
    const fiber = yield* executeTool(tools, invocation).pipe(Effect.exit, Effect.forkScoped)
    const request = yield* awaitWithTimeout(
      Deferred.await(asked),
      "Asset save did not ask its real Permission owner",
      "3 seconds",
    )
    return { fiber, request }
  })

describe("apply_asset real permission and owner boundaries", () => {
  ;(["edit deny", "legacy write deny", "Plan"] as const).forEach((policy) => {
    it.live(`keeps ${policy} authoritative at the original save boundary`, () =>
      withOwner(
        Effect.gen(function* () {
          const database = yield* Database.Service
          const tools = yield* Tool.Service
          const permissions = yield* Permission.Service
          const fs = yield* FSUtil.Service
          const current = yield* Location.Service
          const agent = Agent.ID.make(policy === "Plan" ? "plan" : "build")
          // This case exercises the builtin Plan policy without the fixture's explicit Session edit override.
          if (policy === "Plan")
            yield* database.db.update(SessionTable).set({ permission: [] }).where(eq(SessionTable.id, sessionID)).run()
          if (policy !== "Plan") {
            const normalized = ConfigNormalize.normalize({ permission: { write: "deny" } })
            if (normalized.type !== "normalized") throw new Error("Legacy permission fixture did not normalize")
            const rules =
              policy === "legacy write deny"
                ? Schema.decodeUnknownSync(Permission.Ruleset)(normalized.encoded.permissions)
                : [{ action: "edit", resource: "*", effect: "deny" as const }]
            yield* database.db
              .update(SessionTable)
              .set({ permission: rules })
              .where(eq(SessionTable.id, sessionID))
              .run()
          }
          expect(
            Permission.evaluate(
              "edit",
              ".omnixa/prompts/review.md",
              yield* permissions.effectiveRules(sessionID, agent),
            ).effect,
          ).toBe("deny")
          expect((yield* executeTool(tools, { ...call(input()), agent })).status).toBe("error")
          expect(yield* permissions.list()).toEqual([])
          expect(yield* fs.exists(path.join(current.directory, ".omnixa/prompts/review.md"))).toBe(false)
        }),
      ),
    )
  })

  it.live("clamps unattended Custom saves despite a captured allow, saved approval and an existing master lease", () =>
    withOwner(
      Effect.gen(function* () {
        const database = yield* Database.Service
        const tools = yield* Tool.Service
        const permissions = yield* Permission.Service
        const saved = yield* PermissionSaved.Service
        const override = yield* SessionPermissionOverride.Service
        const fs = yield* FSUtil.Service
        const current = yield* Location.Service
        const agent = Agent.ID.make("meta")
        yield* database.db
          .update(SessionTable)
          .set({ mode: "custom", agent })
          .where(eq(SessionTable.id, sessionID))
          .run()
        yield* CompositionFixture.attach(sessionID, Agent.Info.empty(Agent.ID.make("asset-worker")), {
          orchestrator: Agent.Info.make({
            ...Agent.Info.empty(agent),
            mode: "primary",
            permissions: [{ action: "edit", resource: "*", effect: "allow" }],
          }),
        })
        yield* saved.add({ projectID: Project.ID.global, action: "edit", resources: ["*"] })
        yield* override.enable(sessionID)
        expect(yield* override.get(sessionID)).toBe(true)
        yield* database.db.update(SessionTable).set({ attended: 0 }).where(eq(SessionTable.id, sessionID)).run()
        expect(
          Permission.evaluate("edit", ".omnixa/prompts/review.md", yield* permissions.effectiveRules(sessionID, agent))
            .effect,
        ).toBe("deny")
        expect((yield* executeTool(tools, { ...call(input()), agent })).status).toBe("error")
        expect(yield* permissions.list()).toEqual([])
        expect(yield* fs.exists(path.join(current.directory, ".omnixa/prompts/review.md"))).toBe(false)
      }),
    ),
  )

  it.live("asks Chat full for each actual edit even after always approval and a master lease", () =>
    withOwner(
      Effect.gen(function* () {
        const database = yield* Database.Service
        const permissions = yield* Permission.Service
        const saved = yield* PermissionSaved.Service
        const override = yield* SessionPermissionOverride.Service
        const fs = yield* FSUtil.Service
        const current = yield* Location.Service
        const agent = Agent.ID.make("meta")
        yield* database.db
          .update(SessionTable)
          .set({ mode: "chat", agent, permission_tier: "full" })
          .where(eq(SessionTable.id, sessionID))
          .run()
        yield* override.enable(sessionID)
        const first = yield* park({ ...call(input(), "call-chat-first"), agent })
        expect(first.request).toMatchObject({
          action: "edit",
          resources: [".omnixa/prompts/review.md"],
          save: [".omnixa/prompts/review.md"],
        })
        expect(yield* fs.exists(path.join(current.directory, ".omnixa/prompts/review.md"))).toBe(false)
        yield* permissions.reply({ requestID: first.request.id, reply: "always" })
        const firstExit = yield* awaitWithTimeout(
          Fiber.join(first.fiber),
          "Approved Chat asset did not settle",
          "3 seconds",
        )
        expect(firstExit).toMatchObject({ _tag: "Success", value: { status: "completed" } })
        if (!Exit.isSuccess(firstExit)) throw new Error("Approved Chat asset failed")
        const actual = Schema.decodeUnknownSync(ApplyAssetTool.Output)(firstExit.value.output)
        expect((yield* saved.list()).filter((entry) => entry.action === "edit").map((entry) => entry.resource)).toEqual(
          [".omnixa/prompts/review.md"],
        )
        const changed = Schema.decodeUnknownSync(ApplyAssetTool.Input)({
          ...input(),
          baseRevision: actual.revision,
          overwrite: true,
          candidate: { ...input().candidate, template: "Unapproved replacement." },
        })
        const second = yield* park({ ...call(changed, "call-chat-second"), agent })
        expect(second.request.action).toBe("edit")
        yield* permissions.reply({ requestID: second.request.id, reply: "reject" })
        expect(Exit.isFailure(yield* Fiber.join(second.fiber))).toBe(true)
        expect(yield* fs.readFileString(path.join(current.directory, ".omnixa/prompts/review.md"))).toContain(
          "Inspect the current evidence.",
        )
        expect(yield* permissions.list()).toEqual([])
      }),
    ),
  )

  it.live("rejects an actual external-directory approval before any global write", () =>
    withOwner(
      Effect.gen(function* () {
        const permissions = yield* Permission.Service
        const fs = yield* FSUtil.Service
        const global = yield* Global.Service
        yield* fs.makeDirectory(global.config, { recursive: true })
        const pending = yield* park(call(input("global"), "call-external-reject"))
        expect(pending.request.action).toBe("external_directory")
        expect(pending.request.resources).toEqual([path.join(global.config, "*").replaceAll("\\", "/")])
        yield* permissions.reply({ requestID: pending.request.id, reply: "reject" })
        expect(Exit.isFailure(yield* Fiber.join(pending.fiber))).toBe(true)
        expect(yield* fs.exists(path.join(global.config, "prompts/review.md"))).toBe(false)
        expect(yield* permissions.list()).toEqual([])
      }),
    ),
  )

  it.live("does not reuse one same-name file approval across location, project and global owners", () =>
    withOwner(
      Effect.gen(function* () {
        const database = yield* Database.Service
        const permissions = yield* Permission.Service
        const saved = yield* PermissionSaved.Service
        const fs = yield* FSUtil.Service
        const current = yield* Location.Service
        const global = yield* Global.Service
        yield* database.db
          .update(SessionTable)
          .set({
            permission: [
              { action: "edit", resource: "*", effect: "ask" },
              { action: "external_directory", resource: "*", effect: "allow" },
            ],
          })
          .where(eq(SessionTable.id, sessionID))
          .run()
        const first = yield* park(call(input("location"), "call-scope-location"))
        yield* permissions.reply({ requestID: first.request.id, reply: "always" })
        expect(yield* Fiber.join(first.fiber)).toMatchObject({ _tag: "Success", value: { status: "completed" } })
        const resources = [first.request.resources[0]]
        yield* Effect.forEach(["project", "global"] as const, (scope) =>
          Effect.gen(function* () {
            const pending = yield* park(call(input(scope), `call-scope-${scope}`))
            expect(pending.request.action).toBe("edit")
            resources.push(pending.request.resources[0])
            yield* permissions.reply({ requestID: pending.request.id, reply: "reject" })
            expect(Exit.isFailure(yield* Fiber.join(pending.fiber))).toBe(true)
          }),
        )
        expect(resources).toEqual([
          ".omnixa/prompts/review.md",
          path.join(current.project.directory, ".omnixa/prompts/review.md").replaceAll("\\", "/"),
          path.join(global.config, "prompts/review.md").replaceAll("\\", "/"),
        ])
        expect(new Set(resources).size).toBe(3)
        expect((yield* saved.list()).filter((entry) => entry.action === "edit").map((entry) => entry.resource)).toEqual(
          [resources[0]],
        )
        expect(yield* fs.exists(path.join(current.project.directory, ".omnixa/prompts/review.md"))).toBe(false)
        expect(yield* fs.exists(path.join(global.config, "prompts/review.md"))).toBe(false)
        expect(yield* fs.readFileString(path.join(current.directory, ".omnixa/prompts/review.md"))).toContain(
          "Inspect the current evidence.",
        )
      }),
    ),
  )

  it.live("rejects a redirected owner after approval and preserves both original files", () =>
    withOwner(
      Effect.gen(function* () {
        const permissions = yield* Permission.Service
        const prompts = yield* PromptAssetService.Service
        const fs = yield* FSUtil.Service
        const current = yield* Location.Service
        const candidate = input()
        if (candidate.kind !== "prompt") throw new Error("Expected prompt fixture")
        const owner = path.join(current.directory, ".omnixa/prompts")
        const heldOwner = path.join(current.directory, "approved-prompts")
        const redirectedOwner = path.join(current.directory, "redirected-prompts")
        const original = PromptAssetService.render(
          Schema.decodeUnknownSync(PromptAsset.Candidate)({
            ...candidate.candidate,
            template: "Original approved owner.",
          }),
        )
        yield* fs.writeWithDirs(path.join(owner, "review.md"), original)
        yield* fs.writeWithDirs(path.join(redirectedOwner, "review.md"), "Redirected owner remains unchanged.")
        const inspected = yield* prompts.inspect({ candidate: candidate.candidate, scope: "location" })
        const pending = yield* park(
          call(
            Schema.decodeUnknownSync(ApplyAssetTool.Input)({
              ...candidate,
              target: inspected.target,
              baseRevision: inspected.revision,
              overwrite: true,
            }),
            "call-owner-change",
          ),
        )
        expect(pending.request.action).toBe("edit")
        yield* fs.rename(owner, heldOwner)
        yield* fs.symlink(redirectedOwner, owner)
        yield* permissions.reply({ requestID: pending.request.id, reply: "once" })
        expect(yield* Fiber.join(pending.fiber)).toMatchObject({ _tag: "Success", value: { status: "error" } })
        expect(yield* fs.readFileString(path.join(heldOwner, "review.md"))).toBe(original)
        expect(yield* fs.readFileString(path.join(redirectedOwner, "review.md"))).toBe(
          "Redirected owner remains unchanged.",
        )
        expect(yield* permissions.list()).toEqual([])
      }),
    ),
  )
})
