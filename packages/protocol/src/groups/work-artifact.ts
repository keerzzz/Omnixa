import { Session } from "@omnixa/schema/session"
import { WorkArtifact } from "@omnixa/schema/work-artifact"
import { WorkReview } from "@omnixa/schema/work-review"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "../errors.js"
import { Authorization } from "../middleware/authorization.js"
import { InstanceContext, WorkspaceRouting, WorkspaceRoutingQueryFields } from "../middleware/workspace-routing.js"
import { described } from "./metadata.js"

const sessionRoot = "/session/:sessionID/work-artifact"

export const WorkArtifactArtifactRecord = WorkArtifact.ArtifactRecord
export const WorkArtifactApplyPayload = WorkArtifact.ApplyInput
export const WorkArtifactStatusResult = WorkArtifact.StatusResult
export const WorkArtifactReviewPayload = WorkReview.TransitionInput

export const WorkArtifactGroup = HttpApiGroup.make("work-artifact")
  .add(
    HttpApiEndpoint.get("work-artifact.status", sessionRoot, {
      params: { sessionID: Session.ID },
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      success: described(WorkArtifactStatusResult, "Current work artifact and review status"),
      error: [InvalidRequestError, ConflictError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-artifact.status",
        summary: "Get work artifact status",
        description: "Read the persisted work artifact record, current S9A review state, and requireReview gate.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("work-artifact.apply", `${sessionRoot}/apply`, {
      params: { sessionID: Session.ID },
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: WorkArtifactApplyPayload,
      success: described(WorkArtifactArtifactRecord, "Applied work artifact"),
      error: [InvalidRequestError, ConflictError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-artifact.apply",
        summary: "Apply work artifact",
        description:
          "Persist a settled assistant candidate message from the Session to the current Location atomically.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("work-artifact.review", `${sessionRoot}/review`, {
      params: { sessionID: Session.ID },
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: WorkArtifactReviewPayload,
      success: described(WorkReview.Review, "Updated work review state"),
      error: [InvalidRequestError, ConflictError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-artifact.review",
        summary: "Transition work review",
        description: "Advance or reopen the S9A work review state for a Session candidate.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "work-artifact",
      description: "Work artifact status, apply, and S9A review surface (Work mode).",
    }),
  )
  .middleware(InstanceContext)
  .middleware(WorkspaceRouting)
  .middleware(Authorization)
