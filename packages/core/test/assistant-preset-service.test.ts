import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Context, Effect, Layer } from "effect"
import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Project } from "@omnixa/core/project"
import { AbsolutePath } from "@omnixa/core/schema"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { initRepo } from "./fixture/git"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Project.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

const openScope = Effect.fnUntraced(function* (directory: string) {
  const fsUtil = yield* FSUtil.Service
  const project = yield* Project.Service
  const global = yield* Global.Service
  const services = yield* Layer.build(
    AppNodeBuilder.build(
      LayerNode.group([Location.node, LocationMutation.node, FileMutation.node, AssistantPresetService.node]),
      [
        Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
        Project.node.replace(Layer.succeed(Project.Service, project)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        FSUtil.node.replace(Layer.succeed(FSUtil.Service, fsUtil)),
      ],
    ),
  )
  return Context.get(services, AssistantPresetService.Service)
})

describe("AssistantPresetService invalid id recovery", () => {
  it.live("recovers logical id from raw frontmatter when YAML parsing fails without an identity index", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      const presetDir = path.join(projectDir, ".omnixa", "assistant-presets")
      const relativePath = "unindexed-parse-broken.md"
      const customFile = path.join(presetDir, relativePath)
      const ledger = path.join(presetDir, "_identities.json")

      yield* Effect.promise(async () => {
        await fs.mkdir(presetDir, { recursive: true })
        await initRepo(projectDir)
        await fs.writeFile(customFile, "---\nid: general-assistant\nbroken: [unclosed\n---\nBroken YAML frontmatter.\n")
      })

      expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

      const service = yield* openScope(projectDir)
      const listed = yield* service.list()
      expect(listed.presets.some((item) => item.id === "general-assistant")).toBe(false)
      expect(listed.invalid).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: "location",
            relativePath,
            id: "general-assistant",
            errorTag: "parse_error",
          }),
        ]),
      )

      const getErr = yield* service.get("general-assistant").pipe(Effect.flip)
      expect(getErr._tag).toBe("AssistantPresetService.BrokenOverride")
      const contentErr = yield* service.content({ id: "general-assistant" }).pipe(Effect.flip)
      expect(contentErr._tag).toBe("AssistantPresetService.BrokenOverride")
      const adoptErr = yield* service.resolveForAdoption("general-assistant").pipe(Effect.flip)
      expect(adoptErr._tag).toBe("AssistantPresetService.BrokenOverride")

      yield* Effect.promise(() => fs.unlink(customFile))
      const recovered = yield* service.get("general-assistant")
      expect(recovered.origin).toBe("builtin")
    }),
  )

  it.live(
    "recovers logical id from parsed data.id when schema validation fails and raw frontmatter regex cannot match without an identity index",
    () =>
      Effect.gen(function* () {
        const root = yield* tmpdirScoped()
        const projectDir = path.join(root.path, "repo")
        const presetDir = path.join(projectDir, ".omnixa", "assistant-presets")
        const relativePath = "unindexed-schema-broken.md"
        const customFile = path.join(presetDir, relativePath)
        const ledger = path.join(presetDir, "_identities.json")

        yield* Effect.promise(async () => {
          await fs.mkdir(presetDir, { recursive: true })
          await initRepo(projectDir)
          await fs.writeFile(
            customFile,
            "---\nid: >-\n  general-assistant\ntitle: 123\n---\nBroken schema frontmatter.\n",
          )
        })

        expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

        const service = yield* openScope(projectDir)
        const listed = yield* service.list()
        expect(listed.presets.some((item) => item.id === "general-assistant")).toBe(false)
        expect(listed.invalid).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              scope: "location",
              relativePath,
              id: "general-assistant",
              errorTag: "bad_frontmatter",
            }),
          ]),
        )

        const getErr = yield* service.get("general-assistant").pipe(Effect.flip)
        expect(getErr._tag).toBe("AssistantPresetService.BrokenOverride")
        const contentErr = yield* service.content({ id: "general-assistant" }).pipe(Effect.flip)
        expect(contentErr._tag).toBe("AssistantPresetService.BrokenOverride")
        const adoptErr = yield* service.resolveForAdoption("general-assistant").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("AssistantPresetService.BrokenOverride")

        yield* Effect.promise(() => fs.unlink(customFile))
        const recovered = yield* service.get("general-assistant")
        expect(recovered.origin).toBe("builtin")
      }),
  )
})
