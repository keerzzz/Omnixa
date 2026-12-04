import { expect } from "bun:test"
import path from "node:path"
import { Effect, Result } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Agent } from "@omnixa/core/agent"
import { Database } from "@omnixa/core/database/database"
import { FileAccess } from "@omnixa/core/file-access"
import { Location } from "@omnixa/core/location"
import { Permission } from "@omnixa/core/permission"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Producer } from "@omnixa/core/plugin/service"
import { Project } from "@omnixa/core/project"
import { ProjectTable } from "@omnixa/core/project/sql"
import { Session } from "@omnixa/core/session"
import { SessionInstructions } from "@omnixa/core/session/instructions"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionTable } from "@omnixa/core/session/sql"
import { Tool } from "@omnixa/core/tool"
import { ReadTool } from "@omnixa/core/tool/plugin/read"
import { ReadToolFileSystem } from "@omnixa/core/tool/read-filesystem"
import { tempLocationLayer } from "../fixture/location"
import { testEffect } from "../lib/effect"
import { registerToolPlugin } from "../lib/tool"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Tool.node,
      Permission.node,
      FileAccess.node,
      ReadToolFileSystem.node,
      SessionInstructions.node,
      Location.node,
      Database.node,
      Agent.node,
      PluginHooks.node,
      FSUtil.node,
    ]),
    [Location.node.replace(tempLocationLayer)],
  ),
)

it.effect("a captured read uses its Permission hook while current explicit deny still takes effect", () =>
  Effect.gen(function* () {
    const location = yield* Location.Service
    const database = yield* Database.Service
    const hooks = yield* PluginHooks.Service
    const tools = yield* Tool.Service
    const agents = yield* Agent.Service
    const sessionID = Session.ID.make("ses_execution_permission")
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
        slug: "execution-permission",
        title: "Execution permission",
        version: "test",
        mode: "coding",
        agent: "build",
        attended: null,
      })
      .run()
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("build"), (agent) => {
        agent.permissions = [{ action: "read", resource: "*", effect: "allow" }]
      }),
    )
    yield* Effect.promise(() =>
      Bun.write(path.join(location.directory, "material.txt"), "captured permission material"),
    )
    yield* registerToolPlugin(ReadTool.Plugin)
    const observed: string[] = []
    const denied = yield* hooks.register(
      "permission",
      "evaluate",
      (event) =>
        Effect.sync(() => {
          observed.push("first")
          event.effect = "deny"
        }),
      undefined,
      new Producer({ id: "permission-test", revision: "first" }),
    )
    const first = yield* tools.snapshot()
    yield* denied.dispose
    yield* hooks.register(
      "permission",
      "evaluate",
      (event) =>
        Effect.sync(() => {
          observed.push("second")
          event.effect = "allow"
        }),
      undefined,
      new Producer({ id: "permission-test", revision: "second" }),
    )
    const second = yield* tools.snapshot()
    const input: Parameters<Tool.Snapshot["execute"]>[0] = {
      sessionID,
      agent: Agent.ID.make("build"),
      messageID: SessionMessage.ID.make("msg_execution_permission"),
      call: { type: "tool-call", id: "permission-read", name: "read", input: { path: "material.txt" } },
    }
    const rejected = yield* first.execute(input).pipe(Effect.result)
    expect(Result.isFailure(rejected)).toBe(true)
    expect(observed).toEqual(["first"])
    expect((yield* second.execute(input)).content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining("captured permission material") }),
      ]),
    )
    expect(observed).toEqual(["first", "second"])
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("build"), (agent) => {
        agent.permissions = [{ action: "read", resource: "*", effect: "deny" }]
      }),
    )
    for (const snapshot of [first, second])
      expect(Result.isFailure(yield* snapshot.execute(input).pipe(Effect.result))).toBe(true)
    expect(observed).toEqual(["first", "second"])
  }),
)
