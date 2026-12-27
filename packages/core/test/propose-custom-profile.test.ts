import { describe, expect } from "bun:test"
import path from "node:path"
import { DateTime, Effect, Layer, Schema } from "effect"
import { Agent } from "@omnixa/core/agent"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { CommandAssetService } from "@omnixa/core/command-asset-service"
import { CommandAsset } from "@omnixa/core/command-asset"
import { Config } from "@omnixa/core/config"
import { CompositionResolver } from "@omnixa/core/composition-resolver"
import { CustomProfile } from "@omnixa/core/custom-profile"
import { CustomProfileService } from "@omnixa/core/custom-profile-service"
import { Database } from "@omnixa/core/database/database"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { FileAccess } from "@omnixa/core/file-access"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { MCPAsset } from "@omnixa/core/mcp-asset"
import { MCPAssetService } from "@omnixa/core/mcp-asset-service"
import { McpConnection } from "@omnixa/core/mcp/connection"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { AgentPlugin } from "@omnixa/core/plugin/agent"
import { PluginAssetService } from "@omnixa/core/plugin-asset-service"
import { PluginAsset } from "@omnixa/core/plugin-asset"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { PromptAsset } from "@omnixa/core/prompt-asset"
import { PromptAssetService } from "@omnixa/core/prompt-asset-service"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { SkillAssetService } from "@omnixa/core/skill-asset-service"
import { SkillAsset } from "@omnixa/core/skill-asset"
import { Tool } from "@omnixa/core/tool"
import { ApplyAssetTool } from "@omnixa/core/tool/apply-asset"
import { ProposeCustomProfileTool } from "@omnixa/core/tool/propose-custom-profile"
import { ProposeAgentAssetTool } from "@omnixa/core/tool/propose-agent-asset"
import { ProposeMCPAssetTool } from "@omnixa/core/tool/propose-mcp-asset"
import { ProposePromptAssetTool } from "@omnixa/core/tool/propose-prompt-asset"
import { WorkflowAssetService } from "@omnixa/core/workflow-asset-service"
import { WorkflowAsset } from "@omnixa/core/workflow-asset"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Candidate } from "@omnixa/schema/prompt-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"
import { agentHost, host } from "./plugin/host"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      FSUtil.node,
      Location.node,
      LocationMutation.node,
      Global.node,
      Permission.node,
      Database.node,
      Agent.node,
      Config.node,
      PromptAsset.node,
      SkillAsset.node,
      CommandAsset.node,
      AgentAsset.node,
      MCPAsset.node,
      PluginAsset.node,
      WorkflowAsset.node,
      CustomProfile.node,
      Tool.node,
      FileAccess.node,
      CompositionResolver.node,
      SessionStore.node,
      AgentAssetService.node,
      CommandAssetService.node,
      CustomProfileService.node,
      MCPAssetService.node,
      PluginAssetService.node,
      PromptAssetService.node,
      SkillAssetService.node,
      WorkflowAssetService.node,
    ]),
    [
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
      Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
      Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
      Model.node.replace(
        Layer.mock(Model.Service, {
          revision: () => 0,
          selection: () => Effect.succeed(undefined),
          get: () => Effect.succeed(undefined),
        }),
      ),
      McpConnection.node.replace(Layer.mock(McpConnection.Service, { facts: () => Effect.succeed([]) })),
    ],
  ),
)
const sessionID = Session.ID.make("ses_profile_proposal")
const messageID = SessionMessage.ID.make("msg_profile_dependency")
const proposalID = "call-prompt-proposal"
const prompt = {
  name: "review",
  description: "Review evidence",
  template: "Inspect the current evidence.",
  relativePath: "review.md",
}
const profileInput = () =>
  Schema.decodeUnknownSync(CustomProfileProposal.Input)({
    name: "Review profile",
    description: "Evidence review",
    relativePath: "review.yaml",
    goal: "Review the current evidence",
    inputs: ["Repository files"],
    deliverables: ["Review report"],
    acceptance: ["Exact references"],
    draft: {
      root: { source: "builtin", id: "build" },
      agents: [],
      bindings: {},
      presentation: "native",
      requestedCapabilities: [],
      mcpBindings: [],
    },
    dependencies: [{ kind: "prompt", candidate: prompt, scope: "location", source: { messageID, id: proposalID } }],
  })
const call = (name: string, input: Record<string, unknown>, id: string) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name, input },
})
const setup = Effect.gen(function* () {
  const database = yield* Database.Service
  const location = yield* Location.Service
  const tools = yield* Tool.Service
  const agents = yield* Agent.Service
  yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
  yield* registerToolPlugin(ProposePromptAssetTool.Plugin)
  yield* registerToolPlugin(ProposeCustomProfileTool.Plugin)
  yield* registerToolPlugin(ApplyAssetTool.Plugin)
  yield* database.db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: location.directory, sandboxes: [] })
    .run()
  yield* database.db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: Project.ID.global,
      directory: location.directory,
      slug: "profile-proposal",
      version: "test",
      agent: "build",
    })
    .run()
  return { tools, location }
})
const recordPromptProposal = (tools: Tool.Interface) =>
  Effect.gen(function* () {
    const input = { ...prompt, scope: "location" }
    const result = yield* executeTool(tools, call("propose_prompt_asset", input, proposalID))
    expect(result.status).toBe("completed")
    const message = Schema.encodeSync(SessionMessage.Assistant)(
      SessionMessage.Assistant.make({
        type: "assistant",
        id: messageID,
        agent: Agent.ID.make("build"),
        model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
        content: [
          SessionMessage.AssistantTool.make({
            type: "tool",
            id: proposalID,
            name: "propose_prompt_asset",
            state: {
              status: "completed",
              input,
              content: [{ type: "text", text: "Review this proposal." }],
              metadata: result.metadata,
            },
            time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
          }),
        ],
        time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
      }),
    )
    const database = yield* Database.Service
    const sessions = yield* SessionStore.Service
    const { id, type, ...data } = message
    yield* database.db
      .insert(SessionMessageTable)
      .values({ id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: 1 })
      .run()
    expect((yield* sessions.message(messageID))?.sessionID).toBe(sessionID)
  })

describe("propose_custom_profile persisted dependency closure", () => {
  it.live("distinguishes local and external pending Profile proposal records", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      const sessions = yield* SessionStore.Service
      const toolID = "call-profile-provenance"
      const time = { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) }
      const local = SessionMessage.Assistant.make({
        type: "assistant",
        id: SessionMessage.ID.make("msg_local_pending_profile"),
        agent: Agent.ID.make("build"),
        model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
        content: [
          SessionMessage.AssistantTool.make({
            type: "tool",
            id: toolID,
            name: ProposeCustomProfileTool.name,
            state: {
              status: "completed",
              input: Schema.encodeSync(CustomProfileProposal.Input)(profileInput()),
              content: [{ type: "text", text: "Awaiting dependency readback." }],
            },
            time,
          }),
        ],
        time,
      })
      const external = {
        ...local,
        id: SessionMessage.ID.make("msg_external_pending_profile"),
        executionMeta: { sourceID: "fixture-external", contributionID: "fixture", executionID: "fixture-execution" },
      }
      const encode = Schema.encodeSync(SessionMessage.Assistant)
      yield* database.db
        .insert(SessionMessageTable)
        .values(
          [local, external].map((message, index) => {
            const { id, type, ...data } = encode(message)
            return { id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: index + 1 }
          }),
        )
        .run()

      expect((yield* sessions.message(external.id))?.message).toMatchObject({
        type: "assistant",
        executionMeta: external.executionMeta,
      })
      expect(
        yield* ProposeCustomProfileTool.resolveSaved({ sessionID, messageID: local.id, id: toolID }),
      ).toMatchObject({
        status: "pending",
        pendingDependencies: [{ reason: "proposal_unavailable" }],
      })
      expect(
        yield* ProposeCustomProfileTool.resolveSaved({ sessionID, messageID: external.id, id: toolID }).pipe(
          Effect.result,
        ),
      ).toMatchObject({
        _tag: "Failure",
        failure: { message: "The exact completed Profile proposal is unavailable in this Session" },
      })
    }),
  )

  it.live("keeps an unsaved dependency pending and only canonicalizes exact approved readback", () =>
    Effect.gen(function* () {
      const f = yield* setup
      const database = yield* Database.Service
      const sessions = yield* SessionStore.Service
      const fs = yield* FSUtil.Service
      const profiles = yield* CustomProfile.Service
      const prompts = yield* PromptAsset.Service
      const resolver = yield* CompositionResolver.Service
      yield* recordPromptProposal(f.tools)
      const input = profileInput()
      const pendingResult = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(input),
          "call-profile-pending",
        ),
      )
      expect(pendingResult.status).toBe("completed")
      const pending = Schema.decodeUnknownSync(CustomProfileProposal.Output)(pendingResult.output)
      expect(pending.status).toBe("pending")
      expect(pending.pendingDependencies.map((entry) => entry.reason)).toEqual(["not_saved"])
      expect(Object.hasOwn(pending, "candidate")).toBe(false)
      expect(Object.hasOwn(pending, "plan")).toBe(false)
      expect(pending.draft.root?.revision).toBeUndefined()
      const profileMessageID = SessionMessage.ID.make("msg_saved_profile_proposal")
      const recorded = Schema.encodeSync(SessionMessage.Assistant)(
        SessionMessage.Assistant.make({
          type: "assistant",
          id: profileMessageID,
          agent: Agent.ID.make("build"),
          model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
          content: [
            SessionMessage.AssistantTool.make({
              type: "tool",
              id: "call-profile-pending",
              name: ProposeCustomProfileTool.name,
              state: {
                status: "completed",
                input: Schema.encodeSync(CustomProfileProposal.Input)(input),
                content: [{ type: "text", text: "Review this pending Profile proposal." }],
                metadata: pendingResult.metadata,
              },
              time: { created: DateTime.makeUnsafe(2), completed: DateTime.makeUnsafe(3) },
            }),
          ],
          time: { created: DateTime.makeUnsafe(2), completed: DateTime.makeUnsafe(3) },
        }),
      )
      const { id, type, ...data } = recorded
      yield* database.db
        .insert(SessionMessageTable)
        .values({ id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: 2 })
        .run()
      const source = { sessionID, messageID: profileMessageID, id: "call-profile-pending" }
      const beforeReadback = yield* sessions.message(profileMessageID)
      expect(yield* ProposeCustomProfileTool.resolveSaved(source)).toEqual(pending)
      expect(yield* sessions.message(profileMessageID)).toEqual(beforeReadback)
      expect(yield* fs.exists(path.join(f.location.directory, ".omnixa/custom-profiles/review.yaml"))).toBe(false)
      const saved = yield* executeTool(
        f.tools,
        call(
          ApplyAssetTool.name,
          { kind: "prompt", candidate: prompt, scope: "location", baseRevision: null, overwrite: false },
          "call-save-dependency",
        ),
      )
      expect(saved.status).toBe("completed")
      const selected = yield* prompts.select("location")
      const asset = yield* selected.getByPath(prompt.relativePath)
      expect((yield* selected.readSource(asset.relativePath)).content).toBe(
        PromptAssetService.render(Schema.decodeUnknownSync(Candidate)(prompt)),
      )
      const readyResult = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(input),
          "call-profile-ready",
        ),
      )
      expect(readyResult.status).toBe("completed")
      const ready = Schema.decodeUnknownSync(CustomProfileProposal.Output)(readyResult.output)
      if (ready.status !== "ready") throw new Error("Expected a canonical ready Profile")
      expect(yield* ProposeCustomProfileTool.resolveSaved(source)).toEqual(ready)
      expect(yield* sessions.message(profileMessageID)).toEqual(beforeReadback)
      expect(ready.pendingDependencies).toEqual([])
      expect(ready.candidate.profile.root?.source).toBe("builtin")
      expect(ready.candidate.profile.root?.id).toBe("build")
      expect(ready.candidate.profile.root?.revision).toMatch(/^[a-f0-9]{64}$/)
      expect(ready.candidate.profile.bindings.orchestrator?.prompts).toEqual([
        {
          kind: "prompt",
          relativePath: prompt.relativePath,
          revision: Composition.Revision.make(asset.revision),
          target: selected.target,
        },
      ])
      expect(ready.plan.valid).toBe(true)
      expect(ready.plan.input.source).toBe("profile")
      expect(Schema.decodeUnknownSync(CustomProfileProposal.Json)(readyResult.metadata)).toEqual(ready)
      expect(yield* profiles.list()).toEqual([])
      const savedProfile = yield* executeTool(
        f.tools,
        call(
          ApplyAssetTool.name,
          {
            kind: "custom-profile",
            candidate: Schema.encodeSync(CustomProfileProposal.Ready)(ready).candidate,
            baseRevision: null,
            overwrite: false,
          },
          "call-save-profile",
        ),
      )
      expect(savedProfile.status).toBe("completed")
      const profile = yield* profiles.getByPath(ready.candidate.relativePath)
      expect(profile.profile).toEqual(ready.candidate.profile)
      const adopted = yield* resolver.freeze(
        new Composition.FreezeInput({
          input: new Composition.ProfileInput({
            source: "profile",
            profilePath: profile.relativePath,
            profileRevision: Composition.Revision.make(profile.revision),
          }),
        }),
      )
      expect(adopted.data.root).toEqual(ready.candidate.profile.root)
      expect(adopted.data.bindings?.orchestrator?.prompts[0]?.revision).toBe(Composition.Revision.make(asset.revision))
    }),
  )

  it.live(
    "refreshes only one exact completed Profile proposal from the owning Session and decodes its original input",
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        const database = yield* Database.Service
        const profiles = yield* CustomProfile.Service
        yield* recordPromptProposal(f.tools)
        const input = Schema.encodeSync(CustomProfileProposal.Input)(profileInput())
        const result = yield* executeTool(f.tools, call(ProposeCustomProfileTool.name, input, "call-saved-profile"))
        expect(result.status).toBe("completed")
        const tool = {
          type: "tool",
          id: "call-saved-profile",
          name: ProposeCustomProfileTool.name,
          state: {
            status: "completed",
            input,
            content: [{ type: "text", text: "Review this Profile proposal." }],
            metadata: result.metadata,
          },
          time: { created: 2, completed: 3 },
        }
        const cases = [
          { label: "valid", content: [tool] },
          { label: "running", content: [{ ...tool, state: { status: "running", input, metadata: {} } }] },
          {
            label: "failed",
            content: [{ ...tool, state: { status: "error", input, error: { type: "aborted", message: "Rejected" } } }],
          },
          { label: "wrong-tool", content: [{ ...tool, name: "propose_prompt_asset" }] },
          { label: "duplicate", content: [tool, tool] },
          { label: "invalid-input", content: [{ ...tool, state: { ...tool.state, input: {} } }] },
        ]
        yield* Effect.forEach(cases, (entry, index) =>
          Effect.gen(function* () {
            const message = Schema.encodeSync(SessionMessage.Assistant)(
              Schema.decodeUnknownSync(SessionMessage.Assistant)({
                type: "assistant",
                id: `msg_saved_profile_${entry.label}`,
                agent: "build",
                model: { id: "fixture-model", providerID: "fixture-provider" },
                content: entry.content,
                time: { created: 2, completed: 3 },
              }),
            )
            const { id, type, ...data } = message
            yield* database.db
              .insert(SessionMessageTable)
              .values({ id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: index + 2 })
              .run()
            const refreshed = yield* ProposeCustomProfileTool.resolveSaved({
              sessionID,
              messageID: SessionMessage.ID.make(id),
              id: tool.id,
            }).pipe(Effect.result)
            if (entry.label === "valid") {
              expect(refreshed).toMatchObject({
                _tag: "Success",
                success: { status: "pending", pendingDependencies: [{ reason: "not_saved" }] },
              })
              return
            }
            expect(refreshed).toMatchObject({ _tag: "Failure", failure: { _tag: "Tool.Error" } })
          }),
        )
        const exact = { sessionID, messageID: SessionMessage.ID.make("msg_saved_profile_valid"), id: tool.id }
        yield* Effect.forEach(
          [
            { ...exact, sessionID: Session.ID.make("ses_other_profile") },
            { ...exact, messageID: SessionMessage.ID.make("msg_saved_profile_missing") },
            { ...exact, id: "call-other-profile" },
          ],
          (source) =>
            Effect.gen(function* () {
              expect(yield* ProposeCustomProfileTool.resolveSaved(source).pipe(Effect.result)).toMatchObject({
                _tag: "Failure",
                failure: { _tag: "Tool.Error" },
              })
            }),
        )
        expect(yield* profiles.list()).toEqual([])
      }),
  )

  it.live("rejects same-name content drift and unrelated durable proposal sources", () =>
    Effect.gen(function* () {
      const f = yield* setup
      const prompts = yield* PromptAssetService.Service
      const profiles = yield* CustomProfile.Service
      yield* recordPromptProposal(f.tools)
      const candidate = Schema.decodeUnknownSync(Candidate)({
        ...prompt,
        template: "Different instructions with the same name.",
      })
      const inspected = yield* prompts.inspect({ candidate, scope: "location" })
      yield* prompts.apply({ candidate, target: inspected.target, baseRevision: null, overwrite: false })
      const input = profileInput()
      const mismatch = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(input),
          "call-profile-mismatch",
        ),
      )
      expect(mismatch.status).toBe("completed")
      expect(Schema.decodeUnknownSync(CustomProfileProposal.Output)(mismatch.output)).toMatchObject({
        status: "pending",
        pendingDependencies: [{ reason: "readback_mismatch" }],
      })
      const changed = Schema.decodeUnknownSync(CustomProfileProposal.Input)({
        ...input,
        dependencies: [
          {
            ...input.dependencies[0],
            candidate: { ...prompt, template: "Different instructions with the same name." },
          },
        ],
      })
      const foreign = yield* executeTool(f.tools, {
        ...call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(changed),
          "call-profile-foreign",
        ),
        sessionID: Session.ID.make("ses_other_profile"),
      })
      expect(foreign.status).toBe("completed")
      expect(Schema.decodeUnknownSync(CustomProfileProposal.Output)(foreign.output)).toMatchObject({
        status: "pending",
        pendingDependencies: [{ reason: "proposal_unavailable" }],
      })
      const tampered = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(changed),
          "call-profile-tampered",
        ),
      )
      expect(tampered.status).toBe("completed")
      expect(Schema.decodeUnknownSync(CustomProfileProposal.Output)(tampered.output)).toMatchObject({
        status: "pending",
        pendingDependencies: [{ reason: "proposal_mismatch" }],
      })
      expect(yield* profiles.list()).toEqual([])
    }),
  )

  it.live("rebuilds a saved Agent root and exact MCP binding from two durable proposal readbacks", () =>
    Effect.gen(function* () {
      const f = yield* setup
      const database = yield* Database.Service
      const sessions = yield* SessionStore.Service
      const agents = yield* AgentAsset.Service
      const mcps = yield* MCPAsset.Service
      const profiles = yield* CustomProfile.Service
      const fs = yield* FSUtil.Service
      yield* registerToolPlugin(ProposeAgentAssetTool.Plugin)
      yield* registerToolPlugin(ProposeMCPAssetTool.Plugin)
      const dependencyMessageID = SessionMessage.ID.make("msg_profile_agent_mcp")
      const agentCandidate = {
        name: "review-root",
        description: "Evidence review root",
        relativePath: "review-root.md",
        config: "mode: primary\npermissions:\n  - action: read\n    resource: src/**\n    effect: allow",
        source: "Review saved evidence through exact references.",
      }
      const mcpCandidate = {
        name: "evidence",
        description: "Controlled evidence endpoint",
        relativePath: "evidence.md",
        command: "bun",
        args: ["evidence-server.ts"],
        env: {},
        configJson: "{}",
      }
      const proposals = [
        { name: "propose_agent_asset", input: agentCandidate, id: "call-profile-agent-source" },
        { name: "propose_mcp_asset", input: mcpCandidate, id: "call-profile-mcp-source" },
      ]
      const outputs = yield* Effect.forEach(proposals, (proposal) =>
        executeTool(f.tools, call(proposal.name, proposal.input, proposal.id)),
      )
      expect(outputs.map((result) => result.status)).toEqual(["completed", "completed"])
      const message = Schema.encodeSync(SessionMessage.Assistant)(
        SessionMessage.Assistant.make({
          type: "assistant",
          id: dependencyMessageID,
          agent: Agent.ID.make("build"),
          model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
          content: proposals.map((proposal, index) =>
            SessionMessage.AssistantTool.make({
              type: "tool",
              id: proposal.id,
              name: proposal.name,
              state: {
                status: "completed",
                input: proposal.input,
                content: [{ type: "text", text: "Review this asset proposal." }],
                metadata: outputs[index]?.metadata,
              },
              time: { created: DateTime.makeUnsafe(index), completed: DateTime.makeUnsafe(index + 1) },
            }),
          ),
          time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(2) },
        }),
      )
      const { id, type, ...data } = message
      yield* database.db
        .insert(SessionMessageTable)
        .values({ id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: 1 })
        .run()
      expect((yield* sessions.message(dependencyMessageID))?.sessionID).toBe(sessionID)
      const input = Schema.decodeUnknownSync(CustomProfileProposal.Input)({
        ...profileInput(),
        name: "Asset root profile",
        relativePath: "asset-root.yaml",
        dependencies: [
          {
            kind: "agent",
            root: true,
            candidate: agentCandidate,
            source: { messageID: dependencyMessageID, id: proposals[0]?.id },
          },
          {
            kind: "mcp",
            candidate: mcpCandidate,
            source: { messageID: dependencyMessageID, id: proposals[1]?.id },
            binding: { serverName: "evidence", transport: "stdio", command: ["bun", "evidence-server.ts"] },
          },
        ],
      })
      const pendingResult = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(input),
          "call-assets-pending",
        ),
      )
      expect(pendingResult.status).toBe("completed")
      const pending = Schema.decodeUnknownSync(CustomProfileProposal.Output)(pendingResult.output)
      expect(pending).toMatchObject({
        status: "pending",
        pendingDependencies: [{ reason: "not_saved" }, { reason: "not_saved" }],
      })
      expect(Object.hasOwn(pending, "candidate")).toBe(false)
      expect(Object.hasOwn(pending, "plan")).toBe(false)
      const savedAgent = yield* executeTool(
        f.tools,
        call(
          ApplyAssetTool.name,
          { kind: "agent", candidate: agentCandidate, baseRevision: null, overwrite: false },
          "call-save-profile-agent",
        ),
      )
      expect(savedAgent.status).toBe("completed")
      const partialResult = yield* executeTool(
        f.tools,
        call(
          ProposeCustomProfileTool.name,
          Schema.encodeSync(CustomProfileProposal.Input)(input),
          "call-assets-partial",
        ),
      )
      expect(partialResult.status).toBe("completed")
      const partial = Schema.decodeUnknownSync(CustomProfileProposal.Output)(partialResult.output)
      expect(partial).toMatchObject({
        status: "pending",
        pendingDependencies: [{ dependency: { kind: "mcp" }, reason: "not_saved" }],
      })
      expect(Object.hasOwn(partial, "candidate")).toBe(false)
      expect(Object.hasOwn(partial, "plan")).toBe(false)
      const savedMcp = yield* executeTool(
        f.tools,
        call(
          ApplyAssetTool.name,
          { kind: "mcp", candidate: mcpCandidate, baseRevision: null, overwrite: false },
          "call-save-profile-mcp",
        ),
      )
      expect(savedMcp.status).toBe("completed")
      const actualRoot = yield* agents.getByPath(agentCandidate.relativePath)
      const actualMcp = yield* mcps.getByPath(mcpCandidate.relativePath)
      const rootDependency = input.dependencies.find((entry) => entry.kind === "agent")
      const mcpDependency = input.dependencies.find((entry) => entry.kind === "mcp")
      if (rootDependency?.kind !== "agent" || mcpDependency?.kind !== "mcp")
        throw new Error("Expected both dependency fixtures")
      expect((yield* agents.readSource(actualRoot.relativePath)).content).toBe(
        AgentAssetService.render(rootDependency.candidate),
      )
      expect((yield* mcps.readSource(actualMcp.relativePath)).content).toBe(
        MCPAssetService.render(mcpDependency.candidate),
      )
      const readyResult = yield* executeTool(
        f.tools,
        call(ProposeCustomProfileTool.name, Schema.encodeSync(CustomProfileProposal.Input)(input), "call-assets-ready"),
      )
      expect(readyResult.status).toBe("completed")
      const ready = Schema.decodeUnknownSync(CustomProfileProposal.Output)(readyResult.output)
      if (ready.status !== "ready") throw new Error("Expected exact multi-dependency readback")
      expect(ready.pendingDependencies).toEqual([])
      expect(ready.candidate.profile.root).toEqual(
        new Composition.AssetRoot({
          source: "asset",
          id: Agent.ID.make(actualRoot.name),
          kind: "agent",
          relativePath: actualRoot.relativePath,
          revision: Composition.Revision.make(actualRoot.revision),
        }),
      )
      expect(ready.candidate.profile.agents).toEqual([])
      expect(ready.candidate.profile.mcpBindings).toEqual([
        {
          serverName: "evidence",
          transport: "stdio",
          command: ["bun", "evidence-server.ts"],
          ref: { relativePath: actualMcp.relativePath, revision: Composition.Revision.make(actualMcp.revision) },
        },
      ])
      expect(ready.plan.valid).toBe(false)
      expect(ready.plan.diagnostics.map((entry) => entry.code)).toContain("mcp_not_connected")
      expect(Schema.decodeUnknownSync(CustomProfileProposal.Json)(readyResult.metadata)).toEqual(ready)
      expect(yield* profiles.list()).toEqual([])
      expect(yield* fs.exists(path.join(f.location.directory, ".omnixa/custom-profiles/asset-root.yaml"))).toBe(false)
      const savedProfile = yield* executeTool(
        f.tools,
        call(
          ApplyAssetTool.name,
          {
            kind: "custom-profile",
            candidate: Schema.encodeSync(CustomProfileProposal.Ready)(ready).candidate,
            baseRevision: null,
            overwrite: false,
          },
          "call-save-assets-profile",
        ),
      )
      expect(savedProfile.status).toBe("completed")
      expect((yield* profiles.getByPath(ready.candidate.relativePath)).profile).toEqual(ready.candidate.profile)
    }),
  )

  it.live(
    "returns messageID and id from propose_agent_asset, omits pinned on new normalized paths, preserves CAS, and reads back in profile",
    () =>
      Effect.gen(function* () {
        const f = yield* setup
        yield* registerToolPlugin(ProposeAgentAssetTool.Plugin)
        const agents = yield* AgentAsset.Service
        const rawInput = {
          name: "docs-maintainer",
          description: "Maintains README documentation",
          config: "mode: primary",
          source: "Inspect docs and fix drift.",
          relativePath: "docs-maintainer",
        }
        const agentResult = yield* executeTool(f.tools, call("propose_agent_asset", rawInput, "call-agent-source"))
        if (agentResult.status !== "completed") throw new Error(JSON.stringify(agentResult))
        expect(agentResult.output).toMatchObject({ relativePath: "docs-maintainer.md", exists: false })
        expect(agentResult.metadata).toMatchObject({
          relativePath: "docs-maintainer.md",
          exists: false,
          revision: null,
        })
        expect((agentResult.metadata as Record<string, unknown> | undefined)?.pinned).toBeUndefined()
        const text = (agentResult.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("\n")
        expect(text).toContain(`messageID="msg_tool_test"`)
        expect(text).toContain(`id="call-agent-source"`)

        // Persist the proposed agent via ApplyAssetTool, then verify existing-target pinning and strict baseRevision CAS.
        const savedAgentResult = yield* executeTool(
          f.tools,
          call(
            ApplyAssetTool.name,
            {
              kind: "agent",
              candidate: { ...rawInput, relativePath: "docs-maintainer.md" },
              baseRevision: null,
              overwrite: false,
            },
            "call-apply-agent-normalized",
          ),
        )
        expect(savedAgentResult.status).toBe("completed")
        const savedAgent = yield* agents.getByPath("docs-maintainer.md")
        const existingProposal = yield* executeTool(
          f.tools,
          call("propose_agent_asset", rawInput, "call-agent-existing"),
        )
        if (existingProposal.status !== "completed") throw new Error(JSON.stringify(existingProposal))
        expect(existingProposal.metadata).toMatchObject({
          relativePath: "docs-maintainer.md",
          exists: true,
          revision: savedAgent.revision,
          pinned: true,
        })
        const casWithoutExt = yield* executeTool(
          f.tools,
          call("propose_agent_asset", { ...rawInput, baseRevision: savedAgent.revision }, "call-agent-cas-no-ext"),
        )
        expect(casWithoutExt.status).toBe("error")

        // Record the original agent proposal in session history and confirm profile dependency readback resolves it.
        const database = yield* Database.Service
        const agentMsgID = SessionMessage.ID.make("msg_agent_dep_normalized")
        const encodedAgentMsg = Schema.encodeSync(SessionMessage.Assistant)(
          SessionMessage.Assistant.make({
            type: "assistant",
            id: agentMsgID,
            agent: Agent.ID.make("build"),
            model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
            content: [
              SessionMessage.AssistantTool.make({
                type: "tool",
                id: "call-agent-source",
                name: "propose_agent_asset",
                state: {
                  status: "completed",
                  input: rawInput,
                  content: [{ type: "text", text }],
                  metadata: agentResult.metadata,
                },
                time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
              }),
            ],
            time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
          }),
        )
        const { id, type, ...data } = encodedAgentMsg
        yield* database.db
          .insert(SessionMessageTable)
          .values({ id: SessionMessage.ID.make(id), type, data, session_id: sessionID, seq: 1 })
          .run()

        const profileResult = yield* executeTool(
          f.tools,
          call(
            ProposeCustomProfileTool.name,
            {
              ...Schema.encodeSync(CustomProfileProposal.Input)(profileInput()),
              relativePath: "docs-maintainer-profile",
              dependencies: [
                {
                  kind: "agent",
                  role: "executor",
                  candidate: { ...rawInput, relativePath: "docs-maintainer.md" },
                  source: { messageID: agentMsgID, id: "call-agent-source" },
                },
              ],
            },
            "call-profile-normalized-path",
          ),
        )
        if (profileResult.status !== "completed") throw new Error(JSON.stringify(profileResult))
        const decodedProfile = Schema.decodeUnknownSync(CustomProfileProposal.Output)(profileResult.output)
        expect(decodedProfile.status).toBe("ready")
        if (decodedProfile.status !== "ready") throw new Error("Expected ready profile")
        expect(decodedProfile.candidate.relativePath).toBe("docs-maintainer-profile.yaml")
        expect(decodedProfile.candidate.profile.agents).toEqual([
          expect.objectContaining({
            kind: "agent",
            relativePath: "docs-maintainer.md",
            revision: savedAgent.revision,
          }),
        ])
      }),
  )
})
