export * as CommandAssetService from "./command-asset-service"

import { Context, Effect, Layer, Predicate, Schema } from "effect"
import { Candidate, Inspection, Revision } from "@omnixa/schema/command-asset"
import { CommandAsset } from "./command-asset"
import { FileMutation } from "./file-mutation"
import { CommandAssetPath } from "./command-asset/path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "./location-mutation"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { yamlEscape } from "./util/yaml-escape"
import { AssetPlacement } from "./asset-placement"
import { MarkdownAssetCrud } from "./markdown-asset-crud"

export function render(candidate: Candidate) {
  const argsLine = candidate.args !== undefined ? `args: ${yamlEscape(candidate.args)}\n` : ""
  return (
    `---\nkind: command\nname: ${yamlEscape(candidate.name)}\ndescription: ${yamlEscape(candidate.description)}\ninvocation: ${yamlEscape(candidate.invocation)}\n${argsLine}---\n` +
    candidate.source
  )
}

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "CommandAssetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()("CommandAssetService.StaleRevision", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "CommandAssetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("CommandAssetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "CommandAssetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "CommandAssetService.RollbackFailed",
  { relativePath: Schema.String, reason: Schema.String },
) {
  override get message() {
    return `Rollback failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ConcurrentModificationError extends Schema.TaggedError<ConcurrentModificationError>()(
  "CommandAssetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("CommandAssetService.NotFound", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Not found: ${this.relativePath}`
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
  candidate: Candidate
  baseRevision: string | null
  overwrite: boolean
  target?: AssetPlacement.Target
}

interface DeleteInput {
  relativePath: string
  baseRevision: string | null
  target?: AssetPlacement.Target
}

interface InspectInput {
  candidate: Candidate
  scope: AssetPlacement.Scope
}

export type InspectError = InvalidCandidateError | AssetPlacement.Error

export type ApplyError =
  | InvalidCandidateError
  | StaleRevisionError
  | OverwriteRequiredError
  | WriteFailedError
  | ReadbackMismatchError
  | RollbackFailedError
  | ConcurrentModificationError
  | FSUtil.Error
  | AssetPlacement.Error

export type DeleteError =
  | InvalidCandidateError
  | StaleRevisionError
  | WriteFailedError
  | RollbackFailedError
  | ConcurrentModificationError
  | FSUtil.Error
  | AssetPlacement.Error

export interface Interface {
  readonly propose: (input: Candidate) => Effect.Effect<ProposeResult, InvalidCandidateError | FSUtil.Error>
  readonly inspect: (input: InspectInput) => Effect.Effect<Inspection, InspectError>
  readonly apply: (input: ApplyInput) => Effect.Effect<CommandAsset.Info, ApplyError>
  readonly delete: (input: DeleteInput) => Effect.Effect<void, DeleteError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/CommandAssetService") {}

const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service
    const registry = yield* CommandAsset.Service
    const files = yield* FileMutation.Service
    return Service.of(
      MarkdownAssetCrud.make({
        kind: "command",
        kindTitle: "Command",
        serviceName: "CommandAssetService",
        fs,
        registry,
        files,
        isAssetNotFound: (error): error is CommandAsset.NotFoundError =>
          Predicate.isTagged(error, "CommandAsset.NotFound"),
        validateRelativePath: CommandAssetPath.validateRelativePath,
        nameToRelativePath: CommandAssetPath.nameToRelativePath,
        resolveSafeTarget: (relativePath) =>
          CommandAssetPath.resolveSafeTarget(relativePath, mutation, fs).pipe(
            Effect.mapError((error) =>
              error instanceof CommandAssetPath.PathValidationError || error instanceof LocationMutation.PathError
                ? new InvalidCandidateError({ reason: error.reason })
                : error,
            ),
          ),
        resolveSelectedTarget: (relativePath, target) =>
          CommandAssetPath.resolveSelectedTarget(relativePath, target, mutation, fs),
        makeRevision: (hash) => Revision.make(hash),
        makeInspection: (facts, target) => new Inspection({ ...facts, target }),
        render,
        isReviewedForApply: (input) => input.target !== undefined || input.baseRevision !== null,
        matchesCandidate: (info, candidate) =>
          info.invocation === candidate.invocation && info.args === candidate.args && info.source === candidate.source,
        errors: {
          invalidCandidate: (args) => new InvalidCandidateError(args),
          staleRevision: (args) => new StaleRevisionError(args),
          overwriteRequired: (args) => new OverwriteRequiredError(args),
          writeFailed: (args) => new WriteFailedError(args),
          readbackMismatch: (args) => new ReadbackMismatchError(args),
          rollbackFailed: (args) => new RollbackFailedError(args),
          concurrentModification: (args) => new ConcurrentModificationError(args),
        },
      }),
    )
  }),
)

export const layer = locationLayer

export const node = makeLocationNode({
  service: Service,
  layer: locationLayer,
  deps: [FSUtil.node, LocationMutation.node, CommandAsset.node, FileMutation.node],
})
