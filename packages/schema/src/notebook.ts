export * as Notebook from "./notebook.js"

import { Schema } from "effect"
import { descending } from "./identifier.js"
import { NonNegativeInt, optional, PositiveInt, statics } from "./schema.js"
import { SessionID } from "./session-id.js"
import { SessionMessage } from "./session-message.js"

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

export const RunID = Schema.String.check(Schema.isStartingWith("nbr_")).pipe(
  Schema.brand("NotebookRunID"),
  Schema.annotate({ identifier: "Notebook.RunID" }),
  statics((schema) => ({
    create: () => schema.make("nbr_" + descending()),
  })),
)
export type RunID = typeof RunID.Type

export const ArtifactID = Schema.String.check(Schema.isStartingWith("nba_")).pipe(
  Schema.brand("NotebookArtifactID"),
  Schema.annotate({ identifier: "Notebook.ArtifactID" }),
  statics((schema) => ({
    create: () => schema.make("nba_" + descending()),
  })),
)
export type ArtifactID = typeof ArtifactID.Type

export const StudioFormat = Schema.Literals(["briefing", "flashcards", "audio_script"]).annotate({
  identifier: "Notebook.StudioFormat",
})
export type StudioFormat = typeof StudioFormat.Type

export const ResearchKind = Schema.Literals(["ask", "studio"]).annotate({
  identifier: "Notebook.ResearchKind",
})
export type ResearchKind = typeof ResearchKind.Type

export const ResearchStatus = Schema.Literals([
  "pending",
  "completed",
  "failed",
  "interrupted",
  "unverified",
  "shared",
]).annotate({
  identifier: "Notebook.ResearchStatus",
})
export type ResearchStatus = typeof ResearchStatus.Type

export class SelectedSegmentRef extends Schema.Class<SelectedSegmentRef>("Notebook.SelectedSegmentRef")({
  sourceID: SourceID,
  versionID: VersionID,
  segmentID: SegmentID,
  ordinal: NonNegativeInt,
}) {}

export class Citation extends Schema.Class<Citation>("Notebook.Citation")({
  sourceID: SourceID,
  sourceTitle: Schema.String,
  versionID: VersionID,
  segmentID: SegmentID,
  ordinal: NonNegativeInt,
  excerpt: Schema.String,
  deleted: Schema.Boolean,
}) {}

export interface Flashcard extends Schema.Schema.Type<typeof Flashcard> {}
export const Flashcard = Schema.Struct({
  front: Schema.NonEmptyString,
  back: Schema.NonEmptyString,
  segmentID: SegmentID,
}).annotate({ identifier: "Notebook.Flashcard" })

export const Flashcards = Schema.Array(Flashcard)
  .check(Schema.isMinLength(1))
  .annotate({ identifier: "Notebook.Flashcards" })
export type Flashcards = typeof Flashcards.Type

export interface ScriptLine extends Schema.Schema.Type<typeof ScriptLine> {}
export const ScriptLine = Schema.Struct({
  speaker: Schema.Literals(["A", "B"]),
  text: Schema.NonEmptyString,
  segmentID: SegmentID,
}).annotate({ identifier: "Notebook.ScriptLine" })

export const AudioScript = Schema.Array(ScriptLine)
  .check(Schema.isMinLength(1))
  .annotate({ identifier: "Notebook.AudioScript" })
export type AudioScript = typeof AudioScript.Type

export const RunSummary = Schema.Struct({
  id: RunID,
  kind: ResearchKind,
  studioFormat: optional(StudioFormat),
  prompt: Schema.String,
}).annotate({
  identifier: "Notebook.RunSummary",
})
export type RunSummary = typeof RunSummary.Type

export class ResearchRun extends Schema.Class<ResearchRun>("Notebook.ResearchRun")({
  id: RunID,
  notebookID: ID,
  intentID: Schema.String,
  kind: ResearchKind,
  studioFormat: optional(StudioFormat),
  prompt: Schema.String,
  sessionID: SessionID,
  inputID: SessionMessage.ID,
  selectedRefs: Schema.Array(SelectedSegmentRef),
  status: ResearchStatus,
  resultText: optional(Schema.String),
  cards: optional(Flashcards),
  scriptLines: optional(AudioScript),
  artifactID: optional(ArtifactID),
  citations: Schema.Array(Citation),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}) {}

export class StudioArtifact extends Schema.Class<StudioArtifact>("Notebook.StudioArtifact")({
  id: ArtifactID,
  notebookID: ID,
  runID: RunID,
  format: StudioFormat,
  title: Schema.String.check(Schema.isMinLength(1)),
  content: Schema.String,
  cards: optional(Flashcards),
  scriptLines: optional(AudioScript),
  citations: Schema.Array(Citation),
  createdAt: Schema.Number,
}) {}

export const PromoteSourceKind = Schema.Literals(["note", "artifact"])
export type PromoteSourceKind = typeof PromoteSourceKind.Type

export class PromoteProvenance extends Schema.Class<PromoteProvenance>("Notebook.PromoteProvenance")({
  notebookID: ID,
  sourceKind: PromoteSourceKind,
  sourceID: Schema.String,
  sourceIDs: Schema.Array(SourceID),
  segmentIDs: Schema.Array(SegmentID),
}) {}

export class PromotePreview extends Schema.Class<PromotePreview>("Notebook.PromotePreview")({
  revision: Schema.String.check(Schema.isMinLength(1)),
  unavailableSourceCount: NonNegativeInt,
  title: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  content: Schema.String,
  wikilinks: Schema.Array(Schema.String),
  conflict: Schema.Boolean,
  provenance: PromoteProvenance,
}) {}

export class PromoteResult extends Schema.Class<PromoteResult>("Notebook.PromoteResult")({
  intentID: Schema.String,
  kbNoteID: Schema.String,
  title: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  created: Schema.Boolean,
  provenance: PromoteProvenance,
}) {}
