export * as WorkArtifact from "./work-artifact.js"

import { Schema } from "effect"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"
import { ID as SessionMessageID } from "./session-message-id.js"
import { WorkReview } from "./work-review.js"
import { WorkflowAsset } from "./workflow-asset.js"

export const ArtifactRecord = Schema.Struct({
  id: Schema.String.annotate({ description: "Stable Artifact ID" }),
  sessionID: SessionID,
  messageID: SessionMessageID,
  contentDigest: WorkflowAsset.Revision,
  fileDigest: WorkflowAsset.Revision,
  kind: Schema.Literal("document"),
  title: Schema.String,
  mediaType: Schema.Literal("text/markdown"),
  relativePath: Schema.String,
  status: Schema.Literals(["available", "missing"]),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "WorkArtifact.ArtifactRecord" })
export type ArtifactRecord = typeof ArtifactRecord.Type

export const Record = ArtifactRecord
export type Record = ArtifactRecord

export const ApplyInput = Schema.Struct({
  messageID: SessionMessageID,
  expectedContentDigest: WorkflowAsset.Revision,
  title: Schema.String,
  relativePath: Schema.String,
  overwrite: Schema.Boolean,
  expectedFileDigest: WorkflowAsset.Revision.pipe(optional),
  expectedReviewRevision: WorkflowAsset.Revision.pipe(optional),
  clientIntentID: Schema.String.check(Schema.isMinLength(1)),
}).annotate({ identifier: "WorkArtifact.ApplyInput" })
export type ApplyInput = typeof ApplyInput.Type

export const StatusResult = Schema.Struct({
  artifact: ArtifactRecord.pipe(optional),
  review: WorkReview.Review.pipe(optional),
  requireReview: Schema.Boolean,
}).annotate({ identifier: "WorkArtifact.StatusResult" })
export type StatusResult = typeof StatusResult.Type
