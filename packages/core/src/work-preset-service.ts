export * as WorkPresetService from "./work-preset-service"

import { Context, Effect, Layer, Schema } from "effect"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { AssetPlacement } from "./asset-placement"
import { Bus } from "./bus"
import { FileMutation } from "./file-mutation"
import { Location } from "./location"
import { LocationMutation } from "./location-mutation"
import { PresetServiceCore } from "./preset/service-core"
import { WorkPresetRegistry } from "./session/work-preset"
import { AssetYaml } from "./util/asset-yaml"

export const Event = {
  Updated: Bus.ephemeral({
    type: "work.preset.updated",
    schema: {
      id: Schema.String,
    },
  }),
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("WorkPresetService.NotFound", {
  id: Schema.String,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
}) {
  override get message() {
    return this.relativePath ? `Work preset not found: ${this.relativePath}` : `Unknown work preset: ${this.id}`
  }
}

export class BrokenOverrideError extends Schema.TaggedError<BrokenOverrideError>()("WorkPresetService.BrokenOverride", {
  id: Schema.String,
  scope: AssetPlacement.Scope,
  relativePath: Schema.String,
  errorTag: WorkPreset.ErrorTag,
  reason: Schema.String,
}) {
  override get message() {
    return `Work preset "${this.id}" is broken in ${this.scope} scope (${this.relativePath}): ${this.reason}`
  }
}

export class DisabledError extends Schema.TaggedError<DisabledError>()("WorkPresetService.Disabled", {
  id: Schema.String,
}) {
  override get message() {
    return `Work preset "${this.id}" is disabled`
  }
}

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "WorkPresetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()("WorkPresetService.StaleRevision", {
  relativePath: Schema.String,
}) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "WorkPresetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "WorkPresetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()("WorkPresetService.RollbackFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Rollback failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ConcurrentModificationError extends Schema.TaggedError<ConcurrentModificationError>()(
  "WorkPresetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("WorkPresetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export type ReadError = NotFoundError | BrokenOverrideError | AssetPlacement.Error | FSUtil.Error
type AdoptError = ReadError | DisabledError
export type ApplyError =
  | InvalidCandidateError
  | StaleRevisionError
  | OverwriteRequiredError
  | ReadbackMismatchError
  | RollbackFailedError
  | ConcurrentModificationError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error
export type RemoveError =
  | NotFoundError
  | InvalidCandidateError
  | StaleRevisionError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error
export type PreferenceError =
  | NotFoundError
  | BrokenOverrideError
  | InvalidCandidateError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error

const Frontmatter = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
  title: Schema.String.check(Schema.isMinLength(1)),
  category: WorkPreset.Category,
  description: Schema.String,
  guided: Schema.Boolean,
  questions: Schema.Array(WorkPreset.Question).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<WorkPreset.Question>)),
  ),
  outputType: WorkPreset.OutputType,
  artifact: WorkPreset.ArtifactSpec,
  recommendedAgent: WorkPreset.RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("work-orchestrator" as WorkPreset.RecommendedAgent)),
  ),
  requireReview: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  linkedAssets: Schema.Array(WorkPreset.LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<WorkPreset.LinkedAssetRef>)),
  ),
})

export interface Interface {
  readonly list: () => Effect.Effect<WorkPreset.ListResult, AssetPlacement.Error | FSUtil.Error>
  readonly get: (id: string) => Effect.Effect<WorkPreset.Preset, ReadError>
  readonly resolveForAdoption: (id: string) => Effect.Effect<WorkPreset.Preset, AdoptError>
  readonly content: (query: PresetServiceCore.ContentQuery) => Effect.Effect<WorkPreset.Preset, ReadError>
  readonly apply: (input: WorkPreset.ApplyInput) => Effect.Effect<WorkPreset.Preset, ApplyError>
  readonly remove: (input: WorkPreset.RemoveInput) => Effect.Effect<void, RemoveError>
  readonly setPreferences: (input: WorkPreset.PreferenceInput) => Effect.Effect<WorkPreset.Preset, PreferenceError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/WorkPresetService") {}

function serializePresetMarkdown(candidate: WorkPreset.Candidate) {
  const frontmatterObj: Record<string, unknown> = {
    id: candidate.id,
    title: candidate.title,
    category: candidate.category,
    description: candidate.description,
    guided: candidate.guided,
    questions: candidate.questions,
    outputType: candidate.outputType,
    artifact: candidate.artifact,
    recommendedAgent: candidate.recommendedAgent,
    requireReview: candidate.requireReview,
    linkedAssets: candidate.linkedAssets,
  }
  const yaml = AssetYaml.stringify(frontmatterObj).trimEnd()
  return `---\n${yaml}\n---\n${candidate.guidance}\n`
}

const stripContent = ({ content: _content, ...rest }: WorkPreset.Preset): WorkPreset.Preset => rest

const decodeFrontmatter = Schema.decodeUnknownOption(Frontmatter)
const decodeCandidate = Schema.decodeUnknownOption(WorkPreset.Candidate)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const core = yield* PresetServiceCore.make({
      serviceName: "WorkPresetService",
      placementKind: "work-preset",
      rootLabel: "work-presets",
      presetLabel: "work preset",
      publishUpdated: (bus, id) => bus.publish(Event.Updated, { id }),
      listBuiltins: () => WorkPresetRegistry.list(),
      makeRevision: (hash) => WorkPreset.Revision.make(hash),
      decodeFrontmatter: (data) => decodeFrontmatter(data),
      decodeCandidate: (candidate) => decodeCandidate(candidate),
      buildPreset: ({ frontmatter, revision, body, content, scope, relativePath }): WorkPreset.Preset => ({
        id: frontmatter.id,
        revision,
        title: frontmatter.title,
        category: frontmatter.category,
        description: frontmatter.description,
        guided: frontmatter.guided,
        guidance: body,
        questions: [...frontmatter.questions],
        outputType: frontmatter.outputType,
        artifact: frontmatter.artifact,
        recommendedAgent: frontmatter.recommendedAgent,
        requireReview: frontmatter.requireReview,
        linkedAssets: [...frontmatter.linkedAssets],
        origin: scope,
        relativePath,
        pinned: false,
        enabled: true,
        content,
      }),
      serializeMarkdown: serializePresetMarkdown,
      stripContent,
      messages: {
        badFrontmatter: "Invalid work preset frontmatter or linkedAssets",
        badBody: "Work preset guidance body must not be empty",
        invalidCandidate: "Invalid work preset candidate",
      },
      errors: {
        notFound: (args) => new NotFoundError(args),
        brokenOverride: (args) => new BrokenOverrideError(args),
        disabled: (args) => new DisabledError(args),
        invalidCandidate: (args) => new InvalidCandidateError(args),
        staleRevision: (args) => new StaleRevisionError(args),
        overwriteRequired: (args) => new OverwriteRequiredError(args),
        readbackMismatch: (args) => new ReadbackMismatchError(args),
        rollbackFailed: (args) => new RollbackFailedError(args),
        concurrentModification: (args) => new ConcurrentModificationError(args),
        writeFailed: (args) => new WriteFailedError(args),
      },
    })
    return Service.of(core)
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Location.node, LocationMutation.node, Global.node, FileMutation.node, Bus.node],
})
