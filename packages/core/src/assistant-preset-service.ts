export * as AssistantPresetService from "./assistant-preset-service"

import { Context, Effect, Layer, Schema } from "effect"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { optional } from "@omnixa/schema/schema"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { AssetPlacement } from "./asset-placement"
import { Bus } from "./bus"
import { FileMutation } from "./file-mutation"
import { Location } from "./location"
import { LocationMutation } from "./location-mutation"
import { PresetServiceCore } from "./preset/service-core"
import { AssistantPresetRegistry } from "./session/assistant-preset"
import { AssetYaml } from "./util/asset-yaml"

export const Event = {
  Updated: Bus.ephemeral({
    type: "assistant.preset.updated",
    schema: {
      id: Schema.String,
    },
  }),
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("AssistantPresetService.NotFound", {
  id: Schema.String,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
}) {
  override get message() {
    return this.relativePath
      ? `Assistant preset not found: ${this.relativePath}`
      : `Unknown assistant preset: ${this.id}`
  }
}

export class BrokenOverrideError extends Schema.TaggedError<BrokenOverrideError>()(
  "AssistantPresetService.BrokenOverride",
  {
    id: Schema.String,
    scope: AssetPlacement.Scope,
    relativePath: Schema.String,
    errorTag: AssistantPreset.ErrorTag,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Assistant preset "${this.id}" is broken in ${this.scope} scope (${this.relativePath}): ${this.reason}`
  }
}

export class DisabledError extends Schema.TaggedError<DisabledError>()("AssistantPresetService.Disabled", {
  id: Schema.String,
}) {
  override get message() {
    return `Assistant preset "${this.id}" is disabled`
  }
}

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "AssistantPresetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()(
  "AssistantPresetService.StaleRevision",
  {
    relativePath: Schema.String,
  },
) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "AssistantPresetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "AssistantPresetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "AssistantPresetService.RollbackFailed",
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
  "AssistantPresetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("AssistantPresetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export type ReadError = NotFoundError | BrokenOverrideError | AssetPlacement.Error | FSUtil.Error
export type AdoptError = ReadError | DisabledError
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
  description: Schema.String,
  icon: Schema.String.pipe(optional),
  recommendedAgent: AssistantPreset.RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("meta" as AssistantPreset.RecommendedAgent)),
  ),
  capabilities: AssistantPreset.Capabilities.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(AssistantPreset.defaultCapabilities)),
  ),
  linkedAssets: Schema.Array(AssistantPreset.LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<AssistantPreset.LinkedAssetRef>)),
  ),
})

export interface Interface {
  readonly list: () => Effect.Effect<AssistantPreset.ListResult, AssetPlacement.Error | FSUtil.Error>
  readonly get: (id: string) => Effect.Effect<AssistantPreset.Preset, ReadError>
  readonly resolveForAdoption: (id: string) => Effect.Effect<AssistantPreset.Preset, AdoptError>
  readonly content: (query: PresetServiceCore.ContentQuery) => Effect.Effect<AssistantPreset.Preset, ReadError>
  readonly apply: (input: AssistantPreset.ApplyInput) => Effect.Effect<AssistantPreset.Preset, ApplyError>
  readonly remove: (input: AssistantPreset.RemoveInput) => Effect.Effect<void, RemoveError>
  readonly setPreferences: (
    input: AssistantPreset.PreferenceInput,
  ) => Effect.Effect<AssistantPreset.Preset, PreferenceError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/AssistantPresetService") {}

function serializePresetMarkdown(candidate: AssistantPreset.Candidate) {
  const frontmatterObj: Record<string, unknown> = {
    id: candidate.id,
    title: candidate.title,
    description: candidate.description,
    ...(candidate.icon !== undefined ? { icon: candidate.icon } : {}),
    recommendedAgent: candidate.recommendedAgent,
    capabilities: candidate.capabilities,
    linkedAssets: candidate.linkedAssets,
  }
  const yaml = AssetYaml.stringify(frontmatterObj).trimEnd()
  return `---\n${yaml}\n---\n${candidate.guidance}\n`
}

const stripContent = ({ content: _content, ...rest }: AssistantPreset.Preset): AssistantPreset.Preset => rest

const decodeFrontmatter = Schema.decodeUnknownOption(Frontmatter)
const decodeCandidate = Schema.decodeUnknownOption(AssistantPreset.Candidate)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const core = yield* PresetServiceCore.make({
      serviceName: "AssistantPresetService",
      placementKind: "assistant-preset",
      rootLabel: "assistant-presets",
      presetLabel: "assistant preset",
      publishUpdated: (bus, id) => bus.publish(Event.Updated, { id }),
      listBuiltins: () => AssistantPresetRegistry.list(),
      makeRevision: (hash) => AssistantPreset.Revision.make(hash),
      decodeFrontmatter: (data) => decodeFrontmatter(data),
      decodeCandidate: (candidate) => decodeCandidate(candidate),
      buildPreset: ({ frontmatter, revision, body, content, scope, relativePath }): AssistantPreset.Preset => ({
        id: frontmatter.id,
        revision,
        title: frontmatter.title,
        description: frontmatter.description,
        ...(frontmatter.icon !== undefined ? { icon: frontmatter.icon } : {}),
        guidance: body,
        recommendedAgent: frontmatter.recommendedAgent,
        capabilities: frontmatter.capabilities,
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
        badFrontmatter: "Invalid assistant preset frontmatter, capabilities, or linkedAssets",
        badBody: "Assistant preset guidance body must not be empty",
        invalidCandidate: "Invalid assistant preset candidate",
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
