export * as PluginAssetService from "./plugin-asset-service"

import { Context, Effect, Layer, Schema } from "effect"
import type { Candidate } from "@omnixa/schema/plugin-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FileMutation } from "./file-mutation"
import { LocationMutation } from "./location-mutation"
import { PluginAsset } from "./plugin-asset"
import { PluginAssetPath } from "./plugin-asset/path"
import { YamlAssetCrud } from "./yaml-asset-crud"

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "PluginAssetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()("PluginAssetService.StaleRevision", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "PluginAssetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("PluginAssetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "PluginAssetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "PluginAssetService.RollbackFailed",
  {
    relativePath: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Rollback failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ConcurrentModificationError extends Schema.TaggedError<ConcurrentModificationError>()(
  "PluginAssetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export interface ProposeResult {
  readonly relativePath: string
  readonly exists: boolean
  readonly revision: string | null
  readonly nameConflict: boolean
  readonly pathConflict: boolean
}

interface ApplyInput {
  readonly candidate: Candidate
  readonly baseRevision: string | null
  readonly overwrite: boolean
}

interface DeleteInput {
  readonly relativePath: string
  readonly baseRevision: string | null
}

export type ApplyError =
  | InvalidCandidateError
  | StaleRevisionError
  | OverwriteRequiredError
  | WriteFailedError
  | ReadbackMismatchError
  | RollbackFailedError
  | ConcurrentModificationError
  | FSUtil.Error

export type DeleteError =
  | InvalidCandidateError
  | StaleRevisionError
  | WriteFailedError
  | ReadbackMismatchError
  | RollbackFailedError
  | ConcurrentModificationError
  | FSUtil.Error

export interface Interface {
  readonly propose: (input: Candidate) => Effect.Effect<ProposeResult, InvalidCandidateError | FSUtil.Error>
  readonly apply: (input: ApplyInput) => Effect.Effect<PluginAsset.Info, ApplyError>
  readonly delete: (input: DeleteInput) => Effect.Effect<void, DeleteError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/PluginAssetService") {}

const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service
    const registry = yield* PluginAsset.Service
    const files = yield* FileMutation.Service
    return Service.of(
      YamlAssetCrud.make({
        kind: "plugin",
        spanPrefix: "PluginAssetService",
        fs,
        registry,
        files,
        validateRelativePath: PluginAssetPath.validateRelativePath,
        nameToRelativePath: PluginAssetPath.nameToRelativePath,
        resolveTarget: (relativePath) =>
          PluginAssetPath.resolveSafeTarget(relativePath, mutation, fs).pipe(
            Effect.mapError((error) =>
              error instanceof PluginAssetPath.PathValidationError || error instanceof LocationMutation.PathError
                ? new InvalidCandidateError({ reason: error.reason })
                : error,
            ),
          ),
        parseContent: PluginAsset.parseContent,
        matchesDeclaration: (info, declaration) => {
          const hooks = declaration.hooks ?? []
          return (
            info.category === declaration.category &&
            info.author?.name === declaration.author?.name &&
            info.author?.email === declaration.author?.email &&
            info.source?.type === declaration.source?.type &&
            info.source?.mcp?.name === declaration.source?.mcp?.name &&
            info.source?.openapi?.url === declaration.source?.openapi?.url &&
            info.hooks.length === hooks.length &&
            info.hooks.every(
              (hook, index) =>
                hook.event === hooks[index].event &&
                hook.command === hooks[index].command &&
                Object.is(hook.timeout, hooks[index].timeout),
            )
          )
        },
        errors: {
          invalidCandidate: (reason) => new InvalidCandidateError({ reason }),
          staleRevision: (relativePath) => new StaleRevisionError({ relativePath }),
          overwriteRequired: (relativePath) => new OverwriteRequiredError({ relativePath }),
          writeFailed: (relativePath, reason) => new WriteFailedError({ relativePath, reason }),
          readbackMismatch: (relativePath) => new ReadbackMismatchError({ relativePath }),
          rollbackFailed: (relativePath, reason) => new RollbackFailedError({ relativePath, reason }),
          concurrentModification: (relativePath) => new ConcurrentModificationError({ relativePath }),
        },
      }),
    )
  }),
)

export const layer = locationLayer

export const node = makeLocationNode({
  service: Service,
  layer: locationLayer,
  deps: [FSUtil.node, LocationMutation.node, PluginAsset.node, FileMutation.node],
})
