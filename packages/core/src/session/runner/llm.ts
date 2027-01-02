export * as SessionRunnerLLM from "./llm.js"

import { Message } from "@omnixa/ai"
import { and, desc, eq, sql } from "drizzle-orm"
import { Cause, Effect, Exit, FiberMap, Layer, Schema, Struct } from "effect"
import { Database } from "../../database/database.js"
import { Agent } from "../../agent.js"
import { Bus } from "../../bus.js"
import { LocationLifecycle } from "../../location-lifecycle.js"
import { InstructionState } from "../instruction-state.js"
import { SessionCompaction } from "../compaction.js"
import { SessionContext } from "../context.js"
import { SessionEvent } from "../event.js"
import { SessionGoal } from "../goal.js"
import { SessionTask } from "../task.js"
import { WorkArtifact } from "../artifact.js"
import { SessionInbox } from "../inbox.js"
import { SessionInputResult } from "../input-result.js"
import { SessionHistory } from "../history.js"
import { SessionProviderContext } from "../provider-context.js"
import { SessionModelRequest } from "../model-request.js"
import { SessionModelSelection } from "../model-selection.js"
import { SessionModelTransport } from "../model-transport.js"
import { SessionMessage } from "../message.js"
import { SessionSchema } from "../schema.js"
import { SessionStore } from "../store.js"
import { SessionMemoryAdmission } from "../memory-admission.js"
import { SessionMessageTable, SessionTable } from "../sql.js"
import { SessionTitle } from "../title.js"
import { toSessionError } from "../to-session-error.js"
import { DrainResult, Service, type Interface } from "./index.js"
import { Snapshot } from "../../snapshot.js"
import { FSUtil } from "@omnixa/util/fs-util"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { llmClient } from "../../effect/app-node-platform.js"
import { StepFailedError } from "../error.js"
import { SessionRunnerRetry } from "./retry.js"
import { notebookBinding } from "../notebook-execution.js"
import { notebookModel } from "../notebook-model.js"
import { Model } from "../../model.js"
import { ModelResolver } from "../../model-resolver.js"
import { Provider } from "../../provider.js"
import { PluginHooks } from "../../plugin/hooks.js"
import { Location } from "../../location.js"
import { runNotebookResearch } from "./notebook.js"
import { SessionStep } from "./step.js"
import { ToolOutput } from "../../tool-output.js"
import { Plugin } from "../../plugin.js"
import { ProductModePolicy } from "../../product-mode-policy.js"
import { MAX_STEPS_PROMPT } from "./max-steps.js"
import { CorrectionStore } from "../correction-store.js"
import { SessionRunnerModel } from "./model.js"
import type { SessionAttempt } from "@omnixa/schema/session-attempt"
import { Credential } from "../../credential.js"
import { Permission } from "../../permission.js"
import { SessionComposition } from "../composition.js"
import { ExecutionSourceRegistry } from "../../execution-source/registry.js"
import { SessionExternalRunner } from "../../execution-source/external-runner.js"

const CONTINUE_AFTER_INCOMPLETE_STREAM =
  "The previous response was interrupted. Continue from where you left off without repeating completed content."

type ExecutionState = {
  binding?: SessionRunnerModel.Binding
  intent?: Model.Intent
  selectionRevision?: number
  logicalStepID?: SessionMessage.ID
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const lifecycle = yield* LocationLifecycle.Service
    const store = yield* SessionStore.Service
    const context = yield* SessionContext.Service
    const memoryAdmission = yield* SessionMemoryAdmission.Service
    const corrections = yield* CorrectionStore.Service
    const modelTransport = yield* SessionModelTransport.Service
    const db = (yield* Database.Service).db
    const compaction = yield* SessionCompaction.Service
    const plugins = yield* Plugin.Service
    const title = yield* SessionTitle.Service
    const agents = yield* Agent.Service
    const location = yield* Location.Service
    const executionSources = yield* ExecutionSourceRegistry.Service
    const permission = yield* Permission.Service
    const credentials = yield* Credential.Service
    const compositions = yield* SessionComposition.Service
    const steps = yield* SessionStep.make
    const modelServices = yield* Effect.context<
      Model.Service | Provider.Service | ModelResolver.Service | Location.Service
    >()
    const modelCatalog = yield* Model.Service.pipe(Effect.provideContext(modelServices))
    const goals = yield* SessionGoal.Service
    // Title generation starts once input is visible and must not delay model execution.
    const titles = yield* FiberMap.make<SessionSchema.ID, void, never>()

    const drain = Effect.fn("SessionRunner.drain")(function* (input: Parameters<Interface["drain"]>[0]) {
      const sessionID = input.sessionID
      const session = yield* store.get(sessionID)
      yield* ProductModePolicy.assertRuntimeSupported(session?.mode)
      const bound = session?.mode === "assistant" && (yield* notebookBinding(db, sessionID))
      if (session && bound) {
        yield* runNotebookResearch({
          bound,
          session,
          db,
          bus,
          steps,
          selectModel: notebookModel.pipe(Effect.provideContext(modelServices)),
          reconcile: SessionStep.reconcile(db, bus, goals, sessionID),
          isClosed: lifecycle.isClosed,
        })
        return DrainResult.Complete()
      }
      let force = input.force
      let anchorInputID = (yield* SessionInputResult.current(db, sessionID))?.anchorInputID
      let continuing = input.continuation !== undefined || (input.force && anchorInputID !== undefined)
      let step = input.continuation?.step ?? 1
      let entering = true
      let memoryTrigger: SessionMessage.ID | undefined
      const turn: ExecutionState = {}
      if (continuing && anchorInputID !== undefined) {
        const original = (yield* store.message(anchorInputID))?.message
        if (original?.type === "user") turn.intent = original.selection
        const previous = (yield* store.messages({ sessionID, type: "assistant", order: "desc", limit: 1 }))[0]
        const attempt = previous?.type === "assistant" ? previous.attempts?.at(-1) : undefined
        if (
          attempt?.resultAnchorInputID === anchorInputID &&
          attempt.step !== undefined &&
          attempt.selectionRevision !== undefined
        ) {
          turn.intent = {
            model: Model.Selection.isGroup(attempt.selection)
              ? attempt.selection
              : { ...attempt.model, connection: attempt.connection },
            sourceRevision: attempt.sourceRevision,
          }
          turn.selectionRevision = attempt.selectionRevision
          const completed =
            previous?.type === "assistant" && previous.completion !== undefined && previous.needsContinuation === true
          step = attempt.step + (completed ? 1 : 0)
          if (!completed) turn.logicalStepID = attempt.logicalStepID
        }
      }
      const promotable = input.promotable ?? "input"
      if (!force && !continuing) {
        const pending = yield* SessionInbox.nextPromotable(db, sessionID, "input")
        if (!pending) return DrainResult.Complete()
        const control = pending.type === "compaction" || pending.type === "move"
        if (promotable === "steer" && pending.delivery === "queue" && !control) return DrainResult.Complete()
        if (anchorInputID !== undefined && pending.delivery === "steer" && !control) continuing = true
      }
      yield* plugins.awaitActivation
      yield* ProductModePolicy.assertRuntimeSupported((yield* store.get(sessionID))?.mode)
      // External requests cannot be replayed as built-in Steps after restart or an unknown receipt.
      const externalRecovery = yield* SessionExternalRunner.recover({ db, bus, store, sessionID })
      if (externalRecovery) {
        force = false
        continuing = false
        anchorInputID = undefined
        if (!(yield* SessionInbox.nextPromotable(db, sessionID, promotable))) return DrainResult.Complete()
      }
      yield* settleStaleCompactions(sessionID)
      yield* SessionStep.reconcile(db, bus, goals, sessionID)

      const advanceToStep = Effect.fn("SessionRunner.advanceToStep")(() =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            while (true) {
              if (lifecycle.isClosed()) {
                yield* restore(modelTransport.close(sessionID))
                return DrainResult.Reloaded({ force, continuation: continuing ? { step } : undefined })
              }
              // Location entry and idle boundaries allow queued controls, not necessarily queued prompts.
              const pending = yield* SessionInbox.serialized(
                sessionID,
                Effect.gen(function* () {
                  yield* ProductModePolicy.assertRuntimeSupported((yield* store.get(sessionID))?.mode)
                  const next = yield* SessionInbox.nextPromotable(
                    db,
                    sessionID,
                    entering || !continuing ? "input" : "steer",
                  )
                  if (next?.type === "compaction")
                    yield* bus.publishAll([
                      [SessionEvent.InboxDelivered, { sessionID, inboxID: next.id }],
                      [SessionEvent.Compaction.Started, { sessionID, reason: "manual", recent: "", inputID: next.id }],
                    ])
                  if (next?.type === "move")
                    yield* restore(
                      Effect.gen(function* () {
                        yield* modelTransport.close(sessionID)
                        yield* ProductModePolicy.assertRuntimeSupported((yield* store.get(sessionID))?.mode)
                        yield* bus.publishAll([
                          [SessionEvent.InboxDelivered, { sessionID, inboxID: next.id }],
                          [SessionEvent.Moved, { sessionID, ...next.payload }],
                        ])
                      }),
                    )
                  return next
                }),
              )
              if (!continuing && pending?.delivery !== "steer") {
                entering = true
                step = 1
                turn.binding = undefined
                turn.intent = undefined
                turn.selectionRevision = undefined
                turn.logicalStepID = undefined
              }
              if (pending?.type === "move")
                return DrainResult.Moved({ continuation: continuing ? { step } : undefined })
              if (
                pending?.type === "synthetic" &&
                !(yield* goals.beforeRoundDelivery({ sessionID, inputID: pending.id }).pipe(Effect.orDie))
              ) {
                yield* SessionInbox.serialized(
                  sessionID,
                  bus.publish(SessionEvent.InboxCancelled, { sessionID, inboxID: pending.id }),
                )
                continue
              }
              if (pending?.type === "compaction") {
                const compacted = yield* restore(
                  Effect.gen(function* () {
                    const current = yield* context.select(sessionID)
                    const intent = (continuing ? turn.intent : undefined) ?? pending.payload.selection
                    yield* ModelResolver.validateSource(intent).pipe(Effect.provideContext(modelServices))
                    const selected = intent
                      ? { ...current, session: { ...current.session, model: intent.model } }
                      : current
                    const model = yield* context
                      .resolveModel(selected.session)
                      .pipe(PluginHooks.withSnapshot(selected.tools.hooks))
                    // Preview updates without admitting them after the already-delivered compaction marker.
                    const history = yield* SessionHistory.preview(
                      db,
                      sessionID,
                      selected.instructions,
                      SessionProviderContext.provenance(model) ?? "local",
                    )
                    const appended = yield* syncCorrections(selected.session.id, history.messages)
                    const refreshed = appended
                      ? yield* SessionHistory.preview(
                          db,
                          sessionID,
                          selected.instructions,
                          SessionProviderContext.provenance(model) ?? "local",
                        )
                      : history
                    return yield* compaction.compact({
                      reason: "manual",
                      inputID: pending.id,
                      context: compactionContext({
                        session: selected.session,
                        agent: selected.agent,
                        tools: selected.tools,
                        model,
                        initial: refreshed.initial,
                        messages: refreshed.messages,
                      }),
                    })
                  }).pipe(
                    Effect.catch((error) =>
                      bus.publish(SessionEvent.Compaction.Failed, {
                        sessionID,
                        reason: "manual",
                        inputID: pending.id,
                        error: toSessionError(error),
                      }),
                    ),
                  ),
                ).pipe(Effect.exit)
                if (Exit.isFailure(compacted)) {
                  yield* bus.publish(SessionEvent.Compaction.Failed, {
                    sessionID,
                    reason: "manual",
                    error: Cause.hasInterruptsOnly(compacted.cause)
                      ? { type: "aborted", message: "Compaction cancelled" }
                      : { type: "compaction.failed", message: Cause.pretty(compacted.cause) },
                    inputID: pending.id,
                  })
                  return yield* Effect.failCause(compacted.cause)
                }
                force = false
                continue
              }
              if (!force && !continuing && (!pending || (pending.delivery === "queue" && promotable === "steer")))
                return DrainResult.Complete()
              // Dispatch external execution sources through SessionExternalRunner without collapsing into a built-in llm.stream Step.
              const latestSession = yield* store.get(sessionID)
              if (
                latestSession &&
                pending &&
                SessionExternalRunner.effectiveSelectionForInput(latestSession, pending) !== undefined
              ) {
                const externalOutcome = yield* restore(
                  Effect.gen(function* () {
                    const selected = yield* prepareContext(sessionID)
                    const instructionsText = [
                      selected.agent.info.system,
                      yield* InstructionState.initial(db, sessionID, selected.instructions),
                      selected.update?.data.text,
                    ]
                      .filter(Boolean)
                      .join("\n\n")
                    return yield* SessionExternalRunner.tryDrainExternal({
                      db,
                      bus,
                      store,
                      location,
                      agents,
                      registry: executionSources,
                      permission,
                      credentials,
                      compositions,
                      session: selected.session,
                      pending,
                      promotable: entering && !continuing ? promotable : "steer",
                      instructionsText,
                      instructionUpdateID: selected.update?.data.text
                        ? SessionMessage.ID.fromEvent(selected.update.id)
                        : undefined,
                      isClosed: lifecycle.isClosed,
                    })
                  }),
                )
                if (externalOutcome.handled) {
                  force = false
                  continuing = false
                  anchorInputID = undefined
                  turn.binding = undefined
                  if (externalOutcome.outcome === "parked_unavailable") {
                    return DrainResult.Complete()
                  }
                  continue
                }
              }
              const ready = yield* restore(
                Effect.gen(function* () {
                  const selected = yield* prepareContext(sessionID)
                  yield* ProductModePolicy.assertRuntimeSupported(selected.session.mode)
                  const promoted = yield* SessionInbox.promote<
                    | CorrectionStore.InvalidEntryError
                    | ModelResolver.ModelConfigurationError
                    | SessionRunnerModel.ModelNotSelectedError
                  >(
                    db,
                    bus,
                    sessionID,
                    entering && !continuing ? promotable : "steer",
                    corrections.enabled
                      ? (source) =>
                          corrections.observe({
                            sessionID,
                            source: { id: source.id, entries: [] },
                          })
                      : undefined,
                    { anchorInputID: continuing ? anchorInputID : undefined },
                    (entry) =>
                      Effect.gen(function* () {
                        if (entry.payload.selection)
                          return yield* ModelResolver.validateSource(entry.payload.selection).pipe(
                            Effect.provideContext(modelServices),
                          )
                        if (!selected.session.model && !(yield* modelCatalog.selection()))
                          return yield* new SessionRunnerModel.ModelNotSelectedError({ sessionID })
                        return yield* SessionModelSelection.recoverLegacy(db, selected.session, entry.id).pipe(
                          Effect.provideContext(modelServices),
                        )
                      }),
                  )
                  // A control admitted during context preparation owns this boundary.
                  if (promoted === undefined) return undefined
                  anchorInputID = (yield* SessionInputResult.current(db, sessionID))?.anchorInputID
                  if (promoted > 0) {
                    step = 1
                    turn.binding = undefined
                    turn.intent = undefined
                    turn.selectionRevision = undefined
                    turn.logicalStepID = undefined
                  }
                  if (turn.binding?.behavior.affinity === "off") turn.binding = undefined
                  const row = yield* db
                    .select({ model: SessionTable.execution_model })
                    .from(SessionTable)
                    .where(eq(SessionTable.id, sessionID))
                    .get()
                    .pipe(Effect.orDie)
                  const requested =
                    row?.model && (continuing || promoted > 0)
                      ? Schema.decodeUnknownSync(Model.Intent)(row.model)
                      : undefined
                  const changed =
                    turn.logicalStepID === undefined &&
                    requested !== undefined &&
                    turn.selectionRevision !== undefined &&
                    (requested.selectionRevision ?? 0) > turn.selectionRevision
                  if (changed) {
                    turn.intent = requested
                    turn.selectionRevision = undefined
                    turn.binding = undefined
                  }
                  const intent = turn.intent ?? requested
                  const effective = intent
                    ? { ...selected, session: { ...selected.session, model: intent.model } }
                    : selected
                  if (intent) yield* ModelResolver.validateSource(intent).pipe(Effect.provideContext(modelServices))
                  const loaded = yield* context.load(effective, turn.binding)
                  if (promoted > 0 && !selected.session.parentID && SessionTitle.isUntitled(selected.session))
                    yield* FiberMap.run(titles, sessionID, title.generate(sessionID, "automatic"), {
                      onlyIfMissing: true,
                    })
                  turn.binding = loaded.model.binding
                  const correctionAppended = yield* syncCorrections(sessionID, loaded.messages)
                  // Compaction may hide the user message from the model window while its durable ID remains valid.
                  memoryTrigger =
                    loaded.messages.findLast((message) => message.type === "user")?.id ??
                    memoryTrigger ??
                    (yield* store.messages({ sessionID, type: "user", order: "desc", limit: 1 }))[0]?.id
                  const memoryBudget = SessionMemoryAdmission.budget()
                  const appended = yield* memoryAdmission.append({
                    loaded,
                    trigger: memoryTrigger,
                    budget: memoryBudget,
                  })
                  return {
                    _tag: "Ready" as const,
                    context: appended || correctionAppended ? yield* reloadMemoryContext(loaded, selected) : loaded,
                    trigger: memoryTrigger,
                    memoryBudget,
                  }
                }),
              )
              if (ready) return ready
            }
          }),
        ),
      )

      while (true) {
        const next = yield* advanceToStep()
        if (next._tag !== "Ready") return next
        continuing = yield* runStep(next.context, step, next.trigger, next.memoryBudget, turn, anchorInputID)
        const advanced = !continuing ? yield* goals.advance({ sessionID }).pipe(Effect.orDie) : undefined
        if (!continuing) {
          anchorInputID = undefined
          turn.binding = undefined
          turn.intent = undefined
          turn.selectionRevision = undefined
        }
        turn.logicalStepID = undefined
        step++
        force = false
        entering = advanced?.state === "admitted"
      }
    })

    const prepareContext = Effect.fn("SessionRunner.prepareContext")(function* (sessionID: SessionSchema.ID) {
      const selected = yield* context.select(sessionID)
      // A blocked initial instruction baseline must leave admitted input pending.
      const update = yield* InstructionState.prepare(db, bus, selected.instructions, sessionID)
      return { ...selected, update }
    })

    const reloadMemoryContext = Effect.fnUntraced(function* (
      loaded: SessionContext.Loaded,
      selected: SessionContext.Selection,
    ) {
      // Data admission uses this resolved model's window; appending data does not select another model.
      const history = yield* SessionHistory.entriesForRunner(
        db,
        loaded.session.id,
        selected.instructions,
        SessionProviderContext.provenance(loaded.model) ?? "local",
      )
      return {
        ...loaded,
        initial: history.initial,
        initialParts: history.initialParts,
        messages: history.entries.map((entry) => entry.message),
      }
    })

    const syncCorrections = Effect.fn("SessionRunner.syncCorrections")(
      (sessionID: SessionSchema.ID, messages: ReadonlyArray<SessionMessage.Info>) =>
        corrections.syncSnapshot({
          sessionID,
          visibleIDs: messages.map((message) => message.id),
          publish: (snapshot) =>
            bus
              .publish(SessionEvent.Synthetic, {
                sessionID,
                text: snapshot.text,
                metadata: snapshot.metadata,
                description: "Current correction facts",
              })
              .pipe(Effect.map((event) => SessionMessage.ID.fromEvent(event.id))),
        }),
    )

    const compactionContext = (loaded: SessionContext.Loaded) => ({
      ...loaded,
      messages: loaded.messages.filter((message) => !CorrectionStore.isCorrectionHistory(message)),
    })

    /** Owns logical Step policy; each attempt owns its streaming, tools, and durable settlement. */
    const runStep = Effect.fn("SessionRunner.runStep")(function* (
      first: SessionContext.Loaded,
      step: number,
      trigger: SessionMessage.ID | undefined,
      memoryBudget: SessionMemoryAdmission.Budget,
      turn: ExecutionState,
      resultAnchorInputID?: SessionMessage.ID,
    ) {
      const sessionID = first.session.id
      let assistantMessageID = SessionMessage.ID.create()
      const logicalStepID = turn.logicalStepID ?? assistantMessageID
      const retry = yield* SessionRunnerRetry.make(bus, sessionID)
      let initial: SessionContext.Loaded | undefined = first
      let activationGeneration = first.model.activationGeneration
      let recoverOverflow = true
      let recoverContinuation = true
      let boundary: SessionStep.Boundary = {}
      let transition: SessionAttempt.Started["transition"] =
        turn.logicalStepID === undefined ? "initial" : "continuation"
      let reason: SessionAttempt.Failure | undefined
      return yield* Effect.gen(function* () {
        while (true) {
          // Reuse boundary preparation once; retries refresh context without delivering more input.
          const selected = initial === undefined ? yield* prepareContext(sessionID) : undefined
          const observed = selected
            ? yield* context.load(selected, turn.binding, first.model.binding === undefined ? first.model : undefined)
            : first
          turn.binding = observed.model.binding
          const correctionAppended =
            initial === undefined ? yield* syncCorrections(sessionID, observed.messages) : false
          const appended =
            initial === undefined
              ? yield* memoryAdmission.append({ loaded: observed, trigger, budget: memoryBudget })
              : false
          const loaded =
            (appended || correctionAppended) && selected ? yield* reloadMemoryContext(observed, selected) : observed
          if (transition !== "initial" && activationGeneration !== loaded.model.activationGeneration)
            return yield* new StepFailedError({
              error: {
                type: "model.managed-generation-changed",
                message: "The managed model changed during this request. Select the model again to continue.",
              },
            })
          initial = undefined
          const compacted = yield* compaction.compact({ reason: "auto", context: compactionContext(loaded) })
          if (compacted.status === "failed") return yield* new StepFailedError({ error: compacted.error })
          if (compacted.status === "completed") {
            assistantMessageID = SessionMessage.ID.create()
            boundary = {}
            continue
          }
          const stepLimitReached = loaded.agent.info.steps !== undefined && step >= loaded.agent.info.steps
          const transcript = SessionModelRequest.baseTranscript({
            agent: loaded.agent.info,
            model: loaded.model,
            tools: loaded.tools,
            initial: loaded.initial,
            messages: loaded.messages,
          })
          const prepared = yield* context.request.primary({
            session: loaded.session,
            agent: loaded.agent.id,
            request: loaded.agent.info.request,
            model: loaded.model,
            tools: loaded.tools,
            system: transcript.system,
            messages: stepLimitReached
              ? [...transcript.messages, Message.assistant(MAX_STEPS_PROMPT)]
              : transcript.messages,
            // Keep tool definitions on the final Step to preserve the provider's cached prefix.
            toolChoice: stepLimitReached ? "none" : undefined,
            webSocket: "session",
            inputTokens: SessionCompaction.estimatePrompt(loaded),
            attribution: {
              agentSystemText:
                loaded.agent.info.system ||
                (transcript.system[0]?.text !== loaded.initial ? transcript.system[0]?.text : undefined),
              initialText: loaded.initial,
              initialParts: loaded.initialParts,
              mcpToolNames: loaded.mcpToolNames,
              sessionMessages: loaded.messages,
            },
          })
          yield* ModelResolver.validateSource({
            model: { ...loaded.model.ref, ...(loaded.model.connection ? { connection: loaded.model.connection } : {}) },
            sourceRevision: loaded.model.sourceRevision,
          }).pipe(Effect.provideContext(modelServices))
          turn.selectionRevision ??= (yield* store.get(sessionID))?.selectionRevision ?? 0
          turn.intent = {
            model: loaded.model.selection ?? { ...loaded.model.ref, connection: loaded.model.connection },
            sourceRevision: loaded.model.sourceRevision,
          }
          const outcome = yield* steps
            .attempt({
              isLocationClosed: lifecycle.isClosed,
              sessionID,
              assistantMessageID,
              resultAnchorInputID,
              logicalStepID,
              step,
              selectionRevision: turn.selectionRevision,
              completeStep: corrections.enabled ? corrections.completeStep(sessionID) : undefined,
              agent: loaded.agent.id,
              model: loaded.model,
              selection: loaded.model.selection ?? loaded.session.model ?? loaded.model.ref,
              behaviorDigest: loaded.model.binding?.behavior.behaviorDigest,
              boundary,
              transition,
              reason,
              prepared,
              retry: (cause, error, proposed, outputStarted) =>
                Effect.gen(function* () {
                  const current = yield* store.get(sessionID)
                  if (current === undefined) return yield* Effect.die(new Error(`Session not found: ${sessionID}`))
                  const next =
                    loaded.model.binding !== undefined &&
                    SessionRunnerModel.fallbackEligible(cause, loaded.model.binding.behavior.strategy)
                      ? yield* context
                          .resolveModel(Struct.assign(current, { agent: loaded.agent.id }), {
                            binding: loaded.model.binding,
                            advance: { from: loaded.model, cause },
                          })
                          .pipe(
                            Effect.catchTag("ModelGroup.Unavailable", (error) =>
                              error.reason === "no-candidates" &&
                              !(
                                cause.reason._tag === "Authentication" ||
                                cause.reason._tag === "QuotaExceeded" ||
                                (cause.reason._tag === "InvalidRequest" &&
                                  cause.reason.classification === "model-not-found")
                              )
                                ? Effect.undefined
                                : Effect.fail(error),
                            ),
                          )
                      : undefined
                  const binding = next === undefined ? loaded.model.binding : next.binding
                  const decision = yield* retry.decide({
                    cause,
                    error,
                    agent: loaded.agent.id,
                    model: loaded.model.ref,
                    hook: prepared.retry,
                    retry: proposed || next !== undefined,
                  })
                  if (!decision.retry && binding !== undefined && decision.reason !== "declined")
                    return yield* new StepFailedError({
                      error: {
                        type: "model-group.retry-budget",
                        message: `Model group "${binding.behavior.groupID}" exhausted the retry allowance`,
                      },
                    })
                  if (decision.retry) {
                    turn.binding = binding
                    // Only a deliberate fallback selects a new activation. Retries stay pinned to that choice.
                    if (next !== undefined) activationGeneration = next.activationGeneration
                    transition = outputStarted ? "continuation" : next === undefined ? "retry" : "fallback"
                    reason = SessionStep.failureDetails(cause)
                  }
                  return decision
                }),
              recoverContinuation,
              recoverOverflow: Effect.suspend(() =>
                recoverOverflow
                  ? Effect.gen(function* () {
                      const selected = yield* context.select(sessionID).pipe(Effect.orDie)
                      const observed = yield* reloadMemoryContext(loaded, selected)
                      const appended = yield* syncCorrections(sessionID, observed.messages)
                      const refreshed = appended ? yield* reloadMemoryContext(observed, selected) : observed
                      const result = yield* compaction.compact({
                        reason: "overflow",
                        context: compactionContext(refreshed),
                      })
                      return result.status === "completed"
                    })
                  : Effect.succeed(false),
              ),
            })
            .pipe(PluginHooks.withSnapshot(loaded.tools.hooks))
          const completed = yield* SessionStep.Outcome.$match(outcome, {
            Reprepare: Effect.fnUntraced(function* () {
              turn.binding = (yield* context.resolveModel(Struct.assign(loaded.session, { agent: loaded.agent.id }), {
                binding: loaded.model.binding,
                reprepare: true,
              })).binding
            }),
            Completed: (outcome) => Effect.succeed(outcome.needsContinuation),
            Retry: (outcome) =>
              retry.wait({
                decision: outcome.decision,
                error: outcome.error,
                assistantMessageID,
              }),
            Continue: Effect.fnUntraced(function* (outcome) {
              yield* retry.wait({
                decision: outcome.decision,
                error: outcome.error,
                assistantMessageID,
              })
              yield* bus.publish(SessionEvent.Synthetic, { sessionID, text: CONTINUE_AFTER_INCOMPLETE_STREAM })
              assistantMessageID = SessionMessage.ID.create()
              boundary = {}
              transition = "continuation"
            }),
            Compacted: Effect.fnUntraced(function* (outcome) {
              recoverOverflow = false
              assistantMessageID = SessionMessage.ID.create()
              boundary = {}
              transition = "continuation"
              reason = outcome.reason
            }),
            RecoverFull: Effect.fnUntraced(function* (outcome) {
              recoverContinuation = false
              transition = "retry"
              reason = outcome.reason
            }),
          })
          if (completed !== undefined) return completed
        }
      }).pipe(
        Effect.onExit((exit) =>
          SessionStep.reconcile(db, bus, goals, sessionID, {
            assistantMessageID,
            status:
              Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)
                ? lifecycle.isClosed()
                  ? "interrupted"
                  : "cancelled"
                : "failed",
            error: Exit.isFailure(exit)
              ? Cause.hasInterruptsOnly(exit.cause)
                ? { type: "aborted", message: "Step interrupted" }
                : toSessionError(Cause.squash(exit.cause))
              : undefined,
          }),
        ),
      )
    })

    const settleStaleCompactions = Effect.fn("SessionRunner.settleStaleCompactions")(function* (
      sessionID: SessionSchema.ID,
    ) {
      // A process death skips compaction finalizers. Include orphans behind a
      // completed checkpoint, and settle newest first to match event projection.
      const rows = yield* db
        .select()
        .from(SessionMessageTable)
        .where(
          and(
            eq(SessionMessageTable.session_id, sessionID),
            eq(SessionMessageTable.type, "compaction"),
            sql`json_extract(${SessionMessageTable.data}, '$.status') = 'running'`,
          ),
        )
        .orderBy(desc(SessionMessageTable.seq))
        .all()
        .pipe(Effect.orDie)
      for (const row of rows) {
        const message = yield* SessionHistory.decodeMessageRow(row)
        if (message.type !== "compaction") continue
        yield* bus.publish(SessionEvent.Compaction.Failed, {
          sessionID,
          reason: message.reason,
          inputID: message.id,
          error: { type: "compaction.interrupted", message: "Compaction was interrupted" },
        })
      }
    })

    return Service.of({ drain })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Model.node,
    ModelResolver.node,
    Provider.node,
    Location.node,
    Bus.node,
    LocationLifecycle.node,
    llmClient,
    SessionContext.node,
    SessionModelTransport.node,
    SessionStore.node,
    SessionMemoryAdmission.node,
    CorrectionStore.node,
    SessionCompaction.node,
    Plugin.node,
    SessionTitle.node,
    Agent.node,
    SessionGoal.node,
    SessionTask.node,
    WorkArtifact.node,
    Snapshot.node,
    ToolOutput.node,
    Database.node,
    FSUtil.node,
    ExecutionSourceRegistry.node,
    Permission.node,
    Credential.node,
    SessionComposition.node,
  ],
})
