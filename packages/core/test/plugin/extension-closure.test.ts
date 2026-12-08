import { expect } from "bun:test"
import path from "node:path"
import { Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { eq } from "drizzle-orm"
import { LLMEvent } from "@omnixa/ai"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { Config } from "@omnixa/core/config"
import { ConfigPluginSource } from "@omnixa/core/config/plugin/source"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { EventTable } from "@omnixa/core/event/sql"
import { Watcher } from "@omnixa/core/filesystem/watcher"
import { Location } from "@omnixa/core/location"
import { Model } from "@omnixa/core/model"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { Plugin } from "@omnixa/core/plugin"
import { PluginSupervisor } from "@omnixa/core/plugin/supervisor"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionProjector } from "@omnixa/core/session/projector"
import { createLLMEventPublisher } from "@omnixa/core/session/runner/publish-llm-event"
import { SessionTable } from "@omnixa/core/session/sql"
import { SessionStore } from "@omnixa/core/session/store"
import { Tool } from "@omnixa/core/tool"
import { WriteTool } from "@omnixa/core/tool/plugin/write"
import { ensurePluginRuntime } from "@omnixa/plugin/runtime"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { tempGlobalLayer } from "../fixture/global"
import { tempLocationLayer } from "../fixture/location"
import { offlineModels } from "../fixture/models"
import { CompositionFixture } from "../lib/composition"
import { awaitWithTimeout, pollWithTimeout, testEffect } from "../lib/effect"
import { withCustomModeEnabled } from "../lib/product-mode"
import { executeTool, toolDefinitions } from "../lib/tool"

ensurePluginRuntime()
withCustomModeEnabled()
const watcher = makeGlobalNode({ name: "extension-closure-watcher", layer: Watcher.testLayer, deps: [] })
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      watcher,
      PluginSupervisor.node,
      Plugin.node,
      ConfigPluginSource.node,
      Database.node,
      Bus.node,
      Location.node,
      FSUtil.node,
      Permission.node,
      ApprovalPresence.node,
      Tool.node,
      SessionComposition.node,
      SessionProjector.node,
      SessionStore.node,
    ]),
    [
      offlineModels,
      Location.node.replace(tempLocationLayer),
      Global.node.replace(tempGlobalLayer),
      Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
      Bus.node.replace(Bus.configured({ persist: true })),
      Config.node.replace(Config.configured({ global: false, content: '{"formatter":false}' })),
      Watcher.node.replace(watcher),
    ],
  ),
)

it.live(
  "closes a missing local plugin capability through real approval, source discovery, Supervisor registration, durable call and configured withdrawal",
  () =>
    Effect.gen(function* () {
      const location = yield* Location.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const fs = yield* FSUtil.Service
      const plugins = yield* Plugin.Service
      const sources = yield* ConfigPluginSource.Service
      const changes = yield* Watcher.Test
      const permissions = yield* Permission.Service
      const presence = yield* ApprovalPresence.Service
      const tools = yield* Tool.Service
      const sessions = yield* SessionStore.Service
      const sessionID = Session.ID.make("ses_plugin_extension")
      const messageID = SessionMessage.ID.make("msg_plugin_extension")
      const agent = Agent.ID.make("meta")
      const invocation = (name: string, input: Record<string, unknown>, id: string) => ({
        sessionID,
        messageID,
        agent,
        call: { type: "tool-call" as const, id, name, input },
      })
      yield* awaitWithTimeout(plugins.awaitActivation, "Initial plugin activation did not settle", "5 seconds")
      yield* database.db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: location.directory, sandboxes: [] })
        .onConflictDoNothing()
        .run()
      yield* database.db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          directory: location.directory,
          slug: "plugin-extension",
          version: "test",
          agent,
          mode: "custom",
          attended: 1,
        })
        .run()
      yield* CompositionFixture.attach(sessionID, Agent.Info.empty(Agent.ID.make("extension-executor")), {
        orchestrator: Agent.Info.make({
          ...Agent.Info.empty(agent),
          mode: "primary",
          permissions: [
            { action: "*", resource: "*", effect: "ask" },
            { action: "grep", resource: "*", effect: "allow" },
            { action: "read", resource: "*", effect: "allow" },
          ],
        }),
      })
      yield* presence.bindResponder({ custom: true })
      const park = (input: ReturnType<typeof invocation>) =>
        Effect.gen(function* () {
          const asked = yield* Deferred.make<Permission.Request>()
          const unsubscribe = yield* bus.listen((event) => {
            if (event.type !== Permission.Event.Asked.type) return Effect.void
            const request = Schema.decodeUnknownSync(Permission.Request)(event.data)
            return request.source?.type === "tool" && request.source.id === input.call.id
              ? Deferred.succeed(asked, request).pipe(Effect.asVoid)
              : Effect.void
          })
          yield* Effect.addFinalizer(() => unsubscribe)
          const snapshot = yield* tools.snapshot()
          const fiber = yield* snapshot.execute(input).pipe(Effect.forkScoped)
          const request = yield* awaitWithTimeout(
            Effect.raceFirst(
              Deferred.await(asked),
              Fiber.join(fiber).pipe(
                Effect.flatMap((result) =>
                  Effect.fail(
                    new Error(
                      `Plugin tool ${input.call.id} completed before requesting permission: ${JSON.stringify(result)}`,
                    ),
                  ),
                ),
              ),
            ),
            `Plugin tool ${input.call.id} did not ask its real Permission owner`,
            "3 seconds",
          )
          return { fiber, request }
        })
      expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "closure_local")).toBe(false)
      const source = `import { Effect, Schema } from "effect"
export default {
  id: "closure-local",
  effect: (ctx) => ctx.tool.transform(editor => editor.add({
    name: "closure_local", description: "Return the controlled extension result",
    input: Schema.Struct({ value: Schema.String }), output: Schema.String, options: { codemode: false },
    execute: (input) => Effect.succeed({ output: "controlled:" + input.value, content: "controlled:" + input.value }),
  })),
}`
      const relativePath = ".omnixa/plugins/closure-local/index.ts"
      const creating = yield* park(
        invocation(WriteTool.name, { path: relativePath, content: source }, "call-create-local-extension"),
      )
      expect(creating.request).toMatchObject({
        action: "edit",
        resources: [relativePath],
        source: { type: "tool", messageID, id: "call-create-local-extension" },
        metadata: { files: [{ patch: expect.stringContaining("closure_local") }] },
      })
      expect(yield* fs.exists(path.join(location.directory, relativePath))).toBe(false)
      expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "closure_local")).toBe(false)
      yield* permissions.reply({ requestID: creating.request.id, reply: "once" })
      yield* awaitWithTimeout(Fiber.join(creating.fiber), "Approved plugin source did not save", "3 seconds")
      expect(yield* fs.readFileString(path.join(location.directory, relativePath))).toBe(source)
      yield* changes.emit({ path: path.join(location.directory, ".omnixa"), type: "create" })
      yield* pollWithTimeout(
        toolDefinitions(tools).pipe(
          Effect.map((definitions) => definitions.find((tool) => tool.name === "closure_local")),
        ),
        "Supervisor did not register the approved local source",
      )
      yield* awaitWithTimeout(plugins.awaitActivation, "Local plugin activation did not settle")
      expect(yield* sources.operations()).toEqual(
        expect.arrayContaining([
          {
            type: "add",
            target: path.dirname(path.join(location.directory, relativePath)),
            options: {},
            mtime: expect.any(Number),
          },
        ]),
      )
      expect((yield* plugins.list()).find((plugin) => plugin.id === "closure-local")).toMatchObject({
        source: { type: "local", path: path.join(location.directory, relativePath) },
        state: { status: "active" },
      })
      const snapshot = yield* tools.snapshot()
      expect(snapshot.catalog.find((tool) => tool.name === "closure_local")?.producer?.revision).toMatch(
        /^[a-f0-9]{64}$/,
      )
      const publisher = createLLMEventPublisher(bus, {
        sessionID,
        assistantMessageID: messageID,
        agent,
        model: Schema.decodeUnknownSync(Model.Ref)({ id: "fixture-model", providerID: "fixture-provider" }),
        providerMetadataKey: "fixture",
        started: 0,
      })
      yield* publisher.publish(
        LLMEvent.toolCall({ id: "call-local-extension", name: "closure_local", input: { value: "proof" } }),
      )
      const result = yield* snapshot.execute(invocation("closure_local", { value: "proof" }, "call-local-extension"))
      expect(result).toMatchObject({ output: "controlled:proof" })
      yield* publisher.toolExecution("call-local-extension", "closure_local", result)
      const history = yield* sessions.message(messageID)
      expect(history?.message).toMatchObject({
        content: [
          {
            type: "tool",
            id: "call-local-extension",
            state: { status: "completed", input: { value: "proof" }, content: result.content },
          },
        ],
      })
      const events = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, sessionID)).all()
      expect(
        events.filter((event) => event.type === "session.tool.called.1" && event.data.id === "call-local-extension"),
      ).toHaveLength(1)
      expect(
        events.filter((event) => event.type === "session.tool.success.2" && event.data.id === "call-local-extension"),
      ).toHaveLength(1)
      const configPath = path.join(location.directory, ".omnixa/omnixa.json")
      const withdrawing = yield* park(
        invocation(
          WriteTool.name,
          { path: configPath, content: JSON.stringify({ plugins: ["-closure-local"] }) },
          "call-withdraw-local-extension",
        ),
      )
      expect(withdrawing.request).toMatchObject({ action: "edit", resources: [".omnixa/omnixa.json"] })
      expect(yield* fs.exists(configPath)).toBe(false)
      expect((yield* toolDefinitions(tools)).some((tool) => tool.name === "closure_local")).toBe(true)
      yield* permissions.reply({ requestID: withdrawing.request.id, reply: "once" })
      yield* awaitWithTimeout(Fiber.join(withdrawing.fiber), "Approved plugin withdrawal did not save", "3 seconds")
      yield* changes.emit({ path: configPath, type: "create" })
      yield* pollWithTimeout(
        toolDefinitions(tools).pipe(
          Effect.map((definitions) => (definitions.some((tool) => tool.name === "closure_local") ? undefined : true)),
        ),
        "Supervisor did not withdraw the local source",
      )
      yield* awaitWithTimeout(plugins.awaitActivation, "Plugin withdrawal did not settle")
      expect(yield* sources.operations()).toContainEqual({ type: "remove", target: "closure-local" })
      expect(
        (yield* executeTool(
          tools,
          invocation("closure_local", { value: "after-withdrawal" }, "call-withdrawn-extension"),
        )).status,
      ).toBe("error")
      expect(
        (yield* plugins.list()).some((plugin) => plugin.id === "closure-local" && plugin.state.status === "active"),
      ).toBe(false)
      expect(yield* sessions.message(messageID)).toEqual(history)
      expect(yield* permissions.list()).toEqual([])
    }),
  15_000,
)
