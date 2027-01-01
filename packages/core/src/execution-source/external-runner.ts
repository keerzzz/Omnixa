export * as SessionExternalRunner from "./external-runner.js"

import { Cause, DateTime, Effect, Exit, Redacted, Schema } from "effect"
import { ExecutionSource } from "@omnixa/schema/execution-source"
import { Model } from "@omnixa/schema/model"
import { Money } from "@omnixa/schema/money"
import { Provider } from "@omnixa/schema/provider"
import { SessionMessage } from "@omnixa/schema/session-message"
import { Agent } from "../agent.js"
import { Bus } from "../bus.js"
import { Credential } from "../credential.js"
import type { Database } from "../database/database.js"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { SessionAssistantSnapshot } from "../session/assistant-snapshot.js"
import { SessionComposition } from "../session/composition.js"
import { SessionEvent } from "../session/event.js"
import { SessionInbox } from "../session/inbox.js"
import { SessionInputResult } from "../session/input-result.js"
import type { SessionSchema } from "../session/schema.js"
import { SessionStore } from "../session/store.js"
import { SessionTitle } from "../session/title.js"
import { ExecutionSourceAdoption } from "./adoption.js"
import { ExecutionSourceHandoff } from "./handoff.js"
import { ExecutionSourceRegistry } from "./registry.js"
import { ExecutionSourceStore } from "./store.js"
import type { ExecutionPermissionRequest, ExecutionRunResult } from "./types.js"

type DB = Database.Interface["db"]

export interface ExternalDrainOutcome {
  readonly handled: boolean
  readonly outcome?: "completed" | "failed" | "interrupted" | "unknown" | "parked_unavailable"
  readonly reason?: string
}

export function effectiveSelectionForInput(
  session: SessionSchema.Info,
  pending: SessionInbox.Info,
): ExecutionSource.Selection | undefined {
  if (pending.type !== "user") return undefined
  const selected = pending.payload.executionSource ?? session.executionSource
  if (!selected || selected.source === ExecutionSource.BuiltinID) return undefined
  return selected
}

const encodeAssistantContent = Schema.encodeSync(Schema.Array(SessionMessage.AssistantContent))

function modelRef(selection: ExecutionSource.Selection, runtime?: ExecutionSource.ResolvedRuntime) {
  return Model.Ref.make({
    id: Model.ID.make(runtime?.model ?? selection.model ?? "default"),
    providerID: Provider.ID.make(runtime?.provider ?? selection.modelProvider ?? selection.source),
    variant: Model.VariantID.make(typeof selection.options?.effort === "string" ? selection.options.effort : "default"),
  })
}

/** Closes abandoned external ownership without dispatching a second native request. */
export const recover = Effect.fn("SessionExternalRunner.recover")(function* (input: {
  readonly db: DB
  readonly bus: Bus.Interface
  readonly store: SessionStore.Interface
  readonly sessionID: SessionSchema.ID
}) {
  const current = yield* SessionInputResult.current(input.db, input.sessionID)
  const executions = yield* ExecutionSourceStore.listExecutions(input.db, input.sessionID)
  const execution =
    executions.findLast(
      (entry) =>
        ["admitted", "starting", "sent", "running", "waiting_approval"].includes(entry.phase) &&
        // A pre-promotion record still has its input in the inbox and is safe to admit later.
        (entry.phase !== "admitted" || entry.inputID === current?.anchorInputID),
    ) ?? executions.findLast((entry) => entry.inputID === current?.anchorInputID)
  if (!execution) {
    if (current) return false
    const latest = (yield* input.store.messages({
      sessionID: input.sessionID,
      type: "assistant",
      order: "desc",
      limit: 1,
    }))[0]
    return latest?.type === "assistant" && latest.executionMeta !== undefined
  }
  const active = ["admitted", "starting", "sent", "running", "waiting_approval"].includes(execution.phase)
  if (!active) return execution.inputID === current?.anchorInputID
  const messages = yield* input.store.messages({ sessionID: input.sessionID, order: "asc" })
  const assistant = messages.find(
    (message): message is SessionMessage.Assistant =>
      message.type === "assistant" && message.id === execution.assistantMessageID,
  )
  // A terminal recording may have committed just before the process died publishing its phase.
  const settled = assistant?.time.completed !== undefined
  const phase = settled
    ? assistant.error?.type === "external.interrupted"
      ? "interrupted"
      : assistant.error?.type === "external.failed"
        ? "failed"
        : assistant.error
          ? "unknown"
          : "completed"
    : "unknown"
  const reason = "Server stopped before external execution settled; reconcile native state before retrying"
  const messageID = execution.assistantMessageID ?? SessionMessage.ID.create()
  if (!settled) {
    const session = yield* input.store.get(input.sessionID)
    yield* input.bus.publish(SessionEvent.ExternalMessageRecorded, {
      sessionID: input.sessionID,
      messageID,
      executionID: execution.executionID,
      agent: assistant?.agent ?? session?.agent ?? Agent.ID.make("build"),
      // The placeholder predates the native handshake. Merge its handoff identity with the last durable runtime.
      model: modelRef(execution.requestedSelection, execution.resolvedRuntime),
      executionMeta: {
        sourceID: execution.sourceID,
        contributionID: execution.contributionID,
        executionID: execution.executionID,
        bindingID: execution.bindingID,
        generation: execution.generation,
        requestedModel: execution.requestedSelection.model,
        ...assistant?.executionMeta,
        nativeID: execution.nativeID,
        nativeTurnID: execution.nativeTurnID,
        resolvedRuntime: execution.resolvedRuntime,
      },
      content: encodeAssistantContent(assistant?.content ?? []),
      error: { type: "external.unknown", message: reason },
      completed: Date.now(),
      needsContinuation: false,
      inputMembership: { anchorInputID: execution.inputID },
    })
  }
  const bindings = yield* ExecutionSourceStore.listBindings(input.db, input.sessionID)
  const binding = bindings.find((entry) => entry.bindingID === execution.bindingID)
  if (binding && phase === "unknown")
    yield* input.bus.publish(SessionEvent.NativeBindingRecorded, {
      sessionID: input.sessionID,
      binding: { ...binding, status: "unknown", updatedAt: Date.now() },
    })
  const receipts = yield* ExecutionSourceStore.listReceipts(input.db, input.sessionID)
  const receipt = receipts.find((entry) => entry.executionID === execution.executionID && entry.status === "sent")
  if (receipt)
    yield* input.bus.publish(SessionEvent.HandoffReceiptRecorded, {
      sessionID: input.sessionID,
      receipt: {
        ...receipt,
        nativeID: execution.nativeID ?? receipt.nativeID,
        nativeTurnID: execution.nativeTurnID ?? receipt.nativeTurnID,
        status: phase === "completed" ? "accepted" : phase === "unknown" ? "unknown" : "failed",
        settledAt: Date.now(),
      },
    })
  yield* input.bus.publish(SessionEvent.ExternalExecutionUpdated, {
    sessionID: input.sessionID,
    execution: {
      ...execution,
      assistantMessageID: messageID,
      phase,
      errorCode: phase === "unknown" ? "restart_unsettled" : execution.errorCode,
      errorMessage: phase === "unknown" ? reason : execution.errorMessage,
      recoveryReason: phase === "unknown" ? reason : execution.recoveryReason,
      updatedAt: Date.now(),
    },
  })
  return current === undefined || execution.inputID === current.anchorInputID
})

function toPermissionAction(request: ExecutionPermissionRequest): {
  readonly action: string
  readonly resources: string[]
} {
  if (request.kind === "command") {
    return { action: "bash", resources: [request.command ?? "*"] }
  }
  if (request.kind === "file_write") {
    return { action: "edit", resources: request.paths?.length ? [...request.paths] : ["*"] }
  }
  if (request.kind === "permissions") {
    return { action: "external_permissions", resources: [request.toolName] }
  }
  return { action: request.toolName.toLowerCase(), resources: ["*"] }
}

const resolveManagedCredential = Effect.fn("SessionExternalRunner.resolveManagedCredential")(function* (
  selection: ExecutionSource.Selection,
  credentials: Credential.Interface,
) {
  if (selection.connection?.mode !== "managed") return undefined
  const conn = selection.connection
  if (!conn.credentialID) {
    return yield* Effect.fail(
      new Error(`Managed connection for "${selection.source}" requires a credentialID reference`),
    )
  }
  const cred = yield* credentials.get(Credential.ID.make(conn.credentialID))
  if (!cred) {
    return yield* Effect.fail(new Error(`Referenced credential "${conn.credentialID}" was not found`))
  }
  const secret =
    cred.value.type === "key" ? cred.value.key : cred.value.type === "oauth" ? cred.value.access : undefined
  if (!secret) {
    return yield* Effect.fail(new Error(`Credential "${conn.credentialID}" cannot supply an API key/token`))
  }
  const baseURL = conn.baseURL ?? "https://api.anthropic.com"
  return {
    providerID: conn.providerID,
    baseURL,
    apiKey: Redacted.make(secret),
    apiModelID: conn.modelID ?? selection.model,
  }
})

export const tryDrainExternal = Effect.fn("SessionExternalRunner.tryDrainExternal")(function* (input: {
  readonly db: DB
  readonly bus: Bus.Interface
  readonly store: SessionStore.Interface
  readonly location: Location.Interface
  readonly agents?: Agent.Interface
  readonly registry: ExecutionSourceRegistry.Interface
  readonly permission: Permission.Interface
  readonly credentials: Credential.Interface
  readonly compositions: SessionComposition.Interface
  readonly session: SessionSchema.Info
  readonly pending: SessionInbox.Info
  readonly promotable: SessionInbox.Promotable
  readonly instructionsText?: string
  readonly instructionUpdateID?: SessionMessage.ID
  readonly isClosed?: () => boolean
}): Effect.fn.Return<ExternalDrainOutcome, never> {
  const { db, bus, location, registry, permission, credentials, compositions, session, pending } = input
  const selection = effectiveSelectionForInput(session, pending)
  if (!selection || pending.type !== "user") {
    return { handled: false }
  }

  const executionID = `extexec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const now = Date.now()
  const connectionKey = ExecutionSourceStore.connectionKeyOf(selection)

  // Step 1: Acquire an isolated Session-owned run scope BEFORE promoting the inbox item.
  // If the source is disabled/revoked/unavailable, leave the inbox item intact and park cleanly (A25).
  const acquiredResult = yield* registry
    .acquireRun({
      sourceID: selection.source,
      contributionID: selection.contributionID,
    })
    .pipe(Effect.result)

  if (acquiredResult._tag === "Failure") {
    const err = acquiredResult.failure
    yield* bus
      .publish(SessionEvent.ExternalExecutionUpdated, {
        sessionID: session.id,
        execution: {
          executionID,
          sessionID: session.id,
          inputID: pending.id,
          sourceID: selection.source,
          contributionID: selection.contributionID ?? selection.source,
          requestedSelection: selection,
          phase: "admitted",
          errorCode: err.code,
          errorMessage: err.reason,
          recoveryReason: `Execution source unavailable (${err.code}); re-enable and explicitly Resume, or cancel and resubmit with a new ID`,
          createdAt: now,
          updatedAt: now,
        },
      })
      .pipe(Effect.orDie)
    return { handled: true, outcome: "parked_unavailable", reason: err.reason }
  }

  const acquired = acquiredResult.success

  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      // Step 2: Verify managed/adopted root Session source adoption before promoting or running external code (A26).
      const adoptionResult = yield* ExecutionSourceAdoption.verifyAndCommit({
        db,
        session,
        selection,
        compositions,
        registry,
      }).pipe(Effect.result)

      if (adoptionResult._tag === "Failure") {
        yield* bus
          .publish(SessionEvent.ExternalExecutionUpdated, {
            sessionID: session.id,
            execution: {
              executionID,
              sessionID: session.id,
              inputID: pending.id,
              sourceID: acquired.sourceID,
              contributionID: acquired.contributionID,
              producer: acquired.producer,
              requestedSelection: selection,
              phase: "admitted",
              errorCode: adoptionResult.failure.code,
              errorMessage: adoptionResult.failure.message,
              recoveryReason: adoptionResult.failure.message,
              createdAt: now,
              updatedAt: Date.now(),
            },
          })
          .pipe(Effect.orDie)
        return { handled: true, outcome: "parked_unavailable" as const, reason: adoptionResult.failure.message }
      }

      // Step 3: Resolve managed credential (by reference only, never serialized).
      const managedCredentialResult = yield* resolveManagedCredential(selection, credentials).pipe(Effect.result)
      if (managedCredentialResult._tag === "Failure") {
        yield* bus
          .publish(SessionEvent.ExternalExecutionUpdated, {
            sessionID: session.id,
            execution: {
              executionID,
              sessionID: session.id,
              inputID: pending.id,
              sourceID: acquired.sourceID,
              contributionID: acquired.contributionID,
              producer: acquired.producer,
              requestedSelection: selection,
              phase: "admitted",
              errorCode: "credential_unavailable",
              errorMessage: managedCredentialResult.failure.message,
              recoveryReason: managedCredentialResult.failure.message,
              createdAt: now,
              updatedAt: Date.now(),
            },
          })
          .pipe(Effect.orDie)
        return {
          handled: true,
          outcome: "parked_unavailable" as const,
          reason: managedCredentialResult.failure.message,
        }
      }
      const managedCredential = managedCredentialResult.success

      const assistantMessageID = SessionMessage.ID.create()
      // A write-ahead record distinguishes promoted external input from a built-in continuation after a crash.
      yield* bus.publish(SessionEvent.ExternalExecutionUpdated, {
        sessionID: session.id,
        execution: {
          executionID,
          sessionID: session.id,
          inputID: pending.id,
          sourceID: acquired.sourceID,
          contributionID: acquired.contributionID,
          producer: acquired.producer,
          requestedSelection: selection,
          assistantMessageID,
          phase: "admitted",
          createdAt: now,
          updatedAt: now,
        },
      })

      // The external request sends only this user input, not a batch of pending steers.
      if (!(yield* SessionInbox.promoteBoundUser(db, bus, session.id, pending.id, input.promotable))) {
        return { handled: true }
      }

      if (!session.parentID && SessionTitle.isUntitled(session))
        yield* SessionTitle.saveSourceTitle(
          { db, bus, store: input.store, session, agents: input.agents },
          acquired.sourceID,
        )

      // Detect CLI upgrades before choosing native resume versus a fresh history handoff.
      const existingBinding = yield* ExecutionSourceStore.activeBindingForSource(db, session.id, acquired.sourceID)
      const expectedProtocol =
        existingBinding && acquired.readCliVersion
          ? yield* acquired.readCliVersion().pipe(
              Effect.map((cliVersion) => ({ cliVersion })),
              Effect.orElseSucceed(() => ({ cliVersion: undefined })),
            )
          : undefined

      // Step 5: Compute handoff plan (watermark derived from accepted receipts, A->B->A delta, attachments, omissions).
      const handoff = yield* ExecutionSourceHandoff.buildHandoffPlan(db, {
        sessionID: session.id,
        currentInputID: pending.id,
        instructionUpdateID: input.instructionUpdateID,
        location: session.location,
        sourceID: acquired.sourceID,
        contributionID: acquired.contributionID,
        producer: acquired.producer,
        connectionKey,
        credentialID: selection.connection?.mode === "managed" ? selection.connection.credentialID : undefined,
        capabilities: acquired.capabilities,
        expectedProtocol,
      })

      // Enforce Assistant frozen capability ceiling and Plan mode read-only constraints (A09).
      const assistantSnapshot =
        session.mode === "assistant"
          ? yield* SessionAssistantSnapshot.read(db, session.id).pipe(Effect.orElseSucceed(() => undefined))
          : undefined
      const assistantReadOnly =
        assistantSnapshot !== undefined && assistantSnapshot.capabilities.workspaceWrite === "deny"
      const readOnly = session.agent === "plan" || assistantReadOnly

      // Merge Assistant frozen Skill instructions if present (keeps frozen content immutable against disk edits).
      const frozenSkillGuidance = assistantSnapshot?.skills?.length
        ? [
            "--- Frozen Assistant Skills ---",
            ...assistantSnapshot.skills.map((s) => `[Skill ${s.id}: ${s.name}]\n${s.content}`),
            "--- End Frozen Assistant Skills ---",
          ].join("\n\n")
        : undefined
      const combinedInstructions =
        [input.instructionsText, frozenSkillGuidance].filter(Boolean).join("\n\n") || undefined

      const receiptID = `hrcpt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const executionMeta: ExecutionSource.AssistantExecutionMeta = {
        sourceID: acquired.sourceID,
        contributionID: acquired.contributionID,
        executionID,
        bindingID: handoff.bindingID,
        generation: handoff.generation,
        requestedModel: selection.model,
        handoffStrategy: handoff.strategy,
        handoffReceiptID: receiptID,
      }
      yield* bus.publish(SessionEvent.ExternalMessageStarted, {
        sessionID: session.id,
        messageID: assistantMessageID,
        executionID,
        agent: session.agent ?? Agent.ID.make("build"),
        model: modelRef(selection),
        executionMeta,
      })

      // Record starting phase (Crash Point 1: admitted/starting before send).
      const publishExecution = (
        patch: Partial<ExecutionSource.ExternalExecutionRecord> & { readonly phase: ExecutionSource.ExecutionPhase },
      ) =>
        bus
          .publish(SessionEvent.ExternalExecutionUpdated, {
            sessionID: session.id,
            execution: {
              executionID,
              sessionID: session.id,
              bindingID: handoff.bindingID,
              generation: handoff.generation,
              inputID: pending.id,
              sourceID: acquired.sourceID,
              contributionID: acquired.contributionID,
              producer: acquired.producer,
              requestedSelection: selection,
              assistantMessageID,
              createdAt: now,
              updatedAt: Date.now(),
              ...patch,
            },
          })
          .pipe(Effect.orDie)

      yield* publishExecution({ phase: "starting" })

      const publishReceipt = (status: ExecutionSource.HandoffStatus, nativeID?: string, nativeTurnID?: string) =>
        bus
          .publish(SessionEvent.HandoffReceiptRecorded, {
            sessionID: session.id,
            receipt: {
              receiptID,
              sessionID: session.id,
              bindingID: handoff.bindingID,
              generation: handoff.generation,
              executionID,
              strategy: handoff.strategy,
              status,
              fromMessageSeq: handoff.fromMessageSeq,
              throughMessageSeq: handoff.throughMessageSeq,
              instructionEpoch: handoff.instructionEpoch,
              includedMessageIDs: [...handoff.includedMessageIDs],
              omissions: [...handoff.omissions],
              attachments: handoff.attachments.map((att) => ({
                name: att.name,
                mode: att.mode,
                delivered: att.mode !== "omitted",
                reason: att.reason,
              })),
              ...(nativeID ? { nativeID } : {}),
              ...(nativeTurnID ? { nativeTurnID } : {}),
              createdAt: now,
              ...(status !== "sent" ? { settledAt: Date.now() } : {}),
            },
          })
          .pipe(Effect.orDie)

      // Record sent receipt before dispatching across process boundary (Crash Point 2: sent without ACK).
      yield* publishExecution({ phase: "sent" })
      yield* publishReceipt("sent", handoff.resumeNativeID)

      let observedNativeID: string | undefined = handoff.resumeNativeID
      let observedProtocol: ExecutionSource.ProtocolIdentity | undefined
      let observedRuntime: ExecutionSource.ResolvedRuntime | undefined
      let activeInterrupt: (() => Effect.Effect<void>) | undefined
      const streamedText: string[] = []
      let textStarted = false
      const observedTools = new Map<
        string,
        {
          readonly id: string
          readonly name: string
          readonly input: Record<string, unknown>
          readonly created: number
          result?: string
          isError?: boolean
          completed?: number
        }
      >()

      const execution = yield* restore(
        acquired
          .execute({
            sessionID: session.id,
            executionID,
            bindingID: handoff.bindingID,
            generation: handoff.generation,
            inputID: pending.id,
            cwd: location.directory,
            location: session.location,
            selection,
            connectionKey,
            managedCredential,
            resumeNativeID: handoff.resumeNativeID,
            prompt: pending.payload.text,
            handoffPrompt: "handoffPrompt" in handoff ? handoff.handoffPrompt : undefined,
            injectItems: handoff.injectItems,
            attachments: handoff.attachments,
            instructionsText: combinedInstructions,
            readOnly,
            writableRoots: readOnly ? undefined : [location.directory],
            onText: (delta) =>
              Effect.gen(function* () {
                if (!delta) return
                streamedText.push(delta)
                if (!textStarted) {
                  textStarted = true
                  yield* bus.publish(SessionEvent.Text.Started, {
                    sessionID: session.id,
                    assistantMessageID,
                    ordinal: 0,
                  })
                }
                yield* bus.publish(SessionEvent.Text.Delta, {
                  sessionID: session.id,
                  assistantMessageID,
                  ordinal: 0,
                  delta,
                })
              }),
            onActiveHandle: (handle) =>
              Effect.sync(() => {
                activeInterrupt = handle.interrupt
              }),
            onHandshake: (proto) =>
              Effect.sync(() => {
                observedProtocol = proto
              }),
            onNativeBinding: (info) =>
              Effect.gen(function* () {
                observedNativeID = info.nativeID
                observedProtocol = info.protocolIdentity
                observedRuntime = info.resolvedRuntime
                // Persist native binding immediately upon receipt (Crash Point 3: native ID received before settlement).
                yield* bus
                  .publish(SessionEvent.NativeBindingRecorded, {
                    sessionID: session.id,
                    binding: {
                      bindingID: handoff.bindingID,
                      sessionID: session.id,
                      generation: handoff.generation,
                      sourceID: acquired.sourceID,
                      contributionID: acquired.contributionID,
                      producer: acquired.producer,
                      location: session.location,
                      connectionKey,
                      credentialID:
                        selection.connection?.mode === "managed" ? selection.connection.credentialID : undefined,
                      nativeID: info.nativeID,
                      protocolIdentity: info.protocolIdentity,
                      resolvedRuntime: info.resolvedRuntime,
                      status: "active",
                      lastExecutionID: executionID,
                      createdAt: now,
                      updatedAt: Date.now(),
                    },
                  })
                  .pipe(Effect.orDie)
                yield* publishExecution({
                  phase: "running",
                  nativeID: info.nativeID,
                  resolvedRuntime: info.resolvedRuntime,
                })
              }),
            onToolUse: (ev) =>
              Effect.sync(() => {
                observedTools.set(ev.id, {
                  id: ev.id,
                  name: ev.name,
                  input: ev.input,
                  created: Date.now(),
                })
              }),
            onToolResult: (ev) =>
              Effect.sync(() => {
                const existing = observedTools.get(ev.toolUseID)
                if (existing) {
                  existing.result = ev.content
                  existing.isError = ev.isError
                  existing.completed = Date.now()
                }
              }),
            onPermission: (req) =>
              Effect.gen(function* () {
                if (readOnly && (req.kind === "command" || req.kind === "file_write" || req.kind === "permissions")) {
                  return "deny" as const
                }
                yield* publishExecution({
                  phase: "waiting_approval",
                  nativeID: observedNativeID,
                  resolvedRuntime: observedRuntime,
                })
                const mapped = toPermissionAction(req)
                const askResult = yield* permission
                  .ask({
                    sessionID: session.id,
                    action: mapped.action,
                    resources: mapped.resources,
                    save: [],
                    metadata: {
                      executionID,
                      sourceID: acquired.sourceID,
                      toolName: req.toolName,
                      ...(req.command ? { command: req.command } : {}),
                      ...(req.paths ? { paths: req.paths } : {}),
                    },
                    source: {
                      type: "tool",
                      messageID: pending.id,
                      id: String(req.requestID ?? executionID),
                    },
                    agent: session.agent,
                  })
                  .pipe(Effect.result)
                yield* publishExecution({
                  phase: "running",
                  nativeID: observedNativeID,
                  resolvedRuntime: observedRuntime,
                })
                if (askResult._tag === "Failure") return "deny" as const
                return askResult.success.effect === "allow" ? ("allow" as const) : ("deny" as const)
              }),
          })
          .pipe(Effect.onInterrupt(() => (activeInterrupt ? activeInterrupt().pipe(Effect.ignore) : Effect.void))),
      ).pipe(Effect.exit)
      const interrupted = Exit.isFailure(execution) && Cause.hasInterrupts(execution.cause)
      const shutdown = interrupted && input.isClosed?.() === true
      const rawResult: ExecutionRunResult = Exit.isSuccess(execution)
        ? execution.value
        : {
            status: interrupted && !shutdown ? "interrupted" : "unknown",
            phase: "unknown",
            text: streamedText.join(""),
            nativeID: observedNativeID,
            protocolIdentity: observedProtocol,
            resolvedRuntime: observedRuntime,
            errorCode: shutdown ? "server_shutdown" : interrupted ? "cancelled" : "execution_error",
            errorMessage: shutdown
              ? "Server closed before external execution settled; reconcile before retrying"
              : interrupted
                ? "External execution cancelled by user"
                : Cause.pretty(execution.cause),
          }
      // Unsettled dispatches (sent_no_ack/running/unknown) cannot prove non-execution; never settle them as failed.
      const runResult: ExecutionRunResult =
        rawResult.status === "failed" &&
        (rawResult.phase === "sent_no_ack" || rawResult.phase === "running" || rawResult.phase === "unknown")
          ? {
              ...rawResult,
              status: "unknown",
              errorCode: rawResult.errorCode ?? rawResult.phase,
            }
          : rawResult

      const finalNativeID = runResult.nativeID ?? observedNativeID
      const finalRuntime = runResult.resolvedRuntime ?? observedRuntime
      const finalProtocol = runResult.protocolIdentity ?? observedProtocol ?? { transport: acquired.sourceID }

      if (finalNativeID) {
        yield* bus
          .publish(SessionEvent.NativeBindingRecorded, {
            sessionID: session.id,
            binding: {
              bindingID: handoff.bindingID,
              sessionID: session.id,
              generation: handoff.generation,
              sourceID: acquired.sourceID,
              contributionID: acquired.contributionID,
              producer: acquired.producer,
              location: session.location,
              connectionKey,
              credentialID: selection.connection?.mode === "managed" ? selection.connection.credentialID : undefined,
              nativeID: finalNativeID,
              protocolIdentity: finalProtocol,
              resolvedRuntime: finalRuntime,
              status: runResult.status === "unknown" ? "unknown" : "active",
              lastExecutionID: executionID,
              lastTurnID: runResult.nativeTurnID,
              createdAt: now,
              updatedAt: Date.now(),
            },
          })
          .pipe(Effect.orDie)
      }

      const receiptStatus: ExecutionSource.HandoffStatus =
        runResult.status === "completed" ? "accepted" : runResult.status === "unknown" ? "unknown" : "failed"
      yield* publishReceipt(receiptStatus, finalNativeID, runResult.nativeTurnID)

      const content: SessionMessage.AssistantContent[] = []
      for (const tool of observedTools.values()) {
        content.push({
          type: "tool",
          id: tool.id,
          name: tool.name,
          executed: true,
          state:
            tool.isError || tool.completed === undefined
              ? {
                  status: "error",
                  input: tool.input,
                  error: {
                    type: tool.completed === undefined ? "external.unknown" : "tool.error",
                    message:
                      tool.result ??
                      (tool.completed === undefined
                        ? "External tool did not report a final result"
                        : "External tool failed"),
                  },
                }
              : {
                  status: "completed",
                  input: tool.input,
                  content: [{ type: "text", text: tool.result ?? "" }],
                },
          time: {
            created: DateTime.makeUnsafe(tool.created),
            completed: DateTime.makeUnsafe(tool.completed ?? Date.now()),
          },
        })
      }
      const text = runResult.text || (runResult.status !== "completed" ? streamedText.join("") : "")
      if (textStarted) {
        yield* bus.publish(SessionEvent.Text.Ended, {
          sessionID: session.id,
          assistantMessageID,
          ordinal: 0,
          text,
        })
      }
      if (text.length > 0) {
        content.push({ type: "text", text })
      }

      const hasError = runResult.status !== "completed"
      yield* bus
        .publish(SessionEvent.ExternalMessageRecorded, {
          sessionID: session.id,
          messageID: assistantMessageID,
          executionID,
          agent: session.agent ?? Agent.ID.make("build"),
          model: modelRef(selection, finalRuntime),
          executionMeta: {
            ...executionMeta,
            nativeID: finalNativeID,
            nativeTurnID: runResult.nativeTurnID,
            resolvedRuntime: finalRuntime,
          },
          content: encodeAssistantContent(content),
          cost: runResult.costUSD !== undefined ? Money.USD.make(runResult.costUSD) : undefined,
          tokens: runResult.tokens,
          error: hasError
            ? {
                type: `external.${runResult.status}`,
                message: runResult.errorMessage ?? `External execution ended with status ${runResult.status}`,
              }
            : undefined,
          completed: Date.now(),
          needsContinuation: false,
          inputMembership: { anchorInputID: pending.id },
        })
        .pipe(Effect.orDie)

      yield* publishExecution({
        phase: runResult.status,
        nativeID: finalNativeID,
        nativeTurnID: runResult.nativeTurnID,
        resolvedRuntime: finalRuntime,
        assistantMessageID,
        errorCode: runResult.errorCode,
        errorMessage: runResult.errorMessage,
        recoveryReason:
          runResult.status === "unknown"
            ? "External execution outcome is unknown; reconcile before retrying to avoid duplicate side effects"
            : undefined,
      })
      if (interrupted && Exit.isFailure(execution)) return yield* Effect.failCause(execution.cause).pipe(Effect.orDie)

      return {
        handled: true,
        outcome: runResult.status,
        reason: runResult.errorMessage,
      }
    }),
  ).pipe(Effect.ensuring(acquired.release()))
})
