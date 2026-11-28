export * as Notebook from "./notebook.js"

import { Schema } from "effect"
import { descending } from "./identifier.js"
import { NonNegativeInt, PositiveInt, statics } from "./schema.js"

/**
 * Personal research notebook contracts (PA-1.2 D2/D3/D4, AC07):
 * first-version sources are pasted text split into stable segments with
 * immutable versions, stored in the current OS user's local data space.
 */

export const ID = Schema.String.check(Schema.isStartingWith("nb_")).pipe(
  Schema.brand("NotebookID"),
  Schema.annotate({ identifier: "Notebook.ID" }),
  statics((schema) => ({
    create: () => schema.make("nb_" + descending()),
  })),
)
export type ID = typeof ID.Type

export const SourceID = Schema.String.check(Schema.isStartingWith("nbs_")).pipe(
  Schema.brand("NotebookSourceID"),
  Schema.annotate({ identifier: "Notebook.SourceID" }),
  statics((schema) => ({
    create: () => schema.make("nbs_" + descending()),
  })),
)
export type SourceID = typeof SourceID.Type

export const VersionID = Schema.String.check(Schema.isStartingWith("nbv_")).pipe(
  Schema.brand("NotebookVersionID"),
  Schema.annotate({ identifier: "Notebook.VersionID" }),
  statics((schema) => ({
    create: () => schema.make("nbv_" + descending()),
  })),
)
export type VersionID = typeof VersionID.Type

export const SegmentID = Schema.String.check(Schema.isStartingWith("nbg_")).pipe(
  Schema.brand("NotebookSegmentID"),
  Schema.annotate({ identifier: "Notebook.SegmentID" }),
  statics((schema) => ({
    create: () => schema.make("nbg_" + descending()),
  })),
)
export type SegmentID = typeof SegmentID.Type

export const NoteID = Schema.String.check(Schema.isStartingWith("nbn_")).pipe(
  Schema.brand("NotebookNoteID"),
  Schema.annotate({ identifier: "Notebook.NoteID" }),
  statics((schema) => ({
    create: () => schema.make("nbn_" + descending()),
  })),
)
export type NoteID = typeof NoteID.Type

export class Info extends Schema.Class<Info>("Notebook.Info")({
  id: ID,
  title: Schema.String.check(Schema.isMinLength(1)),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}) {}

export class Segment extends Schema.Class<Segment>("Notebook.Segment")({
  id: SegmentID,
  versionID: VersionID,
  ordinal: NonNegativeInt,
  text: Schema.String,
}) {}

export class SourceVersion extends Schema.Class<SourceVersion>("Notebook.SourceVersion")({
  id: VersionID,
  sourceID: SourceID,
  notebookID: ID,
  version: PositiveInt,
  content: Schema.String,
  segments: Schema.Array(Segment),
  createdAt: Schema.Number,
}) {}

export class Source extends Schema.Class<Source>("Notebook.Source")({
  id: SourceID,
  notebookID: ID,
  title: Schema.String.check(Schema.isMinLength(1)),
  currentVersionID: VersionID,
  currentVersion: PositiveInt,
  segmentCount: NonNegativeInt,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}) {}

export class SourceDetail extends Schema.Class<SourceDetail>("Notebook.SourceDetail")({
  source: Source,
  version: SourceVersion,
}) {}

export class Note extends Schema.Class<Note>("Notebook.Note")({
  id: NoteID,
  notebookID: ID,
  title: Schema.String.check(Schema.isMinLength(1)),
  content: Schema.String,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}) {}
