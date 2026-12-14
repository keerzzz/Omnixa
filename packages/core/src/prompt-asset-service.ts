export * as PromptAssetService from "./prompt-asset-service"

import { Context, Effect, Layer, Option, Predicate, Schema } from "effect"
import { Candidate, Inspection, Revision } from "@omnixa/schema/prompt-asset"
import { PromptAsset } from "./prompt-asset"
import { FileMutation } from "./file-mutation"
import { PromptAssetPath } from "./prompt-asset/path"
import { FSUtil } from "@omnixa/util/fs-util"
import { LocationMutation } from "./location-mutation"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { Bus } from "./bus"
import { yamlEscape } from "./util/yaml-escape"
import { AssetPlacement } from "./asset-placement"
import { MarkdownAssetCrud } from "./markdown-asset-crud"

export function render(candidate: Candidate) {
  return (
    `---\nkind: prompt\nname: ${yamlEscape(candidate.name)}\ndescription: ${yamlEscape(candidate.description)}\n---\n` +
    candidate.template
  )
}

/** M2 埋点（PRD §12）：资产落盘成功时上报，payload 不含正文。Work 与 Chat 入口共用。 */
export const Event = {
  AssetSaved: Bus.ephemeral({
    type: "work.asset_saved",
    schema: {
      relativePath: Schema.String,
    },
  }),
}

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "PromptAssetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()("PromptAssetService.StaleRevision", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "PromptAssetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("PromptAssetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "PromptAssetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "PromptAssetService.RollbackFailed",
  { relativePath: Schema.String, reason: Schema.String },
) {
  override get message() {
    return `Rollback failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ConcurrentModificationError extends Schema.TaggedError<ConcurrentModificationError>()(
  "PromptAssetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("PromptAssetService.NotFound", {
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
  readonly apply: (input: ApplyInput) => Effect.Effect<PromptAsset.Info, ApplyError>
  readonly delete: (input: DeleteInput) => Effect.Effect<void, DeleteError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/PromptAssetService") {}

export const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service
    const registry = yield* PromptAsset.Service
    const files = yield* FileMutation.Service
    const eventsOpt = yield* Effect.serviceOption(Bus.Service)
    return Service.of(
      MarkdownAssetCrud.make({
        kind: "prompt",
        kindTitle: "Prompt",
        serviceName: "PromptAssetService",
        fs,
        registry,
        files,
        isAssetNotFound: (error): error is PromptAsset.NotFoundError =>
          Predicate.isTagged(error, "PromptAsset.NotFound"),
        validateRelativePath: PromptAssetPath.validateRelativePath,
        nameToRelativePath: PromptAssetPath.nameToRelativePath,
        resolveSafeTarget: (relativePath) =>
          PromptAssetPath.resolveSafeTarget(relativePath, mutation, fs).pipe(
            Effect.mapError((error) =>
              error instanceof PromptAssetPath.PathValidationError || error instanceof LocationMutation.PathError
                ? new InvalidCandidateError({ reason: error.reason })
                : error,
            ),
          ),
        resolveSelectedTarget: (relativePath, target) =>
          PromptAssetPath.resolveSelectedTarget(relativePath, target, mutation, fs),
        makeRevision: (hash) => Revision.make(hash),
        makeInspection: (facts, target) => new Inspection({ ...facts, target }),
        render,
        isReviewedForApply: (input) =>
          input.target !== undefined || (input.baseRevision !== null && input.candidate.relativePath.trim() !== ""),
        matchesCandidate: (info, candidate) => info.template === candidate.template,
        onApplied: Option.isSome(eventsOpt)
          ? (relativePath) => eventsOpt.value.publish(Event.AssetSaved, { relativePath }).pipe(Effect.asVoid)
          : undefined,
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
  deps: [FSUtil.node, LocationMutation.node, PromptAsset.node, FileMutation.node],
})
