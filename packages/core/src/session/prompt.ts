export * as SessionPrompt from "./prompt.js"

import { Base64, FileAttachment, Prompt } from "@omnixa/schema/prompt"
import { Composition } from "@omnixa/schema/composition"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { PromptInput } from "@omnixa/schema/prompt-input"
import { SessionInbox } from "@omnixa/schema/session-inbox"
import type { Session } from "@omnixa/schema/session"
import type { SessionMessage } from "@omnixa/schema/session-message"
import { validateGraph } from "@omnixa/schema/workflow-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Effect, Option, Schema } from "effect"
import path from "path"
import { fileURLToPath } from "url"
import { AgentAsset } from "../agent-asset.js"
import { Database } from "../database/database.js"
import { Image } from "../image.js"
import { Instance } from "../instance/service.js"
import { Mime } from "../mime.js"
import { Model } from "../model.js"
import { Plugin } from "../plugin/service.js"
import { PluginHooks } from "../plugin/hooks.js"
import { Skill } from "../skill.js"
import { WorkflowAsset } from "../workflow-asset.js"
import { WorkflowRun } from "../workflow/workflow-run.js"
import { AttachmentError, WorkWorkflowError } from "./error.js"
import { SessionSkill } from "./skill.js"
import { SessionWorkSnapshot } from "./work-snapshot.js"
import { decodeWorkWorkflow, encodeWorkWorkflow, workWorkflowComposition } from "./work-workflow-selection.js"

export { decodeWorkWorkflow, workWorkflowComposition }

export type Input = {
  text: string
  context?: PromptInput.Prompt["context"]
  files?: PromptInput.Prompt["files"]
  agents?: PromptInput.Prompt["agents"]
  skills?: PromptInput.Prompt["skills"]
  workWorkflow?: PromptInput.Prompt["workWorkflow"]
  executionSource?: PromptInput.Prompt["executionSource"]
  selection?: PromptInput.Prompt["selection"]
  metadata?: Record<string, unknown>
  delivery?: SessionInbox.Delivery
}

export const prepare = Effect.fn("SessionPrompt.prepare")(function* (request: {
  session: Session.Info
  messageID: SessionMessage.ID
  input: Input
}) {
  const fs = yield* FSUtil.Service
  const instances = yield* Instance.Service
  const runsOpt = yield* Effect.serviceOption(WorkflowRun.Service)
  const dbOpt = yield* Effect.serviceOption(Database.Service)

  return yield* Effect.gen(function* () {
    yield* Plugin.awaitActivation
    const workWorkflowSelection = request.input.workWorkflow
      ? yield* validateWorkWorkflow(request.session, request.input.workWorkflow, runsOpt, dbOpt)
      : undefined
    // Encode schema classes to plain protocol JSON before storing in inbox metadata.
    const workWorkflowMetadata =
      workWorkflowSelection === undefined ? undefined : encodeWorkWorkflow(workWorkflowSelection)
    const metadata = structuredClone(request.input.metadata ?? {})
    delete metadata.workWorkflow
    const hooks = yield* PluginHooks.Service
    const event = yield* hooks.trigger("session", "prompt", {
      sessionID: request.session.id,
      messageID: request.messageID,
      prompt: structuredClone({
        text: request.input.text,
        context: request.input.context?.slice(),
        files: request.input.files?.slice(),
        agents: request.input.agents?.slice(),
        skills: request.input.skills?.slice(),
      }),
      metadata: structuredClone({
        ...metadata,
        ...(workWorkflowMetadata === undefined ? {} : { workWorkflow: workWorkflowMetadata }),
      }),
      delivery: request.input.delivery ?? "steer",
    })
    // Generic metadata and prompt hooks do not authorize a Workflow selection.
    const persistedMetadata = { ...event.metadata }
    delete persistedMetadata.workWorkflow
    if (workWorkflowMetadata !== undefined) persistedMetadata.workWorkflow = workWorkflowMetadata
    const input = event.prompt
    const files = input.files
      ? yield* Effect.forEach(input.files, materializeAttachment, { concurrency: 8 })
      : undefined
    const requested = input.skills
    const selected = yield* Effect.gen(function* () {
      if (!requested?.length) return undefined
      const prepared = new Map<Skill.ID, Skill.Name>()
      return yield* Effect.forEach(requested, (attachment) =>
        Effect.gen(function* () {
          const name = prepared.get(attachment.id)
          if (name !== undefined) return { id: attachment.id, name, mention: attachment.mention }
          const skill = yield* SessionSkill.select({ session: request.session, skill: attachment.id })
          prepared.set(skill.id, skill.name)
          return {
            id: skill.id,
            name: skill.name,
            text: (yield* SessionSkill.prepareOutput(fs, request.session, skill).pipe(Effect.orDie)).output,
            mention: attachment.mention,
          }
        }),
      )
    })
    // Freeze executionSource on first successful admission: explicit selection wins,
    // otherwise freeze an external session default so later default switches never reroute queued work.
    const frozenExecutionSource =
      request.input.executionSource ??
      (request.session.executionSource && request.session.executionSource.source !== ExecutionSource.BuiltinID
        ? request.session.executionSource
        : undefined)
    const selection = request.input.selection?.model
    const image = files?.find((file) => file.mime.startsWith("image/"))
    if (
      image &&
      selection &&
      !Model.Selection.isGroup(selection) &&
      (!frozenExecutionSource || frozenExecutionSource.source === ExecutionSource.BuiltinID)
    ) {
      const models = yield* Model.Service
      const model = yield* models.get(selection.providerID, selection.id, selection.connection)
      if (model && !model.capabilities.input.some((item) => item.startsWith("image")))
        return yield* new AttachmentError({
          uri: image.name ?? "image attachment",
          message:
            "This model cannot read images on the current connection. Choose a model that supports images or remove the image.",
        })
    }
    return {
      type: "user",
      payload: SessionInbox.UserPayload.make({
        ...Prompt.make({
          text: input.text,
          context: input.context,
          agents: input.agents,
          files,
          skills: selected?.length ? selected : undefined,
        }),
        ...(frozenExecutionSource !== undefined ? { executionSource: frozenExecutionSource } : {}),
        ...(request.input.selection === undefined ? {} : { selection: request.input.selection }),
        metadata: persistedMetadata,
      }),
      delivery: SessionInbox.Delivery.make(event.delivery),
    } satisfies SessionInbox.Item
  }).pipe(PluginHooks.withoutSnapshot, instances.provide(request.session))
})

const materializeAttachment = Effect.fn("SessionPrompt.materializeAttachment")(function* (
  input: PromptInput.FileAttachment,
) {
  const label = attachmentLabel(input)
  const resolved = input.uri.startsWith("data:")
    ? {
        bytes: yield* decodeDataURL(input.uri, label),
        source: { type: "inline" as const },
        start: undefined,
        end: undefined,
        name: undefined,
        mime: undefined,
      }
    : yield* readFileAttachment(input.uri)
  if (resolved.bytes.byteLength > MAX_ATTACHMENT_BYTES)
    return yield* new AttachmentError({
      uri: label,
      message: `Attachment exceeds the ${MAX_ATTACHMENT_BYTES} byte limit: ${label}`,
    })

  const mime = resolved.mime ?? Mime.detect(resolved.bytes)
  const content =
    mime === "text/plain" && resolved.start !== undefined
      ? Buffer.from(
          Buffer.from(resolved.bytes)
            .toString("utf8")
            .split("\n")
            .slice(resolved.start - 1, resolved.end)
            .join("\n"),
        )
      : resolved.bytes
  const normalized = yield* normalizeImageAttachment(input, Buffer.from(content).toString("base64"), mime)
  return FileAttachment.create({
    data: normalized.data,
    mime: normalized.mime,
    source: resolved.source,
    name: input.name ?? resolved.name,
    description: input.description,
    mention: input.mention,
  })
})

const normalizeImageAttachment = Effect.fn("SessionPrompt.normalizeImageAttachment")(function* (
  input: PromptInput.FileAttachment,
  data: string,
  mime: string,
) {
  if (!mime.startsWith("image/")) return { data: Base64.make(data), mime }
  const image = yield* Image.Service
  const label = attachmentLabel(input)
  const content = { uri: label, content: data, encoding: "base64" as const, mime }
  const normalized = yield* image.normalize(label, content).pipe(
    Effect.catchTag("Image.ResizerUnavailableError", () => Effect.succeed(content)),
    Effect.mapError((error) => new AttachmentError({ uri: label, message: error.message })),
  )
  return { data: Base64.make(normalized.content), mime: normalized.mime }
})

const readFileAttachment = Effect.fn("SessionPrompt.readFileAttachment")(function* (uri: string) {
  const fs = yield* FSUtil.Service
  const url = yield* Effect.try({
    try: () => new URL(uri),
    catch: () => new AttachmentError({ uri, message: `Invalid attachment URI: ${uri}` }),
  })
  if (url.protocol !== "file:")
    return yield* new AttachmentError({ uri, message: `Unsupported attachment URI: ${uri}` })
  const start = positiveInt(url.searchParams.get("start"))
  const end = positiveInt(url.searchParams.get("end"))
  const target = yield* Effect.try({
    try: () => {
      url.search = ""
      url.hash = ""
      return fileURLToPath(url)
    },
    catch: () => new AttachmentError({ uri, message: `Invalid file URI: ${uri}` }),
  })
  const info = yield* fs
    .stat(target)
    .pipe(Effect.mapError(() => new AttachmentError({ uri, message: `Unable to read attachment: ${uri}` })))
  if (info.type === "Directory") {
    const entries = yield* fs
      .readDirectoryEntries(target)
      .pipe(Effect.mapError(() => new AttachmentError({ uri, message: `Unable to read attachment: ${uri}` })))
    return {
      bytes: Buffer.from(
        entries
          .filter((entry) => entry.type === "file" || entry.type === "directory")
          .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "directory" ? -1 : 1))
          .map((entry) => entry.name + (entry.type === "directory" ? path.sep : ""))
          .join("\n"),
      ),
      source: { type: "uri" as const, uri },
      start: undefined,
      end: undefined,
      name: path.basename(target),
      mime: "application/x-directory",
    }
  }
  if (info.type !== "File") return yield* new AttachmentError({ uri, message: `Attachment is not a file: ${uri}` })
  if (Number(info.size) > MAX_ATTACHMENT_BYTES)
    return yield* new AttachmentError({
      uri,
      message: `Attachment exceeds the ${MAX_ATTACHMENT_BYTES} byte limit: ${uri}`,
    })
  const bytes = yield* fs
    .readFile(target)
    .pipe(Effect.mapError(() => new AttachmentError({ uri, message: `Unable to read attachment: ${uri}` })))
  return { bytes, source: { type: "uri" as const, uri }, start, end, name: path.basename(target), mime: undefined }
})

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

// A data URL is the whole file; errors and logs must name the attachment, not echo its bytes.
function attachmentLabel(input: PromptInput.FileAttachment) {
  return input.name ?? (input.uri.startsWith("data:") ? "inline attachment" : input.uri)
}

function decodeDataURL(uri: string, label: string) {
  return Effect.try({
    try: () => {
      const comma = uri.indexOf(",")
      if (comma === -1) throw new Error("Invalid data URL")
      const metadata = uri.slice(5, comma)
      const payload = uri.slice(comma + 1)
      if (!metadata.split(";").some((part) => part.toLowerCase() === "base64"))
        return Buffer.from(decodeURIComponent(payload))
      const bytes = Buffer.from(payload, "base64")
      if (bytes.toString("base64") !== payload) throw new Error("Non-canonical base64")
      return bytes
    },
    catch: () => new AttachmentError({ uri: label, message: `Invalid attachment data URL: ${label}` }),
  })
}

function positiveInt(value: string | null) {
  if (value === null) return
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

const validateWorkWorkflow = Effect.fn("SessionPrompt.validateWorkWorkflow")(function* (
  session: Session.Info,
  request: PromptInput.WorkWorkflowRequest,
  runsOpt: Option.Option<WorkflowRun.Interface>,
  dbOpt: Option.Option<Database.Interface>,
) {
  const workflowBound = SessionWorkSnapshot.isWorkflowBound(session.workContract)
  const coordinator = SessionWorkSnapshot.coordinator(session.workContract)
  const selectedCoordinator = workflowBound ? session.agent === coordinator : session.agent === "meta"
  if (session.mode !== "work" || !selectedCoordinator || session.controller?.kind !== "root") {
    return yield* new WorkWorkflowError({
      field: "workWorkflow",
      reason: `workWorkflow requires the selected Work coordinator '${workflowBound ? coordinator : "meta"}'`,
    })
  }
  if (request.kind === "run") {
    if (SessionWorkSnapshot.isWorkflowBound(session.workContract)) {
      if (Option.isNone(dbOpt)) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow",
          reason: "Session database service is unavailable for bound Work workflow",
        })
      }
      const snapshot = yield* SessionWorkSnapshot.read(dbOpt.value.db, session.id)
      if (!snapshot?.workflow || !snapshot.workflowInfo) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow.workflow",
          reason: "Adopted workflow snapshot is missing for this bound Work session",
        })
      }
      if (snapshot.workflow.relativePath !== request.workflow.relativePath) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow.workflow.relativePath",
          reason: `Bound Work session adopts "${snapshot.workflow.relativePath}", cannot run "${request.workflow.relativePath}"`,
        })
      }
      if (snapshot.workflow.revision !== request.workflow.revision) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow.workflow.revision",
          reason: `Bound workflow "${snapshot.workflow.relativePath}" revision mismatch: expected ${snapshot.workflow.revision}, got ${request.workflow.revision}`,
        })
      }
      const wf = snapshot.workflowInfo
      const graph = validateGraph(wf.steps)
      if (!graph.valid) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow.workflow",
          reason: `Invalid workflow graph: ${graph.errors.map((err) => err.message).join("; ")}`,
        })
      }
      const frozenComposition = snapshot.workflowSnapshot
        ? Schema.decodeUnknownOption(Composition.SnapshotV2)(snapshot.workflowSnapshot)
        : Option.none<Composition.SnapshotV2>()
      const agents: Composition.AgentRef[] = Option.isSome(frozenComposition)
        ? frozenComposition.value.data.agents.map(
            (agent) =>
              new Composition.AgentRef({
                kind: "agent",
                relativePath: agent.relativePath,
                revision: agent.revision,
              }),
          )
        : []
      if (Option.isNone(frozenComposition)) {
        const frozenAgents = snapshot.agents ?? []
        for (const name of new Set(wf.steps.map((step) => step.agent))) {
          const candidates = frozenAgents.filter((agent) => agent.name === name)
          if (candidates.length !== 1 || !candidates[0]) {
            return yield* new WorkWorkflowError({
              field: "workWorkflow.workflow",
              reason: `Adopted workflow agent "${name}" is missing or ambiguous in frozen snapshot`,
            })
          }
          agents.push(
            new Composition.AgentRef({
              kind: "agent",
              relativePath: candidates[0].relativePath,
              revision: Composition.Revision.make(candidates[0].revision),
            }),
          )
        }
      }
      return {
        kind: "run" as const,
        workflow: snapshot.workflow,
        workflowName: wf.name,
        description: request.description ?? `Run workflow ${wf.name}`,
        agents,
      }
    }

    const workflows = yield* WorkflowAsset.Service
    const agentAssets = yield* AgentAsset.Service
    yield* Effect.all([workflows.reload(), agentAssets.reload()], { concurrency: "unbounded" }).pipe(
      Effect.mapError((error) => new WorkWorkflowError({ field: "workWorkflow.workflow", reason: String(error) })),
    )
    const wf = yield* workflows.getByPath(request.workflow.relativePath).pipe(
      Effect.mapError(
        () =>
          new WorkWorkflowError({
            field: "workWorkflow.workflow.relativePath",
            reason: `Published workflow not found: ${request.workflow.relativePath}`,
          }),
      ),
    )
    if (wf.revision !== request.workflow.revision) {
      return yield* new WorkWorkflowError({
        field: "workWorkflow.workflow.revision",
        reason: `Workflow "${wf.relativePath}" revision mismatch: expected ${request.workflow.revision}, got ${wf.revision}`,
      })
    }
    const graph = validateGraph(wf.steps)
    if (!graph.valid) {
      return yield* new WorkWorkflowError({
        field: "workWorkflow.workflow",
        reason: `Invalid workflow graph: ${graph.errors.map((err) => err.message).join("; ")}`,
      })
    }
    const publishedAgents = yield* agentAssets.list()
    const agents = []
    for (const name of new Set(wf.steps.map((step) => step.agent))) {
      const candidates = publishedAgents.filter((agent) => agent.name === name)
      if (candidates.length !== 1 || !candidates[0]) {
        return yield* new WorkWorkflowError({
          field: "workWorkflow.workflow",
          reason: `Workflow agent "${name}" is missing or ambiguous`,
        })
      }
      agents.push(
        new Composition.AgentRef({
          kind: "agent",
          relativePath: candidates[0].relativePath,
          revision: Composition.Revision.make(candidates[0].revision),
        }),
      )
    }
    return {
      kind: "run" as const,
      workflow: new Composition.WorkflowRef({
        kind: "workflow",
        relativePath: wf.relativePath,
        revision: Composition.Revision.make(wf.revision),
      }),
      workflowName: wf.name,
      description: request.description ?? `Run workflow ${wf.name}`,
      agents,
    }
  }

  if (Option.isNone(runsOpt)) {
    return yield* new WorkWorkflowError({
      field: "workWorkflow",
      reason: "Workflow run service is unavailable",
    })
  }
  const admission = yield* runsOpt.value.admission(session.id, request.runID).pipe(
    Effect.mapError(
      (error) =>
        new WorkWorkflowError({
          field: "workWorkflow.runID",
          reason: error instanceof Error ? error.message : String(error),
        }),
    ),
  )
  if (admission.run.revision !== request.expectedRunRevision) {
    return yield* new WorkWorkflowError({
      field: "workWorkflow.expectedRunRevision",
      reason: `Workflow run revision mismatch: expected ${request.expectedRunRevision}, got ${admission.run.revision}`,
    })
  }
  const steps = yield* runsOpt.value.getSteps(request.runID)
  const step = steps.find((item) => item.id === request.stepRunID)
  if (!step) {
    return yield* new WorkWorkflowError({
      field: "workWorkflow.stepRunID",
      reason: `Workflow step run not found: ${request.stepRunID}`,
    })
  }
  if (step.revision !== request.expectedStepRevision) {
    return yield* new WorkWorkflowError({
      field: "workWorkflow.expectedStepRevision",
      reason: `Workflow step revision mismatch: expected ${request.expectedStepRevision}, got ${step.revision}`,
    })
  }
  return {
    kind: "retry" as const,
    runID: request.runID,
    stepRunID: request.stepRunID,
    expectedRunRevision: request.expectedRunRevision,
    expectedStepRevision: request.expectedStepRevision,
    description: request.description ?? `Retry workflow step ${step.stepId}`,
  }
})
