export * as WorkflowAssetService from "./workflow-asset-service"

import { Context, Effect, Layer, Schema } from "effect"
import { Candidate, StepDef, validateGraph } from "@omnixa/schema/workflow-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FileMutation } from "./file-mutation"
import { LocationMutation } from "./location-mutation"
import { WorkflowAsset } from "./workflow-asset"
import { WorkflowAssetPath } from "./workflow-asset/path"
import { YamlAssetCrud } from "./yaml-asset-crud"

const sameSteps = Schema.toEquivalence(Schema.Array(StepDef))

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "WorkflowAssetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()("WorkflowAssetService.StaleRevision", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "WorkflowAssetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("WorkflowAssetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "WorkflowAssetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "WorkflowAssetService.RollbackFailed",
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
  "WorkflowAssetService.ConcurrentModification",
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
  readonly apply: (input: ApplyInput) => Effect.Effect<WorkflowAsset.Info, ApplyError>
  readonly delete: (input: DeleteInput) => Effect.Effect<void, DeleteError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/WorkflowAssetService") {}

const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service
    const registry = yield* WorkflowAsset.Service
    const files = yield* FileMutation.Service
    return Service.of(
      YamlAssetCrud.make({
        kind: "workflow",
        spanPrefix: "WorkflowAssetService",
        fs,
        registry,
        files,
        validateRelativePath: WorkflowAssetPath.validateRelativePath,
        nameToRelativePath: WorkflowAssetPath.nameToRelativePath,
        resolveTarget: (relativePath) =>
          WorkflowAssetPath.resolveSafeTarget(relativePath, mutation, fs).pipe(
            Effect.mapError((error) =>
              error instanceof WorkflowAssetPath.PathValidationError || error instanceof LocationMutation.PathError
                ? new InvalidCandidateError({ reason: error.reason })
                : error,
            ),
          ),
        parseContent: WorkflowAsset.parseContent,
        validateContent: (content) =>
          new TextEncoder().encode(content).length > 100_000
            ? "Workflow content exceeds maximum 100000 UTF-8 bytes."
            : undefined,
        validateDeclaration: (declaration) => {
          const graph = validateGraph(declaration.steps)
          if (!graph.valid) return `Invalid workflow graph: ${graph.errors.map((error) => error.message).join("; ")}`
          return undefined
        },
        matchesDeclaration: (info, declaration) => {
          const triggers = declaration.triggers ?? []
          return (
            info.triggers.length === triggers.length &&
            info.triggers.every((trigger, index) => trigger === triggers[index]) &&
            sameSteps(info.steps, declaration.steps)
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
  deps: [FSUtil.node, LocationMutation.node, WorkflowAsset.node, FileMutation.node],
})
