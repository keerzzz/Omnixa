import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { DateTime, Effect, Layer, Schema } from "effect"
import { OpenAIChat } from "@omnixa/ai/protocols/openai-chat"
import { Auth } from "@omnixa/ai/route"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Bus } from "@omnixa/core/bus"
import { CompositionResolver } from "@omnixa/core/composition-resolver"
import { CustomProfile } from "@omnixa/core/custom-profile"
import { Database } from "@omnixa/core/database/database"
import { EventTable } from "@omnixa/core/event/sql"
import { InstructionBuiltIns } from "@omnixa/core/instructions/builtins"
import { InstructionDiscovery } from "@omnixa/core/instruction-discovery"
import { Instructions } from "@omnixa/core/instructions/index"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { buildLocationServiceMap } from "@omnixa/core/location-services"
import { McpConnection } from "@omnixa/core/mcp/connection"
import { McpInstructions } from "@omnixa/core/mcp/instructions"
import { Model } from "@omnixa/core/model"
import { ModelResolver } from "@omnixa/core/model-resolver"
import { Permission } from "@omnixa/core/permission"
import { Plugin } from "@omnixa/core/plugin"
import { AgentPlugin } from "@omnixa/core/plugin/agent"
import { IdentityPlugin } from "@omnixa/core/plugin/identity"
import { OptimizePlugin } from "@omnixa/core/plugin/optimize"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { PluginSupervisor } from "@omnixa/core/plugin/supervisor"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { Provider } from "@omnixa/core/provider"
import { ReferenceInstructions } from "@omnixa/core/reference/instructions"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionProjector } from "@omnixa/core/session/projector"
import { SessionRunnerModel } from "@omnixa/core/session/runner/model"
import { SessionMessageTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { SkillAsset } from "@omnixa/core/skill-asset"
import { SkillInstructions } from "@omnixa/core/skill/instructions"
import { Snapshot } from "@omnixa/core/snapshot"
import { Tool } from "@omnixa/core/tool"
import { ApplyAssetTool } from "@omnixa/core/tool/apply-asset"
import { ProposeAgentAssetTool } from "@omnixa/core/tool/propose-agent-asset"
import { ProposeCustomProfileTool } from "@omnixa/core/tool/propose-custom-profile"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { isolatedLocation } from "./fixture/isolated-location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { withCustomMode } from "./lib/product-mode"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"
import { agentHost, host, modelHost, noProviders } from "./plugin/host"

const testModel = OpenAIChat.route
  .with({
    endpoint: { baseURL: "https://example.invalid/v1" },
    auth: Auth.bearer("test-key"),
    generation: { maxTokens: 256, temperature: 0 },
  })
  .model({ id: "slice1-fixture-model" })

const testModelInfo = Model.Info.make(
  Model.Info.default(Provider.ID.make(testModel.provider), Model.ID.make(testModel.id)),
)

const resolvedModel = SessionRunnerModel.resolved(testModel, {
  capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
  cost: [],
  limit: { context: 128_000, output: 4_096 },
})

const testLLM = TestLLM.layer({ fallback: [] })

const locationMapNode = makeGlobalNode({
  service: LocationServiceMap.Service,
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const global = yield* Global.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      return buildLocationServiceMap([
        ...isolatedLocation,
        Global.node.replace(Layer.succeed(Global.Service, global)),
        Database.node.replace(Layer.succeed(Database.Service, database)),
        Bus.node.replace(Layer.succeed(Bus.Service, bus)),
        Permission.node.replace(
          permissionLayer({
            assert: () => Effect.void,
            effectiveRules: () => Effect.succeed([{ action: "*", resource: "*", effect: "allow" }]),
          }),
        ),
        McpConnection.node.replace(Layer.mock(McpConnection.Service, { facts: () => Effect.succeed([]) })),
        Snapshot.node.replace(Snapshot.noopLayer),
        LayerNodePlatform.llmClient.replace(TestLLM.clientLayer.pipe(Layer.provide(testLLM))),
        SessionRunnerModel.node.replace(
          Layer.mock(SessionRunnerModel.Service, { resolve: () => Effect.succeed(resolvedModel) }),
        ),
        ModelResolver.node.replace(
          Layer.mock(ModelResolver.Service, {
            resolve: () => Effect.succeed(resolvedModel),
            resolveModel: () => Effect.succeed(resolvedModel),
          }),
        ),
        Model.node.replace(
          Layer.mock(Model.Service, {
            selection: () => Effect.succeed(undefined),
            get: () => Effect.succeed(testModelInfo),
            all: () => Effect.succeed([testModelInfo]),
            available: () => Effect.succeed([testModelInfo]),
            default: () => Effect.succeed(testModelInfo),
            small: () => Effect.succeed(testModelInfo),
          }),
        ),
        InstructionBuiltIns.node.replace(
          Layer.mock(InstructionBuiltIns.Service, { load: () => Effect.succeed(Instructions.empty) }),
        ),
        InstructionDiscovery.node.replace(
          Layer.mock(InstructionDiscovery.Service, {
            project: false,
            global: false,
            load: () => Effect.succeed(Instructions.empty),
          }),
        ),
        SkillInstructions.node.replace(
          Layer.mock(SkillInstructions.Service, { load: () => Effect.succeed(Instructions.empty) }),
        ),
        ReferenceInstructions.node.replace(
          Layer.mock(ReferenceInstructions.Service, { load: () => Effect.succeed(Instructions.empty) }),
        ),
        McpInstructions.node.replace(
          Layer.mock(McpInstructions.Service, { load: () => Effect.succeed(Instructions.empty) }),
        ),
        PluginSupervisor.node.replace(Layer.empty),
        Plugin.node.replace(Layer.mock(Plugin.Service, { awaitActivation: Effect.void })),
      ])
    }),
  ).pipe(Layer.orDie),
  deps: [Global.node, Database.node, Bus.node],
})

const closureLayer = Layer.merge(
  testLLM,
  AppNodeBuilder.build(
    LayerNode.group([
      FSUtil.node,
      Global.node,
      Database.node,
      Bus.node,
      SessionProjector.node,
      SessionStore.node,
      SessionComposition.node,
      SessionExecution.node,
      LocationServiceMap.node,
      Session.node,
    ]),
    [
      Global.node.replace(tempGlobalLayer),
      Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
      Bus.node.replace(Bus.configured({ persist: true })),
      LocationServiceMap.node.replace(locationMapNode),
    ],
  ),
)

const it = testEffect(closureLayer)

describe("Slice 1 real-runner vertical closure", () => {
  it.live(
    "proposes extensionless asset, preserves existing skill ref in saved Profile, adopts via real resolver, executes real tool in SessionRunner, and keeps historical snapshot unchanged",
    () =>
      withCustomMode(
        "true",
        Effect.gen(function* () {
          const dir = yield* tmpdirScoped()
          const directory = AbsolutePath.make(dir.path)
          const ref = Location.Ref.make({ directory })
          const database = yield* Database.Service
          const session = yield* Session.Service
          const execution = yield* SessionExecution.Service
          const compositions = yield* SessionComposition.Service
          const locations = yield* LocationServiceMap.Service
          const llm = yield* TestLLM.Service

          yield* database.db
            .insert(ProjectTable)
            .values({ id: Project.ID.global, worktree: directory, sandboxes: [] })
            .onConflictDoNothing()
            .run()

          const locationCtx = yield* locations.contextEffect(ref)
          yield* Effect.gen(function* () {
            const tools = yield* Tool.Service
            const agents = yield* Agent.Service
            const models = yield* Model.Service
            const hooks = yield* PluginHooks.Service
            const resolver = yield* CompositionResolver.Service
            const skills = yield* SkillAsset.Service
            const agentAssets = yield* AgentAsset.Service
            const profiles = yield* CustomProfile.Service

            const pluginHost = host({
              agent: agentHost(agents),
              model: modelHost(models),
              provider: noProviders,
              session: { hook: (name, callback) => hooks.register("session", name, callback) },
            })
            yield* AgentPlugin.Plugin.effect(pluginHost)
            yield* Effect.forEach(OptimizePlugin.Plugins, (plugin) => plugin.effect(pluginHost), { discard: true })
            yield* IdentityPlugin.Plugin.effect(pluginHost)
            yield* registerToolPlugin(ProposeAgentAssetTool.Plugin)
            yield* registerToolPlugin(ProposeCustomProfileTool.Plugin)
            yield* registerToolPlugin(ApplyAssetTool.Plugin)

            // Register a real workspace verification tool to prove the adopted SessionRunner executes real tool calls.
            const toolCalls: { file: string }[] = []
            yield* tools.transform((editor) =>
              editor.add({
                name: "audit_docs",
                options: { codemode: false, permission: "read" },
                description: "Audit README documentation against source",
                input: Schema.Struct({ file: Schema.String }),
                output: Schema.Struct({ ok: Schema.Boolean, summary: Schema.String }),
                execute: (input) =>
                  Effect.sync(() => {
                    toolCalls.push({ file: input.file })
                    return {
                      output: { ok: true, summary: `${input.file} verified: 0 drift issues.` },
                      content: [{ type: "text" as const, text: `${input.file} verified: 0 drift issues.` }],
                    }
                  }),
              }),
            )

            // 1. Create a historical Custom session and capture its exact frozen SnapshotV2 before Slice 1 mutations.
            const historicalInput = new Composition.TemporaryInput({
              source: "temporary",
              root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
              agents: [],
              bindings: {},
              presentation: "native",
              requestedCapabilities: [],
            })
            const historicalPlan = yield* resolver.resolve(historicalInput)
            const historicalCreated = yield* session.createCustom({
              location: { directory },
              composition: historicalPlan.input,
              expectedPlanDigest: historicalPlan.digest,
              title: "Historical Custom Session",
            })
            const historicalBefore = yield* compositions.get(historicalCreated.session.id)

            // 2. Seed an existing project Skill that must be preserved verbatim in the saved Profile.
            const skillOwner = yield* skills.select("project")
            const seedSkill = yield* executeTool(tools, {
              sessionID: historicalCreated.session.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-seed-existing-skill",
                name: ApplyAssetTool.name,
                input: {
                  kind: "skill",
                  scope: "project",
                  candidate: {
                    name: "existing-guidelines",
                    description: "Existing README guidelines",
                    slash: false,
                    content: "Always check README exports against src/index.ts.\n",
                    triggers: [],
                    tags: [],
                    relativePath: "existing-guidelines.md",
                  },
                  baseRevision: null,
                  overwrite: false,
                },
              },
            })
            if (seedSkill.status !== "completed") throw new Error(JSON.stringify(seedSkill))
            yield* skillOwner.reload()
            const existingSkill = yield* skillOwner.getByPath("existing-guidelines.md")

            // 3. Create a Meta build session and run real propose_agent_asset (extensionless path) -> save -> propose_custom_profile -> save.
            const buildSession = yield* session.create({
              location: { directory },
              mode: "chat",
              agent: Agent.ID.make("meta"),
              title: "Build Docs Auditor",
            })
            const rawAgentInput = {
              name: "docs-maintainer",
              description: "Maintains README documentation",
              config: "mode: primary",
              source: "Inspect docs and fix drift.",
              relativePath: "docs-maintainer",
            }
            const agentProposal = yield* executeTool(tools, {
              sessionID: buildSession.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-propose-docs-agent",
                name: "propose_agent_asset",
                input: rawAgentInput,
              },
            })
            if (agentProposal.status !== "completed") throw new Error(JSON.stringify(agentProposal))
            expect(agentProposal.metadata).toMatchObject({
              relativePath: "docs-maintainer.md",
              exists: false,
              revision: null,
            })
            expect((agentProposal.metadata as Record<string, unknown> | undefined)?.pinned).toBeUndefined()

            const appliedAgent = yield* executeTool(tools, {
              sessionID: buildSession.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-apply-docs-agent",
                name: ApplyAssetTool.name,
                input: {
                  kind: "agent",
                  candidate: { ...rawAgentInput, relativePath: "docs-maintainer.md" },
                  baseRevision: null,
                  overwrite: false,
                },
              },
            })
            expect(appliedAgent.status).toBe("completed")
            yield* agentAssets.reload()
            const savedAgent = yield* agentAssets.getByPath("docs-maintainer.md")

            // Record the completed tool message in the build session so propose_custom_profile resolves its exact source.
            const depMessageID = SessionMessage.ID.make("msg_slice1_agent_dep")
            const encodedDepMessage = Schema.encodeSync(SessionMessage.Assistant)(
              SessionMessage.Assistant.make({
                type: "assistant",
                id: depMessageID,
                agent: Agent.ID.make("meta"),
                model: Schema.decodeUnknownSync(Model.Ref)({ id: testModel.id, providerID: testModel.provider }),
                content: [
                  SessionMessage.AssistantTool.make({
                    type: "tool",
                    id: "call-propose-docs-agent",
                    name: "propose_agent_asset",
                    state: {
                      status: "completed",
                      input: rawAgentInput,
                      content: [{ type: "text", text: "Candidate ready" }],
                      metadata: agentProposal.metadata,
                    },
                    time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
                  }),
                ],
                time: { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) },
              }),
            )
            const { id, type, ...depData } = encodedDepMessage
            yield* database.db
              .insert(SessionMessageTable)
              .values({ id: SessionMessage.ID.make(id), type, data: depData, session_id: buildSession.id, seq: 1 })
              .run()

            const profileProposalResult = yield* executeTool(tools, {
              sessionID: buildSession.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-propose-docs-profile",
                name: ProposeCustomProfileTool.name,
                input: {
                  name: "Docs Auditor",
                  description: "Audits README drift using docs-maintainer and existing guidelines",
                  relativePath: "docs-auditor",
                  goal: "Verify README documentation matches source exports",
                  inputs: ["README.md"],
                  deliverables: ["Verification summary"],
                  acceptance: ["audit_docs executed and 0 drift confirmed"],
                  draft: {
                    root: { source: "builtin", id: "build" },
                    agents: [],
                    bindings: {
                      orchestrator: {
                        prompts: [],
                        commands: [],
                        skills: [
                          {
                            kind: "skill",
                            relativePath: existingSkill.relativePath,
                            revision: existingSkill.revision,
                            target: skillOwner.target,
                          },
                        ],
                      },
                    },
                    presentation: "native",
                    requestedCapabilities: [],
                    mcpBindings: [],
                  },
                  dependencies: [
                    {
                      kind: "agent",
                      role: "executor",
                      candidate: { ...rawAgentInput, relativePath: "docs-maintainer.md" },
                      source: { messageID: depMessageID, id: "call-propose-docs-agent" },
                    },
                  ],
                },
              },
            })
            if (profileProposalResult.status !== "completed") throw new Error(JSON.stringify(profileProposalResult))
            const readyProfile = Schema.decodeUnknownSync(CustomProfileProposal.Output)(profileProposalResult.output)
            if (readyProfile.status !== "ready")
              throw new Error(`Expected ready profile: ${JSON.stringify(readyProfile)}`)
            expect(readyProfile.candidate.relativePath).toBe("docs-auditor.yaml")
            expect(readyProfile.candidate.profile.agents).toEqual([
              expect.objectContaining({
                kind: "agent",
                relativePath: "docs-maintainer.md",
                revision: savedAgent.revision,
              }),
            ])
            expect(readyProfile.candidate.profile.bindings.orchestrator?.skills).toEqual([
              expect.objectContaining({
                kind: "skill",
                relativePath: existingSkill.relativePath,
                revision: existingSkill.revision,
                target: skillOwner.target,
              }),
            ])

            const savedProfileResult = yield* executeTool(tools, {
              sessionID: buildSession.id,
              ...toolIdentity,
              call: {
                type: "tool-call",
                id: "call-apply-docs-profile",
                name: ApplyAssetTool.name,
                input: {
                  kind: "custom-profile",
                  candidate: Schema.encodeSync(CustomProfileProposal.Ready)(readyProfile).candidate,
                  baseRevision: null,
                  overwrite: false,
                },
              },
            })
            expect(savedProfileResult.status).toBe("completed")
            yield* profiles.reload()
            const savedProfile = yield* profiles.getByPath("docs-auditor.yaml")

            // 4. Plan and adopt the saved Profile at its exact revision into a distinct Custom session.
            const adoptInput = new Composition.ProfileInput({
              source: "profile",
              profilePath: savedProfile.relativePath,
              profileRevision: Composition.Revision.make(savedProfile.revision),
            })
            const adoptPlan = yield* resolver.resolve(adoptInput)
            expect(adoptPlan.valid).toBe(true)
            const adopted = yield* session.createCustom({
              location: { directory },
              composition: adoptInput,
              expectedPlanDigest: adoptPlan.digest,
              title: "Docs Auditor Run",
            })
            expect(adopted.session.id).not.toBe(buildSession.id)
            expect(adopted.session.id).not.toBe(historicalCreated.session.id)

            // 5. Drive the real SessionRunner with controlled TestLLM replay executing audit_docs and settling idle.
            yield* llm.push(
              TestLLM.tool("call_audit_docs_1", "audit_docs", { file: "README.md" }),
              TestLLM.text("Audit complete: README.md verified: 0 drift issues.", "audit_final_text"),
            )
            const firstPrompt = yield* session.prompt({
              sessionID: adopted.session.id,
              text: "Audit README drift and verify",
              resume: false,
            })
            yield* session.resume(adopted.session.id)

            // 6. Verify real tool execution, exact transcript provenance, terminal idle state, and historical immutability.
            expect(toolCalls).toEqual([{ file: "README.md" }])
            const requests = llm.requests
            expect(requests).toHaveLength(2)
            expect(JSON.stringify(requests[1]?.messages)).toContain("README.md verified: 0 drift issues.")

            const history = yield* session.messages({ sessionID: adopted.session.id })
            const userMsg = history.find((item) => item.id === firstPrompt.id)
            expect(userMsg).toMatchObject({ type: "user", text: "Audit README drift and verify" })

            const toolMsg = history.find(
              (item) =>
                item.type === "assistant" &&
                item.content.some((part) => part.type === "tool" && part.id === "call_audit_docs_1"),
            )
            expect(toolMsg).toBeDefined()
            if (toolMsg?.type !== "assistant") throw new Error("Expected assistant tool step")
            const toolPart = toolMsg.content.find((part) => part.type === "tool" && part.id === "call_audit_docs_1")
            expect(toolPart).toMatchObject({
              type: "tool",
              name: "audit_docs",
              state: {
                status: "completed",
                content: [{ type: "text", text: "README.md verified: 0 drift issues." }],
              },
            })

            const finalMsg = history.find(
              (item) =>
                item.type === "assistant" &&
                item.content.some(
                  (part) =>
                    part.type === "text" && part.text.includes("Audit complete: README.md verified: 0 drift issues."),
                ),
            )
            expect(finalMsg).toBeDefined()

            // Verify newest message is terminal idle succeeded, preceded by completed final assistant step, and oldest is firstPrompt.
            expect(history[0]).toMatchObject({ type: "idle", outcome: "succeeded" })
            expect(history[1]).toMatchObject({
              type: "assistant",
              finish: "stop",
              content: [{ type: "text", text: "Audit complete: README.md verified: 0 drift issues." }],
            })
            expect(history.at(-1)).toMatchObject({ id: firstPrompt.id, type: "user" })
            const events = yield* database.db
              .select()
              .from(EventTable)
              .where(eq(EventTable.aggregate_id, adopted.session.id))
              .all()
            const eventTypes = events.map((event) => event.type)
            expect(eventTypes).toContain("session.inbox.delivered.1")
            expect(eventTypes).toContain("session.tool.success.2")
            expect(eventTypes).toContain("session.step.completed.1")
            expect(yield* execution.isActive(adopted.session.id)).toBe(false)

            // Historical Custom session snapshot must remain byte-for-byte identical before and after.
            const historicalAfter = yield* compositions.get(historicalCreated.session.id)
            expect(historicalBefore.version).toBe(2)
            expect(historicalAfter.version).toBe(2)
            if (historicalBefore.version !== 2 || historicalAfter.version !== 2)
              throw new Error("Expected SnapshotV2 for historical Custom session")
            expect(Schema.encodeSync(Schema.toCodecJson(Composition.SnapshotV2))(historicalAfter)).toEqual(
              Schema.encodeSync(Schema.toCodecJson(Composition.SnapshotV2))(historicalBefore),
            )
          }).pipe(Effect.provide(LocationMutation.layer), Effect.provideContext(locationCtx))
        }),
      ),
  )
})
