import { describe, expect } from "bun:test"
import path from "node:path"
import { Cause, Effect, Exit, Layer, Schema } from "effect"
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
import { Session } from "@omnixa/core/session"
import { Tool } from "@omnixa/core/tool"
import { tempGlobalLayer } from "./fixture/global"
import { tempLocationLayer } from "./fixture/location"
import { permissionLayer } from "./lib/permission"
import { testEffect } from "./lib/effect"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"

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
const withTool = <A, E, R>(
  denyAction: string | undefined,
  run: (assertions: Permission.AssertInput[]) => Effect.Effect<A, E, R>,
  mode: "blocked" | "declined" | "interrupted" = "blocked",
) => {
  const assertions: Permission.AssertInput[] = []
  return Effect.gen(function* () {
    yield* registerToolPlugin(ApplyAssetTool.Plugin)
    return yield* run(assertions)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(nodes, [
        Location.node.replace(tempLocationLayer),
        Global.node.replace(tempGlobalLayer),
        Database.node.replace(Database.layer({ path: ":memory:" }).pipe(Layer.provide(tempGlobalLayer))),
        Permission.node.replace(
          permissionLayer({
            assert: (input) =>
              Effect.sync(() => assertions.push(input)).pipe(
                Effect.andThen(
                  input.action !== denyAction
                    ? Effect.void
                    : mode === "declined"
                      ? Effect.die(new Permission.DeclinedError())
                      : mode === "interrupted"
                        ? Effect.interrupt
                        : Effect.fail(
                            new Permission.BlockedError({
                              rules: [],
                              permission: input.action,
                              resources: input.resources,
                            }),
                          ),
                ),
              ),
          }),
        ),
      ]),
    ),
  )
}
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
describe("apply_asset registered tool", () => {
  it.live("uses edit filtering and denies before any asset write", () =>
    withTool("edit", (assertions) =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const location = yield* Location.Service
        expect(
          (yield* toolDefinitions(tools, [{ action: "edit", resource: "*", effect: "deny" }])).some(
            (tool) => tool.name === ApplyAssetTool.name,
          ),
        ).toBe(false)
        expect((yield* executeTool(tools, call(input()))).status).toBe("error")
        expect(assertions.map((entry) => entry.action)).toEqual(["edit"])
        expect(yield* fs.exists(path.join(location.directory, ".omnixa/prompts/review.md"))).toBe(false)
      }),
    ),
  )
  it.live("authorizes the real global file externally before edit and rejects with zero writes", () =>
    withTool("external_directory", (assertions) =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const global = yield* Global.Service
        expect((yield* executeTool(tools, call(input("global")))).status).toBe("error")
        expect(assertions.map((entry) => entry.action)).toEqual(["external_directory"])
        expect(yield* fs.exists(path.join(global.config, "prompts/review.md"))).toBe(false)
      }),
    ),
  )
  it.live("saves through the original scoped owner and rejects stale CAS", () =>
    withTool(undefined, (assertions) =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const location = yield* Location.Service
        const result = yield* executeTool(tools, call(input()))
        expect(result.status).toBe("completed")
        expect(result.output).toMatchObject({
          kind: "prompt",
          relativePath: "review.md",
          revision: expect.stringMatching(/^[a-f0-9]{64}$/),
          target: { scope: "location" },
        })
        expect(assertions[0]).toMatchObject({
          action: "edit",
          resources: [".omnixa/prompts/review.md"],
          save: [".omnixa/prompts/review.md"],
          metadata: { files: [{ patch: expect.stringContaining("+Inspect the current evidence.") }] },
        })
        expect((yield* executeTool(tools, call(input(), "call-stale"))).status).toBe("error")
        expect(yield* fs.readFileString(path.join(location.directory, ".omnixa/prompts/review.md"))).toContain(
          "Inspect the current evidence.",
        )
      }),
    ),
  )
  it.live("saves an approved global target after comparing authorization identities by value", () =>
    withTool(undefined, (assertions) =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const global = yield* Global.Service
        const result = yield* executeTool(tools, call(input("global")))
        expect(result.status).toBe("completed")
        expect(result.output).toMatchObject({ target: { scope: "global", root: path.join(global.config, "prompts") } })
        expect(assertions.map((entry) => entry.action)).toEqual(["external_directory", "edit"])
        expect(assertions[1]).toMatchObject({
          resources: [path.join(global.config, "prompts/review.md")],
          save: [path.join(global.config, "prompts/review.md")],
        })
        expect(yield* fs.readFileString(path.join(global.config, "prompts/review.md"))).toContain(
          "Inspect the current evidence.",
        )
      }),
    ),
  )
  ;(["declined", "interrupted"] as const).forEach((mode) => {
    it.live(`leaves zero writes when edit approval is ${mode}`, () =>
      withTool(
        "edit",
        (assertions) =>
          Effect.gen(function* () {
            const tools = yield* Tool.Service
            const fs = yield* FSUtil.Service
            const location = yield* Location.Service
            const exit = yield* executeTool(tools, call(input())).pipe(Effect.exit)
            expect(Exit.isFailure(exit)).toBe(true)
            if (mode === "declined" && Exit.isFailure(exit))
              expect(Cause.pretty(exit.cause)).toContain("Permission.DeclinedError")
            expect(assertions.map((entry) => entry.action)).toEqual(["edit"])
            expect(yield* fs.exists(path.join(location.directory, ".omnixa/prompts/review.md"))).toBe(false)
          }),
        mode,
      ),
    )
  })
  it.live("rejects unsupported placement and path escapes before approval", () =>
    withTool(undefined, (assertions) =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const location = yield* Location.Service
        const invalidScope = Schema.decodeUnknownSync(ApplyAssetTool.Input)({
          kind: "agent",
          scope: "global",
          baseRevision: null,
          overwrite: false,
          candidate: { name: "review", description: "Review", config: "", source: "Review", relativePath: "review.md" },
        })
        expect((yield* executeTool(tools, call(invalidScope, "call-invalid-scope"))).status).toBe("error")
        const escape = Schema.decodeUnknownSync(ApplyAssetTool.Input)({
          ...input(),
          candidate: { ...input().candidate, relativePath: "../escape.md" },
        })
        expect((yield* executeTool(tools, call(escape, "call-path-escape"))).status).toBe("error")
        expect(assertions).toEqual([])
        expect(yield* fs.exists(path.join(location.directory, ".omnixa/escape.md"))).toBe(false)
      }),
    ),
  )
  it.live("repairs a pinned invalid source in place using its raw revision", () =>
    withTool(undefined, () =>
      Effect.gen(function* () {
        const tools = yield* Tool.Service
        const fs = yield* FSUtil.Service
        const location = yield* Location.Service
        const prompts = yield* PromptAssetService.Service
        const filename = path.join(location.directory, ".omnixa/prompts/legacy.md")
        yield* fs.writeWithDirs(filename, "---\nkind: prompt\nname: review\n---\n")
        const repair = Schema.decodeUnknownSync(ApplyAssetTool.Input)({
          ...input(),
          candidate: { ...input().candidate, relativePath: "legacy.md" },
        })
        if (repair.kind !== "prompt") throw new Error("Expected prompt fixture")
        const inspected = yield* prompts.inspect({ candidate: repair.candidate, scope: "location" })
        const result = yield* executeTool(
          tools,
          call(
            Schema.decodeUnknownSync(ApplyAssetTool.Input)({
              ...repair,
              baseRevision: inspected.revision,
              overwrite: true,
              target: inspected.target,
            }),
            "call-repair",
          ),
        )
        expect(result.status).toBe("completed")
        expect(result.output).toMatchObject({
          relativePath: "legacy.md",
          revision: expect.stringMatching(/^[a-f0-9]{64}$/),
        })
        expect(yield* fs.readFileString(filename)).toContain("Inspect the current evidence.")
        expect(yield* fs.exists(path.join(location.directory, ".omnixa/prompts/review.md"))).toBe(false)
      }),
    ),
  )
})
