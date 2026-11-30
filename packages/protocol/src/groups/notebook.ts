import { KBNote } from "@omnixa/schema/kb-note"
import { Notebook } from "@omnixa/schema/notebook"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "../errors.js"
import { Authorization } from "../middleware/authorization.js"
import { InstanceContext, WorkspaceRouting } from "../middleware/workspace-routing.js"
import { described } from "./metadata.js"

const root = "/notebook"

export const NotebookGroup = HttpApiGroup.make("notebook")
  .add(
    HttpApiEndpoint.get("notebook.list", root, {
      success: described(Schema.Array(Notebook.Info), "All local personal notebooks"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.list",
        summary: "List personal notebooks",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.create", root, {
      payload: Schema.Struct({
        title: Schema.String.check(Schema.isMinLength(1)),
      }),
      error: InvalidRequestError,
      success: described(Notebook.Info, "The created notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.create",
        summary: "Create a personal notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.get", `${root}/:id`, {
      params: Schema.Struct({ id: Notebook.ID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.Info, "The notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.get",
        summary: "Get a personal notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.sources", `${root}/:id/sources`, {
      params: Schema.Struct({ id: Notebook.ID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Schema.Array(Notebook.Source), "Active sources in the notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.sources",
        summary: "List notebook sources",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.searchSources", `${root}/:id/sources/search`, {
      params: Schema.Struct({ id: Notebook.ID }),
      query: Schema.Struct({ query: Schema.String }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Schema.Array(Notebook.Source), "Matching sources in the notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.searchSources",
        summary: "Search sources in a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.addTextSource", `${root}/:id/sources`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        title: Schema.String.check(Schema.isMinLength(1)),
        content: Schema.String.check(Schema.isMinLength(1)),
      }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.SourceDetail, "The added text source and initial version"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.addTextSource",
        summary: "Add a pasted text source to a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.getSource", `${root}/:id/sources/:sourceID`, {
      params: Schema.Struct({ id: Notebook.ID, sourceID: Notebook.SourceID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.SourceDetail, "The notebook source and current version"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.getSource",
        summary: "Read a notebook source",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.reviseSource", `${root}/:id/sources/:sourceID`, {
      params: Schema.Struct({ id: Notebook.ID, sourceID: Notebook.SourceID }),
      payload: Schema.Struct({
        content: Schema.String.check(Schema.isMinLength(1)),
        title: Schema.optional(Schema.String.check(Schema.isMinLength(1))),
      }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.SourceDetail, "The revised source and new immutable version"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.reviseSource",
        summary: "Revise a notebook source into a new immutable version",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.getVersion", `${root}/:id/versions/:versionID`, {
      params: Schema.Struct({ id: Notebook.ID, versionID: Notebook.VersionID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.SourceVersion, "An immutable source version"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.getVersion",
        summary: "Read an immutable notebook source version",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.removeSource", `${root}/:id/sources/:sourceID/remove`, {
      params: Schema.Struct({ id: Notebook.ID, sourceID: Notebook.SourceID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Schema.Void, "Source removed"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.removeSource",
        summary: "Remove a source from a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.notes", `${root}/:id/notes`, {
      params: Schema.Struct({ id: Notebook.ID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Schema.Array(Notebook.Note), "Saved notes in the notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.notes",
        summary: "List saved notes in a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.saveNote", `${root}/:id/notes`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        title: Schema.String.check(Schema.isMinLength(1)),
        content: Schema.String,
      }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.Note, "The saved notebook note"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.saveNote",
        summary: "Save a manual note in a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.ask", `${root}/:id/ask`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        intentID: Schema.String.check(Schema.isMinLength(1)),
        prompt: Schema.String.check(Schema.isMinLength(1)),
        sourceIDs: Schema.optional(Schema.Array(Notebook.SourceID)),
        segmentIDs: Schema.optional(Schema.Array(Notebook.SegmentID)),
      }),
      error: [ApiNotFoundError, ConflictError, InvalidRequestError],
      success: described(Notebook.ResearchRun, "The bound notebook research run"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.ask",
        summary: "Ask a question grounded in selected notebook segments",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.generateStudio", `${root}/:id/studio`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        intentID: Schema.String.check(Schema.isMinLength(1)),
        format: Notebook.StudioFormat,
        prompt: Schema.optional(Schema.String),
        sourceIDs: Schema.optional(Schema.Array(Notebook.SourceID)),
        segmentIDs: Schema.optional(Schema.Array(Notebook.SegmentID)),
      }),
      error: [ApiNotFoundError, ConflictError, InvalidRequestError],
      success: described(Notebook.ResearchRun, "The bound Studio generation run"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.generateStudio",
        summary: "Generate a supported Studio format from selected notebook segments",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.runs", `${root}/:id/runs`, {
      params: Schema.Struct({ id: Notebook.ID }),
      error: ApiNotFoundError,
      success: described(
        Schema.Array(Notebook.RunSummary),
        "Questions and Studio generations in this notebook, newest first",
      ),
    }).annotateMerge(OpenApi.annotations({ identifier: "notebook.runs", summary: "List notebook research history" })),
  )
  .add(
    HttpApiEndpoint.get("notebook.getRun", `${root}/:id/runs/:runID`, {
      params: Schema.Struct({ id: Notebook.ID, runID: Notebook.RunID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.ResearchRun, "The notebook research run and citations"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.getRun",
        summary: "Read a notebook research run",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.saveArtifact", `${root}/:id/runs/:runID/save`, {
      params: Schema.Struct({ id: Notebook.ID, runID: Notebook.RunID }),
      payload: Schema.Struct({
        title: Schema.String.check(Schema.isMinLength(1)),
      }),
      error: [ApiNotFoundError, ConflictError, InvalidRequestError],
      success: described(Notebook.StudioArtifact, "The saved Studio artifact"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.saveArtifact",
        summary: "Save a completed Studio run; retrying the same title returns its artifact",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("notebook.artifacts", `${root}/:id/artifacts`, {
      params: Schema.Struct({ id: Notebook.ID }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Schema.Array(Notebook.StudioArtifact), "Saved Studio artifacts in the notebook"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.artifacts",
        summary: "List saved Studio artifacts in a notebook",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.previewPromote", `${root}/:id/promote/preview`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        sourceKind: Notebook.PromoteSourceKind,
        sourceID: Schema.String.check(Schema.isMinLength(1)),
        title: Schema.optional(KBNote.Title),
        scope: Schema.optional(KBNote.NoteScope),
      }),
      error: [ApiNotFoundError, InvalidRequestError],
      success: described(Notebook.PromotePreview, "Preview promoting a notebook note or Studio artifact to KB"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.previewPromote",
        summary: "Preview promoting a notebook item to the knowledge base",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("notebook.confirmPromote", `${root}/:id/promote`, {
      params: Schema.Struct({ id: Notebook.ID }),
      payload: Schema.Struct({
        expectedRevision: Notebook.PromotePreview.fields.revision,
        intentID: Schema.String.check(Schema.isMinLength(1)),
        sourceKind: Notebook.PromoteSourceKind,
        sourceID: Schema.String.check(Schema.isMinLength(1)),
        title: Schema.optional(KBNote.Title),
        scope: Schema.optional(KBNote.NoteScope),
      }),
      error: [ApiNotFoundError, ConflictError, InvalidRequestError],
      success: described(Notebook.PromoteResult, "Confirm promoting a notebook item to the knowledge base"),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "notebook.confirmPromote",
        summary: "Promote a notebook note or Studio artifact to the knowledge base",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "notebook",
      description: "Personal research notebook (assistant mode, PA-1.2 D2/D3/D4).",
    }),
  )
  .middleware(InstanceContext)
  .middleware(WorkspaceRouting)
  .middleware(Authorization)
