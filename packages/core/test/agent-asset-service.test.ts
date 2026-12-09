import { describe, expect } from "bun:test"
import path from "path"
import { Effect, Exit, Layer, Schema } from "effect"
import { ToolFailure } from "@omnixa/ai"
import { Candidate, Config, Description, Name, Source } from "@omnixa/schema/agent-asset"
import { AgentAssetService } from "@omnixa/core/agent-asset-service"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { ProposeAgentAssetTool } from "@omnixa/core/tool/propose-agent-asset"
import { FileMutation } from "@omnixa/core/file-mutation"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { ConfigMarkdown } from "@omnixa/core/config/markdown"
import { FSUtil } from "@omnixa/util/fs-util"
import { Location } from "@omnixa/core/location"
import { tempLocationLayer } from "./fixture/location"
import { hostEnvironmentLayer } from "./fixture/environment"
import { NodeFileSystem } from "@effect/platform-node"
import { testEffect } from "./lib/effect"

const fsLayer = FSUtil.layer.pipe(Layer.provide(NodeFileSystem.layer))

const dependencies = Layer.mergeAll(fsLayer, tempLocationLayer, hostEnvironmentLayer)
const serviceLayer = AgentAssetService.locationLayer.pipe(
  Layer.provide(FileMutation.layer),
  Layer.provide(LocationMutation.locationLayer),
  Layer.provideMerge(AgentAsset.locationLayer),
  Layer.provide(dependencies),
)
const it = testEffect(Layer.mergeAll(serviceLayer, dependencies))

function candidate(config: string) {
  return Schema.decodeUnknownSync(Candidate)({
    name: "reviewer",
    description: "Code reviewer",
    config,
    source: "Review carefully.",
    relativePath: "",
  })
}

describe("AgentAssetService permission warnings", () => {
  it.effect("rejects invalid Agent config before proposing or saving it", () =>
    Effect.gen(function* () {
      const service = yield* AgentAssetService.Service
      const fs = yield* FSUtil.Service
      const location = yield* Location.Service
      const value = candidate("permissions: [broken")
      const proposed = yield* Effect.exit(service.propose(value))
      const applied = yield* Effect.exit(service.apply({ candidate: value, baseRevision: null, overwrite: false }))
      expect(Exit.isFailure(proposed)).toBe(true)
      expect(Exit.isFailure(applied)).toBe(true)
      expect(yield* fs.exists(path.join(location.directory, ".omnixa/agents/reviewer.md"))).toBe(false)
    }),
  )
  it.effect("warns for broad and dangerous allows but not for a narrow readonly allow", () =>
    Effect.gen(function* () {
      const service = yield* AgentAssetService.Service
      const wildcard = yield* service.propose(
        candidate('permissions:\n  - action: "*"\n    resource: "*"\n    effect: allow'),
      )
      expect(wildcard.warnings.map((warning) => warning.code)).toEqual(["wildcard_allow"])

      const dangerous = yield* service.propose(
        candidate('permissions:\n  - action: bash\n    resource: "*"\n    effect: allow'),
      )
      expect(dangerous.warnings.map((warning) => warning.code)).toEqual(["dangerous_allow"])

      const readonlyWildcard = yield* service.propose(
        candidate('permissions:\n  - action: read\n    resource: "*"\n    effect: allow'),
      )
      expect(readonlyWildcard.warnings.map((warning) => warning.code)).toEqual(["wildcard_allow"])

      const readonlyNarrow = yield* service.propose(
        candidate("permissions:\n  - action: read\n    resource: src/**\n    effect: allow"),
      )
      expect(readonlyNarrow.warnings).toEqual([])
    }),
  )

  it.effect("warns without rejecting apply or rewriting the asset", () =>
    Effect.gen(function* () {
      const service = yield* AgentAssetService.Service
      const value = candidate(
        'permissions:\n  - action: "*"\n    resource: "*"\n    effect: allow\n  - action: bash\n    resource: "*"\n    effect: allow',
      )
      const proposed = yield* service.propose(value)
      const applied = yield* service.apply({ candidate: value, baseRevision: null, overwrite: false })
      expect(applied.warnings).toEqual(proposed.warnings)
      expect(applied.asset.config).toBe(value.config)
      expect(applied.asset.source).toBe(value.source)

      const fs = yield* FSUtil.Service
      const location = yield* Location.Service
      const persisted = yield* fs.readFileString(path.join(location.directory, ".omnixa", "agents", "reviewer.md"))
      const decoded = ConfigMarkdown.parseOption(persisted)
      expect(decoded?.data.config).toBe(value.config)
      expect(decoded?.content).toBe(value.source)
    }),
  )

  it.effect("reads invalid nested Agent source, enforces pinned baseRevision, and repairs in place", () =>
    Effect.gen(function* () {
      const service = yield* AgentAssetService.Service
      const registry = yield* AgentAsset.Service
      const fs = yield* FSUtil.Service
      const location = yield* Location.Service

      const broken = "---\nkind: agent\nname: [broken\n---\nBroken agent\n"
      yield* fs.writeWithDirs(path.join(location.directory, ".omnixa", "agents", "team/broken.md"), broken)
      yield* registry.reload()

      const source = yield* registry.readSource("team/broken.md")
      expect(source.status).toBe("invalid")
      expect(source.errorTag).toBe("parse_error")
      expect(source.content).toBe(broken)

      const proposed = yield* ProposeAgentAssetTool.propose(
        {
          name: Name.make("lead-reviewer"),
          description: Description.make("Repaired nested agent"),
          config: Config.make("permissions: []"),
          source: Source.make("Review carefully."),
          relativePath: "team/broken.md",
          baseRevision: source.revision,
        },
        service,
      )
      expect(proposed.output.relativePath).toBe("team/broken.md")
      expect(proposed.metadata).toMatchObject({
        relativePath: "team/broken.md",
        exists: true,
        revision: source.revision,
        pinned: true,
      })
      expect(
        yield* ProposeAgentAssetTool.propose(
          {
            name: Name.make("lead-reviewer"),
            description: Description.make("Stale revision"),
            config: Config.make("permissions: []"),
            source: Source.make("Review carefully."),
            relativePath: "team/broken.md",
            baseRevision: "0".repeat(64),
          },
          service,
        ).pipe(Effect.flip),
      ).toBeInstanceOf(ToolFailure)

      const repaired = yield* service.apply({
        candidate: Schema.decodeUnknownSync(Candidate)({
          name: "lead-reviewer",
          description: "Repaired nested agent",
          config: "permissions: []",
          source: "Review carefully.",
          relativePath: "team/broken.md",
        }),
        baseRevision: source.revision,
        overwrite: true,
      })
      expect(repaired.asset.relativePath).toBe("team/broken.md")
      expect(repaired.asset.name).toBe("lead-reviewer")
      expect(yield* registry.listInvalid()).toEqual([])
      expect(yield* fs.exists(path.join(location.directory, ".omnixa", "agents", "lead-reviewer.md"))).toBe(false)
    }),
  )
})
