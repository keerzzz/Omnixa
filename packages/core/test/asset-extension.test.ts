import { describe, expect } from "bun:test"
import path from "node:path"
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { eq } from "drizzle-orm"
import { LLMEvent } from "@omnixa/ai"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { CommandAssetService } from "@omnixa/core/command-asset-service"
import { CompositionResolver } from "@omnixa/core/composition-resolver"
import { Credential } from "@omnixa/core/credential"
import { node } from "@omnixa/core/custom-profile"
import { CustomProfileService } from "@omnixa/core/custom-profile-service"
import { Database } from "@omnixa/core/database/database"
import { EventTable } from "@omnixa/core/event/sql"
import { FileAccess } from "@omnixa/core/file-access"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { MCPAsset } from "@omnixa/core/mcp-asset"
import { MCPAssetService } from "@omnixa/core/mcp-asset-service"
import { McpCredentialBindingStore } from "@omnixa/core/mcp/binding/store"
import { McpConnection } from "@omnixa/core/mcp/connection"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { AgentPlugin } from "@omnixa/core/plugin/agent"
import { PluginAssetService } from "@omnixa/core/plugin-asset-service"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { PromptAssetService } from "@omnixa/core/prompt-asset-service"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionProjector } from "@omnixa/core/session/projector"
import { createLLMEventPublisher } from "@omnixa/core/session/runner/publish-llm-event"
import { SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { Skill } from "@omnixa/core/skill"
import { SkillAssetService } from "@omnixa/core/skill-asset-service"
import { Tool } from "@omnixa/core/tool"
import { ApplyAssetTool } from "@omnixa/core/tool/apply-asset"
import { ListAssetsTool } from "@omnixa/core/tool/list-assets"
import { WorkflowAssetService } from "@omnixa/core/workflow-asset-service"
import { AssetPublication } from "@omnixa/schema/asset-publication"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { Integration } from "@omnixa/schema/integration"
import { Candidate } from "@omnixa/schema/mcp-asset"
import { McpScope } from "@omnixa/schema/mcp-scope"
import { Global } from "@omnixa/util/global"
import { FSUtil } from "@omnixa/util/fs-util"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { CompositionFixture } from "./lib/composition"
import { awaitWithTimeout, testEffect } from "./lib/effect"
import { withCustomModeEnabled } from "./lib/product-mode"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"
import { agentHost, host } from "./plugin/host"

withCustomModeEnabled()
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
      MCPAsset.node,
      Bus.node,
      ApprovalPresence.node,
      SessionComposition.node,
      SessionProjector.node,
      node,
      McpConnection.node,
      McpCredentialBindingStore.node,
      Credential.node,
      Tool.node,
      FileAccess.node,
      CompositionResolver.node,
      SessionStore.node,
      Skill.node,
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
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
      Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
      Bus.node.replace(Bus.configured({ persist: true })),
      Model.node.replace(
        Layer.mock(Model.Service, {
          revision: () => 0,
          selection: () => Effect.succeed(undefined),
          get: () => Effect.succeed(undefined),
        }),
      ),
    ],
  ),
)
const sessionID = Session.ID.make("ses_extension_closure")
const messageID = SessionMessage.ID.make("msg_extension_call")
const command = [process.execPath, path.join(import.meta.dir, "fixture/mcp/fake-mcp-server.mjs"), "credentialcheck"]
const call = (name: string, input: Record<string, unknown>, id: string) => ({
  sessionID,
  ...toolIdentity,
  agent: Agent.ID.make("meta"),
  call: { type: "tool-call" as const, id, name, input },
})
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
    const snapshot = yield* tools.snapshot()
    const fiber = yield* snapshot.execute(invocation).pipe(Effect.forkScoped)
    const request = yield* awaitWithTimeout(
      Effect.raceFirst(
        Deferred.await(asked),
        Fiber.join(fiber).pipe(
          Effect.flatMap((result) =>
            Effect.fail(
              new Error(
                `Extension tool ${invocation.call.id} completed before requesting permission: ${JSON.stringify(result)}`,
              ),
            ),
          ),
        ),
      ),
      `Extension tool ${invocation.call.id} did not ask its real Permission owner`,
      "3 seconds",
    )
    return { fiber, request }
  })
const discover = (tools: Tool.Interface, id: string) =>
  Effect.gen(function* () {
    const result = yield* executeTool(tools, call(ListAssetsTool.name, {}, id))
    expect(result.status).toBe("completed")
    return Schema.decodeUnknownSync(AssetPublication.Json)(result.metadata?.publication)
  })

describe("controlled asset extension closure", () => {
  it.live(
    "discovers a missing tool, saves its declaration, waits for its exact credential, calls and withdraws it with durable history",
    () =>
      Effect.gen(function* () {
        const location = yield* Location.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const fs = yield* FSUtil.Service
        const permissions = yield* Permission.Service
        const presence = yield* ApprovalPresence.Service
        const tools = yield* Tool.Service
        const agents = yield* Agent.Service
        const resolver = yield* CompositionResolver.Service
        const declarations = yield* MCPAsset.Service
        const profiles = yield* CustomProfileService.Service
        const connections = yield* McpConnection.Service
        const bindings = yield* McpCredentialBindingStore.Service
        const credentials = yield* Credential.Service
        const sessions = yield* SessionStore.Service
        yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
        yield* registerToolPlugin(ApplyAssetTool.Plugin)
        yield* registerToolPlugin(ListAssetsTool.Plugin)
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
            slug: "extension",
            version: "test",
            agent: "meta",
            mode: "custom",
            attended: 1,
          })
          .run()
        yield* CompositionFixture.attach(sessionID, Agent.Info.empty(Agent.ID.make("extension-executor")), {
          orchestrator: Agent.Info.make({
            ...Agent.Info.empty(Agent.ID.make("meta")),
            mode: "primary",
            permissions: [{ action: "*", resource: "*", effect: "ask" }],
          }),
        })
        yield* presence.bindResponder({ custom: true })
        expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "mcp_evidence_echo")).toBe(false)
        expect((yield* discover(tools, "call-discover-missing")).runtime.mcp).toEqual([])
        const saving = yield* park(
          call(
            ApplyAssetTool.name,
            {
              kind: "mcp",
              baseRevision: null,
              overwrite: false,
              candidate: {
                name: "evidence",
                description: "Controlled local evidence server",
                relativePath: "evidence.md",
                command: command[0],
                args: command.slice(1),
                env: {},
                configJson: "{}",
              },
            },
            "call-save-mcp",
          ),
        )
        expect(saving.request).toMatchObject({
          action: "edit",
          resources: [".omnixa/mcps/evidence.md"],
          source: { type: "tool", id: "call-save-mcp" },
          metadata: { kind: "mcp", files: [{ patch: expect.stringContaining("fake-mcp-server.mjs") }] },
        })
        expect(yield* fs.exists(path.join(location.directory, ".omnixa/mcps/evidence.md"))).toBe(false)
        expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "mcp_evidence_echo")).toBe(false)
        yield* permissions.reply({ requestID: saving.request.id, reply: "once" })
        const saved = yield* awaitWithTimeout(
          Fiber.join(saving.fiber),
          "Approved MCP declaration did not save",
          "3 seconds",
        )
        expect(Schema.decodeUnknownSync(ApplyAssetTool.Output)(saved.output)).toMatchObject({
          kind: "mcp",
          relativePath: "evidence.md",
        })
        const declaration = yield* declarations.getByPath("evidence.md")
        expect((yield* discover(tools, "call-discover-declared")).runtime.mcp).toMatchObject([
          { state: "declared", sources: ["declaration"] },
        ])
        expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "mcp_evidence_echo")).toBe(false)
        const captured = yield* resolver.resolve(
          new Composition.TemporaryInput({
            source: "temporary",
            root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
            agents: [],
            bindings: {},
            presentation: "native",
            requestedCapabilities: [],
          }),
        )
        if (captured.input.source !== "temporary" || captured.input.root?.revision === undefined)
          throw new Error("Expected captured builtin root")
        const credentialRef = McpScope.CredentialRef.make("cred_" + "c".repeat(32))
        const binding = McpScope.decodeBinding({
          serverName: "evidence",
          transport: "stdio",
          command,
          credentialRef,
          ref: { relativePath: declaration.relativePath, revision: declaration.revision },
        })
        const profile = CustomProfile.decodeProfile({
          kind: "custom-profile",
          name: "evidence",
          description: "Controlled extension",
          root: captured.input.root,
          agents: [],
          bindings: {},
          presentation: "native",
          requestedCapabilities: [],
          mcpBindings: [binding],
        })
        yield* profiles.apply({
          candidate: new CustomProfile.Candidate({
            name: profile.name,
            description: profile.description,
            relativePath: "evidence.yaml",
            profile,
          }),
          baseRevision: null,
          overwrite: false,
        })
        expect((yield* discover(tools, "call-discover-unbound")).runtime.mcp).toMatchObject([
          { state: "missing-binding", sources: ["declaration", "profile-binding", "credential-binding"] },
        ])
        expect(yield* connections.facts()).toEqual([])
        const admitted = yield* bindings.bind({ serverName: binding.serverName, credentialRef })
        yield* credentials.create({
          id: Credential.ID.make("cred_" + "d".repeat(32)),
          integrationID: Integration.ID.make("int_evidence"),
          value: Schema.decodeUnknownSync(Credential.Key)({ type: "key", key: "unrelated-fixture-material" }),
        })
        expect((yield* discover(tools, "call-discover-no-material")).runtime.mcp).toMatchObject([
          { state: "missing-credential", credentialStatus: "missing" },
        ])
        const unauthenticated = yield* connections.connect({ binding }).pipe(Effect.result)
        expect(unauthenticated).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "McpConnection.CredentialMissingError" },
        })
        expect(yield* connections.health(binding.serverName)).toBe("auth-required")
        expect(yield* connections.facts()).toEqual([])
        yield* credentials.create({
          id: Credential.ID.make(credentialRef),
          integrationID: Integration.ID.make("int_evidence"),
          value: Schema.decodeUnknownSync(Credential.Key)({ type: "key", key: "fixture-secret-material" }),
        })
        expect((yield* discover(tools, "call-discover-credential-ready")).runtime.mcp).toMatchObject([
          { state: "unknown", credentialStatus: "available" },
        ])
        yield* connections.connect({ binding })
        const registered = yield* discover(tools, "call-discover-registered")
        expect(registered.runtime.mcp).toMatchObject([
          {
            state: "registered",
            health: "ready",
            credentialStatus: "available",
            tools: ["mcp_evidence_echo", "mcp_evidence_desc"],
          },
        ])
        expect(JSON.stringify(Schema.encodeSync(AssetPublication.Json)(registered))).not.toContain(
          "fixture-secret-material",
        )
        const publisher = createLLMEventPublisher(bus, {
          sessionID,
          assistantMessageID: messageID,
          agent: Agent.ID.make("meta"),
          model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
          providerMetadataKey: "fixture",
          started: 0,
        })
        const echoInput = { code: 'return await tools.mcp_evidence_echo({ msg: "closure-proof" });' }
        expect((yield* tools.snapshot()).catalog.find((tool) => tool.name === "mcp_evidence_echo")?.placement).toBe(
          "codemode",
        )
        yield* publisher.publish(LLMEvent.toolCall({ id: "call-extension-echo", name: "execute", input: echoInput }))
        const pendingCall = yield* park({ ...call("execute", echoInput, "call-extension-echo"), messageID })
        expect(pendingCall.request).toMatchObject({
          action: "mcp_evidence_echo",
          resources: ["*"],
          source: { type: "tool", messageID, id: "call-extension-echo" },
        })
        expect((yield* sessions.message(messageID))?.message).toMatchObject({
          content: [{ type: "tool", id: "call-extension-echo", state: { status: "running" } }],
        })
        yield* permissions.reply({ requestID: pendingCall.request.id, reply: "always" })
        const result = yield* awaitWithTimeout(
          Fiber.join(pendingCall.fiber),
          "Approved MCP call did not settle",
          "3 seconds",
        )
        expect(JSON.stringify(result.content)).toContain("echo:closure-proof")
        yield* publisher.toolExecution("call-extension-echo", "execute", result)
        const history = yield* sessions.message(messageID)
        expect(history?.message).toMatchObject({
          content: [
            {
              type: "tool",
              id: "call-extension-echo",
              name: "execute",
              state: { status: "completed", input: echoInput, content: result.content },
            },
          ],
        })
        const events = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, sessionID)).all()
        expect(
          events.filter((event) => event.type === "session.tool.called.1" && event.data.id === "call-extension-echo"),
        ).toHaveLength(1)
        expect(
          events.filter((event) => event.type === "session.tool.success.2" && event.data.id === "call-extension-echo"),
        ).toHaveLength(1)
        expect(JSON.stringify(history)).not.toContain("fixture-secret-material")
        expect(JSON.stringify(events)).not.toContain("fixture-secret-material")
        yield* bindings.revoke(admitted.id, admitted.bindingRevision)
        expect((yield* discover(tools, "call-discover-revoked")).runtime.mcp).toMatchObject([
          { state: "revoked", credentialStatus: "revoked" },
        ])
        const revokedCall = yield* park(
          call("execute", { code: 'return await tools.mcp_evidence_echo({ msg: "forbidden" });' }, "call-after-revoke"),
        )
        expect(revokedCall.request).toMatchObject({
          sessionID,
          action: "mcp_evidence_echo",
          resources: ["*"],
          source: { type: "tool", id: "call-after-revoke" },
        })
        yield* permissions.reply({ requestID: revokedCall.request.id, reply: "once" })
        const revokedResult = yield* awaitWithTimeout(
          Fiber.join(revokedCall.fiber),
          "Approved revoked MCP call did not settle",
          "3 seconds",
        )
        expect(revokedResult.output).toMatchObject({ error: true })
        expect(JSON.stringify(revokedResult.content)).not.toContain("echo:forbidden")
        yield* connections.disconnect(binding.serverName)
        expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "mcp_evidence_echo")).toBe(false)
        expect((yield* discover(tools, "call-discover-withdrawn")).runtime.mcp).toMatchObject([{ state: "revoked" }])
        expect(yield* sessions.message(messageID)).toEqual(history)
        expect(yield* permissions.list()).toEqual([])
        console.info(
          "CLOSURE_MCP_REVOCATION_EVIDENCE " +
            JSON.stringify({
              boundary: "core",
              sessionID,
              approval: { request: Schema.encodeSync(Permission.Request)(revokedCall.request), reply: "once" },
              result: {
                output: revokedResult.output,
                content: revokedResult.content,
                metadata: revokedResult.metadata,
              },
              historyPreserved: true,
              pendingPermissions: [],
            }),
        )
      }),
  )

  for (const difference of ["missing-binding", "missing-credential", "transport"] as const) {
    it.live("isolates readiness for two Profiles with the same MCP ref and different " + difference, () =>
      Effect.gen(function* () {
        const location = yield* Location.Service
        const database = yield* Database.Service
        const tools = yield* Tool.Service
        const agents = yield* Agent.Service
        const resolver = yield* CompositionResolver.Service
        const declarations = yield* MCPAssetService.Service
        const profiles = yield* CustomProfileService.Service
        const connections = yield* McpConnection.Service
        const bindings = yield* McpCredentialBindingStore.Service
        const credentials = yield* Credential.Service
        yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
        yield* registerToolPlugin(ListAssetsTool.Plugin)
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
            slug: "identity",
            version: "test",
            agent: "meta",
            mode: "custom",
          })
          .run()
        const declaration = yield* declarations.apply({
          candidate: Schema.decodeUnknownSync(Candidate)({
            name: "identity",
            description: "Exact readiness identity",
            relativePath: "identity.md",
            command: command[0],
            args: [...command.slice(1, -1), "ok"],
            env: {},
            configJson: "{}",
          }),
          baseRevision: null,
          overwrite: false,
        })
        const captured = yield* resolver.resolve(
          new Composition.TemporaryInput({
            source: "temporary",
            root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
            agents: [],
            bindings: {},
            presentation: "native",
            requestedCapabilities: [],
          }),
        )
        if (captured.input.source !== "temporary" || captured.input.root?.revision === undefined)
          throw new Error("Expected captured builtin root")
        const root = captured.input.root
        // Only one credential binding may own a server in this Location. A needs none, so B can own admission independently.
        const active = McpScope.decodeBinding({
          serverName: "identity",
          transport: "stdio",
          command: [...command.slice(0, -1), "ok"],
          ref: { relativePath: declaration.relativePath, revision: declaration.revision },
        })
        const requested = McpScope.decodeBinding({
          ...active,
          ...(difference === "transport"
            ? { command: [...command.slice(0, -1), "changed"] }
            : { credentialRef: McpScope.CredentialRef.make("cred_" + "b".repeat(32)) }),
        })
        if (requested.credentialRef !== undefined) {
          expect(yield* credentials.get(Credential.ID.make(requested.credentialRef))).toBeUndefined()
          if (difference === "missing-credential")
            yield* bindings.bind({ serverName: requested.serverName, credentialRef: requested.credentialRef })
        }
        yield* Effect.forEach(
          [
            { name: "requested-b", relativePath: "a-requested-b.yaml", binding: requested },
            { name: "connected-a", relativePath: "z-connected-a.yaml", binding: active },
          ],
          (entry) => {
            const profile = CustomProfile.decodeProfile({
              kind: "custom-profile",
              name: entry.name,
              description: "Readiness must keep this exact binding",
              root,
              agents: [],
              bindings: {},
              presentation: "native",
              requestedCapabilities: [],
              mcpBindings: [entry.binding],
            })
            return profiles.apply({
              candidate: new CustomProfile.Candidate({
                name: profile.name,
                description: profile.description,
                relativePath: entry.relativePath,
                profile,
              }),
              baseRevision: null,
              overwrite: false,
            })
          },
          { discard: true },
        )
        yield* connections.connect({ binding: active })
        const facts = yield* connections.facts()
        expect(facts).toHaveLength(1)
        expect(facts[0]).toMatchObject({
          serverName: active.serverName,
          ref: active.ref,
          health: "ready",
          credentialStatus: "not-required",
          tools: ["mcp_identity_echo", "mcp_identity_desc"],
        })
        expect(facts[0]?.transportFingerprint).toBe(McpConnection.transportFingerprint(active))
        expect(facts[0]?.credentialRef).toBe(active.credentialRef)
        if (difference === "transport")
          expect(McpConnection.transportFingerprint(requested)).not.toBe(facts[0]?.transportFingerprint)
        if (difference !== "transport") expect(requested.credentialRef).not.toBe(facts[0]?.credentialRef)
        const publication = yield* discover(tools, "call-readiness-identity-" + difference)
        expect(publication.runtime.mcp).toHaveLength(2)
        expect(publication.runtime.mcp.filter((entry) => entry.state === "registered")).toHaveLength(1)
        const registered = publication.runtime.mcp.find(
          (entry) =>
            entry.transportFingerprint === McpConnection.transportFingerprint(active) &&
            entry.credentialRef === active.credentialRef,
        )
        expect(registered).toMatchObject({
          serverName: active.serverName,
          relativePath: declaration.relativePath,
          revision: declaration.revision,
          state: "registered",
          health: "ready",
          credentialStatus: "not-required",
          tools: ["mcp_identity_echo", "mcp_identity_desc"],
        })
        const waiting = publication.runtime.mcp.find(
          (entry) =>
            entry.transportFingerprint === McpConnection.transportFingerprint(requested) &&
            entry.credentialRef === requested.credentialRef,
        )
        expect(waiting).toMatchObject({
          serverName: requested.serverName,
          relativePath: declaration.relativePath,
          revision: declaration.revision,
          state: difference === "transport" ? "unknown" : difference,
          credentialStatus: difference === "transport" ? "not-required" : "missing",
          tools: [],
        })
        expect(waiting?.health).toBeUndefined()
        expect(waiting?.sources).toEqual(
          difference === "transport"
            ? ["declaration", "profile-binding"]
            : [
                "declaration",
                "profile-binding",
                "credential-binding",
                ...(difference === "missing-credential" ? ["credential" as const] : []),
              ],
        )
        if (difference === "missing-credential") {
          expect(yield* connections.connect({ binding: requested }).pipe(Effect.result)).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "McpConnection.CredentialMissingError", credentialRef: requested.credentialRef },
          })
          const surviving = yield* connections.facts()
          expect(surviving).toHaveLength(1)
          expect(surviving[0]?.transportFingerprint).toBe(McpConnection.transportFingerprint(active))
          expect(surviving[0]?.credentialRef).toBe(active.credentialRef)
          expect(surviving[0]?.health).toBe("ready")
          expect(yield* connections.connections()).toMatchObject([{ serverName: active.serverName, health: "ready" }])
          expect(
            yield* connections.callTool({ name: "mcp_identity_echo", args: { msg: "survives-other-admission" } }),
          ).toMatchObject({ content: [{ type: "text", text: "echo:survives-other-admission" }] })
          const afterFailure = yield* discover(tools, "call-after-other-credential-admission-fails")
          expect(afterFailure.runtime.mcp.filter((entry) => entry.state === "registered")).toHaveLength(1)
          expect(
            afterFailure.runtime.mcp.find(
              (entry) =>
                entry.transportFingerprint === McpConnection.transportFingerprint(active) &&
                entry.credentialRef === active.credentialRef,
            ),
          ).toMatchObject({
            state: "registered",
            health: "ready",
            credentialStatus: "not-required",
            tools: ["mcp_identity_echo", "mcp_identity_desc"],
          })
          expect(
            afterFailure.runtime.mcp.find(
              (entry) =>
                entry.transportFingerprint === McpConnection.transportFingerprint(requested) &&
                entry.credentialRef === requested.credentialRef,
            ),
          ).toMatchObject({
            state: "missing-credential",
            health: "auth-required",
            credentialStatus: "missing",
            tools: [],
          })
        }
        yield* connections.disconnect(active.serverName)
      }),
    )
  }

  it.live("does not attribute another binding's failed connection health when no registration fact exists", () =>
    Effect.gen(function* () {
      const location = yield* Location.Service
      const database = yield* Database.Service
      const tools = yield* Tool.Service
      const agents = yield* Agent.Service
      const resolver = yield* CompositionResolver.Service
      const declarations = yield* MCPAssetService.Service
      const profiles = yield* CustomProfileService.Service
      const connections = yield* McpConnection.Service
      yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
      yield* registerToolPlugin(ListAssetsTool.Plugin)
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
          slug: "failed-identity",
          version: "test",
          agent: "meta",
          mode: "custom",
        })
        .run()
      const declaration = yield* declarations.apply({
        candidate: Schema.decodeUnknownSync(Candidate)({
          name: "failed-identity",
          description: "Exact failed-connection identity",
          relativePath: "failed-identity.md",
          command: command[0],
          args: [...command.slice(1, -1), "ok"],
          env: {},
          configJson: "{}",
        }),
        baseRevision: null,
        overwrite: false,
      })
      const captured = yield* resolver.resolve(
        new Composition.TemporaryInput({
          source: "temporary",
          root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
          agents: [],
          bindings: {},
          presentation: "native",
          requestedCapabilities: [],
        }),
      )
      if (captured.input.source !== "temporary" || captured.input.root?.revision === undefined)
        throw new Error("Expected captured builtin root")
      const root = captured.input.root
      const requested = McpScope.decodeBinding({
        serverName: "failed-identity",
        transport: "stdio",
        command: [...command.slice(0, -1), "ok"],
        ref: { relativePath: declaration.relativePath, revision: declaration.revision },
      })
      const failed = McpScope.decodeBinding({ ...requested, command: ["/nonexistent/omnixa-identity-fixture"] })
      const requestedProfile = CustomProfile.decodeProfile({
        kind: "custom-profile",
        name: "untried",
        description: "This binding has not connected",
        root,
        agents: [],
        bindings: {},
        presentation: "native",
        requestedCapabilities: [],
        mcpBindings: [requested],
      })
      yield* profiles.apply({
        candidate: new CustomProfile.Candidate({
          name: requestedProfile.name,
          description: requestedProfile.description,
          relativePath: "a-untried.yaml",
          profile: requestedProfile,
        }),
        baseRevision: null,
        overwrite: false,
      })
      expect(McpConnection.transportFingerprint(requested)).not.toBe(McpConnection.transportFingerprint(failed))
      expect(yield* connections.connect({ binding: failed }).pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "McpConnection.ProcessStartError" },
      })
      expect(yield* connections.health(failed.serverName)).toBe("offline")
      expect(yield* connections.facts()).toEqual([])
      const untried = yield* discover(tools, "call-untried-after-other-binding-failed")
      expect(untried.runtime.mcp).toHaveLength(1)
      expect(untried.runtime.mcp[0]?.state).toBe("unknown")
      expect(untried.runtime.mcp[0]?.transportFingerprint).toBe(McpConnection.transportFingerprint(requested))
      expect(untried.runtime.mcp[0]?.credentialRef).toBe(requested.credentialRef)
      expect(untried.runtime.mcp[0]?.health).toBeUndefined()
      expect(untried.runtime.mcp[0]?.sources).toEqual(["declaration", "profile-binding"])
      const failedProfile = CustomProfile.decodeProfile({
        ...requestedProfile,
        name: "failed",
        description: "This exact binding failed",
        mcpBindings: [failed],
      })
      yield* profiles.apply({
        candidate: new CustomProfile.Candidate({
          name: failedProfile.name,
          description: failedProfile.description,
          relativePath: "z-failed.yaml",
          profile: failedProfile,
        }),
        baseRevision: null,
        overwrite: false,
      })
      const both = yield* discover(tools, "call-both-after-other-binding-failed")
      expect(both.runtime.mcp).toHaveLength(2)
      expect(both.runtime.mcp.filter((entry) => entry.state === "connection-failed")).toHaveLength(1)
      expect(
        both.runtime.mcp.find(
          (entry) =>
            entry.transportFingerprint === McpConnection.transportFingerprint(failed) &&
            entry.credentialRef === failed.credentialRef,
        ),
      ).toMatchObject({
        state: "connection-failed",
        health: "offline",
        credentialStatus: "not-required",
        sources: ["declaration", "profile-binding", "connection"],
        tools: [],
      })
      expect(
        both.runtime.mcp.find(
          (entry) =>
            entry.transportFingerprint === McpConnection.transportFingerprint(requested) &&
            entry.credentialRef === requested.credentialRef,
        ),
      ).toMatchObject({ state: "unknown" })
      expect(
        both.runtime.mcp.find(
          (entry) =>
            entry.transportFingerprint === McpConnection.transportFingerprint(requested) &&
            entry.credentialRef === requested.credentialRef,
        )?.health,
      ).toBeUndefined()
      expect(yield* connections.facts()).toEqual([])
    }),
  )

  it.live("keeps never-connected states distinct and derives expiry and connection failure from their owners", () =>
    Effect.gen(function* () {
      const location = yield* Location.Service
      const database = yield* Database.Service
      const tools = yield* Tool.Service
      const agents = yield* Agent.Service
      const resolver = yield* CompositionResolver.Service
      const declarations = yield* MCPAssetService.Service
      const profiles = yield* CustomProfileService.Service
      const connections = yield* McpConnection.Service
      const bindings = yield* McpCredentialBindingStore.Service
      const credentials = yield* Credential.Service
      yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agents) }))
      yield* registerToolPlugin(ListAssetsTool.Plugin)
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
          slug: "readiness",
          version: "test",
          agent: "meta",
          mode: "custom",
        })
        .run()
      const declaration = yield* declarations.apply({
        candidate: Schema.decodeUnknownSync(Candidate)({
          name: "readiness",
          description: "Controlled readiness",
          relativePath: "readiness.md",
          command: command[0],
          args: command.slice(1),
          env: {},
          configJson: "{}",
        }),
        baseRevision: null,
        overwrite: false,
      })
      const standalone = yield* discover(tools, "call-readiness-declaration")
      expect(standalone.runtime.mcp).toMatchObject([{ state: "declared" }])
      expect(standalone.runtime.mcp[0]?.health).toBeUndefined()
      expect(standalone.runtime.mcp[0]?.credentialStatus).toBeUndefined()
      const captured = yield* resolver.resolve(
        new Composition.TemporaryInput({
          source: "temporary",
          root: new Composition.BuiltinRoot({ source: "builtin", id: "build" }),
          agents: [],
          bindings: {},
          presentation: "native",
          requestedCapabilities: [],
        }),
      )
      if (captured.input.source !== "temporary" || captured.input.root?.revision === undefined)
        throw new Error("Expected captured builtin root")
      const expired = yield* credentials.create({
        integrationID: Integration.ID.make("int_expired_readiness"),
        value: Schema.decodeUnknownSync(Credential.OAuth)({
          type: "oauth",
          access: "expired-fixture-token",
          refresh: "expired-fixture-refresh",
          expires: 1,
          methodID: "fixture",
        }),
      })
      yield* bindings.bind({ serverName: "expired", credentialRef: expired.id })
      const mcpBindings = [
        McpScope.decodeBinding({
          serverName: "uncredentialed",
          transport: "stdio",
          command,
          ref: { relativePath: declaration.relativePath, revision: declaration.revision },
        }),
        McpScope.decodeBinding({
          serverName: "expired",
          transport: "stdio",
          command,
          credentialRef: expired.id,
          ref: { relativePath: declaration.relativePath, revision: declaration.revision },
        }),
        McpScope.decodeBinding({
          serverName: "failed",
          transport: "stdio",
          command: ["/nonexistent/omnixa-fixture-server"],
          ref: { relativePath: declaration.relativePath, revision: declaration.revision },
        }),
      ]
      const profile = CustomProfile.decodeProfile({
        kind: "custom-profile",
        name: "readiness",
        description: "Readiness states",
        root: captured.input.root,
        agents: [],
        bindings: {},
        presentation: "native",
        requestedCapabilities: [],
        mcpBindings,
      })
      yield* profiles.apply({
        candidate: new CustomProfile.Candidate({
          name: profile.name,
          description: profile.description,
          relativePath: "readiness.yaml",
          profile,
        }),
        baseRevision: null,
        overwrite: false,
      })
      const unstarted = yield* discover(tools, "call-readiness-unstarted")
      expect(unstarted.runtime.mcp.find((entry) => entry.serverName === "uncredentialed")).toMatchObject({
        state: "unknown",
        credentialStatus: "not-required",
      })
      expect(unstarted.runtime.mcp.find((entry) => entry.serverName === "uncredentialed")?.health).toBeUndefined()
      expect(unstarted.runtime.mcp.find((entry) => entry.serverName === "expired")).toMatchObject({
        state: "expired",
        credentialStatus: "expired",
      })
      expect(yield* connections.facts()).toEqual([])
      const failed = mcpBindings[2]
      if (failed === undefined) throw new Error("Expected failed binding fixture")
      expect(yield* connections.connect({ binding: failed }).pipe(Effect.result)).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "McpConnection.ProcessStartError" },
      })
      expect(
        (yield* discover(tools, "call-readiness-failed")).runtime.mcp.find((entry) => entry.serverName === "failed"),
      ).toMatchObject({ state: "connection-failed", health: "offline", credentialStatus: "not-required" })
      expect(yield* connections.facts()).toEqual([])
    }),
  )
})
