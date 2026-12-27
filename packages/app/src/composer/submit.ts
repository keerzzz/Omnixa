import { Schema } from "effect"
import { sameExecutorPreference } from "@/providers/models/agent"
import { SessionMessage } from "@omnixa/schema/session-message"
import { ClientError, type SessionExecutorPreference, type SessionMessageUser } from "@omnixa/client/promise"
import type { Accessor } from "solid-js"
import { unwrap } from "solid-js/store"
import type { PromptComment } from "./comment-note"
import type { PromptHistoryComment } from "./history/entry"
import type { ComposerStore, ImageAttachmentPart, Prompt } from "./state"
import { clonePrompt, promptLength } from "./prompt-parts"
import type { ComposerAdapter, ComposerDelivery, ComposerSelection, ComposerSession } from "./adapter"
import { createComposerSubmission } from "./submission-state"
import { buildPromptRequest, noteComment } from "./request"
import { setCursorPosition } from "./editor/dom"
import { blobDataUrl, resolveBlobUrl } from "@/runtime/persistence/drafts"
import { isAttachment } from "./prompt-parts"
import type { ModelSelection } from "@/providers/models/selection"
import { parseSlashCommand } from "./client-slash-command"
import { RetryAdmission } from "./schema"
import { sameKey, toSelection } from "@/providers/models/key"

export class SelectionReadbackError extends Schema.TaggedError<SelectionReadbackError>()("SelectionReadbackError", {
  reason: Schema.Literals(["unadopted", "mismatch"]),
}) {}

export class ExecutionSourceProtectionError extends Schema.TaggedError<ExecutionSourceProtectionError>()(
  "ExecutionSourceProtectionError",
  {
    reason: Schema.Literals(["checking", "error"]),
  },
) {}

const submitting = new WeakSet<object>()

type ComposerSubmission = {
  id: SessionMessage.ID
  mode: "normal" | "shell"
  prompt: Prompt
  context: ReturnType<ComposerAdapter["state"]["context"]["items"]>
  hiddenContext?: SessionMessageUser["context"]
  text: string
  images: ImageAttachmentPart[]
  selection: ComposerSelection
  intent?: SessionMessageUser["selection"]
  admission?: NonNullable<ComposerStore["retry"]>["admission"]
  delivery: ComposerDelivery
}

type ComposerSubmitInput = {
  adapter: ComposerAdapter
  mode: Accessor<"normal" | "shell">
  commands: Accessor<readonly { name: string }[] | undefined>
  editor: () => HTMLDivElement | undefined
  queueScroll: () => void
  addToHistory: (prompt: Prompt, mode: "normal" | "shell") => void
  removeFromHistory: (prompt: Prompt, mode: "normal" | "shell", comments: PromptHistoryComment[]) => void
  resetHistory: () => void
  setMode: (mode: "normal" | "shell") => void
  closePopover: () => void
  delivery?: (alternate: boolean) => ComposerDelivery
  clientCommand?: (text: string) => (() => void | Promise<void>) | undefined
  notify: {
    missingSelection: () => void
    unqueueable: () => void
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- a rejected send is opaque; the notifier formats it
    failed: (kind: "shell" | "command" | "prompt", error: unknown) => void
  }
  comments: {
    capture: () => PromptHistoryComment[]
    clear: () => void
    restore: (comments: PromptHistoryComment[]) => void
  }
}

export function createComposerSubmit(input: ComposerSubmitInput) {
  const submit = async (event: globalThis.Event, options?: { alternate?: boolean }) => {
    event.preventDefault()

    const prompt = clonePrompt(input.adapter.state.current())
    const text = submissionText(prompt)
    const clientCommand = input.mode() === "normal" ? input.clientCommand?.(text) : undefined

    if (clientCommand) {
      if (submitting.has(input.adapter.state)) return
      submitting.add(input.adapter.state)

      try {
        const protectionBlock = input.adapter.controls().executionSource?.sendBlockReason?.()
        if (protectionBlock) {
          input.notify.failed("command", new ExecutionSourceProtectionError({ reason: protectionBlock }))
          return
        }

        // Client commands such as /btw answer with the session's model, so apply the composer's selection first,
        // following the same steer rule as server commands.
        const selection = currentSelection(input)

        if (input.adapter.kind === "active-session" && selection && (input.delivery?.(false) ?? "steer") === "steer") {
          if (
            !(await applySelection(
              input.adapter.session(),
              selection,
              input.adapter.controls().model.selection.trackSessionCommit,
            ))
          )
            return
        }

        clearClientCommand(input, prompt)
        await clientCommand()
      } catch (error) {
        input.notify.failed("command", error)
      } finally {
        submitting.delete(input.adapter.state)
      }

      return
    }

    const submission = createComposerSubmission({
      target: input.adapter.state,
      prompt,
      context: input.adapter.state.context
        .items()
        .map((item) =>
          item.type === "note"
            ? { ...item, live: item.live ? { ...item.live } : undefined }
            : { ...item, selection: item.selection ? { ...item.selection } : undefined },
        ),
    })

    const target = input.adapter.kind === "active-session" ? input.adapter.session() : undefined
    const read = readSubmission(input, submission.prompt, submission.context, text, options?.alternate ?? false, target)

    if (!read) {
      if (input.adapter.working() && input.adapter.kind === "active-session") void input.adapter.interrupt()

      return
    }

    // Like the TUI, a shell command runs now or not at all; it cannot wait in the queue.
    if (read.mode === "shell" && read.delivery === "queue") {
      input.notify.unqueueable()

      return
    }

    if (read.mode !== "shell") {
      const protectionBlock = input.adapter.controls().executionSource?.sendBlockReason?.()
      if (protectionBlock) {
        input.notify.failed("prompt", new ExecutionSourceProtectionError({ reason: protectionBlock }))

        return
      }
    }

    if (submitting.has(input.adapter.state)) return

    // Images restored from a draft or history carry ids only; the optimistic message shows their URLs.
    const value = {
      ...read,
      images: await Promise.all(
        read.images.map(async (image) => ({
          ...image,
          blob: { ...image.blob, url: (await resolveBlobUrl(image.blob)) ?? image.blob.url },
        })),
      ),
    }

    submitting.add(input.adapter.state)
    const comments = input.comments.capture()
    // Capture command intent before starting a session in a worktree whose catalog has not loaded.
    const command = value.mode === "normal" ? findCommand(input.commands(), value.text) : undefined

    try {
      const started =
        input.adapter.kind === "active-session"
          ? {
              session: target!,
              cleanupReady: Promise.resolve(),
              trackSessionCommit: input.adapter.controls().model.selection.trackSessionCommit,
            }
          : await input.adapter.start(value.selection, submission, handoffMessage(value))

      if (!started) return
      const session = started.session
      const track = started.trackSessionCommit ?? input.adapter.controls().model.selection.trackSessionCommit

      input.addToHistory(value.prompt, value.mode)
      input.resetHistory()
      const restore = (retry = true) => restoreSubmission(input, submission, value, comments, retry)

      if (value.mode === "normal" && !command) {
        if (input.adapter.kind === "new-session" && value.intent)
          value.intent = { ...value.intent, selectionRevision: session.current()?.selectionRevision }
        session.handoff?.set(handoffMessage(value))
        const optimisticBusy = !input.adapter.working()

        if (optimisticBusy && input.adapter.kind === "new-session")
          session.data.session.setStatus(session.id, "running")

        const sending = sendPrompt(session, value, track, () => {
          if (optimisticBusy && input.adapter.kind === "active-session")
            session.data.session.setStatus(session.id, "running")
        }).then(
          (sent) => (sent ? { status: "admitted" as const } : { status: "cancelled" as const }),
          (error) => ({ status: "failed" as const, error }),
        )

        await started.cleanupReady
        await started.complete?.()
        input.adapter.submitted()
        // Like the TUI, sent context goes with the prompt rather than riding along on the next one.
        submission.context.forEach((item) => submission.target().context.remove(item.key))
        input.comments.clear()
        clearSubmission(input, submission)
        void sending.then((result) => {
          if (result.status === "admitted") return

          if (result.status === "cancelled") {
            session.handoff?.clear(value.id)
            restore()

            return
          }

          failSubmission(
            input,
            session,
            "prompt",
            result.error,
            () => restore(result.error instanceof ClientError && result.error.reason === "Transport"),
            value.id,
            () => {
              if (optimisticBusy) session.data.session.setStatus(session.id, "idle")
            },
          )
        })

        return
      }

      await started.cleanupReady
      await started.complete?.()
      input.adapter.submitted()

      if (value.mode === "shell") {
        clearSubmission(input, submission)
        void sendShell(session, value).catch((error) => failSubmission(input, session, "shell", error, restore))

        return
      }

      if (command) {
        clearSubmission(input, submission)
        void sendCommand(session, value, command, track).then(
          (sent) => {
            if (!sent) restore()
          },
          (error) => failSubmission(input, session, "command", error, restore, value.id),
        )

        return
      }
    } finally {
      submitting.delete(input.adapter.state)
    }
  }

  return {
    submit,
    stop: () => (input.adapter.kind === "active-session" ? input.adapter.interrupt() : Promise.resolve()),
  }
}

function clearClientCommand(input: ComposerSubmitInput, prompt: Prompt) {
  input.adapter.state.set([{ type: "text", content: "", start: 0, end: 0 }, ...prompt.filter(isAttachment)], 0)
  input.adapter.state.mode.set("normal")
  input.setMode("normal")
  input.closePopover()
}

function selectionModel(selection: ComposerSelection) {
  const model: ComposerSelection["model"] & { variant?: string } = { ...selection.model }

  if (!("type" in model) && selection.variant) model.variant = selection.variant

  return model
}

function executorMetadata(selection: ComposerSelection): NonNullable<SessionMessageUser["metadata"]> {
  const preference = selection.executorPreference

  if (!preference) return {}

  const executorPreference: SessionExecutorPreference = { agent: preference.agent }

  if (preference.model) {
    executorPreference.model = { ...preference.model }
  }

  return { executorPreference }
}

function submissionText(prompt: Prompt) {
  return prompt.map((part) => ("content" in part ? part.content : "")).join("")
}

function handoffMessage(value: ComposerSubmission): SessionMessageUser {
  return {
    id: value.id,
    type: "user",
    text: value.text,
    ...(value.hiddenContext ? { context: value.hiddenContext } : {}),
    ...(value.intent ? { selection: value.intent } : {}),
    files: value.images.map((image) => ({
      data: "",
      mime: image.mime,
      source: { type: "uri", uri: image.blob.url },
      name: image.sourcePath ?? image.filename,
    })),
    metadata: {
      displayText: value.text,
      sessionReferences: value.prompt.flatMap((part) =>
        part.type === "session"
          ? [{ reference: part.reference, start: part.start, end: part.end, content: part.content }]
          : [],
      ),
      attachments: value.prompt.flatMap((part) =>
        part.type === "path" ? [{ name: part.filename, mime: part.mime, path: part.path }] : [],
      ),
      comments: value.context.flatMap((item): PromptComment[] => {
        const comment = item.comment?.trim()

        if (!comment) return []

        if (item.type === "note") return [noteComment(item, comment)]

        return [
          {
            path: item.path,
            comment,
            selection: item.selection && { ...item.selection },
            preview: item.preview,
            origin: item.commentOrigin,
          },
        ]
      }),
      agent: value.selection.agent,
      model: selectionModel(value.selection),
      ...executorMetadata(value.selection),
    },
    time: { created: Date.now() },
  }
}

function readSubmission(
  input: ComposerSubmitInput,
  prompt: Prompt,
  context: ComposerSubmission["context"],
  text: string,
  alternate: boolean,
  session?: ComposerSession,
): ComposerSubmission | undefined {
  const mode = input.mode()

  if (mode === "shell" && !text.trim()) return
  const images = prompt.filter((part): part is ImageAttachmentPart => part.type === "image")
  // Like the TUI's blank Enter, file chips alone send nothing; they wait for text.
  const comments = context.filter((item) => !!item.comment?.trim()).length

  if (!text.trim() && !prompt.some(isAttachment) && comments === 0) return

  const selection = currentSelection(input)

  if (!selection) {
    input.notify.missingSelection()

    return
  }

  const retry = input.adapter.state.retry.current()
  const model = toSelection(selection.model, selection.variant)
  const current = session?.current()
  const bindings = input.adapter.kind === "new-session" ? input.adapter.bindings?.() : current?.modelBindings
  const connection = "type" in model ? undefined : bindings?.[model.providerID]
  const hiddenContext = input.adapter.kind === "new-session" ? input.adapter.context?.() : undefined

  const retryID =
    retry &&
    retry.agent === selection.agent &&
    sameKey(retry, selection.model) &&
    (("type" in retry ? undefined : retry.variant) ?? "default") === (selection.variant ?? "default")
      ? retry.id
      : undefined

  return {
    id: retryID ?? SessionMessage.ID.create(),
    mode,
    prompt,
    context,
    text,
    images,
    selection: { ...selection, ...(bindings ? { modelBindings: structuredClone(unwrap(bindings)) } : {}) },
    ...(hiddenContext ? { hiddenContext: [...hiddenContext] } : {}),
    ...(retryID && retry?.admission ? { admission: structuredClone(unwrap(retry.admission)) } : {}),
    ...(!selection.executionSource || selection.executionSource.source === "builtin"
      ? {
          intent:
            retryID && retry?.admission?.selection
              ? structuredClone(unwrap(retry.admission.selection))
              : {
                  model: { ...model, ...(connection ? { connection: { ...connection } } : {}) },
                  ...(current?.selectionRevision === undefined ? {} : { selectionRevision: current.selectionRevision }),
                  ...(selection.sourceRevision === undefined ? {} : { sourceRevision: selection.sourceRevision }),
                },
        }
      : {}),
    delivery: retryID && retry?.admission ? retry.admission.delivery : (input.delivery?.(alternate) ?? "steer"),
  }
}

function currentSelection(input: ComposerSubmitInput): ComposerSelection | undefined {
  const controls = input.adapter.controls()
  const model = controls.model.selection.identity?.() ?? controls.model.selection.current()
  const agent = controls.agents.current
  const executionSource = controls.executionSource?.selection()
  const external = executionSource && executionSource.source !== "builtin"

  if (!agent) return
  if (!model && !external) return
  if (!external && controls.model.selection.variant.unavailable?.()) return

  const preference = agent === "meta" ? controls.executor?.preference() : undefined

  const frozenExecutionSource = executionSource
    ? {
        ...executionSource,
        ...(executionSource.connection ? { connection: { ...executionSource.connection } } : {}),
        ...(executionSource.options ? { options: { ...executionSource.options } } : {}),
      }
    : undefined

  return {
    agent,
    sourceRevision: controls.model.selection.current()?.sourceRevision,
    executorPreference: preference
      ? { ...preference, model: preference.model ? { ...preference.model } : undefined }
      : undefined,
    ...(frozenExecutionSource ? { executionSource: frozenExecutionSource } : {}),
    model: model
      ? "type" in model && model.type === "group"
        ? { type: "group", groupID: model.groupID }
        : { modelID: model.id, providerID: model.provider.id }
      : {
          modelID: executionSource?.model ?? executionSource?.source ?? "default",
          providerID: executionSource?.modelProvider ?? executionSource?.source ?? "external",
        },
    variant: controls.model.selection.variant.current(),
  }
}

function clearSubmission(input: ComposerSubmitInput, submission: ReturnType<typeof createComposerSubmission>) {
  submission.clear()
  submission.target().mode.set("normal")
  input.setMode("normal")
  input.closePopover()

  if (window.matchMedia("(max-width: 767px)").matches) input.editor()?.blur()
}

function restoreSubmission(
  input: ComposerSubmitInput,
  submission: ReturnType<typeof createComposerSubmission>,
  value: ComposerSubmission,
  comments: PromptHistoryComment[],
  retry: boolean,
) {
  const restored = submission.restore()

  if (!restored) return false
  // The prompt is back in the composer; its history entry would only keep attachments referenced.
  input.removeFromHistory(value.prompt, value.mode, comments)
  restored.target.set(restored.prompt, promptLength(restored.prompt))
  restored.target.mode.set(value.mode)
  restored.target.context.replaceComments(
    restored.context
      .filter((item) => !!item.comment?.trim())
      .map((item) =>
        item.type === "note"
          ? {
              type: "note",
              origin: item.origin,
              label: item.label,
              icon: item.icon,
              subject: item.subject,
              href: item.href,
              live: item.live,
              comment: item.comment,
              commentID: item.commentID,
            }
          : {
              type: "file",
              path: item.path,
              selection: item.selection,
              comment: item.comment,
              commentID: item.commentID,
              commentOrigin: item.commentOrigin,
              preview: item.preview,
            },
      ),
  )
  restored.context.forEach((item) => {
    if (item.type === "file" && !item.comment?.trim())
      restored.target.context.add({
        type: "file",
        path: item.path,
        selection: item.selection,
        name: item.name,
        description: item.description,
      })
  })

  // A recovered follow-up changes the payload, so it must use a new admission ID.
  if (retry && value.mode === "normal" && restored.prompt === submission.prompt) {
    restored.target.retry.set(
      "type" in value.selection.model
        ? { id: value.id, agent: value.selection.agent, ...value.selection.model, admission: value.admission }
        : {
            id: value.id,
            agent: value.selection.agent,
            ...value.selection.model,
            variant: value.selection.variant,
            admission: value.admission,
          },
    )
  }

  if (!submission.current(input.adapter.state)) return true

  input.comments.restore(comments)
  input.setMode(value.mode)
  input.closePopover()
  requestAnimationFrame(() => {
    const editor = input.editor()

    if (!editor) return
    editor.focus()
    setCursorPosition(editor, promptLength(value.prompt))
    input.queueScroll()
  })

  return true
}

async function sendShell(session: ComposerSession, value: ComposerSubmission) {
  await session.api.shell({ sessionID: session.id, id: value.id, command: value.text })
}

function findCommand(commands: ReturnType<ComposerSubmitInput["commands"]>, text: string) {
  const parsed = parseSlashCommand(text)

  if (!parsed || !commands?.some((item) => item.name === parsed.name)) return

  return { command: parsed.name, arguments: parsed.input }
}

async function sendCommand(
  session: ComposerSession,
  value: ComposerSubmission,
  command: { command: string; arguments: string },
  track?: ModelSelection["trackSessionCommit"],
) {
  const request = await buildSubmissionRequest(session, value)

  // Like queued prompts, queued commands must not apply the composer's selection to active work.
  if (value.delivery === "steer" && !(await applySelection(session, value.selection, track))) return false
  await session.api.command({
    sessionID: session.id,
    name: command.command,
    text: command.arguments,
    files: request.files.map((file) => ({
      uri: file.uri,
      name: file.name,
      description: file.description,
      mention: file.mention,
    })),
    agents: request.agents,
    skills: request.skills,
    delivery: value.delivery,
  })

  return true
}

async function applySelection(
  session: ComposerSession,
  selection: ComposerSelection,
  track?: ModelSelection["trackSessionCommit"],
  beforeModel?: () => Promise<void>,
  mode: "commit" | "admit" = "commit",
) {
  const release = track?.(session.id, selection)

  try {
    const current = session.current()

    if (current?.controller?.kind === "child") {
      await beforeModel?.()

      return true
    }

    const switched = current?.agent !== selection.agent || (selection.agent === "meta" && !current?.controller)
    const protectedSelection = current?.controller || selection.agent === "meta"

    if (switched)
      await session.api.switchAgent({
        sessionID: session.id,
        agent: selection.agent,
        ...(mode === "commit" || protectedSelection ? { model: toSelection(selection.model, selection.variant) } : {}),
      })

    if (
      selection.agent === "meta" &&
      selection.executorPreference &&
      !sameExecutorPreference(selection.executorPreference, current?.executorPreference)
    ) {
      if (session.data.session.selectExecutor)
        await session.data.session.selectExecutor({
          sessionID: session.id,
          executorPreference: selection.executorPreference,
        })
      else if (session.api.selectExecutor)
        await session.api.selectExecutor({ sessionID: session.id, payload: selection.executorPreference })
      else throw new Error("Executor selection is unavailable")
    }

    await beforeModel?.()

    if (
      (mode === "commit" || protectedSelection) &&
      (!selection.executionSource || selection.executionSource.source === "builtin")
    ) {
      // The server deduplicates unchanged selections; cached SSE state may still be behind an earlier switch.
      await session.api.switchModel({
        sessionID: session.id,
        model: toSelection(selection.model, selection.variant),
      })
    }

    if (protectedSelection || (mode === "admit" && switched)) {
      session.data.session.invalidate?.(session.id)
      const canonical = await session.data.session.readback?.(session.id)

      if (!canonical) throw new SelectionReadbackError({ reason: "unadopted" })
      if (!protectedSelection && canonical.agent !== selection.agent)
        throw new SelectionReadbackError({ reason: "mismatch" })
      if (protectedSelection) {
        const result = release?.(canonical)

        if (result === "stale") return false

        if (result !== "acknowledged") throw new SelectionReadbackError({ reason: "mismatch" })
      }

      return canonical
    }

    return true
  } catch (error) {
    if (release?.() === "stale") return false
    throw error
  }
}

async function sendPrompt(
  session: ComposerSession,
  value: ComposerSubmission,
  track: ModelSelection["trackSessionCommit"] | undefined,
  onAdmit: () => void,
) {
  if (!value.admission) {
    const request = await buildSubmissionRequest(session, value)
    let intent = value.intent
    // Revert settlement stays ahead of admission. The captured model and account
    // travel with the inbox item instead of changing unrelated active work.
    const settle = async () => {
      if (session.current()?.revert) await session.api.revert.commit({ sessionID: session.id })
    }

    if (value.delivery === "steer") {
      const result = await applySelection(session, value.selection, track, settle, "admit")

      if (!result) return false
      if (intent && result !== true) intent = { ...intent, selectionRevision: result.selectionRevision }
    }

    if (value.delivery === "queue") await settle()

    // Store the same JSON payload the transport sends, with absent optional fields omitted.
    value.admission = Schema.decodeUnknownSync(Schema.fromJsonString(RetryAdmission))(
      JSON.stringify({
        id: value.id,
        sessionID: session.id,
        delivery: value.delivery,
        text: request.text,
        ...(value.hiddenContext ? { context: value.hiddenContext } : {}),
        files: request.files.map((file) => ({
          uri: file.uri,
          name: file.name,
          description: file.description,
          mention: file.mention,
        })),
        agents: request.agents,
        skills: request.skills,
        ...(intent ? { selection: intent } : {}),
        ...(value.selection.executionSource ? { executionSource: value.selection.executionSource } : {}),
        metadata: {
          displayText: request.displayText,
          comments: request.comments,
          attachments: request.attachments,
          sessionReferences: request.sessionReferences,
          agent: value.selection.agent,
          model: selectionModel(value.selection),
          ...executorMetadata(value.selection),
        },
      }),
    )
  }

  const admission = value.admission

  if (admission.sessionID !== session.id) throw new SelectionReadbackError({ reason: "mismatch" })

  const sending = session.data.session.prompt(admission).catch((error: unknown) => {
    if (!(error instanceof ClientError) || error.reason !== "Transport") throw error

    return session.data.session.prompt(admission)
  })
  onAdmit()
  await sending

  return true
}

async function buildSubmissionRequest(session: ComposerSession, value: ComposerSubmission) {
  const images = await Promise.all(
    value.images.map(async (attachment) => ({
      ...attachment,
      dataUrl: await blobDataUrl(attachment.blob, attachment.mime),
    })),
  )

  return buildPromptRequest({
    prompt: value.prompt,
    context: value.context,
    images,
    text: value.text,
    sessionDirectory: session.directory,
  })
}

function failSubmission(
  input: ComposerSubmitInput,
  session: ComposerSession,
  kind: "shell" | "command" | "prompt",
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- a rejected send is opaque; the notifier formats it
  error: unknown,
  restore: () => boolean,
  messageID?: string,
  rollback?: () => void,
) {
  if (messageID && session.admitted(messageID)) return

  if (messageID) session.handoff?.clear(messageID)
  rollback?.()
  restore()
  input.notify.failed(kind, error)
}
