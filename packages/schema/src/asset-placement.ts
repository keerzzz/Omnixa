import { Schema } from "effect"
import { AbsolutePath, optional } from "./schema.js"

export const Scope = Schema.Literals(["project", "global", "location"]).pipe(
  Schema.annotate({ identifier: "AssetPlacement.Scope" }),
)
export type Scope = typeof Scope.Type

export class Target extends Schema.Class<Target>("AssetPlacement.Target")(
  Schema.Struct({
    scope: Scope,
    /** Canonical directory that directly owns this asset family. */
    root: AbsolutePath,
  }).annotate({ identifier: "AssetPlacement.Target" }),
) {}

export const SourceRevision = Schema.String.pipe(
  Schema.check(Schema.isMinLength(64)),
  Schema.check(Schema.isMaxLength(64)),
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.annotate({ identifier: "AssetPlacement.SourceRevision" }),
)
export type SourceRevision = typeof SourceRevision.Type

export const SourceStatus = Schema.Literals(["valid", "invalid"]).pipe(
  Schema.annotate({ identifier: "AssetPlacement.SourceStatus" }),
)
export type SourceStatus = typeof SourceStatus.Type

export class SourceSnapshot extends Schema.Class<SourceSnapshot>("AssetPlacement.SourceSnapshot")(
  Schema.Struct({
    relativePath: Schema.String,
    revision: SourceRevision,
    content: Schema.String,
    status: SourceStatus,
    errorTag: optional(Schema.String),
    target: optional(Target),
  }).annotate({ identifier: "AssetPlacement.SourceSnapshot" }),
) {}

export * as AssetPlacement from "./asset-placement.js"
