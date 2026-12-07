import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { optional } from "@omnixa/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "../errors.js"
import { Authorization } from "../middleware/authorization.js"
import { InstanceContext, WorkspaceRouting, WorkspaceRoutingQueryFields } from "../middleware/workspace-routing.js"
import { described } from "./metadata.js"

const root = "/assistant-preset"

export const AssistantPresetListQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  search: Schema.optional(Schema.String),
}).annotate({ identifier: "AssistantPreset.ListQuery" })

export const AssistantPresetContentQuery = Schema.Struct({
  ...WorkspaceRoutingQueryFields,
  id: Schema.optional(Schema.String),
  scope: optional(AssetPlacement.Scope),
  path: Schema.optional(Schema.String),
}).annotate({ identifier: "AssistantPreset.ContentQuery" })

export const AssistantPresetApplyPayload = Schema.Struct(AssistantPreset.ApplyInput.fields).annotate({
  identifier: "AssistantPreset.ApplyPayload",
})

export const AssistantPresetRemovePayload = Schema.Struct(AssistantPreset.RemoveInput.fields).annotate({
  identifier: "AssistantPreset.RemovePayload",
})

export const AssistantPresetPreferencePayload = Schema.Struct(AssistantPreset.PreferenceInput.fields).annotate({
  identifier: "AssistantPreset.PreferencePayload",
})

export const AssistantPresetGroup = HttpApiGroup.make("assistant-preset")
  .add(
    HttpApiEndpoint.get("assistant-preset.list", root, {
      query: AssistantPresetListQuery,
      success: described(AssistantPreset.ListResult, "Assistant presets and invalid entries"),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "assistant-preset.list",
        summary: "List assistant presets",
        description:
          "List built-in and 3-scope custom assistant presets with invalid entries for the current Location.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("assistant-preset.content", `${root}/content`, {
      query: AssistantPresetContentQuery,
      success: described(AssistantPreset.Preset, "Assistant preset content"),
      error: [InvalidRequestError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "assistant-preset.content",
        summary: "Get assistant preset content",
        description: "Get an assistant preset including its raw markdown guidance body.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("assistant-preset.apply", `${root}/apply`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: AssistantPresetApplyPayload,
      success: described(AssistantPreset.Preset, "Saved assistant preset"),
      error: [InvalidRequestError, ConflictError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "assistant-preset.apply",
        summary: "Save assistant preset",
        description: "Create or update an assistant preset in the selected scope with baseRevision CAS.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("assistant-preset.remove", `${root}/delete`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: AssistantPresetRemovePayload,
      success: described(Schema.Void, "Deleted"),
      error: [InvalidRequestError, ConflictError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "assistant-preset.remove",
        summary: "Delete assistant preset",
        description: "Delete an assistant preset in the selected scope with baseRevision CAS.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("assistant-preset.preferences", `${root}/preferences`, {
      query: Schema.Struct(WorkspaceRoutingQueryFields),
      payload: AssistantPresetPreferencePayload,
      success: described(AssistantPreset.Preset, "Updated assistant preset"),
      error: [InvalidRequestError, ApiNotFoundError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "assistant-preset.preferences",
        summary: "Update assistant preset preferences",
        description: "Pin, unpin, enable, or disable an assistant preset.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "assistant-preset",
      description: "Assistant preset 3-scope catalog and CRUD surface.",
    }),
  )
  .middleware(InstanceContext)
  .middleware(WorkspaceRouting)
  .middleware(Authorization)
