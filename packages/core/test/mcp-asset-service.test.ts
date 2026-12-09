import { describe, expect } from "bun:test"
import path from "path"
import { Effect, Exit, Layer, Schema } from "effect"
import { Candidate } from "@omnixa/schema/mcp-asset"
import { MCPAssetService } from "@omnixa/core/mcp-asset-service"
import { MCPAsset } from "@omnixa/core/mcp-asset"
import { FileMutation } from "@omnixa/core/file-mutation"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { FSUtil } from "@omnixa/util/fs-util"
import { Location } from "@omnixa/core/location"
import { tempLocationLayer } from "./fixture/location"
import { hostEnvironmentLayer } from "./fixture/environment"
import { NodeFileSystem } from "@effect/platform-node"
import { testEffect } from "./lib/effect"

const dependencies = Layer.mergeAll(
  FSUtil.layer.pipe(Layer.provide(NodeFileSystem.layer)),
  tempLocationLayer,
  hostEnvironmentLayer,
)
const serviceLayer = MCPAssetService.layer.pipe(
  Layer.provide(FileMutation.layer),
  Layer.provide(LocationMutation.layer),
  Layer.provideMerge(MCPAsset.layer),
  Layer.provide(dependencies),
)
const it = testEffect(Layer.mergeAll(serviceLayer, dependencies))

describe("MCPAssetService credential boundary", () => {
  it.effect("rejects secret-bearing candidates in proposal and apply before writing", () =>
    Effect.gen(function* () {
      const service = yield* MCPAssetService.Service
      const fs = yield* FSUtil.Service
      const location = yield* Location.Service
      const candidate = Schema.decodeUnknownSync(Candidate)({
        name: "local-lookup",
        description: "Controlled lookup",
        relativePath: "",
        command: "bun",
        args: ["lookup.ts"],
        env: { API_KEY: "sk-" + "fixture".repeat(6) },
        configJson: "{}",
      })
      expect(Exit.isFailure(yield* Effect.exit(service.propose(candidate)))).toBe(true)
      expect(
        Exit.isFailure(yield* Effect.exit(service.apply({ candidate, baseRevision: null, overwrite: false }))),
      ).toBe(true)
      expect(yield* fs.exists(path.join(location.directory, ".omnixa/mcps/local-lookup.md"))).toBe(false)
    }),
  )
})
