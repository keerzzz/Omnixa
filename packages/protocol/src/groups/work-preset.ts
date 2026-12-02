import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { optional } from "@omnixa/schema/schema"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "../errors.js"
import { Authorization } from "../middleware/authorization.js"
import { InstanceContext, WorkspaceRouting, WorkspaceRoutingQueryFields } from "../middleware/workspace-routing.js"
import { described } from "./metadata.js"

const root = "/work-preset"

export const WorkPresetListQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  category: optional(WorkPreset.Category),
  search: Schema.optional(Schema.String),
}).annotate({ identifier: "WorkPreset.ListQuery" })

export const WorkPresetContentQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  id: Schema.optional(Schema.String),
  scope: optional(AssetPlacement.Scope),
  path: Schema.optional(Schema.String),
}).annotate({ identifier: "WorkPreset.ContentQuery" })

export const WorkPresetApplyPayload = Schema.Struct(WorkPreset.ApplyInput.fields).annotate({
  identifier: "WorkPreset.ApplyPayload",
})

export const WorkPresetRemovePayload = Schema.Struct(WorkPreset.RemoveInput.fields).annotate({
  identifier: "WorkPreset.RemovePayload",
})

export const WorkPresetPreferencePayload = Schema.Struct(WorkPreset.PreferenceInput.fields).annotate({
  identifier: "WorkPreset.PreferencePayload",
})

export const WorkPresetGroup = HttpApiGroup.make("work-preset")
  .add(
    HttpApiEndpoint.get("work-preset.list", root, {
      query: WorkPresetListQuery,
      success: described(WorkPreset.ListResult, "Work presets and invalid entries"),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-preset.list",
        summary: "List work presets",
        description: "List built-in and 3-scope custom work presets with invalid entries for the current Location.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("work-preset.content", `${root}/content`, {
      query: WorkPresetContentQuery,
      success: described(WorkPreset.Preset, "Work preset content"),
      error: [InvalidRequestError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-preset.content",
        summary: "Get work preset content",
        description: "Get a work preset including its raw markdown guidance body.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("work-preset.apply", `${root}/apply`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: WorkPresetApplyPayload,
      success: described(WorkPreset.Preset, "Saved work preset"),
      error: [InvalidRequestError, ConflictError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-preset.apply",
        summary: "Save work preset",
        description: "Create or update a work preset in the selected scope with baseRevision CAS.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("work-preset.remove", `${root}/delete`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: WorkPresetRemovePayload,
      success: described(Schema.Void, "Deleted"),
      error: [InvalidRequestError, ConflictError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-preset.remove",
        summary: "Delete work preset",
        description: "Delete a work preset in the selected scope with baseRevision CAS.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("work-preset.preferences", `${root}/preferences`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: WorkPresetPreferencePayload,
      success: described(WorkPreset.Preset, "Updated work preset"),
      error: [InvalidRequestError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "work-preset.preferences",
        summary: "Update work preset preferences",
        description: "Pin, unpin, enable, or disable a work preset.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "work-preset",
      description: "Work preset 3-scope catalog and CRUD surface.",
    }),
  )
  .middleware(InstanceContext)
  .middleware(WorkspaceRouting)
  .middleware(Authorization)
