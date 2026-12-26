export * as PromptInput from "./prompt-input.js"

import { Model } from "./model.js"
import { Schema } from "effect"
import { WorkflowRef } from "./composition-ref.js"
import { ExecutionSource } from "./execution-source.js"
import { AgentAttachment, PromptMention } from "./prompt.js"
import { optional, PositiveInt, statics } from "./schema.js"
import { Skill } from "./skill.js"
import { WorkflowAsset } from "./workflow-asset.js"

export const WorkWorkflowRunRequest = Schema.Struct({
  kind: Schema.Literal("run"),
  workflow: WorkflowRef,
  description: Schema.String.pipe(optional),
}).annotate({ identifier: "PromptInput.WorkWorkflowRunRequest" })
export type WorkWorkflowRunRequest = typeof WorkWorkflowRunRequest.Type

export const WorkWorkflowRetryRequest = Schema.Struct({
  kind: Schema.Literal("retry"),
  runID: WorkflowAsset.WorkflowRunID,
  stepRunID: WorkflowAsset.StepRunID,
  expectedRunRevision: PositiveInt,
  expectedStepRevision: PositiveInt,
  description: Schema.String.pipe(optional),
}).annotate({ identifier: "PromptInput.WorkWorkflowRetryRequest" })
export type WorkWorkflowRetryRequest = typeof WorkWorkflowRetryRequest.Type

export const WorkWorkflowRequest = Schema.Union([WorkWorkflowRunRequest, WorkWorkflowRetryRequest]).annotate({
  identifier: "PromptInput.WorkWorkflowRequest",
})
export type WorkWorkflowRequest = typeof WorkWorkflowRequest.Type

export interface FileAttachment extends Schema.Schema.Type<typeof FileAttachment> {}
export const FileAttachment = Schema.Struct({
  uri: Schema.String,
  name: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  mention: PromptMention.pipe(optional),
})
  .annotate({ identifier: "PromptInput.FileAttachment" })
  .pipe(
    statics((schema) => ({
      create: (input: FileAttachment) => schema.make(input),
    })),
  )

export interface Prompt extends Schema.Schema.Type<typeof Prompt> {}
export interface SkillAttachment extends Schema.Schema.Type<typeof SkillAttachment> {}
export const SkillAttachment = Schema.Struct({
  id: Skill.ID,
  mention: PromptMention.pipe(optional),
}).annotate({ identifier: "PromptInput.SkillAttachment" })

export const Prompt = Schema.Struct({
  text: Schema.String,
  /** Model-visible context admitted with the text and omitted from the visible transcript. */
  context: Schema.Array(Schema.String).pipe(optional),
  files: Schema.Array(FileAttachment).pipe(optional),
  agents: Schema.Array(AgentAttachment).pipe(optional),
  skills: Schema.Array(SkillAttachment).pipe(optional),
  workWorkflow: WorkWorkflowRequest.pipe(optional),
  executionSource: ExecutionSource.Selection.pipe(optional),
  selection: Model.Intent.pipe(optional),
}).annotate({ identifier: "PromptInput" })
